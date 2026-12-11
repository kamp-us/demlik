import { readFileSync } from "node:fs";
import { join } from "node:path";
import fc from "fast-check";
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
  type ItemAnswer,
  type ItemQuestions,
} from "./index";

// ---------------------------------------------------------------------------
// Fixtures — an item whose key is its merchant, classified into two lines.
// ---------------------------------------------------------------------------

type Txn = { readonly merchant: string; readonly cents: number };
type Line = "groceries" | "dining";

const criteria = {
  groceries: "Supermarkets and grocers",
  dining: "Restaurants, cafés and bars",
} as const;

const knob = (over: Partial<Parameters<typeof make>[0]> = {}) => make(over);

function make(
  over: Partial<{
    maxItems: number;
    maxMs: number;
    concurrency: number;
    ttlMs: number;
    evictEveryMs: number;
  }> = {},
) {
  return createClassifyBatch<Txn, Line>({
    keyOf: (t) => t.merchant,
    criteria,
    maxItems: over.maxItems ?? 25,
    maxMs: over.maxMs ?? 2_000,
    concurrency: over.concurrency ?? 8,
    ttlMs: over.ttlMs ?? 60_000,
    ...(over.evictEveryMs === undefined
      ? {}
      : { evictEveryMs: over.evictEveryMs }),
  });
}

const txns = (n: number, prefix = "m"): readonly Txn[] =>
  Array.from({ length: n }, (_, i) => ({
    merchant: `${prefix}${i}`,
    cents: 100 + i,
  }));

/** An answer for `key`, as the wire would carry it. */
const answerOf = (choice: Line, confidence = 0.9): ItemAnswer<Line> => ({
  type: "choice",
  choice,
  probabilities: { groceries: 1 - confidence, dining: confidence },
  confidence,
});

/** The OK settle Msg a Cmd would produce, answering every question it asked. */
function okFor(
  cmd: ClassifyBatchCmd<Line>,
  at: number,
  choice: Line = "dining",
): ClassifyBatchOkMsg<Line> {
  const request = cmd.input as { questions: ItemQuestions<Line> };
  const answers: Record<string, ItemAnswer<Line>> = {};
  for (const key of Object.keys(request.questions)) {
    answers[key] = answerOf(choice);
  }
  return {
    _tag: MsgType.ResilientOk,
    cmd,
    value: {
      answers,
      model: "jev-latest",
      usage: { input_tokens: 1, output_tokens: 1 },
      source: "port",
    },
    at,
  };
}

/** The err settle Msg for a Cmd. */
const errFor = (
  cmd: ClassifyBatchCmd<Line>,
  at: number,
): ClassifyBatchErrMsg => ({
  _tag: MsgType.ResilientErr,
  cmd,
  error: {
    _tag: "port_rejected",
    jev: { _tag: "http_terminal", status: 401 },
  },
  at,
});

/**
 * The handler a host writes (ADR 0021): hand Jev's reply to `decode`, then mint
 * the settle Msg from the outcome the way the engine's edge does.
 */
async function handle(
  k: ReturnType<typeof make>,
  cmd: ClassifyBatchCmd<Line>,
  http: (request: JevRequest<ItemQuestions<Line>>) => Promise<JevHttpReply>,
  at: number,
): Promise<ClassifyBatchOkMsg<Line> | ClassifyBatchErrMsg> {
  const outcome = k.decode(cmd.input, await http(cmd.input));
  return outcome._tag === "Ok"
    ? { _tag: MsgType.ResilientOk, cmd, value: outcome.value, at }
    : { _tag: MsgType.ResilientErr, cmd, error: outcome.error, at };
}

/** Drive `add` over every item, gathering the Cmds each transition emitted. */
function addAll(
  k: ReturnType<typeof make>,
  state: ClassifyBatchState<Txn, Line>,
  items: readonly Txn[],
  at: number,
): readonly [ClassifyBatchState<Txn, Line>, readonly ClassifyBatchCmd<Line>[]] {
  let s = state;
  const cmds: ClassifyBatchCmd<Line>[] = [];
  for (const item of items) {
    const [next, emitted] = k.add(s, item, at);
    s = next;
    cmds.push(...emitted);
  }
  return [s, cmds];
}

/** The single element of a one-element array, or a failure naming the miss. */
function only<T>(xs: readonly T[]): T {
  const first = xs[0];
  if (first === undefined) throw new Error("expected a non-empty array");
  return first;
}

const questionsOf = (cmd: ClassifyBatchCmd<Line>): ItemQuestions<Line> =>
  (cmd.input as { questions: ItemQuestions<Line> }).questions;

const stateOf = (cmd: ClassifyBatchCmd<Line>): readonly Txn[] =>
  (cmd.input as { state: readonly Txn[] }).state;

/**
 * The Msg the window's `timer` Sub is armed to send while a window is open, as
 * the machine declares it, or `null` while no window is open. A host hands this
 * Msg to `onWindow` when the timer fires, so a test that wants a timer to fire
 * reads it off the State it was armed for.
 */
function windowTimerOf(
  k: ReturnType<typeof make>,
  state: ClassifyBatchState<Txn, Line>,
): { readonly id: string; readonly atMs: number } | null {
  const model = { classify: state };
  const [entry] = k.subEntries((m: typeof model) => m.classify);
  const deps = entry?.deps(model) as
    | { readonly msg: { readonly id: string; readonly atMs: number } }
    | null
    | undefined;
  return deps?.msg ?? null;
}

