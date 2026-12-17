/**
 * The user's job: a host deletes the frames of a long log that no restart reads, and the log it
 * keeps still answers what the whole one answered. `logRetainFrom(store)` says where the keeping
 * starts, and a journal that has dropped everything below it must give the same State, the same
 * owed deliveries and the same answer to a repeated message id, through a restart and the
 * checkpoints that follow.
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  Cmd,
  defineMachine,
  logLedger,
  logOwed,
  logRetainFrom,
  logState,
  owed,
} from "../../index";
import { memoryJournal } from "../../mem";
import { eventSourcedStore } from "../../persistence/index";
import { run } from "../../promise";
import type { Journal, JournalRead } from "../journal";
import { messageId } from "./durable-log/format";

const work = Cmd.define("work", {
  input: z.object({ n: z.number() }),
  ok: z.string(),
  err: [],
});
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
  snapshotEvery: 7,
};

const machine = defineMachine({
  types: { model: {} as State, msg: {} as { readonly _tag: "tick" } },
  cmds: [work],
  init: (loaded) => [loaded ?? { count: 0, answered: 0 }, []],
  update: {
    tick: (s) => {
      const count = s.count + 1;
      return [{ ...s, count }, [work({ n: count })]];
    },
    work_ok: (s) => [{ ...s, answered: s.answered + 1 }, []],
    work_err: (s) => [s, []],
  },
});

const boot = (journal: Journal, every: number) =>
  run(machine, {
    store: eventSourcedStore(journal, options),
    interpret: {
      work: async (cmd, { ok }) => (cmd.n % every === 0 ? ok("done") : owed()),
    },
    onError: (error) => {
      throw error;
    },
  }).ready;

const STREAM = JSON.stringify(["default", "log"]);

/** A journal that can delete what a host has dropped, as a host's journal does, and refuses a read that begins below the first frame it still holds. */
function droppingJournal(inner: Journal) {
  let floor = 1;
  const journal: Journal = {
    ...(inner.ranged === undefined ? {} : { ranged: inner.ranged }),
    read: async (stream, after, limit) =>
      after + 1 < floor
        ? {
            _tag: "journal_io",
            operation: "read",
            uncertain: false,
            message: `frames below ${floor} were dropped`,
          }
        : ((await inner.read(stream, after, limit)) as JournalRead),
    append: inner.append.bind(inner),
    close: inner.close.bind(inner),
  };
  return {
    journal,
    drop: (below: number) => {
      floor = Math.max(floor, below);
    },
    firstHeld: () => floor,
  };
}

