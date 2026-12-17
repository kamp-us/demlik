/**
 * The user's job: read a stored run's history and see, for every step, the Msg, the State after it
 * and the Cmds that step started, without waking the run and without matching Msgs by identity.
 * The run is 250 ticks and the answers to the work they asked for, over two boots and a checkpoint
 * every 100 steps; the same `tick` Msg, equal by content, starts a different Cmd each third time.
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  Cmd,
  defineMachine,
  logBirth,
  logStepCount,
  logSteps,
  logUpdates,
} from "../../index";
import { memoryJournal } from "../../mem";
import { eventSourcedStore } from "../../persistence/index";
import { run } from "../../promise";
import type { Journal } from "../journal";
import { durableWindow } from "./durable-log/format";
import { createLogStore } from "./log-store";

const work = Cmd.define("work", {
  input: z.object({ n: z.number() }),
  ok: z.string(),
  err: [],
});
const logKey = JSON.stringify(["default", "log"]);
const workCmd = z.object({ _tag: z.literal(work.cmdType), n: z.number() });
const state = z.object({ count: z.number(), answered: z.number() });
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
      error: z.object({
        _tag: z.literal("malformed_result"),
        issues: z.array(z.object({ path: z.string(), message: z.string() })),
      }),
      at: z.number(),
    }),
  ]),
  command: workCmd,
};

/** Every third `tick` asks for work numbered by its count; an answer asks for nothing. */
const machine = (asks: boolean) =>
  defineMachine({
    types: { model: {} as State, msg: {} as { readonly _tag: "tick" } },
    cmds: [work],
    init: (loaded) => [loaded ?? { count: 0, answered: 0 }, []],
    update: {
      tick: (s) => {
        const count = s.count + 1;
        return [
          { ...s, count },
          asks && count % 3 === 0 ? [work({ n: count })] : [],
        ];
      },
      work_ok: (s) => [{ ...s, answered: s.answered + 1 }, []],
      work_err: (s) => [s, []],
    },
  });

describe("logUpdates: each step's Cmds", () => {
  it("gives every step the Cmds the log recorded for it, across a restart and checkpoints", async () => {
    const journal = memoryJournal();
    const handed: number[] = [];
    const boot = () =>
      run(machine(true), {
        store: eventSourcedStore(journal, options),
        interpret: {
          work: async (cmd, { ok }) => {
            handed.push(cmd.n);
            return ok("done");
          },
        },
        onError: (error) => {
          throw error;
        },
      }).ready;

    const first = await boot();
    for (let at = 0; at < 120; at++) await first.dispatch({ _tag: "tick" });
    await first.stop();
    const second = await boot();
    for (let at = 120; at < 250; at++) await second.dispatch({ _tag: "tick" });
    await second.stop();

    const log = await eventSourcedStore(journal, options).readLog();
    // 250 ticks, and an answer to each of the 83 works they asked for.
    expect(log.snapshot).not.toBeNull();
    const rows = logUpdates(machine(true), log);
    expect(rows).toHaveLength(250 + 83);
    expect(rows.map(({ seq }) => seq)).toEqual(
      Array.from({ length: rows.length }, (_, i) => i + 1),
    );

    // A tick whose count is a multiple of three started exactly one work, numbered by it; every
    // other step, answers included, started nothing.
    for (const { event, state: after, cmds } of rows)
      expect(cmds).toEqual(
        event._tag === "tick" && after.count % 3 === 0
          ? [work({ n: after.count })]
          : [],
      );
    const started = rows.flatMap(({ cmds }) => cmds.map(({ n }) => n));
    expect(started).toHaveLength(83);
    expect(new Set(started).size).toBe(83);
    // They are the Cmds the run handed to its handler, in order, across the restart.
    expect(started).toEqual(handed);

    // A range keeps the Cmds of the rows it keeps.
    const middle = logUpdates(machine(true), log, { fromSeq: 100, toSeq: 140 });
    expect(middle).toEqual(rows.slice(99, 140));
    expect(middle.some(({ cmds }) => cmds.length > 0)).toBe(true);
  });

  it("shows what the run asked for, not what today's update asks for", async () => {
    const journal = memoryJournal();
    const rt = await run(machine(true), {
      store: eventSourcedStore(journal, options),
      interpret: { work: async (_cmd, { ok }) => ok("done") },
      onError: (error) => {
        throw error;
      },
    }).ready;
    for (let at = 0; at < 30; at++) await rt.dispatch({ _tag: "tick" });
    await rt.stop();

    // The machine deployed since no longer asks for work at all.
    const log = await eventSourcedStore(journal, options).readLog();
    const then = logUpdates(machine(true), log);
    const now = logUpdates(machine(false), log);
    expect(then.flatMap(({ cmds }) => cmds)).toHaveLength(10);
    expect(now.map(({ cmds }) => cmds)).toEqual(then.map(({ cmds }) => cmds));
    expect(now.map(({ state }) => state)).toEqual(
      then.map(({ state }) => state),
    );
  });
});

