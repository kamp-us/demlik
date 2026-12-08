/**
 * The user's job: a machine on `eventSourcedStore` runs 10,000 transitions with a 16 KB State,
 * owing Cmds and answering them as it goes, and never holds its history. While it runs the store
 * keeps the records after its latest checkpoint; a cold wake reads the latest checkpoint and what
 * follows it; `readLog` is still the whole history, read when asked.
 *
 * Akka Persistence, "Snapshotting": "During recovery, the persistent actor is using the latest
 * saved snapshot to initialize the state. Thereafter the events after the snapshot are replayed
 * using the event handler to recover the persistent actor to its current (i.e. latest) state."
 *
 * The counters are the journal's own: records and bytes a spy journal hands back, and the records
 * the store's read model holds. Nothing here measures time or heap, so it does not flake.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { fakeDoSqlStorage } from "../../__fixtures__/do-sql-storage";
import { doJournal } from "../../do/do-journal";
import {
  Cmd,
  defineMachine,
  deliveryIdOf,
  type LoggedStore,
  owed,
} from "../../index";
import { memoryJournal } from "../../mem";
import { fileJournal } from "../../node";
import { run } from "../../promise";
import type { Journal } from "../journal";
import { projectLog } from "./durable-log/projection";
import { createLogStore } from "./log-store";
import { stateOf } from "./state-of.fixture";

const EVERY = 100; // the default `snapshotEvery`
/** 10,000 transitions, then enough more that the wake has a tail after its checkpoint, not an empty one. */
const TRANSITIONS = 10_000 + 41;
const STATE_BYTES = 16 * 1024;
/** Admission, applied record and one confirmation: the most records a transition writes. */
const RECORDS_PER_TRANSITION = 3;
/** Records held, or read, for a log that has run any length: the tail since a checkpoint, plus slack. */
const TAIL = RECORDS_PER_TRANSITION * EVERY + 10;

const work = Cmd.define("work", {
  input: z.object({}),
  ok: z.string(),
  err: [],
});
const job = Cmd.define("job", {
  input: z.object({ key: z.string() }),
  ok: z.string(),
  err: [],
});
const workCmd = z.object({ _tag: z.literal(work.cmdType) });
const jobCmd = z.object({ _tag: z.literal(job.cmdType), key: z.string() });
const malformed = z.object({ _tag: z.literal("malformed_result") });
const state = z.object({
  count: z.number(),
  done: z.number(),
  pad: z.string(),
});
type State = z.infer<typeof state>;
const options = {
  state,
  message: z.discriminatedUnion("_tag", [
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
      error: malformed,
      at: z.number(),
    }),
    z.object({
      _tag: z.literal(job.okType),
      cmd: jobCmd,
      value: z.string(),
      at: z.number(),
    }),
    z.object({
      _tag: z.literal(job.errType),
      cmd: jobCmd,
      error: malformed,
      at: z.number(),
    }),
  ]),
  command: z.union([workCmd, jobCmd]),
};

/** `tick` owes a `work` Cmd answered at once, and every 50th also a `job` that stays owed until answered. */
const machine = () =>
  defineMachine({
    types: { model: {} as State, msg: {} as { readonly _tag: "tick" } },
    cmds: [work, job],
    init: (loaded) => [
      loaded ?? { count: 0, done: 0, pad: "p".repeat(STATE_BYTES - 64) },
      [],
    ],
    update: {
      tick: (s) => {
        const count = s.count + 1;
        return [
          { ...s, count },
          count % 50 === 0 ? [work({}), job({ key: `j${count}` })] : [work({})],
        ];
      },
      work_ok: (s) => [{ ...s, done: s.done + 1 }, []],
      work_err: (s) => [s, []],
      job_ok: (s) => [{ ...s, done: s.done + 1 }, []],
      job_err: (s) => [s, []],
    },
  });

/** A journal that counts what it hands back and what it stores, by stream. */
function spied(inner: Journal) {
  const tally = { reads: 0, entries: 0, bytes: 0, appends: 0, logRecords: 0 };
  const journal: Journal = {
    async read(stream, after) {
      const result = await inner.read(stream, after);
      tally.reads += 1;
      if (result._tag === "read")
        for (const entry of result.entries) {
          tally.entries += 1;
          tally.bytes += entry.record.length;
        }
      return result;
    },
    async append(stream, records) {
      const ack = await inner.append(stream, records);
      if (ack._tag === "appended") {
        tally.appends += 1;
        if (stream === JSON.stringify(["default", "log"]))
          tally.logRecords += records.length;
      }
      return ack;
    },
    close: () => inner.close(),
  };
  return {
    journal,
    tally,
    reset() {
      tally.reads = 0;
      tally.entries = 0;
      tally.bytes = 0;
      tally.appends = 0;
    },
  };
}