/** {@link windowTimerOf}, for a State a test knows has an open window. */
function armedTimer(
  k: ReturnType<typeof make>,
  state: ClassifyBatchState<Txn, Line>,
): { readonly id: string; readonly atMs: number } {
  const timer = windowTimerOf(k, state);
  if (timer === null) throw new Error("expected an open window with a timer");
  return timer;
}

// ---------------------------------------------------------------------------

describe("createClassifyBatch — time is a Msg", () => {
  const source = readFileSync(join(__dirname, "index.ts"), "utf8");

  it("holds no timer and no clock of its own", () => {
    const code = source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "");
    expect(code).not.toContain("setTimeout");
    expect(code).not.toContain("Date.now");
  });
});

describe("cold cache — the native batch form, one choice per item", () => {
  it("turns 60 items at maxItems 25 into exactly 3 ask Cmds", () => {
    const k = knob();
    const items = txns(60);
    const [afterAdds, addCmds] = addAll(k, k.init(), items, 1_000);
    const [, windowCmds] = k.onWindow(afterAdds, armedTimer(k, afterAdds));
    const cmds = [...addCmds, ...windowCmds];

    expect(cmds).toHaveLength(3);
    expect(cmds.map((c) => stateOf(c).length)).toEqual([25, 25, 10]);

    for (const cmd of cmds) {
      const batchItems = stateOf(cmd);
      const questions = questionsOf(cmd);
      // The item array IS the request `state` — no `{ transactions }` envelope.
      expect(batchItems.every((t) => typeof t.cents === "number")).toBe(true);
      expect(Object.keys(questions)).toEqual(batchItems.map((t) => t.merchant));
      for (const question of Object.values(questions)) {
        expect(question.type).toBe("choice");
        expect(question.criteria).toEqual(criteria);
      }
      // The instructions name the item's own key.
      expect(only(Object.values(questions)).instructions).toContain(
        only(batchItems).merchant,
      );
    }
  });

  it("gives the whole request state, not an envelope field", () => {
    const k = knob({ maxItems: 2 });
    const [, cmds] = addAll(k, k.init(), txns(2), 0);
    expect(cmds).toHaveLength(1);
    expect(stateOf(only(cmds))).toEqual(txns(2));
    expect(only(cmds).input).not.toHaveProperty("transactions");
  });
});

describe("answered — an answered key never enters a batch", () => {
  it("emits 0 Cmds on the second pass and answers every key", () => {
    const k = knob();
    const items = txns(60);
    const [afterAdds, addCmds] = addAll(k, k.init(), items, 1_000);
    const [afterWindow, windowCmds] = k.onWindow(
      afterAdds,
      armedTimer(k, afterAdds),
    );

    // Settle all three batches.
    let state = afterWindow;
    for (const cmd of [...addCmds, ...windowCmds]) {
      const [next] = k.onBatchOk(state, okFor(cmd, 3_000));
      state = next;
    }

    const [, secondPass] = addAll(k, state, items, 4_000);
    expect(secondPass).toEqual([]);

    for (const item of items) {
      expect(k.answerFor(state, item.merchant, 4_000)).toEqual({
        status: "answered",
        answer: answerOf("dining"),
      });
    }
  });

  it("re-batches a key once its TTL has run out", () => {
    const k = knob({ maxItems: 1, ttlMs: 10 });
    const [s1, cmds] = addAll(k, k.init(), txns(1), 0);
    const [s2] = k.onBatchOk(s1, okFor(only(cmds), 0));
    expect(k.answerFor(s2, "m0", 5).status).toBe("answered");
    expect(k.answerFor(s2, "m0", 10).status).toBe("absent");

    const [, again] = addAll(k, s2, txns(1), 10);
    expect(again).toHaveLength(1);
  });
});

describe("failure — marked in the slice, never written to the cache", () => {
  it("marks every key of a resilient_run_err batch failed and leaves the cache clean", () => {
    const k = knob({ maxItems: 3 });
    const items = txns(3);
    const [s1, cmds] = addAll(k, k.init(), items, 0);
    expect(cmds).toHaveLength(1);

    const [s2] = k.onBatchErr(s1, errFor(only(cmds), 500));

    for (const item of items) {
      expect(k.answerFor(s2, item.merchant, 500)).toEqual({
        status: "failed",
        error: { _tag: "http_terminal", status: 401 },
      });
    }
    expect(s2.answers).toEqual({});

    // The key is re-addable — a failure is not an answer, so nothing blocks it.
    const [, retried] = addAll(k, s2, items, 600);
    expect(retried).toHaveLength(1);
  });

  it("clears a standing failure mark when the key is later answered", () => {
    const k = knob({ maxItems: 1 });
    const [s1, first] = addAll(k, k.init(), txns(1), 0);
    const [s2] = k.onBatchErr(s1, errFor(only(first), 10));
    expect(k.answerFor(s2, "m0", 10).status).toBe("failed");

    const [s3, second] = addAll(k, s2, txns(1), 20);
    const [s4] = k.onBatchOk(s3, okFor(only(second), 30));
    expect(k.answerFor(s4, "m0", 30)).toEqual({
      status: "answered",
      answer: answerOf("dining"),
    });
  });

  it("reports a re-added key as pending, not as the previous attempt's failure", () => {
    const k = knob({ maxItems: 2 });
    const items = txns(2);
    const [s1, first] = addAll(k, k.init(), items, 0);
    const [s2] = k.onBatchErr(s1, errFor(only(first), 10));
    expect(k.answerFor(s2, "m0", 10).status).toBe("failed");

    // Re-add ONE key of the failed batch: it is in flight again from here.
    const [s3, second] = k.add(s2, items[0] as Txn, 20);
    expect(second).toEqual([]);
    expect(k.answerFor(s3, "m0", 20)).toEqual({ status: "pending" });
    // Its batch-mate was not re-added, so its failure still stands.
    expect(k.answerFor(s3, "m1", 20).status).toBe("failed");

    // It stays pending for the whole of the new call — through the flush …
    const [s4, flushed] = k.onWindow(s3, armedTimer(k, s3));
    expect(flushed).toHaveLength(1);
    expect(k.answerFor(s4, "m0", 30)).toEqual({ status: "pending" });

    // … and only the new batch settling moves it off pending.
    const [s5] = k.onBatchOk(s4, okFor(only(flushed), 40));
    expect(k.answerFor(s5, "m0", 40)).toEqual({
      status: "answered",
      answer: answerOf("dining"),
    });
  });
});

