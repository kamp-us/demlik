import { describe, expect, it } from "vitest";
import { defineMachine } from "../../../index";
import { recorder, replayTrace } from "../../../persistence";
import { run } from "../../../promise";
import { drive } from "../../../testing";
import { deadlineSub } from "../../resilience/deadline";
import {
  type JevAnswers,
  type JevErr,
  type JevRequest,
  jevQuestions,
} from "../protocol";
import {
  createJevAsk,
  decodeJevReply,
  type JevAskCmd,
  type JevAskErr,
  type JevFailMsg,
  type JevHttpReply,
  type JevOk,
  type JevSlice,
  type JevSucceedMsg,
  type JevTimerMsg,
  jevAskCmdDef,
  jevAskErrOf,
  jevCallThrew,
  offlineJevAnswer,
} from "./index";

// ---------------------------------------------------------------------------
// Fixtures — one choice question, so the answer's `choice` domain IS the
// criteria keys and the typing claim is checkable at the call site.
// ---------------------------------------------------------------------------

const questions = jevQuestions({
  category: {
    type: "choice",
    instructions: "Which budget line is this?",
    criteria: { groceries: "Supermarkets", dining: "Restaurants" },
  },
});
type Questions = typeof questions;

function timerMessage<M>(timer: { readonly msg: M } | null): M {
  if (timer === null) throw new Error("expected an armed timer");
  return timer.msg;
}

const okBody = {
  model: "jev-1",
  answers: {
    category: {
      type: "choice",
      choice: "dining",
      probabilities: { groceries: 0.1, dining: 0.9 },
      confidence: 0.9,
    },
  },
  usage: { input_tokens: 11, output_tokens: 3 },
};

/** The HTTP call a handler makes — the test's stand-in for `fetch`. */
type JevHttp = (request: JevRequest<Questions>) => Promise<JevHttpReply>;

/** An HTTP stand-in that pops one scripted `[status, body]` per call and counts its calls. */
function scriptedHttp(script: readonly (readonly [number, unknown])[]) {
  const calls: number[] = [];
  const queue = [...script];
  const http: JevHttp = async () => {
    const next = queue.shift() ?? ([200, okBody] as const);
    calls.push(next[0]);
    return { status: next[0], body: next[1] };
  };
  return { http, calls };
}

// "none" jitter makes the backoff delay the bare ladder step (200 ms, then
// 400 ms), so every timer target in an assertion is exact.
const retry = {
  baseMs: 100,
  factor: 2,
  capMs: 10_000,
  maxAttempts: 3,
  jitter: "none" as const,
};

const request: JevRequest<Questions> = {
  state: "x",
  model: "jev-latest",
  questions,
};

// ---------------------------------------------------------------------------
// The host machine — the knob spliced into a reducer exactly as its docblock
// wires it, with the run Cmd listed in `cmds` so the engine (here `drive`)
// mints `resilient_run_ok` / `resilient_run_err` from the handler's outcome.
// ---------------------------------------------------------------------------

interface HostState {
  readonly resilience: JevSlice<Questions>;
}
type HostMsg =
  | { _tag: "ask"; key: string; content: string; at: number }
  | JevTimerMsg;

/** The knob, as the host sees it. */
type Ask = ReturnType<typeof createJevAsk<Questions>>;