/** A journal that counts the entries each read hands back. */
function metered(inner: Journal) {
  const seen = { entries: 0, bytes: 0, reads: 0 };
  const journal: Journal = {
    ...(inner.ranged === undefined ? {} : { ranged: inner.ranged }),
    async read(stream, after, limit) {
      const result = await inner.read(stream, after, limit);
      if (result._tag === "read") {
        seen.reads += 1;
        seen.entries += result.entries.length;
        for (const { record } of result.entries)
          seen.bytes += new TextEncoder().encode(record).byteLength;
      }
      return result;
    },
    append: (stream, records) => inner.append(stream, records),
    close: () => inner.close(),
  };
  return { journal, seen };
}

async function written(ticks: number, snapshotEvery: number) {
  const inner = memoryJournal();
  const store = eventSourcedStore(inner, { ...options, snapshotEvery });
  const rt = await run(machine(true), {
    store,
    interpret: { work: async (_cmd, { ok }) => ok("done") },
    onError: (error) => {
      throw error;
    },
  }).ready;
  for (let at = 0; at < ticks; at++) await rt.dispatch({ _tag: "tick" });
  await rt.stop();
  return { inner, snapshotEvery };
}

const collected = async <T>(steps: AsyncIterable<T>) => {
  const all: T[] = [];
  for await (const step of steps) all.push(step);
  return all;
};