describe("in-flight keys", () => {
  it("reports a buffered key as pending and never double-batches it", () => {
    const k = knob({ maxItems: 10 });
    const [s1, cmds] = addAll(k, k.init(), txns(3), 0);
    expect(cmds).toEqual([]);
    expect(k.answerFor(s1, "m1", 0)).toEqual({ status: "pending" });

    const [s2, again] = addAll(k, s1, txns(3), 1);
    expect(again).toEqual([]);
    expect(s2.window.buffer).toHaveLength(3);
  });

  it("bounds batches in flight by `concurrency` and backfills on settle", () => {
    const k = knob({ maxItems: 1, concurrency: 1 });
    const [s1, cmds] = addAll(k, k.init(), txns(3), 0);
    // Three batches flushed, one launched.
    expect(cmds).toHaveLength(1);
    expect(s1.running).toHaveLength(1);
    expect(s1.pending).toHaveLength(2);

    const [s2, backfill] = k.onBatchOk(s1, okFor(only(cmds), 1));
    expect(backfill).toHaveLength(1);
    expect(s2.running).toHaveLength(1);
    expect(s2.pending).toHaveLength(1);
  });
});

describe("the limits read sensibly at the edge", () => {
  it("a `concurrency` below one reads as one, so a batch is never stuck waiting for no slot", () => {
    const k = knob({ maxItems: 1, concurrency: 0 });
    const [s1, cmds] = addAll(k, k.init(), txns(2), 0);
    expect(cmds).toHaveLength(1);
    expect(s1.running).toHaveLength(1);
    expect(s1.pending).toHaveLength(1);
  });

  it("a `maxItems` below one reads as one, so every item flushes on arrival", () => {
    const k = knob({ maxItems: 0 });
    const [, cmds] = addAll(k, k.init(), txns(3), 0);
    expect(cmds).toHaveLength(3);
  });

  it("a window timer for a window that already flushed ships nothing", () => {
    const k = knob({ maxItems: 2 });
    const [opened] = k.add(k.init(), txns(2)[0] as Txn, 0);
    const timer = armedTimer(k, opened);
    // The second item fills the window, which flushes on size.
    const [s1] = k.add(opened, txns(2)[1] as Txn, 0);
    expect(s1.window.buffer).toEqual([]);
    expect(k.onWindow(s1, timer)).toEqual([s1, []]);
  });
});

describe("eviction is a Msg", () => {
  it("drops expired entries on `onEvict` and declares no Sub without a period", () => {
    const k = knob({ maxItems: 1, ttlMs: 10 });
    const [s1, cmds] = addAll(k, k.init(), txns(1), 0);
    const [s2] = k.onBatchOk(s1, okFor(only(cmds), 0));
    expect(Object.keys(s2.answers)).toEqual(["m0"]);

    const [s3] = k.onEvict(s2, 10);
    expect(s3.answers).toEqual({});
    // Window closed, no eviction period configured → no Subs at all.
    expect(k.subs(s3)).toEqual([]);
  });

  it("declares the window timer while a window is open", () => {
    const k = knob({ maxItems: 10, maxMs: 500 });
    const [s1] = addAll(k, k.init(), txns(1), 1_000);
    expect(k.subs(s1)).toEqual([
      { id: "jev-classify-batch:window:1", _tag: "deadline", atMs: 1_500 },
    ]);
  });

  it("mounts the window's built-in timer, plus the eviction tick when a period is set", () => {
    const k = knob({ maxItems: 10, maxMs: 500, evictEveryMs: 60_000 });
    const [s1] = addAll(k, k.init(), txns(1), 1_000);
    const model = { classify: s1 };
    const entries = k.subEntries((m: typeof model) => m.classify);
    expect(entries.map((e) => [e._tag, e.deps(model)])).toEqual([
      [
        "timer",
        {
          ms: 500,
          deadlineAtMs: 1_500,
          msg: {
            _tag: "deadline_exceeded",
            id: "jev-classify-batch:window:1",
            atMs: 1_500,
          },
        },
      ],
      ["cache", { name: "jev-classify-batch", intervalMs: 60_000 }],
    ]);
    expect(knob().subEntries((m: typeof model) => m.classify)).toHaveLength(1);
  });
});