function hostMachine(ask: Ask) {
  // The machine is typed with `types.cmd` and gets `cmds` spread on after:
  // the verbs emit `JevAskCmd`, whose `Ok` phantom is `JevOk`, and the settle
  // Msgs carry the run Cmd with an `unknown` one, which the `cmds`-derived `C`
  // refuses.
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

/**
 * The handler a host writes (ADR 0021): call Jev and hand the reply to
 * `decode`, `rejected` on a throw — or, with no key at all, `offline`.
 */
function interpretWith(ask: Ask, http?: JevHttp) {
  return {
    resilient_run: async (cmd: { readonly input: JevRequest<Questions> }) => {
      if (http === undefined) return ask.offline(cmd.input);
      try {
        return ask.decode(cmd.input, await http(cmd.input));
      } catch (cause) {
        return ask.rejected(cause);
      }
    },
  };
}

/** The call phase under `key`, refusing the "no such call" read outright. */
function callOf(state: HostState, key = "k") {
  const call = state.resilience.calls[key];
  if (call === undefined) throw new Error(`no call under ${key}`);
  return call;
}

/**
 * Drive one call to its fixed point through `drive` (the real handler, the
 * real `Cmd.define` edge), and fire a retry timer by hand whenever the slice is
 * waiting for one. Returns the final host state.
 */
async function settle(
  ask: Ask,
  key: string,
  content: string,
  http?: JevHttp,
): Promise<HostState> {
  const machine = hostMachine(ask);
  const interpret = interpretWith(ask, http);
  let state: HostState = { resilience: ask.init() };
  let msg: HostMsg = { _tag: "ask", key, content, at: 0 };
  for (let guard = 0; guard < 20; guard += 1) {
    ({ state } = await drive(machine, state, msg, interpret, {
      clock: () => 0,
    }));
    const call = callOf(state, key);
    if (call.phase !== "waiting_retry") return state;
    msg = timerMessage(ask.timer(state.resilience));
  }
  throw new Error("settle: did not settle");
}

// ---------------------------------------------------------------------------

describe("createJevAsk — the call slice and its verbs", () => {
  const ask = createJevAsk<Questions>({ seed: "test-host", questions, retry });

  it("exposes plain functions and the run Cmd, and keeps a plain-data slice", () => {
    expect(Object.keys(ask).sort()).toEqual([
      "attempt",
      "deadlines",
      "decode",
      "fail",
      "init",
      "name",
      "offline",
      "onTimer",
      "rejected",
      "run",
      "succeed",
      "timer",
    ]);
    // Nothing in flight, no backoff counted, and no instant seen yet: the
    // whole slice, with no breaker, bucket or cache beside it.
    expect(ask.init()).toEqual({ asks: {}, calls: {}, retry: {}, clockMs: 0 });
  });

  it("attempt emits the declared resilient_run Cmd carrying the plain request", () => {
    const [s, cmds] = ask.attempt(ask.init(), "k", "a receipt", 0);
    expect(cmds).toEqual([
      {
        _tag: jevAskCmdDef<Questions>().cmdType,
        key: "k",
        id: "1.0:k",
        input: { state: "a receipt", model: "jev-latest", questions },
      },
    ]);
    expect(ask.run.cmdType).toBe(jevAskCmdDef<Questions>().cmdType);
    expect(s.calls.k).toEqual({
      phase: "running",
      input: { state: "a receipt", model: "jev-latest", questions },
    });
  });

  it("succeed / onTimer / deadlines / timer settle, re-issue and arm without a second retry loop", () => {
    const result: JevOk<Questions> = {
      answers: okBody.answers as unknown as JevAnswers<Questions>,
      model: "jev-1",
      usage: { input_tokens: 1, output_tokens: 1 },
      source: "port",
    };
    let s = ask.init();
    const [asked, [cmd]] = ask.attempt(s, "k", "x", 0);
    if (cmd === undefined) throw new Error("expected one ask Cmd");
    s = asked;
    [s] = ask.succeed(s, ask.run.ok(cmd, result, 0));
    expect(s.calls.k).toEqual({ phase: "succeeded", result });
    expect(ask.deadlines(s)).toEqual([]);
    expect(ask.timer(s)).toBeNull();

    // A transient failure arms the retry timer; onTimer re-issues it.
    let t = ask.init();
    [t] = ask.attempt(t, "k", "x", 0);
    [t] = ask.fail(
      t,
      ask.run.err(
        cmd,
        { _tag: "port_rejected", jev: { _tag: "http_retry", status: 429 } },
        0,
      ),
    );
    // The first retry waits one ladder step (200 ms) from the failure at 0.
    expect(ask.deadlines(t)).toEqual([
      deadlineSub("resilient:retry-wait:1:k", 200),
    ]);
    expect(ask.timer(t)).toEqual({
      ms: 200,
      deadlineAtMs: 200,
      msg: {
        _tag: "deadline_exceeded",
        id: "resilient:retry-wait:1:k",
        atMs: 200,
      },
    });
    const [, cmds] = ask.onTimer(t, {
      _tag: "deadline_exceeded",
      id: "resilient:retry-wait:1:k",
      atMs: 200,
    });
    expect(cmds).toHaveLength(1);
  });

  it("fail stores the typed JevAskErr, never the port_rejected carrier", () => {
    let t = ask.init();
    const [asked, [cmd]] = ask.attempt(t, "k", "x", 0);
    if (cmd === undefined) throw new Error("expected one ask Cmd");
    t = asked;
    [t] = ask.fail(
      t,
      ask.run.err(
        cmd,
        { _tag: "port_rejected", jev: { _tag: "http_terminal", status: 401 } },
        0,
      ),
    );
    expect(t.calls.k).toEqual({
      phase: "failed",
      error: { _tag: "http_terminal", status: 401 },
    });
  });
});

describe("createJevAsk — a slice holding fields the knob no longer keeps", () => {
  it("loads, re-issues a waiting call at its saved time, and sheds the extra fields on its next step", () => {
    const ask = createJevAsk<Questions>({
      seed: "test-host",
      questions,
      retry,
    });
    const saved = {
      circuit: { phase: "closed", failures: 0 },
      bucket: { tokens: 1, capacity: 1, refillPerSec: 1, updatedAtMs: 0 },
      asks: { k: 1 },
      retry: { k: { attempt: 1, lastError: "x", firstFailureAtMs: 0 } },
      cache: { entries: {} },
      calls: {
        k: {
          phase: "waiting_retry",
          input: request,
          retryAtMs: 200,
          budget: { remainingMs: 0, chargingSinceMs: 0 },
        },
      },
      clockMs: 0,
    };
    const loaded = JSON.parse(JSON.stringify(saved)) as JevSlice<Questions>;

    expect(ask.timer(loaded)).toEqual({
      ms: 200,
      deadlineAtMs: 200,
      msg: { _tag: "deadline_exceeded", id: "resilient:retry:k", atMs: 200 },
    });
    const [running, cmds] = ask.onTimer(loaded, {
      _tag: "deadline_exceeded",
      id: "resilient:retry:k",
      atMs: 200,
    });
    expect(cmds).toEqual([
      { _tag: "resilient_run", key: "k", id: "1.1:k", input: request },
    ]);
    expect(running.calls.k).toEqual({ phase: "running", input: request });
    expect(Object.keys(running).sort()).toEqual([
      "asks",
      "calls",
      "clockMs",
      "retry",
    ]);
  });
});

describe("createJevAsk — driven through the engine edge against a scripted HTTP call", () => {
  it("[429, 200] settles resilient_run_ok once, after one backoff, with typed answers", async () => {
    const { http, calls } = scriptedHttp([
      [429, { detail: "slow down" }],
      [200, okBody],
    ]);
    const ask = createJevAsk<Questions>({
      seed: "test-host",
      questions,
      retry,
    });
    const state = await settle(ask, "k", "a receipt", http);

    const call = callOf(state);
    expect(call.phase).toBe("succeeded");
    if (call.phase !== "succeeded") return;
    expect(call.result.source).toBe("port");
    expect(call.result.model).toBe("jev-1");
    expect(call.result.usage).toEqual({ input_tokens: 11, output_tokens: 3 });
    // The answers are typed BY the question map: this annotation is the
    // assertion — the criteria keys are the `choice` domain, and a wider type
    // would not compile.
    const choice: "groceries" | "dining" = call.result.answers.category.choice;
    expect(choice).toBe("dining");
    // Exactly two attempts: the 429 backed off, the retry succeeded.
    expect(calls).toEqual([429, 200]);
    // The retry counter for a settled key is dropped.
    expect(state.resilience.retry).toEqual({});
  });

  it("[401] settles resilient_run_err carrying a JevAskErr and calls once", async () => {
    const { http, calls } = scriptedHttp([[401, { detail: "bad key" }]]);
    const ask = createJevAsk<Questions>({
      seed: "test-host",
      questions,
      retry,
    });
    const state = await settle(ask, "k", "a receipt", http);

    const call = callOf(state);
    expect(call.phase).toBe("failed");
    if (call.phase !== "failed") return;
    expect(call.error).toEqual({ _tag: "http_terminal", status: 401 });
    // Terminal means terminal: a retry policy is configured and still nothing
    // re-issued the request.
    expect(calls).toEqual([401]);
    // A bad key is not worth a second attempt: no failure was counted.
    expect(state.resilience.retry).toEqual({});
  });

  it("a 200 with a malformed body settles the protocol child's parse error", async () => {
    const { http, calls } = scriptedHttp([
      [200, { model: "jev-1", answers: {}, usage: okBody.usage }],
    ]);
    const ask = createJevAsk<Questions>({
      seed: "test-host",
      questions,
      retry,
    });
    const state = await settle(ask, "k", "a receipt", http);

    const call = callOf(state);
    expect(call.phase).toBe("failed");
    if (call.phase !== "failed") return;
    // `parseAnswers`' own JevErr, untouched — and terminal, so one call only.
    expect(call.error).toEqual({ _tag: "missing_answer", id: "category" });
    expect(calls).toEqual([200]);
  });

  it("a body that is not an object settles malformed_body and nothing throws out", async () => {
    const { http } = scriptedHttp([[200, "not json at all"]]);
    const ask = createJevAsk<Questions>({
      seed: "test-host",
      questions,
      retry,
    });
    const state = await settle(ask, "k", "a receipt", http);

    const call = callOf(state);
    expect(call.phase).toBe("failed");
    if (call.phase !== "failed") return;
    expect((call.error as JevAskErr)._tag).toBe("malformed_body");
  });

  it("a call that throws is transient: it backs off and the next attempt settles", async () => {
    let n = 0;
    const http: JevHttp = async () => {
      n += 1;
      if (n === 1) throw new Error("ECONNRESET");
      return { status: 200, body: okBody };
    };
    const ask = createJevAsk<Questions>({
      seed: "test-host",
      questions,
      retry,
    });
    const state = await settle(ask, "k", "a receipt", http);
    expect(callOf(state).phase).toBe("succeeded");
    expect(n).toBe(2);
  });
});

describe("createJevAsk — retry jitter", () => {
  const jitteredRetry = { ...retry, jitter: "full" as const };

  function seededAsk(seed: string) {
    const config = { questions, retry: jitteredRetry, seed };
    return createJevAsk(config);
  }

  function retryAt(state: HostState) {
    const call = callOf(state);
    if (call.phase !== "waiting_retry") throw new Error("expected a retry");
    return call.retryAtMs;
  }

  it.each([
    429, 529,
  ])("spreads a shared HTTP %i across instance seeds", async (status) => {
    async function firstRetry(seed: string) {
      const ask = seededAsk(seed);
      const { http } = scriptedHttp([[status, {}]]);
      const { state } = await drive(
        hostMachine(ask),
        { resilience: ask.init() },
        { _tag: "ask", key: "k", content: "a receipt", at: 0 },
        interpretWith(ask, http),
        { clock: () => 0 },
      );
      return retryAt(state);
    }

    expect(await firstRetry("host-a")).not.toBe(await firstRetry("host-b"));
  });

  it("replays a recorded ask with the same retry wait", async () => {
    const ask = seededAsk("host-a");
    // Observe the scheduled deadline without arming a real timer.
    const machine = { ...hostMachine(ask), subs: [] };
    const { http } = scriptedHttp([[429, {}]]);
    const live = run(machine, {
      ctx: undefined,
      interpret: interpretWith(ask, http),
      clock: () => 0,
    });
    const recording = recorder(live, { captureSteps: true });
    const runtime = await live.ready;
    try {
      await runtime.dispatch({
        _tag: "ask",
        key: "k",
        content: "a receipt",
        at: 0,
      });
      await runtime.idle();

      const trace = recording.dump();
      expect(retryAt(trace.finalState)).toBeGreaterThan(0);
      const replayed = replayTrace(
        { ...hostMachine(seededAsk("host-a")), subs: [] },
        trace,
      );
      expect(replayed.matches).toBe(true);
      expect(retryAt(replayed.actual)).toBe(retryAt(trace.finalState));
    } finally {
      await runtime.stop();
    }
  });
});

describe("createJevAsk — the fallback", () => {
  const answers = okBody.answers as unknown as JevAnswers<Questions>;

  it("with no key and a fallback, it settles from the fallback and makes no HTTP call", async () => {
    const seen: string[] = [];
    const ask = createJevAsk<Questions>({
      seed: "test-host",
      questions,
      retry,
      fallback: (req) => {
        seen.push(String(req.state));
        return answers;
      },
    });
    const state = await settle(ask, "k", "a receipt");

    const call = callOf(state);
    expect(call.phase).toBe("succeeded");
    if (call.phase !== "succeeded") return;
    expect(call.result).toEqual({
      answers,
      model: "jev-latest",
      usage: { input_tokens: 0, output_tokens: 0 },
      source: "fallback",
    });
    expect(seen).toEqual(["a receipt"]);
  });

  it("with neither a key nor a fallback, it settles resilient_run_err", async () => {
    const ask = createJevAsk<Questions>({
      seed: "test-host",
      questions,
      retry,
    });
    const state = await settle(ask, "k", "a receipt");

    const call = callOf(state);
    expect(call.phase).toBe("failed");
    if (call.phase !== "failed") return;
    expect(call.error).toEqual({ _tag: "no_answer_path" });
  });

  it("a fallback that refuses settles its JevErr", async () => {
    const refusal: JevErr = { _tag: "malformed_body", reason: "offline" };
    const ask = createJevAsk<Questions>({
      seed: "test-host",
      questions,
      retry,
      fallback: () => refusal,
    });
    const state = await settle(ask, "k", "a receipt");

    const call = callOf(state);
    expect(call.phase).toBe("failed");
    if (call.phase !== "failed") return;
    expect(call.error).toEqual(refusal);
  });

  it("an exhausted retry budget hands the call to the fallback", async () => {
    const { http, calls } = scriptedHttp([
      [429, {}],
      [429, {}],
      [429, {}],
    ]);
    const ask = createJevAsk<Questions>({
      seed: "test-host",
      questions,
      retry,
      fallback: () => answers,
    });
    const state = await settle(ask, "k", "a receipt", http);

    // Three attempts is the whole budget; the fallback answers rather than the
    // call settling failed.
    expect(calls).toEqual([429, 429, 429]);
    const call = callOf(state);
    expect(call.phase).toBe("succeeded");
    if (call.phase !== "succeeded") return;
    expect(call.result.source).toBe("fallback");
  });

  it("an exhausted budget with NO fallback settles the last transient error", async () => {
    const { http, calls } = scriptedHttp([
      [429, {}],
      [429, {}],
      [429, {}],
    ]);
    const ask = createJevAsk<Questions>({
      seed: "test-host",
      questions,
      retry,
    });
    const state = await settle(ask, "k", "a receipt", http);

    expect(calls).toHaveLength(3);
    const call = callOf(state);
    expect(call.phase).toBe("failed");
    if (call.phase !== "failed") return;
    expect(call.error).toEqual({ _tag: "http_retry", status: 429 });
  });
});

describe("createJevAsk — a named knob", () => {
  const answers = okBody.answers as unknown as JevAnswers<Questions>;

  it("names its run Cmd, both settle Msgs and its timer Msg after `name`", () => {
    const ask = createJevAsk({
      seed: "test-host",
      questions,
      name: "judge",
      retry,
    });
    expect(ask.name).toBe("judge");
    expect(ask.run.cmdType).toBe("judge_run");
    expect(jevAskCmdDef<Questions, "judge">("judge").cmdType).toBe("judge_run");

    const [running, cmds] = ask.attempt(ask.init(), "k", "x", 0);
    expect(cmds.map((cmd) => cmd._tag)).toEqual(["judge_run"]);

    const cmd = cmds[0];
    if (cmd === undefined) throw new Error("expected one ask Cmd");
    const result: JevOk<Questions> = {
      answers,
      model: "jev-1",
      usage: { input_tokens: 1, output_tokens: 1 },
      source: "port",
    };
    expect(ask.run.ok(cmd, result, 0)._tag).toBe("judge_run_ok");
    const failed = ask.run.err(
      cmd,
      { _tag: "port_rejected", jev: { _tag: "http_retry", status: 429 } },
      0,
    );
    expect(failed._tag).toBe("judge_run_err");

    const [waiting] = ask.fail(running, failed);
    expect(ask.timer(waiting)).toEqual({
      ms: 200,
      deadlineAtMs: 200,
      msg: { _tag: "judge_deadline", id: "judge:retry-wait:1:k", atMs: 200 },
    });
  });

  it("a spent retry budget settles the fallback's answer through the named cells", async () => {
    const { http, calls } = scriptedHttp([
      [429, {}],
      [429, {}],
      [429, {}],
    ]);
    const ask = createJevAsk({
      seed: "test-host",
      questions,
      name: "judge",
      retry,
      fallback: () => answers,
    });
    interface JudgeState {
      readonly judge: JevSlice<Questions>;
    }
    type JudgeMsg = { _tag: "ask"; content: string } | JevTimerMsg<"judge">;
    const machine = defineMachine({
      types: { model: {} as JudgeState, msg: {} as JudgeMsg, ctx: undefined },
      cmds: [ask.run],
      init: (loaded) =>
        loaded !== null ? [loaded, []] : [{ judge: ask.init() }, []],
      update: {
        ask: (s, m) => {
          const [judge, cmds] = ask.attempt(s.judge, "k", m.content, 0);
          return [{ judge }, cmds];
        },
        judge_run_ok: (s, m) => {
          const [judge, cmds] = ask.succeed(s.judge, m);
          return [{ judge }, cmds];
        },
        judge_run_err: (s, m) => {
          const [judge, cmds] = ask.fail(s.judge, m);
          return [{ judge }, cmds];
        },
        judge_deadline: (s, m) => {
          const [judge, cmds] = ask.onTimer(s.judge, m);
          return [{ judge }, cmds];
        },
      },
    });

    let state: JudgeState = { judge: ask.init() };
    let msg: JudgeMsg = { _tag: "ask", content: "a diff" };
    const folded: string[] = [];
    for (let guard = 0; guard < 20; guard += 1) {
      const driven = await drive(
        machine,
        state,
        msg,
        {
          judge_run: async (cmd) => {
            try {
              return ask.decode(cmd.input, await http(cmd.input));
            } catch (cause) {
              return ask.rejected(cause);
            }
          },
        },
        { clock: () => 0 },
      );
      state = driven.state;
      for (const entry of driven.trace) {
        if (entry.kind === "msg") folded.push(entry.msg._tag);
      }
      const call = state.judge.calls.k;
      if (call?.phase !== "waiting_retry") break;
      msg = timerMessage(ask.timer(state.judge));
    }

    expect(calls).toEqual([429, 429, 429]);
    expect(folded).toEqual([
      "ask",
      "judge_run_err",
      "judge_deadline",
      "judge_run_err",
      "judge_deadline",
      "judge_run_err",
    ]);
    expect(state.judge.calls.k).toEqual({
      phase: "succeeded",
      result: {
        answers,
        model: "jev-latest",
        usage: { input_tokens: 0, output_tokens: 0 },
        source: "fallback",
      },
    });
  });
});

describe("createJevAsk — the outcome builders a handler returns", () => {
  it("decode turns a 200 into the parsed JevOk, and the edge stamps `at`", async () => {
    const ask = createJevAsk<Questions>({
      seed: "test-host",
      questions,
      retry,
    });
    const outcome = decodeJevReply(request, { status: 200, body: okBody });
    expect(outcome._tag).toBe("Ok");
    if (outcome._tag !== "Ok") return;
    expect(outcome.value.source).toBe("port");

    const { trace } = await drive(
      hostMachine(ask),
      { resilience: ask.init() },
      { _tag: "ask", key: "k", content: "x", at: 0 },
      interpretWith(ask, async () => ({ status: 200, body: okBody })),
      { clock: () => 42 },
    );
    const settled = trace.find(
      (e) => e.kind === "msg" && e.msg._tag === "resilient_run_ok",
    );
    expect(
      settled?.kind === "msg" && "at" in settled.msg && settled.msg.at,
    ).toBe(42);
  });

  it("decode turns a 529 into the typed transient JevAskErr, never a raw throw", () => {
    const outcome = decodeJevReply(request, { status: 529, body: {} });
    expect(outcome).toEqual({
      _tag: "Err",
      error: {
        _tag: "port_rejected",
        jev: { _tag: "http_retry", status: 529 },
      },
    });
    if (outcome._tag !== "Err") return;
    expect(jevAskErrOf(outcome.error)).toEqual({
      _tag: "http_retry",
      status: 529,
    });
  });

  it("jevCallThrew is the transient port_threw; a foreign failure reads the same", () => {
    const outcome = jevCallThrew(new Error("ECONNRESET"));
    expect(outcome._tag).toBe("Err");
    if (outcome._tag !== "Err") return;
    expect(jevAskErrOf(outcome.error)._tag).toBe("port_threw");
    expect(jevAskErrOf({ _tag: "deadline_exceeded" })._tag).toBe("port_threw");
  });

  it("offlineJevAnswer with no fallback is no_answer_path", () => {
    expect(offlineJevAnswer(request, undefined)).toEqual({
      _tag: "Err",
      error: { _tag: "port_rejected", jev: { _tag: "no_answer_path" } },
    });
  });
});

// ---------------------------------------------------------------------------
// The answers map is keyed by the CALLER's question ids, so `_tag` is a legal
// id. The fallback's ok/err discriminant must not read it as a refusal.
// ---------------------------------------------------------------------------

describe("createJevAsk — a caller may name a question `_tag`", () => {
  const tagQuestions = jevQuestions({
    _tag: {
      type: "choice",
      instructions: "Which budget line is this?",
      criteria: { groceries: "Supermarkets", dining: "Restaurants" },
    },
  });
  type TagQuestions = typeof tagQuestions;

  const tagAnswers = {
    _tag: {
      type: "choice",
      choice: "dining",
      probabilities: { groceries: 0.1, dining: 0.9 },
      confidence: 0.9,
    },
  } as unknown as JevAnswers<TagQuestions>;

  it("settles a successful fallback ok rather than as a JevErr", () => {
    const ask = createJevAsk<TagQuestions>({
      seed: "test-host",
      questions: tagQuestions,
      retry,
      fallback: () => tagAnswers,
    });
    const [s1, cmds] = ask.attempt(ask.init(), "k", "a receipt", 0);
    const emitted = cmds[0];
    if (emitted === undefined) throw new Error("expected one ask Cmd");

    const outcome = ask.offline(emitted.input);
    expect(outcome._tag).toBe("Ok");
    if (outcome._tag !== "Ok") return;
    expect(outcome.value).toEqual({
      answers: tagAnswers,
      model: "jev-latest",
      usage: { input_tokens: 0, output_tokens: 0 },
      source: "fallback",
    });

    const [s2] = ask.succeed(s1, ask.run.ok(emitted, outcome.value, 0));
    expect(s2.calls.k?.phase).toBe("succeeded");
  });

  it("still settles a refusing fallback as its JevErr", () => {
    const refusal: JevErr = { _tag: "malformed_body", reason: "offline" };
    const ask = createJevAsk<TagQuestions>({
      seed: "test-host",
      questions: tagQuestions,
      retry,
      fallback: () => refusal,
    });
    const [s1, cmds] = ask.attempt(ask.init(), "k", "a receipt", 0);
    const emitted = cmds[0];
    if (emitted === undefined) throw new Error("expected one ask Cmd");

    const outcome = ask.offline(emitted.input);
    expect(outcome).toEqual({
      _tag: "Err",
      error: { _tag: "port_rejected", jev: refusal },
    });
    if (outcome._tag !== "Err") return;
    const [s2] = ask.fail(s1, ask.run.err(emitted, outcome.error, 0));
    expect(s2.calls.k).toEqual({ phase: "failed", error: refusal });
  });
});

// ---------------------------------------------------------------------------
// A settle answers the one call it was issued for.
//
// A host can be handed the same settle twice (a handler that ran twice, a
// redelivered Msg), or one that belongs to an earlier ask of a key that was
// asked again. Each is a Msg the slice has already moved past, and it must
// change nothing: the knob reads the Cmd the Msg carries and answers only the
// call that Cmd started.
// ---------------------------------------------------------------------------

describe("createJevAsk — a settle answers the one call it was issued for", () => {
  const ask = createJevAsk<Questions>({ seed: "test-host", questions, retry });
  const answered: JevOk<Questions> = {
    answers: okBody.answers as unknown as JevAnswers<Questions>,
    model: "jev-1",
    usage: { input_tokens: 1, output_tokens: 1 },
    source: "port",
  };
  const transient = {
    _tag: "port_rejected",
    jev: { _tag: "http_retry", status: 429 },
  } as const;

  /** The Cmd `attempt` emitted, which the settle Msg carries back. */
  function issued(cmds: readonly JevAskCmd<Questions>[]): JevAskCmd<Questions> {
    const [cmd] = cmds;
    if (cmd === undefined) throw new Error("no ask Cmd was issued");
    return cmd;
  }

  function dueOf(s: JevSlice<Questions>, key: string): JevTimerMsg {
    const timer = ask.timer(s);
    if (timer === null || s.calls[key]?.phase !== "waiting_retry")
      throw new Error(`${key} is not waiting`);
    return timer.msg;
  }

  it("rejects a duplicate retry fire when consecutive waits have the same due time", () => {
    const immediate = createJevAsk({
      seed: "same-deadline",
      questions,
      retry: { ...retry, baseMs: 0, maxAttempts: 4 },
    });
    const at = 1_000;
    const [first, firstCmds] = immediate.attempt(
      immediate.init(),
      "k",
      "receipt",
      at,
    );
    const [firstWait] = immediate.fail(
      first,
      immediate.run.err(issued(firstCmds), transient, at),
    );
    const fire = timerMessage(immediate.timer(firstWait));
    const [second, secondCmds] = immediate.onTimer(firstWait, fire);
    const [secondWait] = immediate.fail(
      second,
      immediate.run.err(issued(secondCmds), transient, at),
    );

    expect(immediate.onTimer(secondWait, fire)).toEqual([secondWait, []]);

    const resumed = JSON.parse(
      JSON.stringify(secondWait),
    ) as JevSlice<Questions>;
    const secondFire = timerMessage(immediate.timer(resumed));
    expect(secondFire).toEqual(timerMessage(immediate.timer(secondWait)));
    const [third, thirdCmds] = immediate.onTimer(resumed, secondFire);
    const [thirdWait] = immediate.fail(
      third,
      immediate.run.err(issued(thirdCmds), transient, at),
    );
    const thirdFire = timerMessage(immediate.timer(thirdWait));
    expect([fire.atMs, secondFire.atMs, thirdFire.atMs]).toEqual([at, at, at]);

    for (const stale of [fire, secondFire, fire, secondFire]) {
      expect(immediate.onTimer(thirdWait, stale)).toEqual([thirdWait, []]);
    }
    const [fourth, fourthCmds] = immediate.onTimer(thirdWait, thirdFire);
    expect(fourthCmds).toHaveLength(1);
    expect(immediate.onTimer(fourth, thirdFire)).toEqual([fourth, []]);

    const [finished] = immediate.fail(
      fourth,
      immediate.run.err(issued(fourthCmds), transient, at),
    );
    expect(finished.calls.k?.phase).toBe("failed");
    expect(immediate.timer(finished)).toBeNull();
  });

  it("a second copy of a transient failure does not end a call that is backing off", () => {
    let [s, cmds] = ask.attempt(ask.init(), "k", "a receipt", 0);
    const failure = ask.run.err(issued(cmds), transient, 10);
    [s] = ask.fail(s, failure);
    expect(s.calls.k?.phase).toBe("waiting_retry");
    const waiting = s;

    const [after, again] = ask.fail(s, failure);

    expect(after).toEqual(waiting);
    expect(again).toEqual([]);
  });

  it("a late ok of an earlier ask does not settle a key that was asked again", () => {
    let [s, first] = ask.attempt(ask.init(), "k", "memo one", 0);
    const [second, secondCmds] = ask.attempt(s, "k", "memo two", 5);
    s = second;

    [s] = ask.succeed(s, ask.run.ok(issued(first), answered, 6));
    expect(s.calls.k?.phase).toBe("running");

    [s] = ask.succeed(s, ask.run.ok(issued(secondCmds), answered, 7));
    expect(s.calls.k).toEqual({ phase: "succeeded", result: answered });
  });

  it("a late failure of an attempt the call has moved past does not spend the next one", () => {
    let [s, cmds] = ask.attempt(ask.init(), "k", "a receipt", 0);
    const firstTry = ask.run.err(issued(cmds), transient, 10);
    [s] = ask.fail(s, firstTry);
    [s, cmds] = ask.onTimer(s, dueOf(s, "k"));
    const secondTry = issued(cmds);
    expect(s.calls.k?.phase).toBe("running");
    const before = s;

    const [after, emitted] = ask.fail(s, firstTry);

    expect(after).toEqual(before);
    expect(emitted).toEqual([]);

    // The attempt that is out still settles the call.
    [s] = ask.succeed(s, ask.run.ok(secondTry, answered, 300));
    expect(s.calls.k).toEqual({ phase: "succeeded", result: answered });
  });

  it("a settle whose Cmd names no call is dropped, as one for a key never asked is", () => {
    const [s] = ask.attempt(ask.init(), "k", "a receipt", 0);
    const unnamed = ask.run({ key: "k", input: request });
    const stranger = ask.run({ key: "elsewhere", input: request });

    expect(ask.succeed(s, ask.run.ok(unnamed, answered, 1))).toEqual([s, []]);
    expect(ask.fail(s, ask.run.err(unnamed, transient, 1))).toEqual([s, []]);
    expect(ask.succeed(s, ask.run.ok(stranger, answered, 1))).toEqual([s, []]);
    expect(ask.fail(s, ask.run.err(stranger, transient, 1))).toEqual([s, []]);
  });

  it("a second copy of the first wait's timer does not re-issue the call early", () => {
    let [s, cmds] = ask.attempt(ask.init(), "k", "a receipt", 0);
    [s] = ask.fail(s, ask.run.err(issued(cmds), transient, 10));
    const firstWait = dueOf(s, "k");
    [s, cmds] = ask.onTimer(s, firstWait);
    [s] = ask.fail(s, ask.run.err(issued(cmds), transient, 20_000));
    const secondWait = dueOf(s, "k");
    expect(secondWait.atMs).toBeGreaterThan(firstWait.atMs);
    const before = s;

    const [after, emitted] = ask.onTimer(s, firstWait);

    expect(emitted).toEqual([]);
    expect(after).toEqual(before);

    const [, reissued] = ask.onTimer(s, secondWait);
    expect(reissued).toHaveLength(1);
  });

  it("a run of many keys, every settle delivered twice, still answers each key once with its own answer", () => {
    const keys = Array.from({ length: 12 }, (_, i) => `key-${i}`);
    const answerFor = (key: string): JevOk<Questions> => ({
      ...answered,
      model: `answer-of-${key}`,
    });
    let s = ask.init();
    let clock = 0;
    const at = () => ++clock;
    const out = new Map<string, JevAskCmd<Questions>>();
    for (const key of keys) {
      const [next, cmds] = ask.attempt(s, key, `memo of ${key}`, at());
      s = next;
      out.set(key, issued(cmds));
    }
    // Every other key is asked a second time while its first ask is out, and
    // answered by that first ask's copy too.
    const earlier = new Map(out);
    for (const key of keys.filter((_, i) => i % 2 === 0)) {
      const [next, cmds] = ask.attempt(s, key, `second memo of ${key}`, at());
      s = next;
      out.set(key, issued(cmds));
    }
    for (const [key, cmd] of earlier) {
      if (out.get(key) === cmd) continue;
      [s] = ask.succeed(s, ask.run.ok(cmd, answerFor("stale"), at()));
      expect(s.calls[key]?.phase).toBe("running");
    }
    // Every key's first live attempt fails once, twice over, then is answered
    // twice over.
    for (const key of keys) {
      const cmd = out.get(key);
      if (cmd === undefined) throw new Error(`no cmd for ${key}`);
      const failure = ask.run.err(cmd, transient, at());
      [s] = ask.fail(s, failure);
      [s] = ask.fail(s, failure);
      expect(s.calls[key]?.phase).toBe("waiting_retry");
    }
    for (const key of keys) {
      const due = dueOf(s, key);
      const [reissued, cmds] = ask.onTimer(s, due);
      s = reissued;
      const retried = issued(cmds);
      // The timer fires again, as a redelivered alarm does.
      [s] = ask.onTimer(s, due);
      const ok = ask.run.ok(retried, answerFor(key), at());
      [s] = ask.succeed(s, ok);
      [s] = ask.succeed(s, ok);
    }

    for (const key of keys) {
      expect(s.calls[key]).toEqual({
        phase: "succeeded",
        result: answerFor(key),
      });
    }
    expect(s.retry).toEqual({});
  });
});
