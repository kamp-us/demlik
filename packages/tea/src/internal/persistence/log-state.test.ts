/**
 * The user's job: read a stored run's current State in one call, without waking it and without
 * folding its history from birth. The run is 1,041 steps over two boots; its first 100 steps are a
 * Msg that today's `update` refuses, all of them before a checkpoint. A read costs the newest
 * checkpoint and what follows it, however long the log is, and gives the State a wake would start
 * from.
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { defineMachine, logState, logUpdates } from "../../index";
import { memoryJournal } from "../../mem";
import { eventSourcedStore } from "../../persistence/index";
import { run } from "../../promise";
import type { Journal } from "../journal";

const EVERY = 100; // the default `snapshotEvery`
const state = z.object({ count: z.number(), legacy: z.number() });
type State = z.infer<typeof state>;
const message = z.discriminatedUnion("_tag", [
  z.object({ _tag: z.literal("tick") }),
  z.object({ _tag: z.literal("legacy") }),
]);
type Msg = z.infer<typeof message>;
const options = { state, message, command: z.never(), snapshotEvery: EVERY };

const machineWith = (legacy: (s: State) => State) =>
  defineMachine({
    types: { model: {} as State, msg: {} as Msg },
    init: (loaded) => [loaded ?? { count: 0, legacy: 0 }, []],
    update: {
      tick: (s) => [{ ...s, count: s.count + 1 }, []],
      legacy: (s) => [legacy(s), []],
    },
  });
/** The code that wrote the run: it counts a `legacy` Msg. */
const before = machineWith((s) => ({ ...s, legacy: s.legacy + 1 }));
/** The code deployed now: it has dropped what a `legacy` Msg did. */
const now = machineWith(() => {
  throw new Error("legacy is gone");
});

/** What the journal hands back, by call and by record. */
function counted(inner: Journal) {
  const tally = { reads: 0, entries: 0 };
  const journal: Journal = {
    async read(stream, after) {
      const result = await inner.read(stream, after);
      tally.reads += 1;
      if (result._tag === "read") tally.entries += result.entries.length;
      return result;
    },
    append: (stream, records) => inner.append(stream, records),
    close: () => inner.close(),
  };
  return { journal, tally };
}

async function writeRun(journal: Journal) {
  const boot = () =>
    run(before, {
      store: eventSourcedStore(journal, options),
      onError: (error) => {
        throw error;
      },
    }).ready;
  const first = await boot();
  for (let at = 0; at < 100; at++) await first.dispatch({ _tag: "legacy" });
  for (let at = 0; at < 400; at++) await first.dispatch({ _tag: "tick" });
  await first.stop();
  const second = await boot();
  for (let at = 0; at < 541; at++) await second.dispatch({ _tag: "tick" });
  await second.stop();
}

describe("logState", () => {
  it("reads a long run's State from its newest checkpoint, and it is the State a wake starts from", async () => {
    const journal = memoryJournal();
    await writeRun(journal);
    const expected = { count: 941, legacy: 100 };

    const reader = counted(journal);
    const read = await logState(
      now,
      eventSourcedStore(reader.journal, options),
    );
    expect(read).toEqual(expected);
    // The newest record, the checkpoint and what follows it: a few hundred records, of the
    // 2,000 and more the log holds.
    const whole = await eventSourcedStore(journal, options).readLog();
    expect(whole.records.length).toBeGreaterThan(2 * 1041);
    expect(reader.tally.entries).toBeLessThanOrEqual(3 * EVERY + 12);
    expect(reader.tally.reads).toBe(3);

    // It is what a wake starts from...
    const woken = await run(now, {
      store: eventSourcedStore(journal, options),
      onError: (error) => {
        throw error;
      },
    }).ready;
    expect(woken.getState()).toEqual(read);
    await woken.stop();
    // ...and what the machine that wrote the log folds from birth.
    expect(logUpdates(before, whole).at(-1)?.state).toEqual(read);
    // Today's `update` refuses the first 100 steps, so a fold from birth with it cannot be read:
    // `logState` never runs them.
    expect(() => logUpdates(now, whole)).toThrow("legacy is gone");
  });

  it("does not fold a message that is admitted and not yet applied", async () => {
    const journal = memoryJournal();
    await writeRun(journal);
    const store = eventSourcedStore(journal, options);
    await store.appendMessage({
      _tag: "message",
      id: "later",
      at: 1,
      msg: { _tag: "tick" },
    });
    expect(await logState(now, store)).toEqual({ count: 941, legacy: 100 });
  });

  it("answers null for a log nothing has written to", async () => {
    const store = eventSourcedStore(memoryJournal(), options);
    expect(await logState(now, store)).toBeNull();
  });
});