// A property suite over random item lists: well inside the 5s default alone, and past it when the
// whole workspace shares the CPU, so it takes its budget on its `describe` (#575).
describe(
  "property — every key in exactly one batch",
  { timeout: 60_000 },
  () => {
    it("holds over random item lists and maxItems in 1..50", () => {
      fc.assert(
        fc.property(
          fc.array(fc.string({ minLength: 1, maxLength: 6 }), {
            maxLength: 80,
          }),
          fc.integer({ min: 1, max: 50 }),
          (merchants, maxItems) => {
            const items: readonly Txn[] = merchants.map((m, i) => ({
              merchant: m,
              cents: i,
            }));
            const k = make({ maxItems, concurrency: items.length + 1 });
            const [afterAdds, addCmds] = addAll(k, k.init(), items, 0);
            // A window is open when the last batch is short of `maxItems`.
            const timer = windowTimerOf(k, afterAdds);
            const windowCmds =
              timer === null ? [] : k.onWindow(afterAdds, timer)[1];
            const cmds = [...addCmds, ...windowCmds];

            const unique = new Set(merchants);
            expect(cmds).toHaveLength(Math.ceil(unique.size / maxItems));

            const seen: string[] = [];
            for (const cmd of cmds) seen.push(...Object.keys(questionsOf(cmd)));
            expect(seen).toHaveLength(unique.size);
            expect(new Set(seen)).toEqual(unique);
          },
        ),
      );
    });
  },
);

describe("the effect boundary is `../ask`'s", () => {
  it("parses a batch response into the per-key answers", async () => {
    const http = async (
      request: JevRequest<ItemQuestions<Line>>,
    ): Promise<JevHttpReply> => ({
      status: 200,
      body: {
        model: "jev-1",
        answers: Object.fromEntries(
          Object.keys(request.questions).map((key) => [
            key,
            answerOf("groceries"),
          ]),
        ),
        usage: { input_tokens: 2, output_tokens: 1 },
      },
    });

    const k = make({ maxItems: 2 });
    const [s1, cmds] = addAll(k, k.init(), txns(2), 0);
    const settle = await handle(k, only(cmds), http, 0);

    expect(settle._tag).toBe(MsgType.ResilientOk);
    const [s2] = k.onBatchOk(s1, settle as ClassifyBatchOkMsg<Line>);
    expect(k.answerFor(s2, "m0", 0)).toEqual({
      status: "answered",
      answer: answerOf("groceries"),
    });
  });

  it("settles a 401 as the typed terminal error", async () => {
    const http = async (): Promise<JevHttpReply> => ({
      status: 401,
      body: {},
    });
    const k = make({ maxItems: 1 });
    const [s1, cmds] = addAll(k, k.init(), txns(1), 0);
    const settle = await handle(k, only(cmds), http, 0);

    expect(settle._tag).toBe(MsgType.ResilientErr);
    const [s2] = k.onBatchErr(s1, settle as ClassifyBatchErrMsg);
    expect(k.answerFor(s2, "m0", 0)).toEqual({
      status: "failed",
      error: { _tag: "http_terminal", status: 401 },
    });
  });
});

describe("the saved slice is small", () => {
  it("keeps the window, the batches in flight, the answers and the failures, and nothing per settled batch", () => {
    const k = knob({ maxItems: 3, concurrency: 2 });
    const [s1, cmds] = addAll(k, k.init(), txns(9), 0);
    let s = s1;
    const queue = [...cmds];
    let at = 10;
    while (queue.length > 0) {
      const [next, more] = k.onBatchOk(s, okFor(only(queue.splice(0, 1)), at));
      s = next;
      queue.push(...more);
      at += 10;
    }

    expect(Object.keys(s).sort()).toEqual([
      "answers",
      "failed",
      "launches",
      "pending",
      "running",
      "window",
    ]);
    // The two counters are all it keeps of the batches that settled: how many
    // were launched, and the number of the last window.
    expect(s.launches).toBe(3);
    expect(s.pending).toEqual([]);
    expect(s.running).toEqual([]);
    expect(Object.keys(s.answers)).toHaveLength(9);
    expect(s.window).toEqual({ buffer: [], openedAt: null, number: 3 });
  });

  it("a settle for a batch that is not in flight changes no batch and starts none", () => {
    const k = knob({ maxItems: 2, concurrency: 1 });
    const [s1, cmds] = addAll(k, k.init(), txns(4), 0);
    expect(cmds).toHaveLength(1);
    const ok = okFor(only(cmds), 10);

    const [s2, backfill] = k.onBatchOk(s1, ok);
    expect(backfill).toHaveLength(1);
    const [s3, again] = k.onBatchOk(s2, ok);
    expect(again).toEqual([]);
    expect(s3.running).toEqual(s2.running);
    expect(s3.pending).toEqual(s2.pending);
  });
});

