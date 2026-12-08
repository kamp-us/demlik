/**
 * A wake starts where the log's newest frame says the newest checkpoint is, and trusts nothing it
 * has not checked: the frame it names must carry an anchor that installs and folds cleanly, or the
 * wake reads the whole log. A stale, missing, torn or forged pointer or anchor costs a longer read,
 * never a wrong State, because the log alone decides and the full fold is the arbiter.
 *
 * Akka Persistence, "Snapshotting": "A recovery where no saved snapshot matches the specified
 * SnapshotSelectionCriteria will replay all journaled events."
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { defineMachine } from "../../index";
import { memoryJournal } from "../../mem";
import type { Journal } from "../journal";
import { durableView, messageId } from "./durable-log/format";
import { projectLog } from "./durable-log/projection";
import { createLogStore } from "./log-store";
import { stateOf } from "./state-of.fixture";

const options = {
  state: z.object({ n: z.number() }),
  message: z.object({ _tag: z.literal("go"), n: z.number() }),
  command: z.object({ _tag: z.literal("work"), n: z.number() }),
  snapshotEvery: 2,
};
/** The steps `written` commits by hand: each `go` sets `n`. */
const machine = defineMachine({
  types: {
    model: {} as { n: number },
    msg: {} as { _tag: "go"; n: number },
  },
  init: () => [{ n: 0 }, []],
  update: { go: (_s, m) => [{ n: m.n }, []] },
});
/** Wake a store over `journal` the way the engine does, and return the State it stands for. */
async function woken(
  store: ReturnType<
    typeof createLogStore<{ n: number }, { _tag: "go"; n: number }, Cmd>
  >,
) {
  await store.store[durableView].recover();
  return stateOf(machine, store.inspect().projection);
}
type Cmd = { _tag: "work"; n: number };
const logKey = JSON.stringify(["default", "log"]);
const checkpointKey = JSON.stringify(["default", "checkpoint"]);

/** Nine applied messages at cadence 2: checkpoint frames at the 2nd, 4th, 6th and 8th. */
async function written(): Promise<readonly string[]> {
  const journal = memoryJournal();
  const { store } = createLogStore(journal, options);
  await store.commitStep({
    _tag: "birth",
    at: 0,
    state: { n: 0 },
    cmds: [],
    timers: [],
  });
  for (let i = 1; i <= 9; i++) {
    const id = messageId("caller", `m${i}`);
    await store.appendMessage({
      _tag: "message",
      id,
      at: 1,
      msg: { _tag: "go", n: i },
    });
    await store.commitStep({
      _tag: "applied",
      sourceId: id,
      state: { n: i },
      cmds: i % 2 === 0 ? [] : [{ _tag: "work", n: i }],
      timers: [],
    });
  }
  const all = await journal.read(logKey, 0);
  if (all._tag !== "read") throw new Error("read failed");
  return all.entries.map((entry) => entry.record);
}

type Frame = Record<string, unknown> & { seq: number };
const frames = (records: readonly string[]) =>
  records.map((record) => JSON.parse(record) as Frame);
const newest = (records: readonly string[]) => frames(records).length;

/** A journal over `records`, with a reading tally, and optionally what 0.39 wrote beside them. */
async function over(
  records: readonly (string | Frame)[],
  sibling?: string,
): Promise<{
  journal: Journal;
  read(): { entries: number };
}> {
  const base = memoryJournal();
  const [first, ...rest] = records.map((r) =>
    typeof r === "string" ? r : JSON.stringify(r),
  );
  if (first !== undefined) await base.append(logKey, [first, ...rest]);
  if (sibling !== undefined) await base.append(checkpointKey, [sibling]);
  const tally = { entries: 0 };
  return {
    journal: {
      ...base,
      async read(stream, after, limit) {
        const result = await base.read(stream, after, limit);
        if (result._tag === "read") tally.entries += result.entries.length;
        return result;
      },
    },
    read: () => tally,
  };
}

/** What a wake recovers, and that it equals the fold of the whole log. */
async function wakes(journal: Journal) {
  const whole = projectLog(
    await createLogStore(journal, options, "full").store.readLog(),
  );
  if ("_tag" in whole) throw new Error("the whole log must fold");
  const wake = createLogStore(journal, options);
  expect(await woken(wake)).toEqual({ n: 9 });
  const seen = wake.inspect().projection;
  expect(stateOf(machine, whole)).toEqual({ n: 9 });
  for (const field of [
    "version",
    "pending",
    "owed",
    "high",
    "applied",
    "through",
  ] as const)
    expect(seen[field], field).toEqual(whole[field]);
  return wake;
}

