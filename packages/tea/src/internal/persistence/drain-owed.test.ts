/**
 * A host that answers its owed deliveries one by one, `dispatch(msg, { answerTo })`, on
 * `eventSourcedStore`. Boot recovers from the store's own projection and an answer reads no
 * history, so the cost of an answer does not grow with the log.
 *
 * The primary assertions are deterministic work counters: `readLog` calls, and any `structuredClone`
 * of a value that holds the history. The wall-clock ratio is a loose bound on medians, wide
 * enough for a noisy CI worker and narrow enough that the old per-answer history copy fails it.
 */
import { performance } from "node:perf_hooks";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { Cmd, defineMachine, deliveryIdOf, logLedger, owed } from "../../index";
import { memoryJournal } from "../../mem";
import { eventSourcedStore } from "../../persistence";
import { run } from "../../promise";
import type { Journal } from "../journal";
import { messageId } from "./durable-log/format";
import { withoutView } from "./durable-store.fixture";

const job = Cmd.define("job", {
  input: z.object({ key: z.string() }),
  ok: z.string(),
  err: [],
});
const state = z.object({ n: z.number(), pad: z.string(), settled: z.number() });
type State = z.infer<typeof state>;
type Msg =
  | { readonly _tag: "go" }
  | { readonly _tag: "submit"; readonly key: string };
const command = z.object({ _tag: z.literal(job.cmdType), key: z.string() });
const message = z.discriminatedUnion("_tag", [
  z.object({ _tag: z.literal("go") }),
  z.object({ _tag: z.literal("submit"), key: z.string() }),
  z.object({
    _tag: z.literal(job.okType),
    cmd: command,
    value: z.string(),
    at: z.number(),
  }),
  z.object({
    _tag: z.literal(job.errType),
    cmd: command,
    error: z.object({ _tag: z.literal("malformed_result") }),
    at: z.number(),
  }),
]);
const options = { state, message, command };
const storeOver = (journal: Journal) => eventSourcedStore(journal, options);
type Store = ReturnType<typeof storeOver>;

const machine = () =>
  defineMachine({
    types: { model: {} as State, msg: {} as Msg },
    cmds: [job],
    init: (loaded) => [
      loaded ?? { n: 0, pad: "x".repeat(4096), settled: 0 },
      [],
    ],
    update: {
      go: (s) => [{ ...s, n: s.n + 1 }, []],
      submit: (s, m) => [s, [job({ key: m.key })]],
      job_ok: (s) => [{ ...s, settled: s.settled + 1 }, []],
      job_err: (s) => [s, []],
    },
  });

