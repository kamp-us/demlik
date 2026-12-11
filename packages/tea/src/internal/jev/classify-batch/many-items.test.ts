/**
 * The realistic case for `createClassifyBatch`: 70 distinct items over seven
 * batches and three waves of a concurrency of three, two batches the model
 * refuses once, repeat questions of every kind (the same item again while it is
 * in flight, again once answered, again once its answer expired, and again after
 * its batch failed), an open window, and a restart in the middle.
 *
 * What it holds: the same answers, the same number of model calls, every item
 * asked exactly as often as it needs, and never more than `concurrency` calls
 * in flight. It reads the knob only through its verbs, so it does not care how
 * the knob keeps its State.
 */

import { describe, expect, it } from "vitest";
import { MsgType } from "../../../protocol";
import type { JevHttpReply } from "../ask";
import type { JevRequest } from "../protocol";
import {
  type ClassifyBatchCmd,
  type ClassifyBatchErrMsg,
  type ClassifyBatchOkMsg,
  type ClassifyBatchState,
  createClassifyBatch,
  type ItemQuestions,
} from "./index";

type Txn = { readonly merchant: string; readonly cents: number };
type Line = "groceries" | "dining";

const criteria = {
  groceries: "Supermarkets and grocers",
  dining: "Restaurants, cafés and bars",
} as const;

const CONCURRENCY = 3;
const MAX_ITEMS = 10;
const TTL_MS = 5_000;
const WINDOW_MS = 1_000;

function makeKnob() {
  return createClassifyBatch<Txn, Line>({
    keyOf: (t) => t.merchant,
    criteria,
    maxItems: MAX_ITEMS,
    maxMs: WINDOW_MS,
    concurrency: CONCURRENCY,
    ttlMs: TTL_MS,
    evictEveryMs: 2_000,
  });
}
type Knob = ReturnType<typeof makeKnob>;
type State = ClassifyBatchState<Txn, Line>;
type Cmd = ClassifyBatchCmd<Line>;

const keyOf = (n: number) => `m${String(n).padStart(2, "0")}`;
const range = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, i) => from + i);
const items = (ns: readonly number[]): readonly Txn[] =>
  ns.map((n) => ({ merchant: keyOf(n), cents: 100 + n }));

/** What the answer to a key should be: even groceries, odd dining. */
const choiceOf = (key: string): Line =>
  Number(key.slice(1)) % 2 === 0 ? "groceries" : "dining";

// ---------------------------------------------------------------------------
// The scripted Jev. A batch holding a poisoned key is refused (401) the first
// time it is asked; everything else is answered.
// ---------------------------------------------------------------------------

const POISONED = [keyOf(13), keyOf(41)];

/** Jev answering every question it is asked. */
function answered(keys: readonly string[]): JevHttpReply {
  return {
    status: 200,
    body: {
      model: "jev-1",
      answers: Object.fromEntries(
        keys.map((key) => {
          const choice = choiceOf(key);
          return [
            key,
            {
              type: "choice",
              choice,
              confidence: 0.9,
              probabilities: {
                groceries: choice === "groceries" ? 0.9 : 0.1,
                dining: choice === "dining" ? 0.9 : 0.1,
              },
            },
          ];
        }),
      ),
      usage: { input_tokens: 1, output_tokens: 1 },
    },
  };
}

function reply(
  request: JevRequest<ItemQuestions<Line>>,
  refused: Set<string>,
): JevHttpReply {
  const keys = Object.keys(request.questions);
  const poison = keys.find((k) => POISONED.includes(k) && !refused.has(k));
  if (poison !== undefined) {
    refused.add(poison);
    return { status: 401, body: {} };
  }
  return answered(keys);
}

// ---------------------------------------------------------------------------
// A host: the verbs wired the way the knob's docblock wires them, with the Cmds
// it has emitted and not yet seen settle held outside the State (what a durable
// engine's log holds).
// ---------------------------------------------------------------------------

interface Call {
  readonly keys: readonly string[];
  readonly at: number;
}