type Storage = {
  /** A handle with nothing cached, over the same stored records. */
  open(): Journal;
  close(): void;
};
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});
const storages: Record<"memory" | "file" | "do", () => Storage> = {
  memory: () => {
    const journal = memoryJournal();
    return { open: () => journal, close() {} };
  },
  // A Durable Object's SQLite storage; a handle over `reopen()` is a wake with nothing cached.
  do: () => {
    const fake = fakeDoSqlStorage();
    return {
      open: () => doJournal(fake.reopen().storage),
      close: () => fake.dispose(),
    };
  },
  file: () => {
    const dir = mkdtempSync(join(tmpdir(), "tea-bounded-"));
    dirs.push(dir);
    return { open: () => fileJournal(dir), close() {} };
  },
};

type Handed = { readonly id: number; readonly cmd: z.infer<typeof jobCmd> };
type Store = LoggedStore<
  State,
  z.infer<typeof options.message>,
  z.infer<typeof options.command>
>;
async function boot(store: Store) {
  const handed: Handed[] = [];
  const live = await run(machine(), {
    store,
    interpret: {
      work: async (_cmd, { ok }) => ok("ok"),
      job: async (cmd, ctx) => {
        handed.push({ id: deliveryIdOf(ctx) as number, cmd });
        return owed();
      },
    },
    onError: () => {},
  }).ready;
  return { live, handed };
}

describe.each(["memory", "file", "do"] as const)(
  "%s journal: 10,000 transitions at 16 KB State",
  { timeout: 600_000 },
  (kind) => {
    it("holds the records since its checkpoint while it runs, and a cold wake reads the checkpoint and what follows it", async () => {
      const storage = storages[kind]();
      const writer = spied(storage.open());
      const made = createLogStore(writer.journal, options);
      const { live, handed: parked } = await boot(made.store);
      let held = 0;
      const answered: Handed[] = [];
      // Every applied step adds one to `count` (a tick) or to `done` (an answer).
      const steps = () => live.getState().count + live.getState().done;
      while (steps() < TRANSITIONS) {
        await live.dispatch({ _tag: "tick" });
        held = Math.max(held, made.held().records);
        // Answer a job once three newer ones are owed, so owed work always crosses checkpoints.
        while (parked.length > 3) {
          const next = parked.shift() as Handed;
          await live.dispatch(job.ok(next.cmd, "v", 1), { answerTo: next.id });
          answered.push(next);
        }
      }
      await live.stop();
      const owedAtEnd = parked.map(({ id }) => id);
      expect(owedAtEnd).toHaveLength(3);
      expect(answered.length).toBeGreaterThan(90);
      console.info(JSON.stringify({ journal: kind, heldRecordsMax: held }));
      // The store's read model never held more than the tail since a checkpoint.
      expect(held).toBeLessThanOrEqual(TAIL);

      // `readLog` is still the whole history, read when asked.
      const log = await made.store.readLog();
      expect(log.records).toHaveLength(writer.tally.logRecords);
      expect(log.records.map(({ seq }) => seq)).toEqual(
        Array.from({ length: log.records.length }, (_, i) => i + 1),
      );
      expect(log.version).toBe(writer.tally.logRecords);
      expect(log.records.length).toBeGreaterThan(TRANSITIONS * 2);
      const full = projectLog(log);
      if ("_tag" in full) throw new Error("the whole log must fold");

      // Wake three times over the same storage, each with nothing cached.
      for (let wake = 1; wake <= 3; wake++) {
        const reader = spied(storage.open());
        const cold = createLogStore(reader.journal, options);
        const { live: woken, handed } = await boot(cold.store);
        console.info(
          JSON.stringify({
            journal: kind,
            wake,
            reads: reader.tally.reads,
            entries: reader.tally.entries,
            bytes: reader.tally.bytes,
            held: cold.held().records,
          }),
        );
        // A wake reads the newest record (it says where the checkpoint is), then the checkpoint and
        // the records after it, and writes nothing.
        expect(reader.tally.reads).toBe(3);
        expect(reader.tally.entries).toBeLessThanOrEqual(2 + TAIL);
        expect(reader.tally.bytes).toBeLessThanOrEqual(
          (2 + TAIL) * 2 * STATE_BYTES,
        );
        expect(reader.tally.appends).toBe(0);
        expect(cold.held().records).toBeLessThanOrEqual(TAIL);
        // What it recovered is what a fold of the whole log says.
        const seen = cold.inspect().projection;
        const fold = machine() as never;
        expect(stateOf(fold, seen)).toEqual(stateOf(fold, full));
        for (const field of [
          "version",
          "birth",
          "pending",
          "owed",
          "high",
          "applied",
          "through",
          "timers",
        ] as const)
          expect(seen[field], field).toEqual(full[field]);
        expect(seen.owed.map(({ id }) => id)).toEqual(owedAtEnd);
        // Its owed deliveries are handed out again, with the same ids, once each.
        expect(handed.map(({ id }) => id)).toEqual(owedAtEnd);
        await woken.stop();
        expect(reader.tally.appends).toBe(0);
      }
      storage.close();
    });
  },
);
