/**
 * The user's job: a Durable Object author runs a tea machine on `eventSourcedStore(doJournal(storage))`
 * over the object's own SQLite storage. The machine runs 1,000 transitions that owe Cmds answered at
 * once: in the `chain` shape every transition owes one (an agent's turn: a model call, a tool call, a
 * model call), in the `pairs` shape one transition in two does. The object is evicted and cold-woken
 * three times; a wake reads the newest record, the latest checkpoint and the records after it, and
 * what it recovers is what a fold of the whole log says.
 *
 * Money: Cloudflare bills a SQLite-backed Durable
 * Object by rows written ("Rows written ... $1.00 / million rows"), and the DO store writes an event
 * row and a head row per transition. The log writes a row per record, so a transition that owes a Cmd
 * writes 3.00 rows where the DO store writes 2.01: 1.49x. A head row per append would make it 2.98x.
 * Both stacks run the same machine here, each on its own storage fake, and the ratio is read, not recalled.
 *
 * The counters are the fakes' own: rows the storage changed, and records the journal acknowledged.
 * Nothing measures time or heap, so nothing here flakes.
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  type Driver,
  headRow,
  millionBytePart,
} from "../../__fixtures__/do-journal-mutants";
import { fakeDoSqlStorage } from "../../__fixtures__/do-sql-storage";
import { fakeDoStorage } from "../../__fixtures__/do-storage";
import { doJournal } from "../../do/do-journal";
import { doEventSourcedStore } from "../../do/event-sourced-store";
import { Cmd, defineMachine } from "../../index";
import { run } from "../../promise";
import type { Journal } from "../journal";
import { projectLog } from "./durable-log/projection";
import { createLogStore } from "./log-store";
import { stateOf as replayed } from "./state-of.fixture";

/** The checkpoint cadence both stacks use, and the DO store's default. */
const EVERY = 100;
/**
 * Measured on this machine, rounded up: 3.00 rows per transition on the log against 2.01 on the DO
 * store is 1.4925. A head row per append is 2.98.
 */
const MAX_ROWS_RATIO = 1.5;
const encoder = new TextEncoder();

const work = Cmd.define("work", {
  input: z.object({}),
  ok: z.string(),
  err: [],
});
const workCmd = z.object({ _tag: z.literal(work.cmdType) });
const state = z.object({ count: z.number(), pad: z.string() });
type State = z.infer<typeof state>;
const message = z.discriminatedUnion("_tag", [
  z.object({ _tag: z.literal("tick") }),
  z.object({
    _tag: z.literal(work.okType),
    cmd: workCmd,
    value: z.string(),
    at: z.number(),
  }),
  z.object({
    _tag: z.literal(work.errType),
    cmd: workCmd,
    error: z.object({ _tag: z.literal("malformed_result") }),
    at: z.number(),
  }),
]);
const options = { state, message, command: workCmd, snapshotEvery: EVERY };

/** A State that is `bytes` of JSON, so a record's size is the State's. */
const stateOf = (bytes: number): State => ({
  count: 0,
  pad: "p".repeat(Math.max(0, bytes - 40)),
});
/**
 * `shape` "chain": every transition owes one `work` Cmd, until `limit` transitions have run (an
 * agent's turn). "pairs": a `tick` owes one, and its answer owes none (one Cmd per two transitions).
 */
function machine(shape: "chain" | "pairs", limit: number, pad: number) {
  return defineMachine({
    types: { model: {} as State, msg: {} as { readonly _tag: "tick" } },
    cmds: [work],
    init: (loaded) => [loaded ?? stateOf(pad), []],
    update: {
      tick: (s) => [{ ...s, count: s.count + 1 }, [work({})]],
      work_ok: (s) => [
        { ...s, count: s.count + 1 },
        shape === "chain" && s.count + 1 < limit ? [work({})] : [],
      ],
      work_err: (s) => [s, []],
    },
  });
}
const interpret = {
  work: async (_cmd: unknown, ctx: { ok: (v: string) => never }) =>
    ctx.ok("ok"),
};

