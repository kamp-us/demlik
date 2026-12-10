import { describe, expect, it, vi } from "vitest";
import { defineMachine } from "../../../index";
import { memoryJournal, memoryStore } from "../../../mem";
import { eventSourcedStore } from "../../../persistence/index";
import { run, tell } from "../../../promise";
import type { JevHttpReply } from "../ask";
import {
  type ClassifyBatchCmd,
  type ClassifyBatchOkMsg,
  type ClassifyBatchState,
  createClassifyBatch,
} from "./index";

// ---------------------------------------------------------------------------
// A batch in flight when the process dies.
//
// On a store that holds a State and no log, the batch is `running` in the
// restored State and its Cmd is gone with the process. Nothing settles it, so it
// holds its slot for good: at concurrency 1 the classifier never answers again.
// `boot` is what a host's `init` hands a restored State to re-issue the Cmd of
// every batch that was out, under the launch number it already has.
// ---------------------------------------------------------------------------

type Txn = { readonly merchant: string };
type Line = "a" | "b";

const make = (concurrency: number, maxItems = 10) =>
  createClassifyBatch<Txn, Line>({
    keyOf: (t) => t.merchant,
    criteria: { a: "A", b: "B" },
    maxItems,
    maxMs: 20,
    concurrency,
    ttlMs: 1e9,
  });

const merchants = (from: number, to: number): Txn[] =>
  Array.from({ length: to - from }, (_, i) => ({ merchant: `m${from + i}` }));

type Classify = ReturnType<typeof make>;
type Slice = ClassifyBatchState<Txn, Line>;

/** Offer `items` one by one, collecting the asks each one launched. */
function offer(classify: Classify, from: Slice, items: readonly Txn[]) {
  let state = from;
  const asks: ClassifyBatchCmd<Line>[] = [];
  for (const item of items) {
    const [next, cmds] = classify.add(state, item, 0);
    state = next;
    asks.push(...cmds);
  }
  return { state, asks };
}

const okFor = (keys: readonly string[]): JevHttpReply => ({
  status: 200,
  body: {
    model: "m",
    answers: Object.fromEntries(
      keys.map((k) => [
        k,
        {
          type: "choice",
          choice: "a",
          confidence: 0.9,
          probabilities: { a: 0.9, b: 0.1 },
        },
      ]),
    ),
    usage: { input_tokens: 1, output_tokens: 1 },
  },
});

const answered = (state: Slice) => Object.keys(state.answers).length;

describe("the batch classifier's boot", () => {
  it("re-issues the Cmd of every running batch, under its own launch number", () => {
    const classify = make(4, 3);
    // Twelve items in windows of three: four batches launch, nothing is pending.
    const { state, asks } = offer(classify, classify.init(), merchants(0, 12));
    expect(state.running).toHaveLength(4);
    expect(asks).toHaveLength(4);

    const [booted, cmds] = classify.boot(state);

    expect(booted).toEqual(state);
    expect(cmds).toEqual(asks);
    expect(cmds.map((cmd) => cmd.key.split(":")[0])).toEqual([
      "1",
      "2",
      "3",
      "4",
    ]);
  });

  it("re-issues nothing for a classifier that has nothing running", () => {
    const classify = make(2, 3);
    expect(classify.boot(classify.init())).toEqual([classify.init(), []]);

    // Items waiting in an open window, and answers already kept, are not running.
    const { state } = offer(classify, classify.init(), merchants(0, 2));
    expect(classify.boot(state)).toEqual([state, []]);
  });

  it("takes the answer to a re-issued Cmd, frees the slot, and launches what waited for it", () => {
    const classify = make(1, 3);
    // Nine items in windows of three at one slot: one batch runs, two wait.
    const { state, asks } = offer(classify, classify.init(), merchants(0, 9));
    expect(state.running).toHaveLength(1);
    expect(state.pending).toHaveLength(2);

    // The process died with batch 1 out. The restored State boots.
    const [booted, reissued] = classify.boot(state);
    expect(reissued).toEqual(asks);
    const [first] = reissued;
    if (first === undefined) throw new Error("no Cmd was re-issued");
    const reply = classify.decode(
      first.input,
      okFor(Object.keys(first.input.questions)),
    );
    if (reply._tag !== "Ok") throw new Error("the reply was refused");
    const settled: ClassifyBatchOkMsg<Line> = {
      _tag: "resilient_run_ok",
      cmd: first,
      value: reply.value,
      at: 5,
    };

    const [after, next] = classify.onBatchOk(booted, settled);

    expect(answered(after)).toBe(3);
    expect(after.running.map((b) => b.launch)).toEqual([2]);
    expect(next.map((cmd) => cmd.key.split(":")[0])).toEqual(["2"]);
  });

  it("starts a pending batch a restart finds a free slot for", () => {
    // Launched under one slot and restored under two.
    const before = make(1, 3);
    const { state } = offer(before, before.init(), merchants(0, 9));
    expect(state.pending).toHaveLength(2);

    const after = make(2, 3);
    const [booted, cmds] = after.boot(state);

    expect(cmds.map((cmd) => cmd.key.split(":")[0])).toEqual(["1", "2"]);
    expect(booted.running.map((b) => b.launch)).toEqual([1, 2]);
    expect(booted.pending.map((b) => b.launch)).toEqual([3]);
  });
});