function host(options: { restartAfterSettles?: number } = {}) {
  let knob: Knob = makeKnob();
  let state: State = knob.init();
  let outstanding: Cmd[] = [];
  const settledCmds: Cmd[] = [];
  let now = 0;
  let settles = 0;
  let restarts = 0;
  let maxInFlight = 0;
  const calls: Call[] = [];
  const refused = new Set<string>();

  const take = (next: readonly [State, readonly Cmd[]]) => {
    state = next[0];
    outstanding.push(...next[1]);
    maxInFlight = Math.max(maxInFlight, outstanding.length);
    expect(outstanding.length).toBeLessThanOrEqual(CONCURRENCY);
  };

  /** A new process: a new knob, and only the saved State and the held Cmds kept. */
  const restart = () => {
    restarts += 1;
    knob = makeKnob();
    state = JSON.parse(JSON.stringify(state)) as State;
    outstanding = JSON.parse(JSON.stringify(outstanding)) as Cmd[];
  };

  /** Settle the oldest outstanding call through the real handler edge. */
  function settleOne() {
    const cmd = outstanding.shift();
    if (cmd === undefined) throw new Error("nothing in flight");
    settledCmds.push(cmd);
    calls.push({ keys: Object.keys(cmd.input.questions), at: now });
    const outcome = knob.decode(cmd.input, reply(cmd.input, refused));
    if (outcome._tag === "Ok") {
      const msg: ClassifyBatchOkMsg<Line> = {
        _tag: MsgType.ResilientOk,
        cmd,
        value: outcome.value,
        at: now,
      };
      take(knob.onBatchOk(state, msg));
    } else {
      const msg: ClassifyBatchErrMsg = {
        _tag: MsgType.ResilientErr,
        cmd,
        error: outcome.error,
        at: now,
      };
      take(knob.onBatchErr(state, msg));
    }
    settles += 1;
    if (settles === options.restartAfterSettles) restart();
  }

  return {
    calls,
    restart,
    get maxInFlight() {
      return maxInFlight;
    },
    get restarts() {
      return restarts;
    },
    at(t: number) {
      now = t;
    },
    /** What the knob says about `key` right now. */
    answerFor(key: string) {
      return knob.answerFor(state, key, now);
    },
    /** A batch ingestion: offer every item. */
    add(batch: readonly Txn[]) {
      for (const item of batch) take(knob.add(state, item, now));
    },
    /** Settle every call until nothing is in flight. */
    settleAll() {
      while (outstanding.length > 0) settleOne();
    },
    /** Fire the window timer the State asks for, if it asks for one. */
    fireWindow() {
      const model = { classify: state };
      const [entry] = knob.subEntries((m: typeof model) => m.classify);
      const timer = entry?.deps(model) as
        | { ms: number; msg: { id: string; atMs: number } }
        | null
        | undefined;
      if (timer === null || timer === undefined) return false;
      now += timer.ms;
      take(knob.onWindow(state, timer.msg));
      return true;
    },
    evict() {
      take(knob.onEvict(state, now));
    },
    /**
     * Every call that has settled answers again, as the handler of a re-fired
     * Cmd would: later, and this time with an answer, the calls Jev refused
     * included.
     */
    echo() {
      for (const cmd of settledCmds) {
        const outcome = knob.decode(
          cmd.input,
          answered(Object.keys(cmd.input.questions)),
        );
        if (outcome._tag !== "Ok") throw new Error("the echo is an answer");
        take(
          knob.onBatchOk(state, {
            _tag: MsgType.ResilientOk,
            cmd,
            value: outcome.value,
            at: now,
          }),
        );
      }
    },
  };
}