type Live = {
  dispatch(msg: { readonly _tag: "tick" }): Promise<unknown>;
  getState(): State;
  stop(): Promise<unknown>;
};
/** Start the machine's work: a chain is one `tick`, pairs are a `tick` per two transitions. Wait for the last answer. */
async function drive(
  live: Live,
  shape: "chain" | "pairs",
  limit: number,
): Promise<number> {
  const first = live.getState().count;
  for (let i = 0; i < (shape === "chain" ? 1 : limit / 2); i++)
    await live.dispatch({ _tag: "tick" });
  while (live.getState().count < first + limit)
    await new Promise((resolve) => setTimeout(resolve, 0));
  return live.getState().count;
}

/** Drive the machine to `limit` transitions, and stop it. */
async function runTo(
  program: ReturnType<typeof machine>,
  store: Parameters<typeof run>[1]["store"],
  shape: "chain" | "pairs",
  limit: number,
) {
  const live = (await run(program, {
    store,
    interpret: interpret as never,
    onError: () => {},
  } as never).ready) as unknown as Live;
  const count = await drive(live, shape, limit);
  await live.stop();
  return count;
}

/** Records the journal acknowledged, and what a read handed back. */
function spied(inner: Journal) {
  const tally = { records: 0, bytes: [] as number[], reads: 0, entries: 0 };
  const journal: Journal = {
    async read(stream, after) {
      const result = await inner.read(stream, after);
      tally.reads += 1;
      if (result._tag === "read") tally.entries += result.entries.length;
      return result;
    },
    async append(stream, records) {
      const ack = await inner.append(stream, records);
      if (ack._tag === "appended") {
        tally.records += records.length;
        for (const record of records)
          tally.bytes.push(encoder.encode(record).byteLength);
      }
      return ack;
    },
    close: () => inner.close(),
  };
  return { journal, tally };
}

/** What the DO store writes for the same machine and transitions: the baseline the ratio is read against. */
async function doStoreRows(
  shape: "chain" | "pairs",
  limit: number,
  pad: number,
) {
  const fake = fakeDoStorage<string>();
  const program = machine(shape, limit, pad);
  const es = doEventSourcedStore(fake.storage, program, undefined as never, {
    snapshotEvery: EVERY,
  });
  const live = (await run(program, {
    store: es.store,
    interpret: interpret as never,
    onError: () => {},
  } as never).ready) as unknown as Live;
  const booted = fake.writes.length;
  await drive(live, shape, limit);
  await live.stop();
  return fake.writes.length - booted;
}

type Measured = Awaited<ReturnType<typeof measure>>;
/** Run the machine on a driver over a fresh storage, and count what the storage did and the journal acknowledged. */
async function measure(
  shape: "chain" | "pairs",
  limit: number,
  pad: number,
  driver: Driver,
) {
  const baseline = await doStoreRows(shape, limit, pad);
  const fake = fakeDoSqlStorage();
  const writer = spied(driver(fake.storage));
  const made = createLogStore(writer.journal, options);
  // `birth` is not a transition: the count starts after the store exists, and a wake writes nothing.
  fake.reset();
  const finished = await runTo(
    machine(shape, limit, pad),
    made.store,
    shape,
    limit,
  );
  const rows = fake.tally.rowsWritten;
  return {
    fake,
    writer,
    baseline,
    finished,
    rows,
    ratio: rows / baseline,
  };
}

