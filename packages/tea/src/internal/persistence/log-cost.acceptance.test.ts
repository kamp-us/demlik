/**
 * The user's job: a Durable Object runs a long machine on `eventSourcedStore(doJournal(storage))`
 * whose State grows as it works, an audit that keeps every page it visits. The run must stay under
 * the 128 MB a Durable Object gets, and a step late in the run must cost what an early one did.
 *
 * ADR 0049: the log keeps each message and the work it owes, and the State only at birth, at a
 * checkpoint and after a supervised restart. The cases that fail today are marked `it.fails`; the
 * change that makes the store keep messages flips them.
 *
 * Bytes are the storage fake's own counts. Memory is the heap after a forced collection, read
 * against a bound far from both the measured today (381 MB) and the expected (about 30 MB).
 */
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { beforeAll, describe, expect, it } from "vitest";
import { fakeDoSqlStorage } from "../../__fixtures__/do-sql-storage";
import { doJournal } from "../../do/do-journal";
import { defineMachine, type Schema } from "../../index";
import { run } from "../../promise";
import { eventSourcedStore } from "./log-store";

setFlagsFromString("--expose_gc");
const collect = runInNewContext("gc") as () => void;
const heapUsed = () => {
  collect();
  collect();
  return process.memoryUsage().heapUsed;
};

const MB = 1_000_000;
/** What a Durable Object gets: "128 MB" per isolate, Cloudflare's Durable Objects limits page. */
const OBJECT_MEMORY = 128 * MB;
const STEPS = 300;
const EVERY = 100;
/** One drive writes 300 steps and wakes once; today's store takes about a minute under load. */
const RUN_MS = 600_000;

type Page = { readonly url: string; readonly body: string };
type State = {
  readonly pages: readonly Page[];
  readonly kept: string;
  readonly note: string;
};
type Msg =
  | { readonly _tag: "visited"; readonly url: string; readonly body: string }
  | { readonly _tag: "noted"; readonly note: string };

const audit = (start: State) =>
  defineMachine({
    types: { model: {} as State, msg: {} as Msg },
    init: (loaded) => [loaded ?? start, []],
    update: {
      visited: (s, m) => [
        { ...s, pages: [...s.pages, { url: m.url, body: m.body }] },
        [],
      ],
      noted: (s, m) => [{ ...s, note: m.note }, []],
    },
  });

const anything = <T>(): Schema<T> => ({
  safeParse: (raw: unknown) => ({ success: true, data: raw as T }),
});

/** A page of about 20 KB, so 300 of them make a 6 MB State. */
const visit = (i: number): Msg => ({
  _tag: "visited",
  url: `/page/${i}`,
  body: `${String(i).padStart(8, "0")}${"x".repeat(20_000)}`,
});
const note = (i: number): Msg => ({ _tag: "noted", note: `note ${i}` });

async function drive(start: State, msgAt: (i: number) => Msg) {
  const sql = fakeDoSqlStorage();
  const storage = sql.storage as unknown as DurableObjectStorage;
  const open = () =>
    eventSourcedStore(doJournal(storage), {
      state: anything<State>(),
      message: anything<Msg>(),
      command: anything<never>(),
      snapshotEvery: EVERY,
      fenced: true,
    });
  const onError = (error: unknown) => {
    throw error;
  };
  const stored = () =>
    (
      sql.db
        .prepare(
          "SELECT COALESCE(SUM(LENGTH(record)), 0) AS bytes FROM tea_journal",
        )
        .get() as { bytes: number }
    ).bytes;

  const machine = audit(start);
  const before = heapUsed();
  const rt = await run(machine, { store: open(), onError }).ready;
  const perStep: number[] = [];
  let peak = 0;
  let messageBytes = 0;
  for (let i = 0; i < STEPS; i++) {
    const msg = msgAt(i);
    messageBytes += JSON.stringify(msg).length;
    const was = stored();
    await rt.dispatch(msg);
    perStep.push(stored() - was);
    if (i % 10 === 9) peak = Math.max(peak, heapUsed() - before);
  }
  const stateBytes = JSON.stringify(rt.getState()).length;
  await rt.stop();

  sql.reset();
  const woken = await run(machine, { store: open(), onError }).ready;
  const wakeRowsRead = sql.tally.rowsRead;
  const wokenState = woken.getState();
  await woken.stop();
  const total = stored();
  sql.dispose();
  if (process.env.TEA_LOG_COST)
    process.stderr.write(
      `${JSON.stringify({ largestOrdinaryStep: Math.max(...ordinary(perStep)), total, messageBytes, stateBytes, peak, wakeRowsRead })}\n`,
    );
  return {
    perStep,
    peak,
    total,
    messageBytes,
    stateBytes,
    wakeRowsRead,
    wokenState,
  };
}

const empty: State = { pages: [], kept: "", note: "" };
const large: State = { pages: [], kept: "k".repeat(2 * MB), note: "" };
/** A step that writes a checkpoint is the one place a State is stored after birth. */
const ordinary = (perStep: readonly number[]) =>
  perStep.filter((_, i) => (i + 1) % EVERY !== 0);

describe(
  "an audit whose State grows to 6 MB over 300 steps",
  { timeout: 600_000 },
  () => {
    let m: Awaited<ReturnType<typeof drive>>;
    beforeAll(async () => {
      m = await drive(empty, visit);
    }, RUN_MS);

    it.fails("writes, for a step without a checkpoint, its message and its owed work, whatever the State's size", async () => {
      // A message is about 20 KB; its record and the applied record around it add little.
      expect(Math.max(...ordinary(m.perStep))).toBeLessThan(25_000);
    });

    it.fails("stores about its messages plus its checkpoints", async () => {
      const checkpoints = (STEPS / EVERY) * m.stateBytes;
      expect(m.total).toBeLessThan(1.5 * (m.messageBytes + checkpoints));
    });

    it.fails("stays under a Durable Object's 128 MB at its highest", async () => {
      expect(m.peak).toBeLessThan(OBJECT_MEMORY);
    });

    it("wakes from its latest checkpoint and the messages after it, to the State the run had", async () => {
      expect(m.wokenState.pages).toHaveLength(STEPS);
      expect(m.wakeRowsRead).toBeLessThan(2 * EVERY);
    });
  },
);

describe(
  "a 2 MB State that changes a few bytes per step",
  { timeout: 600_000 },
  () => {
    let m: Awaited<ReturnType<typeof drive>>;
    beforeAll(async () => {
      m = await drive(large, note);
    }, RUN_MS);

    it.fails("writes a step's message, not the 2 MB", async () => {
      expect(Math.max(...ordinary(m.perStep))).toBeLessThan(1_000);
    });
  },
);