describe("a settle for a batch that is no longer running changes nothing", () => {
  // A batch is running while its id is in `running`: from the flush that
  // launched it to the first settle that answers it. After that its Cmd has
  // been answered, and anything else that arrives for it is a copy or late.

  it("a repeat of an answer does not keep the answers longer", () => {
    const k = knob({ maxItems: 2, ttlMs: 10 });
    const [s1, cmds] = addAll(k, k.init(), txns(2), 0);
    const [s2] = k.onBatchOk(s1, okFor(only(cmds), 0));

    // The Cmd's handler ran twice, and the second run answered later.
    const [s3, more] = k.onBatchOk(s2, okFor(only(cmds), 8));

    expect(more).toEqual([]);
    expect(s3).toEqual(s2);
    expect(k.answerFor(s3, "m0", 12).status).toBe("absent");
  });

  it("an answer that comes after the refusal leaves the refusal standing", () => {
    const k = knob({ maxItems: 2 });
    const [s1, cmds] = addAll(k, k.init(), txns(2), 0);
    const [s2] = k.onBatchErr(s1, errFor(only(cmds), 10));

    const [s3, more] = k.onBatchOk(s2, okFor(only(cmds), 20));

    expect(more).toEqual([]);
    expect(s3).toEqual(s2);
    expect(s3.answers).toEqual({});
    expect(k.answerFor(s3, "m0", 20).status).toBe("failed");
  });

  it("an old batch's answer does not answer a key that a newer batch is still asking", () => {
    const k = knob({ maxItems: 2 });
    const items = txns(2);
    const [s1, first] = addAll(k, k.init(), items, 0);
    const [s2] = k.onBatchErr(s1, errFor(only(first), 10));
    // The host asks again for one of the two keys; its batch is `["m0"]`.
    const [s3] = k.add(s2, items[0] as Txn, 20);
    const [s4, second] = k.onWindow(s3, armedTimer(k, s3));
    expect(s4.running.map((b) => b.id)).toEqual(["m0"]);

    const [s5, more] = k.onBatchOk(s4, okFor(only(first), 40));

    expect(more).toEqual([]);
    expect(s5).toEqual(s4);
    expect(k.answerFor(s5, "m0", 40)).toEqual({ status: "pending" });
    expect(k.answerFor(s5, "m1", 40).status).toBe("failed");
    // The newer batch's own answer still lands.
    const [s6] = k.onBatchOk(s5, okFor(only(second), 50));
    expect(k.answerFor(s6, "m0", 50).status).toBe("answered");
    expect(k.answerFor(s6, "m1", 50).status).toBe("failed");
  });

  it("a repeated refusal, and a refusal after the answer, change nothing either", () => {
    const k = knob({ maxItems: 2 });
    const [s1, cmds] = addAll(k, k.init(), txns(4), 0);
    const [answered] = k.onBatchOk(s1, okFor(only(cmds), 10));
    expect(k.onBatchErr(answered, errFor(only(cmds), 20))).toEqual([
      answered,
      [],
    ]);

    const [s2, second] = addAll(k, k.init(), txns(2), 0);
    const [refused] = k.onBatchErr(s2, errFor(only(second), 10));
    expect(k.onBatchErr(refused, errFor(only(second), 20))).toEqual([
      refused,
      [],
    ]);
  });
});