describe("logRetainFrom: where a restart starts reading", () => {
  it("is 1 for a log with no checkpoint and for a log nothing has written to", async () => {
    const journal = memoryJournal();
    expect(await logRetainFrom(eventSourcedStore(journal, options))).toBe(1);
    const rt = await boot(journal, 1);
    for (let at = 0; at < 3; at++) await rt.dispatch({ _tag: "tick" });
    expect(await logRetainFrom(eventSourcedStore(journal, options))).toBe(1);
    await rt.stop();
  });

  it("is below the newest checkpoint, the same for the store that writes and for a fresh one", async () => {
    const journal = memoryJournal();
    const writing = eventSourcedStore(journal, options);
    const rt = await run(machine, {
      store: writing,
      interpret: { work: async (_cmd, { ok }) => ok("done") },
      onError: (error) => {
        throw error;
      },
    }).ready;
    let last = 1;
    for (let at = 0; at < 40; at++) {
      await rt.dispatch({ _tag: "tick" });
      const from = await logRetainFrom(writing);
      expect(from).toBeGreaterThanOrEqual(last);
      last = from;
    }
    expect(last).toBeGreaterThan(20);
    expect(await logRetainFrom(eventSourcedStore(journal, options))).toBe(last);
    const head = await journal.read(STREAM, Number.MAX_SAFE_INTEGER);
    const newest = await journal.read(
      STREAM,
      (head._tag === "read" ? head.head : 1) - 1,
    );
    const checkpoint = JSON.parse(
      newest._tag === "read" ? (newest.entries.at(-1)?.record ?? "{}") : "{}",
    ).checkpointAt;
    expect(last).toBeLessThan(checkpoint);
    await rt.stop();
  });

  it("leaves a log that restarts the same, whatever below it is dropped", async () => {
    const whole = memoryJournal();
    const kept = droppingJournal(whole);
    const first = await boot(kept.journal, 3);
    for (let at = 0; at < 60; at++) await first.dispatch({ _tag: "tick" });
    await first.stop();
    const store = () => eventSourcedStore(kept.journal, options);
    const from = await logRetainFrom(store());
    expect(from).toBeGreaterThan(40);
    const before = {
      state: await logState(machine, store()),
      owed: await logOwed(store()),
      whole: logLedger(
        await eventSourcedStore(whole, options).readLog(),
      ).surviving(),
    };
    expect(before.owed).toEqual(before.whole);

    kept.drop(from);
    expect(await logState(machine, store())).toEqual(before.state);
    expect(await logOwed(store())).toEqual(before.owed);

    // The kept log restarts, owes the same deliveries to their handlers again, writes more and
    // checkpoints again, and what it keeps below the new checkpoint can go too.
    const second = await boot(kept.journal, 5);
    for (let at = 0; at < 60; at++) await second.dispatch({ _tag: "tick" });
    await second.stop();
    const next = await logRetainFrom(store());
    expect(next).toBeGreaterThan(from);
    const expected = {
      state: await logState(machine, eventSourcedStore(whole, options)),
      owed: logLedger(
        await eventSourcedStore(whole, options).readLog(),
      ).surviving(),
    };
    expect(await logState(machine, store())).toEqual(expected.state);
    expect(await logOwed(store())).toEqual(expected.owed);
    kept.drop(next);
    expect(await logState(machine, store())).toEqual(expected.state);
    expect(await logOwed(store())).toEqual(expected.owed);
    expect(kept.firstHeld()).toBe(next);
  });

  it("keeps the commit a repeated step answers from, which can sit below the newest checkpoint", async () => {
    const stateOf = (n: number) => ({ count: n, answered: 0 });
    const store = (journal: Journal) => eventSourcedStore(journal, options);
    const whole = memoryJournal();
    const kept = droppingJournal(whole);
    const live = store(kept.journal);
    await live.commitStep({
      _tag: "birth",
      at: 0,
      state: stateOf(0),
      cmds: [],
      timers: [],
    });
    const commit = async (n: number) => {
      const sourceId = messageId("caller", `m${n}`);
      await live.appendMessage({
        _tag: "message",
        id: sourceId,
        at: 1,
        msg: { _tag: "tick" },
      });
      return live.commitStep({
        _tag: "applied",
        sourceId,
        state: stateOf(n),
        cmds: [],
        timers: [],
      });
    };
    for (let n = 1; n <= 30; n++) await commit(n);
    const floor = await logRetainFrom(store(kept.journal));
    const head = await whole.read(STREAM, Number.MAX_SAFE_INTEGER);
    expect(floor).toBeGreaterThan(1);
    expect(head._tag === "read" && floor < head.head).toBe(true);

    // A step already on the log answers from its commit, whatever the checkpoint says it has folded.
    const repeat = async (journal: Journal, n: number) =>
      store(journal).commitStep({
        _tag: "applied",
        sourceId: messageId("caller", `m${n}`),
        state: stateOf(n),
        cmds: [],
        timers: [],
      });
    const window = [24, 25, 26, 27, 28, 29, 30];
    const reference = [];
    for (const n of window) reference.push(await repeat(whole, n));
    kept.drop(floor);
    for (const [i, n] of window.entries())
      expect(await repeat(kept.journal, n)).toEqual(reference[i]);
    expect(await logState(machine, store(kept.journal))).toEqual(stateOf(30));
  });

  it("wakes from the checkpoint before the newest when the newest one's anchor does not decode, though the frames below both are dropped", async () => {
    const whole = memoryJournal();
    const kept = droppingJournal(whole);
    const rt = await boot(kept.journal, 3);
    for (let at = 0; at < 60; at++) await rt.dispatch({ _tag: "tick" });
    await rt.stop();
    const store = (journal: Journal) => eventSourcedStore(journal, options);
    const reference = {
      state: await logState(machine, store(whole)),
      owed: await logOwed(store(whole)),
    };
    const floor = await logRetainFrom(store(kept.journal));
    kept.drop(floor);

    const head = await whole.read(STREAM, Number.MAX_SAFE_INTEGER);
    const last = head._tag === "read" ? head.head : 0;
    const frames = await whole.read(STREAM, floor - 1);
    const newest = Math.max(
      ...(frames._tag === "read" ? frames.entries : []).flatMap(
        ({ seq, record }) =>
          JSON.parse(record).anchor === undefined ||
          JSON.parse(record).anchor === null
            ? []
            : [seq],
      ),
    );
    const checkpoints = (frames._tag === "read" ? frames.entries : []).flatMap(
      ({ seq, record }) => (JSON.parse(record).anchor ? [seq] : []),
    );
    expect(checkpoints.length).toBeGreaterThan(1);
    expect(floor).toBeLessThanOrEqual(checkpoints.at(-2) ?? 0);
    expect(newest).toBeGreaterThan(floor);
    expect(newest).toBeLessThanOrEqual(last);
    const spoiled: Journal = {
      ...(kept.journal.ranged === undefined
        ? {}
        : { ranged: kept.journal.ranged }),
      read: async (stream, after, limit) => {
        const result = await kept.journal.read(stream, after, limit);
        return result._tag !== "read"
          ? result
          : {
              ...result,
              entries: result.entries.map((entry) =>
                entry.seq === newest
                  ? {
                      ...entry,
                      record: JSON.stringify({
                        ...JSON.parse(entry.record),
                        anchor: {},
                      }),
                    }
                  : entry,
              ),
            };
      },
      append: kept.journal.append.bind(kept.journal),
      close: kept.journal.close.bind(kept.journal),
    };

    expect(await logState(machine, store(spoiled))).toEqual(reference.state);
    expect(await logOwed(store(spoiled))).toEqual(reference.owed);
    const second = await boot(spoiled, 5);
    await second.dispatch({ _tag: "tick" });
    await second.stop();
  });

  it("is 1 for a store that is not made by eventSourcedStore", async () => {
    const custom = {
      logged: true as const,
      load: async () => {
        throw new Error("held");
      },
      save: async () => {
        throw new Error("held");
      },
      migrate: (raw: unknown) => raw as never,
      readLog: async () => ({
        version: 0,
        records: [],
        snapshot: null,
        timers: [],
      }),
      appendMessage: async () => {
        throw new Error("unused");
      },
      commitStep: async () => {
        throw new Error("unused");
      },
      confirmEffect: async () => {
        throw new Error("unused");
      },
      checkpoint: async () => false,
    };
    expect(await logRetainFrom(custom as never)).toBe(1);
  });
});
