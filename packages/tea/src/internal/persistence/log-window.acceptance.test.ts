/**
 * The user's job: a Durable Object runs a long-lived agent whose messages are large, and an
 * operator reads its State (`logState`) while it runs. A woken run holds the log it replayed
 * and the read opens its own copy of the same log, so two windows are in memory at once. Both
 * must stay far from the 128 MB a Durable Object gets.
 *
 * ADR 0050: a checkpoint is due when the frames after the last one reach `snapshotEveryBytes`
 * (default 3,000,000), so a window is at most that and one step. Measured on messages of many
 * small rows, the shape that costs most memory per byte, a woken run holds its window about 9
 * times over and a read about 4.4 times: 13.5 times together, 40 MB for 3 MB.
 *
 * Memory is the heap after a forced collection, as in `log-cost.acceptance.test.ts`.
 */
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { defineMachine, logSteps } from "../../index";
import { run } from "../../promise";
import { memoryJournal } from "../journal";
import { eventSourcedStore } from "./log-store";

setFlagsFromString("--expose_gc");
const collect = runInNewContext("gc") as () => void;
const heapUsed = () => {
  collect();
  collect();
  return process.memoryUsage().heapUsed;
};

const MB = 1_000_000;
/** What two windows may hold together: well under a third of the 128 MB an object gets. */
const TWO_WINDOWS = 48 * MB;
/** The default `snapshotEveryBytes`: the tail a log reaches before it carries a checkpoint. */
const LIMIT = 3 * MB;
/** About 100 KB of JSON: 1,300 small rows, the shape that costs most memory per byte held. */
const rows = (turn: number) =>
  Array.from({ length: 1_300 }, (_, i) => ({
    id: turn * 10_000 + i,
    label: `row ${i}`,
    ok: i % 2 === 0,
    tags: ["a", "b"],
  }));

const options = {
  state: z.object({ turns: z.number() }),
  message: z.object({
    _tag: z.literal("turn"),
    rows: z.array(
      z.object({
        id: z.number(),
        label: z.string(),
        ok: z.boolean(),
        tags: z.array(z.string()),
      }),
    ),
  }),
  command: z.never(),
};
const machine = defineMachine({
  types: {
    model: {} as { turns: number },
    msg: {} as {
      _tag: "turn";
      rows: readonly {
        id: number;
        label: string;
        ok: boolean;
        tags: readonly string[];
      }[];
    },
  },
  init: (loaded) => [loaded ?? { turns: 0 }, []],
  update: { turn: (s) => [{ turns: s.turns + 1 }, []] },
});

describe(
  "the log a Durable Object holds at the most the bytes row allows",
  { timeout: 120_000 },
  () => {
    it("holds two windows of it, a woken run's and a read's, in under 48 MB", async () => {
      const journal = memoryJournal();
      const onError = (error: unknown) => {
        throw error;
      };
      const written = await run(machine, {
        store: eventSourcedStore(journal, options),
        onError,
      }).ready;
      const frames = async () => {
        const read = await journal.read(JSON.stringify(["default", "log"]), 0);
        if (read._tag !== "read") throw new Error("the log is unreadable");
        return read.entries.map(({ record }) => record);
      };
      const checkpoints = async () =>
        (await frames()).filter(
          (record) => (JSON.parse(record) as { snapshot: unknown }).snapshot,
        ).length;
      const bytes = async () =>
        (await frames()).reduce((sum, record) => sum + record.length, 0);
      // The most a window holds: write until one more step would carry the checkpoint the
      // default takes at LIMIT, so the log reaches the limit without having taken one.
      let turns = 0;
      let turn = 0;
      while ((await bytes()) + turn < LIMIT) {
        await written.dispatch({ _tag: "turn", rows: rows(turns++) });
        turn = Math.max(turn, (await bytes()) / turns);
      }
      const tail = await bytes();
      expect(await checkpoints()).toBe(0);
      await written.stop();

      const base = heapUsed();
      const woken = await run(machine, {
        store: eventSourcedStore(journal, options),
        onError,
      }).ready;
      const live = heapUsed();
      const reader = eventSourcedStore(journal, options);
      const read = await reader.readLog();
      const both = heapUsed();
      if (process.env.TEA_LOG_COST)
        process.stderr.write(
          `${JSON.stringify({ turns, tail, wokenWindow: live - base, readWindow: both - live, records: read.records.length })}\n`,
        );

      // A woken run holds under 10 times the bytes it replayed, a read under 5 (ADR 0050).
      expect(live - base).toBeLessThan(10 * tail);
      expect(both - live).toBeLessThan(5 * tail);
      expect(both - base).toBeLessThan(TWO_WINDOWS);
      // The next step is the one that carries a checkpoint: this window is the most the
      // default lets a log hold.
      await woken.dispatch({ _tag: "turn", rows: rows(turns) });
      expect(await checkpoints()).toBe(1);
      await woken.stop();
    });
  },
);

/**
 * The user's job: an operator reads a long run's trace, every step of a log many times the
 * size of a window, in the Durable Object that holds the run. `logSteps` reads the steps a few
 * frames at a time, so what it holds is the same for a log of 10 windows or 100.
 */
describe(
  "reading every step of a log many windows long",
  { timeout: 120_000 },
  () => {
    it("holds one window of it, not the log", async () => {
      const journal = memoryJournal();
      const written = await run(machine, {
        store: eventSourcedStore(journal, options),
        onError: (error) => {
          throw error;
        },
      }).ready;
      const turns = 400;
      for (let turn = 0; turn < turns; turn++)
        await written.dispatch({ _tag: "turn", rows: rows(turn) });
      await written.stop();
      const frames = await journal.read(JSON.stringify(["default", "log"]), 0);
      if (frames._tag !== "read") throw new Error("the log is unreadable");
      const total = frames.entries.reduce(
        (sum, { record }) => sum + record.length,
        0,
      );
      expect(total).toBeGreaterThan(8 * LIMIT);

      const store = eventSourcedStore(journal, options);
      const base = heapUsed();
      let peak = 0;
      let steps = 0;
      for await (const step of logSteps(machine, store)) {
        steps += 1;
        if (steps % 25 === 0) peak = Math.max(peak, heapUsed() - base);
        expect(step.seq).toBe(steps);
      }
      expect(steps).toBe(turns);
      if (process.env.TEA_LOG_COST)
        process.stderr.write(`${JSON.stringify({ total, peak })}\n`);
      // A window of the log and a step's message and State, never the log.
      expect(peak).toBeLessThan(2 * LIMIT);
      expect(peak).toBeLessThan(total / 4);
    });
  },
);