/** Evicted and cold-woken three times: a new handle over the same rows, nothing cached. */
async function wakeThrice(
  m: Measured,
  shape: "chain" | "pairs",
  limit: number,
  pad: number,
) {
  const log = await createLogStore(
    doJournal(m.fake.reopen().storage),
    options,
  ).store.readLog();
  const full = projectLog(log);
  if ("_tag" in full) throw new Error("the whole log must fold");
  expect(log.records.length).toBe(m.writer.tally.records);
  for (let wake = 1; wake <= 3; wake++) {
    const reader = spied(doJournal(m.fake.reopen().storage));
    const cold = createLogStore(reader.journal, options);
    const woken = (await run(machine(shape, limit, pad), {
      store: cold.store,
      interpret: interpret as never,
      onError: () => {},
    } as never).ready) as unknown as Live;
    // The newest record, the checkpoint, and what follows it: never the history.
    expect(reader.tally.reads).toBe(3);
    expect(reader.tally.entries).toBeLessThanOrEqual(2 + 3 * EVERY + 10);
    const seen = cold.inspect().projection;
    // The store starts from its checkpoint and the whole log from birth; replayed, they agree.
    const fold = machine(shape, limit, pad) as never;
    expect(replayed(fold, seen), `wake ${wake} state`).toEqual(
      replayed(fold, full),
    );
    for (const field of [
      "version",
      "pending",
      "owed",
      "high",
    ] as const)
      expect(seen[field], `wake ${wake} ${field}`).toEqual(full[field]);
    expect(woken.getState().count).toBe(limit);
    await woken.stop();
  }
}

describe.each([
  ["chain", 1_000, 1_024],
  ["pairs", 1_000, 1_024],
] as const)(
  "%s: 1,000 transitions on a Durable Object's SQLite storage",
  { timeout: 300_000 },
  (shape, limit, pad) => {
    it("writes a row per record, costs at most 1.5x the DO store's rows, and wakes from its checkpoint and tail", async () => {
      const m = await measure(shape, limit, pad, doJournal);
      expect(m.finished).toBe(limit);
      // One row per acknowledged record, and no other write: no head row, no index row.
      expect(m.rows).toBe(m.writer.tally.records);
      expect(m.fake.tally.secondaryIndexes()).toBe(0);
      console.info(
        JSON.stringify({
          shape,
          transitions: limit,
          rows: m.rows,
          baseline: m.baseline,
          ratio: m.ratio,
        }),
      );
      expect(m.ratio).toBeLessThanOrEqual(MAX_ROWS_RATIO);
      await wakeThrice(m, shape, limit, pad);
      m.fake.dispose();
    });
  },
);

describe("the money gate has teeth", { timeout: 300_000 }, () => {
  it("a driver that writes a head row per append costs 2.98x the DO store's rows, and rows are not records", async () => {
    const m = await measure("chain", 1_000, 1_024, headRow);
    console.info(
      JSON.stringify({ mutant: "headRow", rows: m.rows, ratio: m.ratio }),
    );
    expect(m.rows).toBeGreaterThan(m.writer.tally.records);
    expect(m.ratio).toBeGreaterThan(MAX_ROWS_RATIO);
    m.fake.dispose();
  });
  it("a driver that splits a record at the DO store's 1,000,000 bytes writes a second row for a 1 MiB State", async () => {
    const m = await measure("pairs", 120, 1_048_556, millionBytePart);
    console.info(
      JSON.stringify({
        mutant: "millionBytePart",
        rows: m.rows,
        ratio: m.ratio,
      }),
    );
    expect(m.rows).toBeGreaterThan(m.writer.tally.records + 1);
    m.fake.dispose();
  });
});

describe("a 1 MiB State", { timeout: 300_000 }, () => {
  it("is one row per record, and costs the DO store's rows at 1.5x at most", async () => {
    const limit = 120;
    const pad = 1_048_556;
    const m = await measure("pairs", limit, pad, doJournal);
    // The birth and the checkpoint frame each hold the 1 MiB State once, in one row; an applied
    // record holds none (ADR 0049), so no record is over the part bound.
    const largest = Math.max(...m.writer.tally.bytes);
    expect(largest).toBeGreaterThanOrEqual(1_048_556);
    expect(largest).toBeLessThan(2_000_000);
    expect(m.writer.tally.bytes.filter((b) => b >= 1_048_556)).toHaveLength(2);
    expect(m.rows).toBe(m.writer.tally.records);
    console.info(
      JSON.stringify({
        stateBytes: pad,
        rows: m.rows,
        baseline: m.baseline,
        ratio: m.ratio,
      }),
    );
    expect(m.ratio).toBeLessThanOrEqual(MAX_ROWS_RATIO);
    m.fake.dispose();
  });
});