function askedPerKey(calls: readonly Call[]) {
  const counts: Record<string, number> = {};
  for (const call of calls) {
    for (const key of call.keys) counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

/** Run the whole story and hand back what is worth comparing. */
function story(options: {
  restartAfterSettles?: number;
  restartWithOpenWindow?: boolean;
  /** Every settled call answers again, twice: once early, once late. */
  echoes?: boolean;
}) {
  const h = host(options);

  // --- Phase A, t=0: 70 distinct items, then repeats of items still in flight.
  h.at(0);
  h.add(items(range(0, 70)));
  h.add(items(range(0, 10)));
  h.add(items([69]));
  h.settleAll();
  const afterA = {
    calls: h.calls.length,
    statuses: Object.fromEntries(
      range(0, 70).map((n) => [keyOf(n), h.answerFor(keyOf(n)).status]),
    ),
  };

  if (options.echoes) {
    h.at(100);
    h.echo();
  }

  // --- Phase B, t=200: everything again. Answered keys are not re-asked; the
  // twenty whose batch failed are asked once more, and now succeed.
  h.at(200);
  h.add(items(range(0, 70)));
  h.settleAll();
  const afterB = {
    calls: h.calls.length,
    answers: Object.fromEntries(
      range(0, 70).map((n) => [keyOf(n), h.answerFor(keyOf(n))]),
    ),
  };

  if (options.echoes) {
    h.at(4_000);
    h.echo();
  }

  // --- Phase C, t=6000: every answer has expired. Sweep, then ask fifteen.
  h.at(6_000);
  h.evict();
  const swept = range(0, 70).map((n) => h.answerFor(keyOf(n)).status);
  h.add(items(range(0, 15)));
  h.settleAll();
  // Ten went out as a full batch; five wait in the open window.
  const buffered = h.answerFor(keyOf(12));
  if (options.restartWithOpenWindow) h.restart();
  const fired = h.fireWindow();
  h.settleAll();
  const quiet = h.fireWindow();

  const end = Object.fromEntries(
    range(0, 70).map((n) => [keyOf(n), h.answerFor(keyOf(n))]),
  );
  return { h, afterA, afterB, swept, buffered, fired, quiet, end };
}

const FAILED_KEYS = [...range(10, 20), ...range(40, 50)].map(keyOf);

// ---------------------------------------------------------------------------

describe("createClassifyBatch — seventy items, two refused batches, repeats and a restart", () => {
  it("asks each key exactly as often as it needs, in three waves of at most three calls", () => {
    const run = story({});

    // Seven batches of ten, answered or refused; the repeats joined nothing.
    expect(run.afterA.calls).toBe(7);
    expect(
      Object.entries(run.afterA.statuses)
        .filter(([, status]) => status === "failed")
        .map(([key]) => key),
    ).toEqual(FAILED_KEYS);
    expect(
      Object.values(run.afterA.statuses).filter((s) => s === "answered"),
    ).toHaveLength(50);

    // The second pass asks only the twenty whose batch failed: two more calls.
    expect(run.afterB.calls).toBe(9);
    for (const n of range(0, 70)) {
      const key = keyOf(n);
      expect(run.afterB.answers[key]).toEqual({
        status: "answered",
        answer: {
          type: "choice",
          choice: choiceOf(key),
          confidence: 0.9,
          probabilities: {
            groceries: choiceOf(key) === "groceries" ? 0.9 : 0.1,
            dining: choiceOf(key) === "dining" ? 0.9 : 0.1,
          },
        },
      });
    }

    // Past the TTL nothing is answered; fifteen items ask again, in a full
    // batch of ten and the five a window timer flushed.
    expect(run.swept).toEqual(Array(70).fill("absent"));
    expect(run.buffered).toEqual({ status: "pending" });
    expect(run.fired).toBe(true);
    expect(run.quiet).toBe(false);
    expect(run.h.calls).toHaveLength(11);

    // Every key asked as often as it needed: once; twice when its batch was
    // refused or its answer expired; three times when both.
    const asked = askedPerKey(run.h.calls);
    for (const n of range(0, 70)) {
      const key = keyOf(n);
      const expected =
        1 + (FAILED_KEYS.includes(key) ? 1 : 0) + (n < 15 ? 1 : 0);
      expect(asked[key]).toBe(expected);
    }
    expect(Object.values(asked).reduce((a, b) => a + b, 0)).toBe(105);

    // Batch sizes and the instants they were asked at.
    expect(run.h.calls.map((c) => c.keys.length)).toEqual([
      10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 5,
    ]);
    expect(run.h.calls.map((c) => c.at)).toEqual([
      0, 0, 0, 0, 0, 0, 0, 200, 200, 6_000, 7_000,
    ]);

    // The cap was reached and never passed.
    expect(run.h.maxInFlight).toBe(CONCURRENCY);

    // After the sweep only the fifteen asked again are answered.
    expect(
      Object.entries(run.end)
        .filter(([, answer]) => answer.status === "answered")
        .map(([key]) => key),
    ).toEqual(range(0, 15).map(keyOf));
    expect(
      Object.entries(run.end)
        .filter(([, answer]) => answer.status === "absent")
        .map(([key]) => key),
    ).toEqual(range(15, 70).map(keyOf));
  });

  it("a restart with batches in flight and waiting changes nothing", () => {
    const straight = story({});
    const restarted = story({ restartAfterSettles: 2 });

    expect(restarted.h.restarts).toBe(1);
    expect(restarted.h.calls).toEqual(straight.h.calls);
    expect(restarted.afterA).toEqual(straight.afterA);
    expect(restarted.afterB).toEqual(straight.afterB);
    expect(restarted.end).toEqual(straight.end);
    expect(restarted.h.maxInFlight).toBe(CONCURRENCY);
  });

  it("a restart with an open window changes nothing", () => {
    const straight = story({});
    const restarted = story({ restartWithOpenWindow: true });

    expect(restarted.h.restarts).toBe(1);
    expect(restarted.h.calls).toEqual(straight.h.calls);
    expect(restarted.fired).toBe(true);
    expect(restarted.end).toEqual(straight.end);
  });

  it("a repeat or late answer of every settled call changes nothing", () => {
    const straight = story({});
    const echoed = story({ echoes: true });
    const restarted = story({ echoes: true, restartAfterSettles: 2 });

    for (const run of [echoed, restarted]) {
      // The two refused batches are still refused after their late answers,
      // so the second pass asks for them as before.
      expect(run.h.calls).toEqual(straight.h.calls);
      expect(run.afterA).toEqual(straight.afterA);
      expect(run.afterB).toEqual(straight.afterB);
      // The repeats did not keep any answer past its TTL.
      expect(run.swept).toEqual(Array(70).fill("absent"));
      expect(run.end).toEqual(straight.end);
      expect(run.h.maxInFlight).toBe(CONCURRENCY);
    }
  });

  it("a stale answer for a batch that is no longer in flight asks nothing and starts nothing", () => {
    const k = makeKnob();
    let s = k.init();
    const cmds: Cmd[] = [];
    for (const item of items(range(0, 10))) {
      const [next, emitted] = k.add(s, item, 0);
      s = next;
      cmds.push(...emitted);
    }
    const [cmd] = cmds;
    if (cmd === undefined) throw new Error("expected one batch");
    const outcome = k.decode(cmd.input, reply(cmd.input, new Set(POISONED)));
    if (outcome._tag !== "Ok") throw new Error("expected an answer");
    const ok: ClassifyBatchOkMsg<Line> = {
      _tag: MsgType.ResilientOk,
      cmd,
      value: outcome.value,
      at: 5,
    };
    const [settled, first] = k.onBatchOk(s, ok);
    const [again, second] = k.onBatchOk(settled, ok);

    expect(first).toEqual([]);
    expect(second).toEqual([]);
    for (const n of range(0, 10)) {
      expect(k.answerFor(again, keyOf(n), 5).status).toBe("answered");
    }
  });
});

// ===========================================================================
// The same knob while launches of the same keys overlap, and timers outlive
// their windows.
//
// A batch's id is its keys, so asking the keys of a refused batch again makes a
// batch with the same id; and a window's timer is armed when its first item
// arrives, so a window that fills still has a timer on its way. What a copy of
// an old settle or an old timer must not do is act on the launch or window that
// replaced it.
// ===========================================================================

type Timer = { readonly id: string; readonly atMs: number };

/** Which outstanding call settles next: the order replies come back in. */
type Order = "oldest" | "newest" | "alternating";

function overlapHost(options: { order?: Order } = {}): {
  readonly emitted: readonly Cmd[];
  readonly settled: readonly Cmd[];
  readonly state: State;
  readonly maxInFlight: number;
  /** Every step at which the State and the calls actually out disagreed. */
  readonly breaches: readonly string[];
  at(t: number): void;
  restart(): void;
  add(batch: readonly Txn[]): void;
  settleAll(): void;
  timer(): Timer | null;
  fire(timer: Timer): void;
  replacedLaunches(): readonly Cmd[];
  lateSuccessOf(cmd: Cmd): void;
  repeatRefusalOf(cmd: Cmd): void;
  statusOf(key: string): ReturnType<Knob["answerFor"]>;
} {
  let knob: Knob = makeKnob();
  let state: State = knob.init();
  let outstanding: Cmd[] = [];
  const emitted: Cmd[] = [];
  const settled: Cmd[] = [];
  const refused = new Set<string>();
  const breaches: string[] = [];
  let now = 0;
  let settles = 0;
  let maxInFlight = 0;
  const order = options.order ?? "alternating";

  const keysOf = (cmd: Cmd) => Object.keys(cmd.input.questions);

  /** Take a transition's State and Cmds, and hold the invariants every step keeps. */
  const take = (next: readonly [State, readonly Cmd[]]) => {
    state = next[0];
    emitted.push(...next[1]);
    outstanding.push(...next[1]);
    maxInFlight = Math.max(maxInFlight, outstanding.length);
    // No more calls out than the cap, and the State agrees with what is out.
    // Recorded, not thrown, so one breach does not hide the next.
    if (outstanding.length > CONCURRENCY) {
      breaches.push(
        `${outstanding.length} calls out at call ${emitted.length}, the cap is ${CONCURRENCY}`,
      );
    }
    if (state.running.length !== outstanding.length) {
      breaches.push(
        `the State has ${state.running.length} running at call ${emitted.length}, ${outstanding.length} are out`,
      );
    }
  };

  const ok = (cmd: Cmd): ClassifyBatchOkMsg<Line> => {
    const outcome = knob.decode(cmd.input, answered(keysOf(cmd)));
    if (outcome._tag !== "Ok") throw new Error("an answer decodes");
    return { _tag: MsgType.ResilientOk, cmd, value: outcome.value, at: now };
  };

  const refusal = (cmd: Cmd): ClassifyBatchErrMsg => {
    const outcome = knob.decode(cmd.input, { status: 401, body: {} });
    if (outcome._tag !== "Err") throw new Error("a 401 is a refusal");
    return { _tag: MsgType.ResilientErr, cmd, error: outcome.error, at: now };
  };

  function settleOne() {
    const index =
      order === "oldest"
        ? 0
        : order === "newest"
          ? outstanding.length - 1
          : settles % 2 === 0
            ? 0
            : outstanding.length - 1;
    const [cmd] = outstanding.splice(index, 1);
    if (cmd === undefined) throw new Error("nothing in flight");
    settled.push(cmd);
    settles += 1;
    const outcome = knob.decode(cmd.input, reply(cmd.input, refused));
    take(
      outcome._tag === "Ok"
        ? knob.onBatchOk(state, {
            _tag: MsgType.ResilientOk,
            cmd,
            value: outcome.value,
            at: now,
          })
        : knob.onBatchErr(state, {
            _tag: MsgType.ResilientErr,
            cmd,
            error: outcome.error,
            at: now,
          }),
    );
  }

  return {
    emitted,
    settled,
    get state() {
      return state;
    },
    get maxInFlight() {
      return maxInFlight;
    },
    breaches,
    at(t) {
      now = t;
    },
    /** A new process: a new knob, and only the saved State and the held Cmds kept. */
    restart() {
      knob = makeKnob();
      state = JSON.parse(JSON.stringify(state)) as State;
      outstanding = JSON.parse(JSON.stringify(outstanding)) as Cmd[];
    },
    add(batch) {
      for (const item of batch) take(knob.add(state, item, now));
    },
    settleAll() {
      while (outstanding.length > 0) settleOne();
    },
    /** The timer the State has armed for its open window, as its Sub declares it. */
    timer() {
      const model = { classify: state };
      const [entry] = knob.subEntries((m: typeof model) => m.classify);
      const deps = entry?.deps(model) as { msg: Timer } | null | undefined;
      return deps?.msg ?? null;
    },
    fire(timer) {
      take(knob.onWindow(state, timer));
    },
    /** Settled calls whose keys are asked again by a call that is out now. */
    replacedLaunches() {
      return settled.filter((cmd) =>
        outstanding.some(
          (out) => out !== cmd && keysOf(out).join() === keysOf(cmd).join(),
        ),
      );
    },
    /** A copy of the answer a handler's re-run produced for an old launch. */
    lateSuccessOf(cmd) {
      take(knob.onBatchOk(state, ok(cmd)));
    },
    /** A second copy of an old launch's refusal. */
    repeatRefusalOf(cmd) {
      take(knob.onBatchErr(state, refusal(cmd)));
    },
    statusOf(key) {
      return knob.answerFor(state, key, now);
    },
  };
}

/** 117 items over four phases: the first ask, relaunches, windows, and everything again. */
function overlapStory(options: { order?: Order; restart?: boolean } = {}) {
  const h = overlapHost(options);
  const all = items(range(0, 117));
  const failedFirst = items([...range(10, 20), ...range(40, 50)]);

  // --- Phase 1, t=0: 70 items in seven batches. Two are refused.
  h.at(0);
  h.add(items(range(0, 70)));
  h.settleAll();
  const afterFirst = Object.fromEntries(
    range(0, 70).map((n) => [keyOf(n), h.statusOf(keyOf(n)).status]),
  );

  // --- Phase 2, t=100: the twenty refused keys are asked again, beside thirty
  // new ones. Every old launch of those keys sends its reply again, late.
  h.at(100);
  h.add(failedFirst);
  h.add(items(range(70, 100)));
  const replaced = h.replacedLaunches();
  for (const cmd of replaced) {
    h.lateSuccessOf(cmd);
    h.repeatRefusalOf(cmd);
  }
  const stateAfterLate = JSON.stringify(h.state);
  if (options.restart) h.restart();
  for (const cmd of replaced) h.repeatRefusalOf(cmd);
  const unchangedByLate = JSON.stringify(h.state) === stateAfterLate;
  h.at(150);
  h.settleAll();
  // The relaunches have answered; the old launches reply once more.
  for (const cmd of replaced) {
    h.lateSuccessOf(cmd);
    h.repeatRefusalOf(cmd);
  }
  const afterSecond = h.emitted.length;

  // --- Phase 3, t=200: three windows. The first fills and ships on size; its
  // timer fires while the second is open. The second gets two more items and
  // its own timer, which a second copy of then reaches the third.
  h.at(200);
  h.add(items(range(100, 103)));
  const firstTimer = h.timer();
  h.add(items(range(103, 110)));
  h.add(items(range(110, 113)));
  const secondTimer = h.timer();
  const beforeStale = h.emitted.length;
  const stateBeforeStale = JSON.stringify(h.state);
  if (firstTimer !== null) h.fire(firstTimer);
  const staleChangedNothing =
    h.emitted.length === beforeStale &&
    JSON.stringify(h.state) === stateBeforeStale;
  h.add(items(range(113, 115)));
  h.at(1_200);
  if (secondTimer !== null) h.fire(secondTimer);
  h.add(items(range(115, 117)));
  const thirdTimer = h.timer();
  const beforeDuplicate = h.emitted.length;
  if (secondTimer !== null) h.fire(secondTimer);
  const duplicateChangedNothing = h.emitted.length === beforeDuplicate;
  if (thirdTimer !== null) h.fire(thirdTimer);
  h.settleAll();
  const timersSeen = {
    first: firstTimer !== null,
    second: secondTimer !== null,
    third: thirdTimer !== null,
    differ:
      new Set([firstTimer?.id, secondTimer?.id, thirdTimer?.id]).size === 3,
  };

  // --- Phase 4, t=1300: every item again, and every call that ever settled
  // answers once more. Nothing is asked; nothing changes.
  h.at(1_300);
  const callsBefore = h.emitted.length;
  h.add(all);
  const stateBeforeEcho = JSON.stringify(h.state);
  for (const cmd of h.settled) h.lateSuccessOf(cmd);
  const echoChangedNothing = JSON.stringify(h.state) === stateBeforeEcho;
  const reasked = h.emitted.length - callsBefore;

  const end = Object.fromEntries(
    range(0, 117).map((n) => [keyOf(n), h.statusOf(keyOf(n))]),
  );
  return {
    h,
    afterFirst,
    afterSecond,
    unchangedByLate,
    staleChangedNothing,
    duplicateChangedNothing,
    timersSeen,
    reasked,
    echoChangedNothing,
    end,
  };
}

const EXPECTED_ANSWER = (key: string) => ({
  status: "answered",
  answer: {
    type: "choice",
    choice: choiceOf(key),
    confidence: 0.9,
    probabilities: {
      groceries: choiceOf(key) === "groceries" ? 0.9 : 0.1,
      dining: choiceOf(key) === "dining" ? 0.9 : 0.1,
    },
  },
});

describe("createClassifyBatch — 117 items, relaunches that overlap their first launch, and timers that outlive their windows", () => {
  it("asks each key exactly as often as it needs, and every answer is the right one", () => {
    const run = overlapStory();

    // Seven batches of ten at first; two were refused.
    expect(
      Object.entries(run.afterFirst)
        .filter(([, status]) => status === "failed")
        .map(([key]) => key),
    ).toEqual(FAILED_KEYS);

    // The twenty refused keys and thirty new ones: five more calls, however
    // many old launches replied again while they were out.
    expect(run.afterSecond).toBe(12);

    // Three windows made three calls: the full one, the second's five, the third's two.
    expect(
      run.h.emitted.map((cmd) => Object.keys(cmd.input.questions).length),
    ).toEqual([10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 5, 2]);
    expect(run.h.emitted).toHaveLength(15);
    expect(run.reasked).toBe(0);

    // Every key was asked as often as it needed: once, twice if refused.
    const asked: Record<string, number> = {};
    for (const cmd of run.h.emitted) {
      for (const key of Object.keys(cmd.input.questions)) {
        asked[key] = (asked[key] ?? 0) + 1;
      }
    }
    for (const n of range(0, 117)) {
      expect(asked[keyOf(n)]).toBe(FAILED_KEYS.includes(keyOf(n)) ? 2 : 1);
    }

    // Nothing was lost: every key is answered, and with its own answer.
    for (const n of range(0, 117)) {
      expect(run.end[keyOf(n)]).toEqual(EXPECTED_ANSWER(keyOf(n)));
    }
    // The State always agreed with the calls actually out, and never more than
    // the cap were.
    expect(run.h.breaches).toEqual([]);
    expect(run.h.maxInFlight).toBe(CONCURRENCY);
  });

  it("a copy of an old launch's reply changes nothing, and neither does a timer of an old window", () => {
    const run = overlapStory();

    expect(run.h.breaches).toEqual([]);
    expect(run.unchangedByLate).toBe(true);
    expect(run.timersSeen).toEqual({
      first: true,
      second: true,
      third: true,
      differ: true,
    });
    expect(run.staleChangedNothing).toBe(true);
    expect(run.duplicateChangedNothing).toBe(true);
    expect(run.echoChangedNothing).toBe(true);
  });

  it("the order replies come back in changes no ask and no answer", () => {
    const straight = overlapStory({ order: "oldest" });
    for (const order of ["newest", "alternating"] as const) {
      const run = overlapStory({ order });
      expect(run.h.emitted.map((c) => Object.keys(c.input.questions))).toEqual(
        straight.h.emitted.map((c) => Object.keys(c.input.questions)),
      );
      expect(run.end).toEqual(straight.end);
    }
  });

  it("a restart with relaunches in flight changes nothing", () => {
    const straight = overlapStory();
    const restarted = overlapStory({ restart: true });

    expect(restarted.h.emitted).toHaveLength(15);
    expect(
      restarted.h.emitted.map((c) => Object.keys(c.input.questions)),
    ).toEqual(straight.h.emitted.map((c) => Object.keys(c.input.questions)));
    expect(restarted.end).toEqual(straight.end);
    expect(restarted.unchangedByLate).toBe(true);
  });
});
