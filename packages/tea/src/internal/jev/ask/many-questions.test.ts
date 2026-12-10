/**
 * The realistic case for `createJevAsk`: a dozen questions in flight at once,
 * some that need retries, one that runs out of retries, one the model refuses
 * for good, one whose body is malformed, and a restart in the middle of the
 * waiting.
 *
 * What it holds: the same answers, the same number of model calls per question
 * (and so the same number of retries), no question asked twice that did not
 * need it, and the same attempt times whether or not the process restarted.
 * Delays are pinned with `jitter: "none"` so the times are exact; a second case
 * leaves jitter on and only checks the bounds, because the draw is not what
 * this test is about.
 */

import { describe, expect, it } from "vitest";
import { defineMachine } from "../../../index";
import { drive } from "../../../testing";
import { type JevRequest, jevQuestions } from "../protocol";
import {
  createJevAsk,
  type JevAskCmd,
  type JevFailMsg,
  type JevHttpReply,
  type JevSlice,
  type JevSucceedMsg,
  type JevTimerMsg,
} from "./index";

const questions = jevQuestions({
  category: {
    type: "choice",
    instructions: "Which budget line is this?",
    criteria: { groceries: "Supermarkets", dining: "Restaurants" },
  },
});
type Questions = typeof questions;

// ---------------------------------------------------------------------------
// The scripted Jev: one list of replies per question key, popped per call.
// ---------------------------------------------------------------------------

type Step = "ok" | 429 | 529 | 401 | "throw" | "malformed";

const SCRIPT: Readonly<Record<string, readonly Step[]>> = {
  q00: ["ok"],
  q01: ["ok"],
  q02: ["ok"],
  q03: ["ok"],
  q04: ["ok"],
  q05: [429, "ok"],
  q06: [429, "ok"],
  q07: [529, 429, "ok"],
  q08: ["throw", "ok"],
  q09: [429, 429, 429],
  q10: [401],
  q11: ["malformed"],
};
const KEYS = Object.keys(SCRIPT);

/** What each key's answer should be: even index groceries, odd dining. */
function choiceOf(key: string): "groceries" | "dining" {
  return Number(key.slice(1)) % 2 === 0 ? "groceries" : "dining";
}

function okBody(key: string) {
  const choice = choiceOf(key);
  return {
    model: "jev-1",
    answers: {
      category: {
        type: "choice",
        choice,
        probabilities: {
          groceries: choice === "groceries" ? 0.9 : 0.1,
          dining: choice === "dining" ? 0.9 : 0.1,
        },
        confidence: 0.9,
      },
    },
    usage: { input_tokens: 11, output_tokens: 3 },
  };
}

function replyFor(key: string, step: Step): JevHttpReply {
  switch (step) {
    case "ok":
      return { status: 200, body: okBody(key) };
    case "malformed":
      return {
        status: 200,
        body: { model: "jev-1", answers: {}, usage: okBody(key).usage },
      };
    case "throw":
      throw new Error("ECONNRESET");
    default:
      return { status: step, body: {} };
  }
}

// ---------------------------------------------------------------------------
// The host machine, wired as the knob's docblock says.
// ---------------------------------------------------------------------------

interface HostState {
  readonly resilience: JevSlice<Questions>;
}
type HostMsg =
  | { _tag: "ask"; key: string; content: string; at: number }
  | JevTimerMsg;

type Ask = ReturnType<typeof createJevAsk<Questions>>;

function hostMachine(ask: Ask) {
  const machine = defineMachine({
    types: {
      model: {} as HostState,
      msg: {} as HostMsg | JevSucceedMsg<Questions> | JevFailMsg,
      cmd: {} as JevAskCmd<Questions>,
      ctx: undefined,
    },
    init: (loaded) =>
      loaded !== null ? [loaded, []] : [{ resilience: ask.init() }, []],
    update: {
      ask: (s, m) => {
        const [slice, cmds] = ask.attempt(s.resilience, m.key, m.content, m.at);
        return [{ resilience: slice }, cmds];
      },
      resilient_run_ok: (s, m) => {
        const [slice, cmds] = ask.succeed(s.resilience, m);
        return [{ resilience: slice }, cmds];
      },
      resilient_run_err: (s, m) => {
        const [slice, cmds] = ask.fail(s.resilience, m);
        return [{ resilience: slice }, cmds];
      },
      deadline_exceeded: (s, m) => {
        const [slice, cmds] = ask.onTimer(s.resilience, m);
        return [{ resilience: slice }, cmds];
      },
    },
    subs: [{ _tag: "timer", deps: (s: HostState) => ask.timer(s.resilience) }],
  });
  return { ...machine, cmds: [ask.run] };
}

// ---------------------------------------------------------------------------
// One run of the scenario.
// ---------------------------------------------------------------------------

interface Attempt {
  readonly key: string;
  readonly at: number;
}