describe("a wake reads from the checkpoint the newest frame names", () => {
  it("reads the newest record, the checkpoint and what follows it, and holds no more", async () => {
    const records = await written();
    const { journal, read } = await over(records);
    const wake = createLogStore(journal, options);
    expect(await woken(wake)).toEqual({ n: 9 });
    // The newest record (19), then the checkpoint (17) and the two after it: four of 19.
    expect(records).toHaveLength(19);
    expect(read().entries).toBe(4);
    expect(wake.held().records).toBe(4);
    await wakes(journal);
  });

  it("every frame names the newest checkpoint, and a checkpoint frame names itself", async () => {
    const all = frames(await written());
    const pointers = all.map((frame) => frame.checkpointAt ?? null);
    const checkpoints = all.flatMap((frame) =>
      frame.anchor === undefined ? [] : [frame.seq],
    );
    expect(checkpoints).toEqual([5, 9, 13, 17]);
    // Nothing is named before the first checkpoint; from it on, the newest one so far.
    expect(pointers.slice(0, 4)).toEqual([null, null, null, null]);
    expect(pointers.slice(4, 8)).toEqual([5, 5, 5, 5]);
    expect(pointers.at(-1)).toBe(17);
  });
});

describe("a pointer or an anchor that cannot be trusted costs a longer read, never a wrong State", () => {
  it("a stale pointer, to an older checkpoint, replays more and is right", async () => {
    const all = frames(await written());
    const last = all.at(-1) as Frame;
    all[all.length - 1] = { ...last, checkpointAt: 9 };
    const { journal, read } = await over(all);
    await wakes(journal);
    expect(read().entries).toBeGreaterThan(newest(await written()) - 10);
  });

  it.each([
    ["a pointer to a frame that is not a checkpoint", 6],
    ["a pointer past the head", 400],
    ["a pointer of zero", 0],
    ["a pointer that is not a number", "9"],
    ["a pointer that is not an integer", 9.5],
  ])("%s", async (_name, pointer) => {
    const all = frames(await written());
    const last = all.at(-1) as Frame;
    all[all.length - 1] = { ...last, checkpointAt: pointer };
    const { journal } = await over(all);
    await wakes(journal);
  });

  it("a newest frame with no pointer, as 0.39 wrote it, is read whole", async () => {
    const all = frames(await written());
    const last = all.at(-1) as Frame;
    const { checkpointAt: _, ...bare } = last;
    all[all.length - 1] = bare as Frame;
    const { journal, read } = await over(all);
    await wakes(journal);
    // The newest record, then the whole log, then the sibling stream.
    expect(read().entries).toBeGreaterThanOrEqual(all.length);
  });

  const forged: readonly [
    string,
    (anchor: Record<string, unknown>) => unknown,
  ][] = [
    ["an anchor that is not an object", () => "x"],
    [
      "an owed id past the high-water",
      (a) => ({
        ...a,
        high: 0,
        owed: [{ _tag: "effect_owed", id: 7, effect: { _tag: "work", n: 1 } }],
      }),
    ],
    [
      "a pending admission past the frame",
      (a) => ({
        ...a,
        pending: [
          {
            seq: 99,
            record: {
              _tag: "message",
              id: "x",
              at: 1,
              msg: { _tag: "go", n: 1 },
            },
          },
        ],
      }),
    ],
    ["a baseline past the applied count", (a) => ({ ...a, baseline: 99 })],
    ["a high-water below the ids it owes", (a) => ({ ...a, high: -1 })],
    [
      "an owed delivery the schema rejects",
      (a) => ({
        ...a,
        owed: [{ _tag: "effect_owed", id: 1, effect: { _tag: "nope" } }],
      }),
    ],
  ];
  it.each(forged)("%s", async (_name, forge) => {
    const all = frames(await written());
    const frame = all.find((f) => f.seq === 17) as Frame;
    const index = all.indexOf(frame);
    all[index] = {
      ...frame,
      anchor: forge(frame.anchor as Record<string, unknown>),
    };
    const { journal } = await over(all);
    await wakes(journal);
  });

  it("a torn anchor frame is refused as torn bytes, never half-read", async () => {
    const records = [...(await written())];
    records[16] = (records[16] as string).slice(0, 40);
    const { journal } = await over(records);
    await expect(woken(createLogStore(journal, options))).rejects.toThrow();
  });

  it("anything in the sibling checkpoint stream is ignored by a wake that starts at a checkpoint", async () => {
    const records = await written();
    for (const junk of ["{", "null", JSON.stringify({ protocol: 9 })]) {
      const { journal } = await over(records, junk);
      const wake = createLogStore(journal, options);
      expect(await woken(wake)).toEqual({ n: 9 });
    }
  });
});