// ---------------------------------------------------------------------------
// Through the engine, on a plain Store: kill the first process with a batch out,
// start a second on the same store, and offer more work.
// ---------------------------------------------------------------------------

interface Model {
  readonly classify: Slice;
}
type Msg =
  | { readonly _tag: "add"; readonly item: Txn; readonly at: number }
  | {
      readonly _tag: "deadline_exceeded";
      readonly id: string;
      readonly atMs: number;
    }
  | ClassifyBatchOkMsg<Line>
  | {
      readonly _tag: "resilient_run_err";
      readonly cmd: ClassifyBatchCmd<Line>;
      readonly error: never;
      readonly at: number;
    };

function hostMachine(classify: Classify) {
  const lift = (
    s: Model,
    [slice, cmds]: readonly [Slice, readonly ClassifyBatchCmd<Line>[]],
  ) => [{ ...s, classify: slice }, cmds] as const;
  return defineMachine({
    types: { model: {} as Model, msg: {} as Msg },
    cmds: [classify.ask],
    // A State loaded from a plain store has its batches out and no Cmd for them:
    // `boot` is the host's first move.
    init: (loaded: Model | null) =>
      loaded === null
        ? [{ classify: classify.init() }, []]
        : lift(loaded, classify.boot(loaded.classify)),
    update: {
      add: (s: Model, m: Extract<Msg, { _tag: "add" }>) =>
        lift(s, classify.add(s.classify, m.item, m.at)),
      deadline_exceeded: (
        s: Model,
        m: Extract<Msg, { _tag: "deadline_exceeded" }>,
      ) => lift(s, classify.onWindow(s.classify, m)),
      resilient_run_ok: (s: Model, m: ClassifyBatchOkMsg<Line>) =>
        lift(s, classify.onBatchOk(s.classify, m)),
      resilient_run_err: (
        s: Model,
        m: Extract<Msg, { _tag: "resilient_run_err" }>,
      ) => lift(s, classify.onBatchErr(s.classify, m)),
    },
    subs: classify.subEntries((s: Model) => s.classify),
  } as never) as never;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("a plain Store host that boots the classifier", () => {
  it("answers thirty items at one slot after a crash with a batch out", async () => {
    const classify = make(1);
    const machine = hostMachine(classify);
    const store = memoryStore<Model>();
    const start = (stall: boolean) =>
      run(machine, {
        store,
        interpret: {
          resilient_run: async (cmd: ClassifyBatchCmd<Line>) => {
            if (stall) await new Promise(() => {});
            return classify.decode(
              cmd.input,
              okFor(Object.keys(cmd.input.questions)),
            );
          },
        },
        subscribe: classify.subscribers(),
        onError: () => {},
      } as never).ready as Promise<{
        dispatch: (msg: Msg) => Promise<void>;
        getState: () => Model;
      }>;

    // The first process asks for ten items and dies with their batch out.
    const first = await start(true);
    for (const item of merchants(0, 9)) {
      await first.dispatch({ _tag: "add", item, at: 0 });
    }
    tell(
      machine,
      first as never,
      {
        _tag: "add",
        item: { merchant: "m9" },
        at: 0,
      } as never,
    );
    await wait(100);
    expect(first.getState().classify.running).toHaveLength(1);

    // A second process opens the same store and is offered twenty more.
    const second = await start(false);
    await wait(200);
    for (const item of merchants(10, 30)) {
      await second.dispatch({ _tag: "add", item, at: 0 });
    }
    await wait(300);

    const end = second.getState().classify;
    expect({
      running: end.running.length,
      pending: end.pending.length,
      answers: answered(end),
    }).toEqual({ running: 0, pending: 0, answers: 30 });
  });

  it("asks a batch once on a logged store, where the log re-issues it and init is not called", async () => {
    const classify = make(1);
    const machine = hostMachine(classify);
    const journal = memoryJournal();
    const pass = {
      safeParse: (data: unknown) => ({
        success: true as const,
        data: data as never,
      }),
    };
    const options = { state: pass, message: pass, command: pass } as never;
    const asked: string[] = [];
    const start = (stall: boolean) =>
      run(machine, {
        store: eventSourcedStore(journal, options),
        interpret: {
          resilient_run: async (cmd: ClassifyBatchCmd<Line>) => {
            asked.push(cmd.key);
            if (stall) await new Promise(() => {});
            return classify.decode(
              cmd.input,
              okFor(Object.keys(cmd.input.questions)),
            );
          },
        },
        subscribe: classify.subscribers(),
        onError: () => {},
      } as never).ready as Promise<{
        dispatch: (msg: Msg) => Promise<void>;
        getState: () => Model;
      }>;

    const first = await start(true);
    for (const item of merchants(0, 9)) {
      await first.dispatch({ _tag: "add", item, at: 0 });
    }
    tell(
      machine,
      first as never,
      {
        _tag: "add",
        item: { merchant: "m9" },
        at: 0,
      } as never,
    );
    await wait(100);
    expect(asked).toHaveLength(1);

    const second = await start(false);
    await wait(300);

    // Launch 1 was asked by the first process and, once, by the second.
    expect(asked.filter((key) => key.startsWith("1:"))).toHaveLength(2);
    expect(answered(second.getState().classify)).toBe(10);
    expect(second.getState().classify.running).toHaveLength(0);
  });
});

it("requeues excess running batches ahead of pending work after a lower-cap restart", () => {
  const before = make(4, 1);
  const { state, asks } = offer(before, before.init(), merchants(0, 6));
  const after = make(2, 1);
  const [booted, reissued] = after.boot(structuredClone(state));
  expect(booted.running.map((batch) => batch.launch)).toEqual([1, 2]);
  expect(booted.pending.map((batch) => batch.launch)).toEqual([3, 4, 5, 6]);
  expect(reissued).toEqual(asks.slice(0, 2));
  const first = reissued[0];
  if (!first) throw new Error("expected a reissued ask");
  const reply = after.decode(first.input, okFor(["m0"]));
  if (reply._tag !== "Ok") throw new Error("expected a decoded answer");
  const [settled, backfill] = after.onBatchOk(booted, {
    _tag: "resilient_run_ok",
    cmd: first,
    value: reply.value,
    at: 1,
  });
  expect(settled.running.map((batch) => batch.launch)).toEqual([2, 3]);
  expect(backfill).toEqual(asks.slice(2, 3));
});

it.each([
  15, 25,
])("keeps the original window deadline when restored at %d ms", async (restoredAt) => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(restoredAt);
    const classify = make(1);
    const [buffered] = classify.add(classify.init(), { merchant: "m0" }, 0);
    const issue = vi.fn(async (cmd: ClassifyBatchCmd<Line>) =>
      classify.decode(cmd.input, okFor(["m0"])),
    );
    const runtime = await run(hostMachine(classify), {
      store: memoryStore<Model>({ classify: buffered }),
      interpret: { resilient_run: issue },
      subscribe: classify.subscribers(),
    } as never).ready;
    try {
      const remaining = Math.max(0, 20 - restoredAt);
      if (remaining > 0) {
        await vi.advanceTimersByTimeAsync(remaining - 1);
        expect(issue).not.toHaveBeenCalled();
      }
      await vi.advanceTimersByTimeAsync(Math.min(remaining, 1));
      expect(issue).toHaveBeenCalledTimes(1);
    } finally {
      await runtime.stop();
    }
  } finally {
    vi.useRealTimers();
  }
});