interface Config {
  readonly jitter: "none" | "full";
  readonly withFallback: boolean;
  /** Restart (save, drop the process, load) after this many timer fires. */
  readonly restartAfterFires?: number;
}

const FALLBACK_ANSWER = okBody("q09").answers;

function makeAsk(config: Config): Ask {
  return createJevAsk<Questions>({
    seed: "test-host",
    questions,
    retry: {
      baseMs: 100,
      factor: 2,
      capMs: 10_000,
      maxAttempts: 3,
      jitter: config.jitter,
    },
    ...(config.withFallback
      ? { fallback: () => FALLBACK_ANSWER as never }
      : {}),
  });
}

async function runScenario(config: Config) {
  let now = 0;
  const attempts: Attempt[] = [];
  const queues = new Map(KEYS.map((key) => [key, [...(SCRIPT[key] ?? [])]]));

  /** The handler a host writes: call Jev, hand the reply to `decode`. */
  function interpretWith(ask: Ask) {
    return {
      resilient_run: async (cmd: { readonly input: JevRequest<Questions> }) => {
        const key = String(cmd.input.state);
        attempts.push({ key, at: now });
        const step = queues.get(key)?.shift();
        if (step === undefined) throw new Error(`${key} asked past its script`);
        try {
          return ask.decode(cmd.input, replyFor(key, step));
        } catch (cause) {
          return ask.rejected(cause);
        }
      },
    };
  }

  let ask = makeAsk(config);
  let machine = hostMachine(ask);
  let interpret = interpretWith(ask);
  let state: HostState = { resilience: ask.init() };

  const step = async (msg: HostMsg) => {
    ({ state } = await drive(machine, state, msg, interpret, {
      clock: () => now,
    }));
  };

  for (const key of KEYS) {
    await step({ _tag: "ask", key, content: key, at: now });
  }

  let fires = 0;
  let restarted = false;
  let attemptsAtRestart = 0;
  for (let guard = 0; guard < 100; guard += 1) {
    if (fires === config.restartAfterFires && !restarted) {
      restarted = true;
      attemptsAtRestart = attempts.length;
      const saved = JSON.stringify(state);
      expect(JSON.parse(saved)).toEqual(state);
      // A new process: a new knob, a new machine, only the saved State kept.
      ask = makeAsk(config);
      machine = hostMachine(ask);
      interpret = interpretWith(ask);
      state = JSON.parse(saved) as HostState;
    }
    const timer = ask.timer(state.resilience);
    if (timer === null) break;
    // The built-in timer counts `ms` from the last transition, and the Msg it
    // fires names the absolute instant: the two must agree.
    now += timer.ms;
    expect(timer.msg.atMs).toBe(now);
    fires += 1;
    await step(timer.msg);
  }
  expect(ask.timer(state.resilience)).toBeNull();

  const waits = new Map<string, number[]>();
  for (const key of KEYS) {
    const times = attempts.filter((a) => a.key === key).map((a) => a.at);
    waits.set(
      key,
      times.slice(1).map((t, i) => t - (times[i] ?? 0)),
    );
  }
  return { state, attempts, waits, attemptsAtRestart, fires };
}

function callOf(state: HostState, key: string) {
  const call = state.resilience.calls[key];
  if (call === undefined) throw new Error(`no call under ${key}`);
  return call;
}

/** Each key's settled outcome, in a form two runs can be compared on. */
function outcomes(state: HostState) {
  return Object.fromEntries(
    KEYS.map((key) => {
      const call = callOf(state, key);
      if (call.phase === "succeeded") {
        return [
          key,
          {
            phase: call.phase,
            source: call.result.source,
            choice: call.result.answers.category.choice,
          },
        ];
      }
      if (call.phase === "failed") {
        return [key, { phase: call.phase, error: call.error }];
      }
      return [key, { phase: call.phase }];
    }),
  );
}

function countsOf(attempts: readonly Attempt[]) {
  const counts: Record<string, number> = {};
  for (const { key } of attempts) counts[key] = (counts[key] ?? 0) + 1;
  return counts;
}

// ---------------------------------------------------------------------------

const EXPECTED_CALLS: Record<string, number> = {
  q00: 1,
  q01: 1,
  q02: 1,
  q03: 1,
  q04: 1,
  q05: 2,
  q06: 2,
  q07: 3,
  q08: 2,
  q09: 3,
  q10: 1,
  q11: 1,
};