describe("a launch is told from the relaunch of its keys", () => {
  // A refused batch's keys are re-addable, and asking them again makes a batch
  // with the same keys. What tells the two launches apart is the Cmd each was
  // launched with, so a settle for the first can never be taken for the second.

  /** m0 and m1 asked and refused, then asked again: the first and second launch. */
  function refusedAndRelaunched(
    over: Partial<Parameters<typeof make>[0]> = {},
  ) {
    const k = knob({ maxItems: 2, ...over });
    const items = txns(2);
    const [s1, firstCmds] = addAll(k, k.init(), items, 0);
    const first = only(firstCmds);
    const [s2] = k.onBatchErr(s1, errFor(first, 10));
    const [s3, secondCmds] = addAll(k, s2, items, 20);
    const second = only(secondCmds);
    return { k, items, first, second, s3 };
  }

  it("takes the relaunch's own success after the first launch's late one, and asks nothing again", () => {
    const { k, items, first, second, s3 } = refusedAndRelaunched();

    // The first launch's handler ran again and answered, late.
    const [s4, late] = k.onBatchOk(s3, okFor(first, 30, "dining"));
    expect(late).toEqual([]);
    expect(s4).toEqual(s3);
    expect(k.answerFor(s4, "m0", 30)).toEqual({ status: "pending" });

    // The relaunch's own answer is not a repeat: it lands, and it is the one kept.
    const [s5, own] = k.onBatchOk(s4, okFor(second, 40, "groceries"));
    expect(own).toEqual([]);
    expect(s5.running).toEqual([]);
    for (const key of ["m0", "m1"]) {
      expect(k.answerFor(s5, key, 40)).toEqual({
        status: "answered",
        answer: answerOf("groceries"),
      });
    }
    // Nothing is left to ask: the keys are answered and none is in flight.
    expect(addAll(k, s5, items, 50)[1]).toEqual([]);
  });

  it("takes the relaunch's success, and drops the first launch's late one after it", () => {
    const { k, first, second, s3 } = refusedAndRelaunched({ ttlMs: 100 });

    const [s4] = k.onBatchOk(s3, okFor(second, 40, "groceries"));
    const [s5, late] = k.onBatchOk(s4, okFor(first, 90, "dining"));

    expect(late).toEqual([]);
    expect(s5).toEqual(s4);
    // The late copy neither replaced the answer nor kept it past its own TTL.
    expect(k.answerFor(s5, "m0", 139)).toEqual({
      status: "answered",
      answer: answerOf("groceries"),
    });
    expect(k.answerFor(s5, "m0", 140).status).toBe("absent");
  });

  it("leaves the relaunch running when a second copy of the first launch's refusal comes", () => {
    // `concurrency: 1` with a batch waiting: a refusal taken for the relaunch's
    // would free its slot and launch the waiting batch beside a call still out.
    const {
      k,
      first,
      second,
      s3: relaunched,
    } = refusedAndRelaunched({
      concurrency: 1,
    });
    const [s3, waiting] = addAll(k, relaunched, txns(2, "w"), 25);
    expect(waiting).toEqual([]);
    expect(s3.pending).toHaveLength(1);

    const [s4, more] = k.onBatchErr(s3, errFor(first, 28));
    expect(more).toEqual([]);
    expect(s4).toEqual(s3);
    expect(k.answerFor(s4, "m0", 28)).toEqual({ status: "pending" });

    // The relaunch's own success is still taken, and it answers rather than fails.
    const [s5, next] = k.onBatchOk(s4, okFor(second, 30, "groceries"));
    expect(k.answerFor(s5, "m0", 30)).toEqual({
      status: "answered",
      answer: answerOf("groceries"),
    });
    expect(next).toHaveLength(1);
  });

  it("holds across a restart: the launches are told apart after a JSON round-trip", () => {
    const { k, first, second, s3 } = refusedAndRelaunched();
    const restarted: ClassifyBatchState<Txn, Line> = JSON.parse(
      JSON.stringify(s3),
    );

    const [s4] = k.onBatchOk(restarted, okFor(first, 30, "dining"));
    expect(s4).toEqual(restarted);
    const [s5] = k.onBatchOk(s4, okFor(second, 40, "groceries"));
    expect(k.answerFor(s5, "m1", 40)).toEqual({
      status: "answered",
      answer: answerOf("groceries"),
    });
  });

  it("gives every launch its own Cmd, however often the same keys are asked", () => {
    const k = knob({ maxItems: 2 });
    const items = txns(2);
    let state = k.init();
    const cmds: ClassifyBatchCmd<Line>[] = [];
    for (let round = 0; round < 4; round += 1) {
      const [added, emitted] = addAll(k, state, items, round * 10);
      cmds.push(only(emitted));
      [state] = k.onBatchErr(added, errFor(only(emitted), round * 10 + 5));
    }
    expect(new Set(cmds.map((cmd) => JSON.stringify(cmd))).size).toBe(4);
  });

  it("does not take a settle for a launch as one for a batch whose own key looks like a launch's", () => {
    // Launch 1 asks `eleven`, so its Cmd is keyed `1:eleven`. A later batch asks
    // for an item whose key is `1:eleven`.
    const k = knob({ maxItems: 1 });
    const [s1, firstCmds] = k.add(
      k.init(),
      { merchant: "eleven", cents: 1 },
      0,
    );
    const first = only(firstCmds);
    const [s2] = k.onBatchErr(s1, errFor(first, 10));
    const [s3] = k.add(s2, { merchant: "1:eleven", cents: 2 }, 20);
    expect(s3.running.map((batch) => batch.id)).toEqual(["1:eleven"]);

    // The first launch's late copy is not the running batch's settle.
    expect(k.onBatchOk(s3, okFor(first, 30))).toEqual([s3, []]);
    expect(k.onBatchErr(s3, errFor(first, 30))).toEqual([s3, []]);
  });
});

describe("a window timer names its window", () => {
  // A window's timer is armed when its first item arrives. A window that fills
  // flushes on size and its timer is still on its way, so a timer reaching
  // `onWindow` has to say which window it belongs to.

  const at = (t: number) => t;

  it("a timer left over from a window that flushed on size flushes nothing from the next one", () => {
    const k = knob({ maxItems: 4, maxMs: 1_000 });
    const items = txns(7);

    const [w1] = k.add(k.init(), items[0] as Txn, at(0));
    const stale = armedTimer(k, w1);
    // Three more fill the window, which ships on size and launches one batch.
    const [flushed, onSize] = addAll(k, w1, items.slice(1, 4), at(100));
    expect(onSize).toHaveLength(1);
    // The next window opens later, with two items.
    const [w2] = addAll(k, flushed, items.slice(4, 6), at(200));
    const own = armedTimer(k, w2);
    expect(own).not.toEqual(stale);

    // The first window's timer fires: nothing is flushed.
    expect(k.onWindow(w2, stale)).toEqual([w2, []]);

    // A third item joins the open window, and its own timer ships all three.
    const [w2c, joined] = addAll(k, w2, items.slice(6), at(300));
    expect(joined).toEqual([]);
    expect(armedTimer(k, w2c)).toEqual(own);
    const [, cmds] = k.onWindow(w2c, own);
    expect(cmds.map((cmd) => stateOf(cmd).map((t) => t.merchant))).toEqual([
      ["m4", "m5", "m6"],
    ]);
  });

  it("tells windows opened at the same instant apart", () => {
    const k = knob({ maxItems: 2, maxMs: 1_000 });
    const items = txns(3);

    const [w1] = k.add(k.init(), items[0] as Txn, at(0));
    const stale = armedTimer(k, w1);
    const [flushed] = k.add(w1, items[1] as Txn, at(0));
    const [w2] = k.add(flushed, items[2] as Txn, at(0));

    // Same `at`, so the same deadline instant — and still not the same window.
    expect(armedTimer(k, w2)).not.toEqual(stale);
    expect(k.onWindow(w2, stale)).toEqual([w2, []]);
  });

  it("a second copy of a timer that already flushed its window flushes nothing from the next one", () => {
    const k = knob({ maxItems: 5, maxMs: 1_000 });
    const items = txns(4);

    const [w1] = addAll(k, k.init(), items.slice(0, 2), at(0));
    const first = armedTimer(k, w1);
    const [afterFirst, cmds] = k.onWindow(w1, first);
    expect(cmds).toHaveLength(1);

    const [w2] = addAll(k, afterFirst, items.slice(2), at(2_000));
    expect(k.onWindow(w2, first)).toEqual([w2, []]);
    expect(w2.window.buffer).toHaveLength(2);
  });

  it("numbers a window that opens and flushes on its one item", () => {
    // maxItems 1: every item is its own window, opened and flushed at once. No
    // timer is ever armed for it, and the numbers still count the windows.
    const k = knob({ maxItems: 1, maxMs: 1_000 });
    const [s1] = k.add(k.init(), txns(2)[0] as Txn, at(0));
    const [s2] = k.add(s1, txns(2)[1] as Txn, at(0));
    expect(windowTimerOf(k, s1)).toBeNull();
    expect(windowTimerOf(k, s2)).toBeNull();
    expect(s2.window.number).toBe(2);
  });
});

