/**
 * A repeated caller id is told apart for the window a checkpoint carries: the sources consumed since
 * the previous checkpoint, which is at least `snapshotEvery` applied messages. An older repeat is a
 * new message. SQS FIFO states the same trade: "within a 5-minute deduplication window, only one
 * instance of a message with the same deduplication ID is processed and delivered."
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { defineMachine } from "../../../index";
import { memoryJournal } from "../../../mem";
import { eventSourcedStore } from "../../../persistence";
import { run } from "../../../promise";
import {
  copyStorage,
  createStorage,
  durableLog,
} from "../durable-store.fixture";
import { messageId } from "./format";

const options = {
  state: z.object({ n: z.number() }),
  message: z.object({ _tag: z.literal("go"), n: z.number() }),
  command: z.never(),
  snapshotEvery: 2,
};
const admit = (id: string) =>
  ({
    _tag: "message",
    id: messageId("caller", id),
    at: 1,
    msg: { _tag: "go", n: 1 },
  }) as const;

describe("the repeat window", () => {
  it("tells a repeat apart from a message consumed since the previous checkpoint, live and after a wake", async () => {
    const disk = createStorage();
    const { store } = durableLog(disk, options);
    await store.commitStep({
      _tag: "birth",
      at: 0,
      state: { n: 0 },
      cmds: [],
      timers: [],
    });
    // Six applied messages, a checkpoint after every second: m1..m6, checkpoints after m2, m4, m6.
    for (let i = 1; i <= 6; i++) {
      await store.appendMessage(admit(`m${i}`));
      await store.commitStep({
        _tag: "applied",
        sourceId: messageId("caller", `m${i}`),
        state: { n: i },
        cmds: [],
        timers: [],
      });
    }
    const asked = async (target: typeof store, id: string) =>
      (await target.appendMessage(admit(id))).appended;
    // The newest two were consumed since the previous checkpoint: repeats.
    expect(await asked(store, "m6")).toBe(false);
    expect(await asked(store, "m5")).toBe(false);
    // A cold wake has the same window, from the checkpoint alone.
    const cold = durableLog(copyStorage(disk), options).store;
    expect(await asked(cold, "m6")).toBe(false);
    expect(await asked(cold, "m5")).toBe(false);
    // Older than the window: a new message, and the whole log still folds.
    expect(await asked(store, "m1")).toBe(true);
    const log = await store.readLog();
    expect(
      log.records.filter(({ record }) => record._tag === "message"),
    ).toHaveLength(7);
  });

  it("a manual checkpoint never shrinks the window below snapshotEvery", async () => {
    const { store } = durableLog(createStorage(), {
      ...options,
      snapshotEvery: 3,
    });
    await store.commitStep({
      _tag: "birth",
      at: 0,
      state: { n: 0 },
      cmds: [],
      timers: [],
    });
    // m1..m3 close a window (the automatic checkpoint); m4 alone is then checkpointed by hand: the
    // request rides on the next applied commit, m5.
    const apply = async (i: number) => {
      await store.appendMessage(admit(`m${i}`));
      await store.commitStep({
        _tag: "applied",
        sourceId: messageId("caller", `m${i}`),
        state: { n: i },
        cmds: [],
        timers: [],
      });
    };
    for (let i = 1; i <= 4; i++) await apply(i);
    expect(await store.checkpoint()).toBe(true);
    await apply(5);
    for (const id of ["m5", "m4", "m3"])
      expect((await store.appendMessage(admit(id))).appended, id).toBe(false);
    expect((await store.appendMessage(admit("m1"))).appended).toBe(true);
  });

  it("through the engine: a repeat inside the window folds once, one outside it folds again", async () => {
    const journal = memoryJournal();
    const machine = () =>
      defineMachine({
        types: {
          model: {} as { n: number },
          msg: {} as { _tag: "go"; n: number },
        },
        init: (loaded) => [loaded ?? { n: 0 }, []],
        update: { go: (s, m) => [{ n: s.n + m.n }, []] },
      });
    const boot = () =>
      run(machine(), {
        store: eventSourcedStore(journal, options),
        onError: () => {},
      }).ready;
    const first = await boot();
    for (let i = 1; i <= 6; i++)
      await first.dispatch({ _tag: "go", n: 1 }, { id: `m${i}` });
    await first.stop();
    const woken = await boot();
    expect(woken.getState().n).toBe(6);
    await woken.dispatch({ _tag: "go", n: 1 }, { id: "m6" });
    expect(woken.getState().n).toBe(6);
    await woken.dispatch({ _tag: "go", n: 1 }, { id: "m1" });
    expect(woken.getState().n).toBe(7);
    await woken.stop();
  });
});

describe("commit retries share the admission window", () => {
  it.each([
    "applied",
    "receipt",
  ] as const)("returns the retained %s commitment live and cold, then names the window when it expires", async (kind) => {
    const disk = createStorage();
    const made = durableLog(disk, options);
    const { store } = made;
    await store.commitStep({
      _tag: "birth",
      at: 0,
      state: { n: 0 },
      cmds: [],
      timers: [],
    });
    const applied = (i: number) =>
      ({
        _tag: "applied",
        sourceId: messageId("caller", `m${i}`),
        state: { n: i },
        cmds: [],
        timers: [],
      }) as const;
    const retry =
      kind === "receipt"
        ? ({
            _tag: "receipt",
            sourceId: messageId("caller", "m5"),
            disposition: "rejected",
          } as const)
        : applied(5);
    for (let i = 1; i <= 6; i++) {
      await store.appendMessage(admit(`m${i}`));
      await store.commitStep(
        i === 5 && kind === "receipt"
          ? {
              _tag: "receipt",
              sourceId: retry.sourceId,
              disposition: "ignored",
            }
          : applied(i),
      );
    }
    await store.checkpoint();
    const cold = durableLog(copyStorage(disk), options).store;
    const version = (await store.readLog()).version;
    for (const target of [store, cold]) {
      expect((await target.appendMessage(admit("m5"))).appended).toBe(false);
      // m5's frame holds no checkpoint, so the stored commitment carries no State (ADR 0049).
      expect(await target.commitStep(retry)).toEqual({ version, owed: [] });
    }
    // The manual request rides on m7; m9 is the next checkpoint, and m5 is behind both.
    for (let i = 7; i <= 9; i++) {
      await store.appendMessage(admit(`m${i}`));
      await store.commitStep(applied(i));
    }
    const expired = durableLog(copyStorage(disk), options).store;
    for (const target of [store, expired])
      await expect(target.commitStep(retry)).rejects.toThrow(
        /outside.*window/i,
      );
  });
});

it("a newer pending admission takes precedence over an older settled commitment with the same id", async () => {
  const journal = memoryJournal();
  const settings = { ...options, snapshotEvery: 1 };
  const first = eventSourcedStore(journal, settings);
  await first.commitStep({
    _tag: "birth",
    at: 0,
    state: { n: 0 },
    cmds: [],
    timers: [],
  });
  const input = admit("reused");
  await first.appendMessage(input);
  const step = {
    _tag: "applied",
    sourceId: input.id,
    state: { n: 1 },
    cmds: [],
    timers: [],
  } as const;
  await first.commitStep(step);
  // A valid log may reuse a consumed id; its current pending admission owns the next commit.
  expect(
    await journal.append(JSON.stringify(["default", "log"]), [
      JSON.stringify({ protocol: 2, seq: 4, record: input, snapshot: null }),
    ]),
  ).toMatchObject({ _tag: "appended" });
  const cold = eventSourcedStore(journal, settings);
  expect(await cold.commitStep({ ...step, state: { n: 2 } })).toMatchObject({
    state: { n: 2 },
  });
  expect((await cold.readLog()).records).toHaveLength(5);
});

it("readLog keeps full history when an expired source id is admitted again and still pending", async () => {
  const journal = memoryJournal();
  const store = eventSourcedStore(journal, { ...options, snapshotEvery: 1 });
  await store.commitStep({
    _tag: "birth",
    at: 0,
    state: { n: 0 },
    cmds: [],
    timers: [],
  });
  // Every commit is a checkpoint; the window a frame carries lags by one, so `a` is behind `c`.
  for (const [id, n] of [
    ["a", 1],
    ["b", 2],
    ["c", 3],
  ] as const) {
    const message = admit(id);
    await store.appendMessage(message);
    await store.commitStep({
      _tag: "applied",
      sourceId: message.id,
      state: { n },
      cmds: [],
      timers: [],
    });
  }
  expect((await store.appendMessage(admit("a"))).appended).toBe(true);
  const log = await store.readLog();
  expect(log.version).toBe(8);
  expect(log.records.map(({ seq }) => seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  expect(log.records.at(-1)?.record).toEqual(admit("a"));
  expect(log.snapshot).toEqual({ through: 6, state: { n: 3 } });
});