describe("createJevAsk — a dozen questions, retries, a permanent failure and a restart", () => {
  it("settles every question with the right answer and asks each exactly as often as it needs", async () => {
    const run = await runScenario({ jitter: "none", withFallback: false });

    expect(outcomes(run.state)).toEqual({
      q00: { phase: "succeeded", source: "port", choice: "groceries" },
      q01: { phase: "succeeded", source: "port", choice: "dining" },
      q02: { phase: "succeeded", source: "port", choice: "groceries" },
      q03: { phase: "succeeded", source: "port", choice: "dining" },
      q04: { phase: "succeeded", source: "port", choice: "groceries" },
      q05: { phase: "succeeded", source: "port", choice: "dining" },
      q06: { phase: "succeeded", source: "port", choice: "groceries" },
      q07: { phase: "succeeded", source: "port", choice: "dining" },
      q08: { phase: "succeeded", source: "port", choice: "groceries" },
      q09: { phase: "failed", error: { _tag: "http_retry", status: 429 } },
      q10: { phase: "failed", error: { _tag: "http_terminal", status: 401 } },
      q11: {
        phase: "failed",
        error: { _tag: "missing_answer", id: "category" },
      },
    });

    // Model calls: 19 in all, 7 of them retries. A permanent failure and a
    // malformed body are asked once; the exhausted question is asked its three.
    expect(countsOf(run.attempts)).toEqual(EXPECTED_CALLS);
    expect(run.attempts).toHaveLength(19);
    expect(run.attempts.length - KEYS.length).toBe(7);

    // Nothing is left retrying, and a settled key keeps no failure streak.
    expect(run.state.resilience.retry).toEqual({
      q09: expect.objectContaining({ attempt: 3 }),
    });
  });

  it("waits the ladder's step between attempts: 200 ms, then 400 ms", async () => {
    const run = await runScenario({ jitter: "none", withFallback: false });

    expect(run.waits.get("q05")).toEqual([200]);
    expect(run.waits.get("q07")).toEqual([200, 400]);
    expect(run.waits.get("q08")).toEqual([200]);
    expect(run.waits.get("q09")).toEqual([200, 400]);
    for (const key of ["q00", "q04", "q10", "q11"]) {
      expect(run.waits.get(key)).toEqual([]);
    }
    // The retry timers are what advanced time: the last attempt is q07's and
    // q09's third, 600 ms after the first.
    expect(Math.max(...run.attempts.map((a) => a.at))).toBe(600);
  });

  it("an exhausted question is answered by the fallback when there is one", async () => {
    const run = await runScenario({ jitter: "none", withFallback: true });

    expect(outcomes(run.state).q09).toEqual({
      phase: "succeeded",
      source: "fallback",
      choice: "dining",
    });
    // The fallback asks the model nothing more.
    expect(countsOf(run.attempts)).toEqual(EXPECTED_CALLS);
  });

  it("a restart in the middle of the waiting changes nothing: same answers, same calls, same times", async () => {
    for (const withFallback of [false, true]) {
      const straight = await runScenario({ jitter: "none", withFallback });
      // After the first timer fires, retries are still pending for q07 and q09.
      const restarted = await runScenario({
        jitter: "none",
        withFallback,
        restartAfterFires: 3,
      });

      expect(restarted.attemptsAtRestart).toBeGreaterThan(
        KEYS.length,
        // the restart came after some retries, before the last ones
      );
      expect(restarted.attemptsAtRestart).toBeLessThan(
        restarted.attempts.length,
      );
      expect(outcomes(restarted.state)).toEqual(outcomes(straight.state));
      expect(restarted.attempts).toEqual(straight.attempts);
      expect(countsOf(restarted.attempts)).toEqual(EXPECTED_CALLS);
    }
  });

  it("with jitter on, the counts and answers are the same and every wait stays under its step", async () => {
    for (let i = 0; i < 5; i++) {
      const run = await runScenario({
        jitter: "full",
        withFallback: false,
        restartAfterFires: 2,
      });

      expect(countsOf(run.attempts)).toEqual(EXPECTED_CALLS);
      expect(outcomes(run.state)).toMatchObject({
        q05: { phase: "succeeded" },
        q07: { phase: "succeeded" },
        q09: { phase: "failed" },
        q10: { phase: "failed" },
      });
      for (const waits of run.waits.values()) {
        const [first, second] = waits;
        if (first !== undefined) {
          expect(first).toBeGreaterThanOrEqual(0);
          expect(first).toBeLessThanOrEqual(200);
        }
        if (second !== undefined) {
          expect(second).toBeGreaterThanOrEqual(0);
          expect(second).toBeLessThanOrEqual(400);
        }
      }
    }
  });

  it("with jitter on, the waits are fixed by the knob, the key and the attempt: a replay and a restart wait the same", async () => {
    const first = await runScenario({ jitter: "full", withFallback: false });
    const again = await runScenario({ jitter: "full", withFallback: false });
    const restarted = await runScenario({
      jitter: "full",
      withFallback: false,
      restartAfterFires: 3,
    });

    expect(again.attempts).toEqual(first.attempts);
    expect(restarted.attempts).toEqual(first.attempts);

    // Different keys still spread out: they do not all retry in step.
    const firstWaits = ["q05", "q06", "q07", "q08", "q09"].map(
      (key) => first.waits.get(key)?.[0],
    );
    expect(new Set(firstWaits).size).toBeGreaterThan(1);
  });
});