/** The history length above which a clone counts as "the log". */
const HISTORY = 1_000;
const median = (xs: readonly number[]) =>
  [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;

/**
 * Every `structuredClone` of a value holding more than `HISTORY` records. A plain wrapper, not
 * `vi.spyOn`: a spy keeps every call's arguments and results alive, and these are the history.
 */
const realClone = globalThis.structuredClone;
function watchHistoryClones(): number[] {
  const clones: number[] = [];
  globalThis.structuredClone = ((
    value: unknown,
    opts?: StructuredSerializeOptions,
  ) => {
    const records = (value as { records?: unknown } | null)?.records;
    if (Array.isArray(records) && records.length > HISTORY)
      clones.push(records.length);
    return realClone(value, opts);
  }) as typeof structuredClone;
  return clones;
}
/** `base` with its `readLog` calls counted, and its engine capability kept or dropped. */
function counting(base: Store, capability: boolean) {
  const counter = { readLog: 0 };
  const counted: Store = {
    ...(capability ? base : withoutView(base)),
    async readLog() {
      counter.readLog += 1;
      return base.readLog();
    },
  };
  return { store: counted, counter };
}

/** A log of `records` applied transitions (4 KB State each), `owedCount` of them owing a delivery. */
async function seed(records: number, owedCount: number) {
  const journal = memoryJournal();
  const live = await run(machine(), {
    store: storeOver(journal),
    interpret: { job: async () => owed() },
    onError: () => {},
  }).ready;
  const every = Math.floor(records / owedCount);
  let submitted = 0;
  for (let i = 0; i < records; i++) {
    if (submitted < owedCount && i % every === 0) {
      await live.dispatch(
        { _tag: "submit", key: `k${submitted}` },
        { id: `s${submitted}` },
      );
      submitted += 1;
    } else await live.dispatch({ _tag: "go" }, { id: `g${i}` });
  }
  await live.stop();
  return journal;
}

async function boot(store: Store) {
  const handed: { id: number; cmd: z.infer<typeof command> }[] = [];
  const live = await run(machine(), {
    store,
    interpret: {
      job: async (cmd, ctx) => {
        handed.push({ id: deliveryIdOf(ctx) as number, cmd });
        return owed();
      },
    },
    onError: () => {},
  }).ready;
  return { live, handed };
}

/**
 * Boot `boots` fresh stores over the retained journal; the last one answers every owed delivery.
 * The work counters assert as they go, so a regression stops at its first answer, not its thousandth.
 */
async function drain(
  records: number,
  owedCount: number,
  boots: number,
  engineCapability = true,
) {
  const journal = await seed(records, owedCount);
  const clones = watchHistoryClones();
  const bootReads: number[] = [];
  for (let i = 0; i < boots; i++) {
    const base = storeOver(journal);
    const { store, counter } = counting(base, engineCapability);
    const { live, handed } = await boot(store);
    expect(handed).toHaveLength(owedCount);
    bootReads.push(counter.readLog);
    if (engineCapability) {
      // A boot reads the log at most once, and copies no history.
      expect(counter.readLog).toBeLessThanOrEqual(1);
      expect(clones).toEqual([]);
    }
    if (i < boots - 1) {
      await live.stop();
      continue;
    }
    const perAnswerReads: number[] = [];
    const answerMs: number[] = [];
    for (const { id, cmd } of handed) {
      const before = counter.readLog;
      const t = performance.now();
      await live.dispatch(job.ok(cmd, "v", 1), { answerTo: id });
      answerMs.push(performance.now() - t);
      perAnswerReads.push(counter.readLog - before);
      if (engineCapability) {
        // An answer reads no log and copies no history.
        expect(counter.readLog - before).toBe(0);
        expect(clones).toEqual([]);
      }
    }
    const settled = live.getState().settled;
    // A repeated answer to a delivery already answered changes nothing and reads nothing.
    const [first] = handed;
    if (first === undefined) throw new Error("nothing was handed out");
    const before = counter.readLog;
    await live.dispatch(job.ok(first.cmd, "again", 2), { answerTo: first.id });
    expect(live.getState().settled).toBe(settled);
    if (engineCapability) expect(counter.readLog - before).toBe(0);
    await live.stop();
    const surviving = logLedger(await base.readLog()).surviving();
    return { bootReads, perAnswerReads, answerMs, settled, surviving };
  }
  throw new Error("boots must be at least 1");
}

afterEach(() => {
  globalThis.structuredClone = realClone;
});

describe("a host drains its owed deliveries by answerTo on eventSourcedStore", () => {
  describe("at scale", { timeout: 120_000 }, () => {
    it("10,000 records and 1,000 owed: five boots read the log at most once, no answer reads it, and an answer costs about what it costs at 100 and 100", async () => {
      const small = await drain(100, 100, 3);
      const large = await drain(10_000, 1_000, 5);

      // The user's job: every owed delivery is answered, State settles, nothing stays owed.
      expect(large.settled).toBe(1_000);
      expect(large.surviving).toEqual([]);

      // Wall clock: a loose bound on medians (the old path is far past it).
      const floor = 0.25;
      expect(median(large.answerMs)).toBeLessThanOrEqual(
        3 * Math.max(median(small.answerMs), floor),
      );
    });
  });

  describe("custom stores and crash recovery", { timeout: 60_000 }, () => {
    it("a custom store without the engine capability still works through its public readLog", async () => {
      const result = await drain(500, 50, 2, false);
      expect(result.settled).toBe(50);
      expect(result.surviving).toEqual([]);
      // It owes no capability, so the engine reads its public log: at boot and for each answer.
      for (const reads of result.bootReads)
        expect(reads).toBeGreaterThanOrEqual(1);
      expect(result.perAnswerReads.every((reads) => reads >= 1)).toBe(true);
    });

    it("a boot folds the admission a crash left pending and hands out the work it commits, once, from one recovery", async () => {
      const journal = memoryJournal();
      const born = await run(machine(), {
        store: storeOver(journal),
        interpret: { job: async () => owed() },
        onError: () => {},
      }).ready;
      await born.stop();
      // The activation died between admitting this message and folding it.
      await storeOver(journal).appendMessage({
        _tag: "message",
        id: messageId("caller", "s0"),
        at: 1,
        msg: { _tag: "submit", key: "k0" },
      });

      const { store, counter } = counting(storeOver(journal), true);
      const { live, handed } = await boot(store);
      expect(handed.map(({ cmd }) => cmd.key)).toEqual(["k0"]);
      expect(counter.readLog).toBe(0);
      const [only] = handed;
      if (only === undefined)
        throw new Error("the recovered work was not handed out");
      await live.dispatch(job.ok(only.cmd, "v", 1), { answerTo: only.id });
      expect(live.getState().settled).toBe(1);
      await live.stop();
    });
  });
});