describe("the slice is plain data", () => {
  it("survives a JSON round-trip with every verb still working", () => {
    const k = knob({ maxItems: 4 });
    const [s1, cmds] = addAll(k, k.init(), txns(4), 0);
    const [s2] = k.onBatchOk(s1, okFor(only(cmds), 10));

    const rehydrated: ClassifyBatchState<Txn, Line> = JSON.parse(
      JSON.stringify(s2),
    );
    expect(rehydrated).toEqual(s2);
    expect(k.answerFor(rehydrated, "m0", 10).status).toBe("answered");

    expect(Object.keys(rehydrated.answers)).toEqual(
      txns(4).map((t) => t.merchant),
    );
  });
});

// ---------------------------------------------------------------------------
// A fallback answers the questions it is given, and nothing makes it answer all
// of them: its answers are `Record<string, ...>`, keyed by the caller's own item
// keys, so a map that stops short type-checks. A key it left out is not answered
// and is not in flight, and it has to say so rather than read as never seen.
// ---------------------------------------------------------------------------

describe("batch fallback answer keys", () => {
  /** A classifier whose fallback answers the keys `answers` names, and no more. */
  function withFallback(
    answers: (keys: readonly string[]) => readonly string[],
  ) {
    return createClassifyBatch<Txn, Line>({
      keyOf: (t) => t.merchant,
      criteria,
      maxItems: 6,
      maxMs: 2_000,
      concurrency: 2,
      ttlMs: 60_000,
      fallback: (request) =>
        Object.fromEntries(
          answers(Object.keys(request.questions)).map((key) => [
            key,
            answerOf("groceries"),
          ]),
        ),
    });
  }

  /** The OK settle Msg of the fallback's reply to `cmd`, as a keyless handler returns it. */
  function offlineOk(
    k: ReturnType<typeof withFallback>,
    cmd: ClassifyBatchCmd<Line>,
    at: number,
  ): ClassifyBatchOkMsg<Line> {
    const outcome = k.offline(cmd.input);
    if (outcome._tag !== "Ok") throw new Error("the fallback refused");
    return { _tag: MsgType.ResilientOk, cmd, value: outcome.value, at };
  }

  it("keeps a live batch pending when another settle carries its key", () => {
    const k = withFallback((keys) => [...keys, "m6", "unrequested"]);
    const [state, cmds] = addAll(k, k.init(), txns(18), 0);
    expect(cmds).toHaveLength(2);
    const first = only(cmds.slice(0, 1));
    const second = only(cmds.slice(1));
    const reply = okFor(first, 10);
    const polluted = {
      ...reply,
      value: {
        ...reply.value,
        answers: {
          ...reply.value.answers,
          m6: answerOf("groceries"),
          m12: answerOf("groceries"),
          unrequested: answerOf("groceries"),
        },
        source: "fallback" as const,
      },
    };

    const [settled, backfill] = k.onBatchOk(state, polluted);

    expect(k.answerFor(settled, "m6", 10)).toEqual({ status: "pending" });
    expect(Object.keys(settled.answers)).toEqual(
      Object.keys(first.input.questions),
    );
    expect(k.answerFor(settled, "unrequested", 10)).toEqual({
      status: "absent",
    });
    expect(k.onBatchOk(settled, polluted)).toEqual([settled, []]);
    expect(backfill).toHaveLength(1);

    const [resumed, resumedCmds] = k.boot(structuredClone(settled));
    expect(resumedCmds).toContainEqual(second);
    const [failed] = k.onBatchErr(resumed, errFor(second, 20));
    expect(k.answerFor(failed, "m6", 20)).toEqual({
      status: "failed",
      error: { _tag: "http_terminal", status: 401 },
    });
  });

  it("reports unrequested keys through the fallback error outcome", () => {
    const k = withFallback((keys) => [...keys, "m6", "unrequested"]);
    const [state, cmds] = addAll(k, k.init(), txns(12), 0);
    const first = only(cmds.slice(0, 1));
    const outcome = k.offline(first.input);

    expect(outcome).toEqual({
      _tag: "Err",
      error: {
        _tag: "port_rejected",
        jev: {
          _tag: "malformed_body",
          reason:
            'Fallback returned answers for unrequested keys: ["m6","unrequested"]',
        },
      },
    });
    if (outcome._tag !== "Err") throw new Error("the fallback was accepted");
    const [settled] = k.onBatchErr(state, {
      ...errFor(first, 10),
      error: outcome.error,
    });
    expect(k.answerFor(settled, "m0", 10)).toEqual({
      status: "failed",
      error: outcome.error.jev,
    });
    expect(k.answerFor(settled, "m6", 10)).toEqual({ status: "pending" });
    expect(settled.answers).toEqual({});
  });

  it("marks each key it left out failed, names it, and keeps the keys it answered", () => {
    const k = withFallback((keys) => keys.slice(0, 4));
    const items = txns(6);
    const [s1, cmds] = addAll(k, k.init(), items, 0);
    const cmd = only(cmds);

    const [s2, next] = k.onBatchOk(s1, offlineOk(k, cmd, 10));

    expect(next).toEqual([]);
    for (const item of items.slice(0, 4)) {
      expect(k.answerFor(s2, item.merchant, 10)).toEqual({
        status: "answered",
        answer: answerOf("groceries"),
      });
    }
    for (const item of items.slice(4)) {
      expect(k.answerFor(s2, item.merchant, 10)).toEqual({
        status: "failed",
        error: { _tag: "missing_answer", id: item.merchant },
      });
    }
    // Nothing was cached for a key that has no answer, and the slot is free.
    expect(Object.keys(s2.answers)).toEqual(
      items.slice(0, 4).map((t) => t.merchant),
    );
    expect(s2.running).toEqual([]);
  });

  it("lets a key that was left out be asked again", () => {
    const k = withFallback((keys) => keys.slice(0, 5));
    const items = txns(6);
    const [s1, cmds] = addAll(k, k.init(), items, 0);
    const [s2] = k.onBatchOk(s1, offlineOk(k, only(cmds), 10));
    const left = items[5] as Txn;
    expect(k.answerFor(s2, left.merchant, 10).status).toBe("failed");

    const [s3] = k.add(s2, left, 20);

    expect(k.answerFor(s3, left.merchant, 20)).toEqual({ status: "pending" });
  });

  it("fails only the keys the fallback skipped across a run of several batches", () => {
    // Twenty items in windows of six, two slots: four batches over three
    // settles. The fallback answers every key but the ones ending in 3.
    const k = withFallback((keys) => keys.filter((key) => !key.endsWith("3")));
    const items = txns(20);
    const [s1, cmds] = addAll(k, k.init(), items, 0);
    const [s2, tail] = k.onWindow(s1, armedTimer(k, s1));
    let state = s2;
    const queue = [...cmds, ...tail];
    let at = 10;
    while (queue.length > 0) {
      const cmd = queue.shift();
      if (cmd === undefined) break;
      at += 1;
      const [after, launched] = k.onBatchOk(state, offlineOk(k, cmd, at));
      state = after;
      queue.push(...launched);
    }

    const left = items.filter((t) => t.merchant.endsWith("3"));
    expect(left.map((t) => t.merchant)).toEqual(["m3", "m13"]);
    for (const item of items) {
      const status = k.answerFor(state, item.merchant, at).status;
      expect(status).toBe(left.includes(item) ? "failed" : "answered");
    }
    expect(state.running).toEqual([]);
    expect(state.pending).toEqual([]);
  });
});