describe("logSteps: the same steps, read from a window of the journal", () => {
  it("gives any range the steps logUpdates gives it, across checkpoints", async () => {
    const { inner, snapshotEvery } = await written(100, 7);
    const whole = await eventSourcedStore(inner, {
      ...options,
      snapshotEvery,
    }).readLog();
    expect(whole.checkpoints?.length).toBeGreaterThan(5);
    const updates = logUpdates(machine(true), whole);
    expect(updates).toHaveLength(100 + 33);
    const store = eventSourcedStore(inner, { ...options, snapshotEvery });
    for (const range of [
      undefined,
      { fromSeq: 1, toSeq: 1 },
      { fromSeq: 50 },
      { fromSeq: 52, toSeq: 52 },
      { fromSeq: 60, toSeq: 90 },
      { toSeq: 20 },
      { fromSeq: updates.length },
      { fromSeq: 40, toSeq: 39 },
    ]) {
      const read = await collected(logSteps(machine(true), store, range));
      expect(
        read.map(({ messageBytes: _message, bytes: _bytes, ...step }) => step),
      ).toEqual(logUpdates(machine(true), whole, range));
      for (const step of read)
        expect(step.bytes).toBeGreaterThan(step.messageBytes);
    }
  });

  it("counts the bytes the journal holds for a step: its message and the commit that applied it", async () => {
    const { inner, snapshotEvery } = await written(60, 7);
    const frames = new Map<string, { message: number; applied: number }>();
    const stored = await inner.read(logKey, 0);
    if (stored._tag !== "read") throw new Error("unreadable");
    const sizeOf = (record: string) =>
      new TextEncoder().encode(record).byteLength;
    for (const { record } of stored.entries) {
      const frame = JSON.parse(record) as {
        record: { _tag: string; id?: string; sourceId?: string };
      };
      const id = frame.record.id ?? frame.record.sourceId;
      if (id === undefined) continue;
      const entry = frames.get(id) ?? { message: 0, applied: 0 };
      if (frame.record._tag === "message") entry.message = sizeOf(record);
      if (frame.record._tag === "applied") entry.applied = sizeOf(record);
      frames.set(id, entry);
    }
    const store = eventSourcedStore(inner, { ...options, snapshotEvery });
    const read = await collected(logSteps(machine(true), store));
    const held = [...frames.values()].filter(({ applied }) => applied > 0);
    expect(
      read.map(({ messageBytes, bytes }) => [messageBytes, bytes]),
    ).toEqual(held.map(({ message, applied }) => [message, message + applied]));
    const checkpointed = read.filter(
      ({ bytes, messageBytes }) => bytes - messageBytes > 400,
    );
    expect(checkpointed.length).toBeGreaterThan(0);
  });

  it("reads the same entries from a log of any length", async () => {
    const cost = async (ticks: number) => {
      const { inner, snapshotEvery } = await written(ticks, 10);
      const { journal, seen } = metered(inner);
      const store = eventSourcedStore(journal, { ...options, snapshotEvery });
      const total = await logStepCount(store);
      seen.entries = 0;
      seen.bytes = 0;
      const tail = await collected(
        logSteps(machine(true), store, { fromSeq: total - 4, toSeq: total }),
      );
      expect(tail.map(({ seq }) => seq)).toEqual([
        total - 4,
        total - 3,
        total - 2,
        total - 1,
        total,
      ]);
      return { entries: seen.entries };
    };
    const short = await cost(100);
    const long = await cost(400);
    expect(long.entries).toBe(short.entries);
    expect(long.entries).toBeLessThan(60);
  });

  it("reads a step far from the head without reading the log", async () => {
    const { inner, snapshotEvery } = await written(400, 10);
    const { journal, seen } = metered(inner);
    const store = eventSourcedStore(journal, { ...options, snapshotEvery });
    const read = await collected(
      logSteps(machine(true), store, { fromSeq: 205, toSeq: 207 }),
    );
    expect(read.map(({ seq }) => seq)).toEqual([205, 206, 207]);
    const all = await inner.read(logKey, 0);
    const length = all._tag === "read" ? all.entries.length : 0;
    expect(length).toBeGreaterThan(900);
    expect(seen.entries).toBeLessThan(length / 4);
  });

  it("reads the first steps without walking the checkpoints that follow them", async () => {
    const cost = async (ticks: number) => {
      const { inner, snapshotEvery } = await written(ticks, 10);
      const { journal, seen } = metered(inner);
      const store = eventSourcedStore(journal, { ...options, snapshotEvery });
      const head = await collected(
        logSteps(machine(true), store, { fromSeq: 1, toSeq: 3 }),
      );
      expect(head.map(({ seq }) => seq)).toEqual([1, 2, 3]);
      return seen.entries;
    };
    expect(await cost(400)).toBe(await cost(100));
  });

  it("walks the checkpoints to a step once, however many reads start there", async () => {
    const { inner, snapshotEvery } = await written(400, 10);
    const { journal, seen } = metered(inner);
    const store = eventSourcedStore(journal, { ...options, snapshotEvery });
    const readAt = async () => {
      seen.entries = 0;
      const read = await collected(
        logSteps(machine(true), store, { fromSeq: 105, toSeq: 106 }),
      );
      expect(read.map(({ seq }) => seq)).toEqual([105, 106]);
      return seen.entries;
    };
    const first = await readAt();
    const second = await readAt();
    expect(second).toBeLessThan(first / 2);
  });

  it("counts steps without folding them, and reads nothing from an empty log", async () => {
    const { inner, snapshotEvery } = await written(100, 7);
    const store = eventSourcedStore(inner, { ...options, snapshotEvery });
    expect(await logStepCount(store)).toBe(133);
    const empty = eventSourcedStore(memoryJournal(), options);
    expect(await logStepCount(empty)).toBe(0);
    expect(await collected(logSteps(machine(true), empty))).toEqual([]);
  });

  it("reads the birth alone: its State, its provenance and the bytes its frame holds", async () => {
    const { inner, snapshotEvery } = await written(40, 7);
    const { journal, seen } = metered(inner);
    const store = eventSourcedStore(journal, { ...options, snapshotEvery });
    const born = await logBirth(store);
    expect(born?.state).toEqual({ count: 0, answered: 0 });
    expect(born?.provenance).toBeUndefined();
    const first = await inner.read(logKey, 0, 1);
    if (first._tag !== "read") throw new Error("unreadable");
    expect(born?.bytes).toBe(
      new TextEncoder().encode(first.entries[0]?.record ?? "").byteLength,
    );
    expect(seen.entries).toBe(1);
    expect(
      await logBirth(eventSourcedStore(memoryJournal(), options)),
    ).toBeNull();
  });

  it("refuses a store that does not read a window", async () => {
    const { inner, snapshotEvery } = await written(5, 7);
    const { [durableWindow]: _window, ...plain } = createLogStore(inner, {
      ...options,
      snapshotEvery,
    }).store;
    await expect(collected(logSteps(machine(true), plain))).rejects.toThrow(
      "eventSourcedStore",
    );
  });
});