it("accepts a numbered window timer only in its own namespace", () => {
  const k = knob({ maxItems: 3 });
  const [left] = k.add(k.init(), only(txns(1, "left")), 0);
  const [right] = k.add(k.init(), only(txns(1, "right")), 50);
  const timer = only(k.subs(left, "left"));
  const fired = { id: timer.id };
  expect(k.onWindow(right, fired)).toEqual([right, []]);
  expect(k.onWindow(right, fired, "right")).toEqual([right, []]);
  expect(k.onWindow(left, fired, "left")[1]).toHaveLength(1);
});

it("classifies prototype-named keys through restore, failure, and retry", () => {
  const keys = ["constructor", "toString", "__proto__"];
  const items = keys.map((merchant) => ({ merchant, cents: 1 }));
  const k = knob({ maxItems: items.length });
  const initial = structuredClone(k.init());
  for (const key of keys) {
    expect(k.answerFor(initial, key, 0)).toEqual({ status: "absent" });
  }
  const [running, first] = addAll(k, initial, items, 0);
  expect(Object.keys(only(first).input.questions)).toEqual(keys);
  const [failed] = k.onBatchErr(running, errFor(only(first), 1));
  for (const key of keys) {
    expect(k.answerFor(failed, key, 1).status).toBe("failed");
  }
  const [retrying, second] = addAll(k, failed, items, 2);
  const cmd = only(second);
  const outcome = k.decode(cmd.input, {
    status: 200,
    body: {
      answers: Object.fromEntries(keys.map((key) => [key, answerOf("dining")])),
      model: "jev-latest",
      usage: { input_tokens: 1, output_tokens: 1 },
    },
  });
  expect(outcome._tag).toBe("Ok");
  if (outcome._tag !== "Ok") throw new Error("expected a decoded answer");
  const [settled] = k.onBatchOk(retrying, {
    _tag: MsgType.ResilientOk,
    cmd,
    value: outcome.value,
    at: 3,
  });
  const restored = structuredClone(settled);
  for (const key of keys) {
    expect(k.answerFor(restored, key, 3)).toEqual({
      status: "answered",
      answer: answerOf("dining"),
    });
    expect(k.answerFor(restored, key, 60_003)).toEqual({ status: "absent" });
  }
});
