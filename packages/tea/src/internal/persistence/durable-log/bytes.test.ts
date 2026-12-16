/**
 * A checkpoint is also due by bytes (ADR 0050). A wake reads the latest checkpoint and every frame
 * after it, so the count of messages bounds that tail only while the messages are small: a run of
 * a few very large messages reaches the memory of a Durable Object long before it reaches
 * `snapshotEvery`. `snapshotEveryBytes` bounds the tail by what it holds.
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { eventSourcedStore } from "../../../persistence";
import { memoryJournal } from "../../journal";
import {
  copyStorage,
  createStorage,
  durableLog,
} from "../durable-store.fixture";
import { messageId } from "./format";

const options = {
  state: z.object({ n: z.number() }),
  message: z.object({
    _tag: z.literal("go"),
    n: z.number(),
    text: z.string(),
  }),
  command: z.never(),
  snapshotEvery: 100,
  snapshotEveryBytes: 1_000_000,
};

/** The store opened with `snapshotEveryBytes` as given, or its default when `null`. */
async function born(snapshotEveryBytes: number | null = 1_000_000) {
  const { snapshotEveryBytes: _limit, ...rest } = options;
  const disk = createStorage();
  const log = durableLog(disk, {
    ...rest,
    ...(snapshotEveryBytes === null ? {} : { snapshotEveryBytes }),
  });
  await log.store.commitStep({
    _tag: "birth",
    at: 0,
    state: { n: 0 },
    cmds: [],
    timers: [],
  });
  return { disk, ...log };
}

/** Admit and apply the `i`th message, `size` characters of `char`. */
async function apply(store: Store, i: number, size: number, char = "x") {
  const id = messageId("caller", `m${i}`);
  await store.appendMessage({
    _tag: "message",
    id,
    at: 1,
    msg: { _tag: "go", n: i, text: char.repeat(size) },
  } as never);
  await store.commitStep({
    _tag: "applied",
    sourceId: id,
    state: { n: i },
    cmds: [],
    timers: [],
  });
}
type Store = Awaited<ReturnType<typeof born>>["store"];
const snapshotAfter = async (store: Store) =>
  (await store.readLog()).snapshot?.through ?? null;

describe("a checkpoint is due by bytes", () => {
  it("a window of heavy messages takes its checkpoint by bytes, long before the count", async () => {
    const { store } = await born();
    // Each message is 300 KB: the log holds 900 KB after three, 1.2 MB after four.
    for (let i = 1; i <= 3; i++) {
      await apply(store, i, 300_000);
      expect(await snapshotAfter(store), `after message ${i}`).toBeNull();
    }
    await apply(store, 4, 300_000);
    // Frames: birth, then a message and a step for each. The fourth message is frame 8.
    expect(await snapshotAfter(store)).toBe(8);
  });

  it("without the bytes row the same window takes none, as the count has not been reached", async () => {
    const { store } = await born(Number.MAX_SAFE_INTEGER);
    for (let i = 1; i <= 6; i++) await apply(store, i, 300_000);
    expect(await snapshotAfter(store)).toBeNull();
  });

  it("counts a checkpoint's frames from the checkpoint, so the next step does not take another", async () => {
    const { store } = await born();
    for (let i = 1; i <= 4; i++) await apply(store, i, 300_000);
    expect(await snapshotAfter(store)).toBe(8);
    // The checkpoint's own frame holds the State and is not counted: two messages of 300 KB
    // are well under the limit again.
    for (let i = 5; i <= 6; i++) await apply(store, i, 300_000);
    expect(await snapshotAfter(store)).toBe(8);
    await apply(store, 7, 300_000);
    // Messages 5, 6 and 7 are 900 KB, and the checkpoint frame itself is not counted.
    expect(await snapshotAfter(store)).toBe(8);
    await apply(store, 8, 300_000);
    expect(await snapshotAfter(store)).toBe(16);
  });

  it("counts bytes, not characters", async () => {
    const { store } = await born();
    // 400,000 characters of two bytes each.
    await apply(store, 1, 400_000, "é");
    await apply(store, 2, 400_000, "é");
    expect(await snapshotAfter(store)).toBe(4);
  });

  it("is on by default, at 3,000,000 bytes", async () => {
    const { store } = await born(null);
    await apply(store, 1, 1_200_000);
    await apply(store, 2, 1_200_000);
    // 2.4 MB of frames are under the limit; the third message carries it to 3.6 MB.
    expect(await snapshotAfter(store)).toBeNull();
    await apply(store, 3, 1_200_000);
    expect(await snapshotAfter(store)).toBe(6);
  });

  it("is counted again by a store that wakes, from the same frames", async () => {
    const { disk, store, inspect } = await born();
    for (let i = 1; i <= 3; i++) await apply(store, i, 300_000);
    const coldDisk = copyStorage(disk);
    const cold = durableLog(coldDisk, options);
    expect(cold.inspect().projection.bytes).toBe(inspect().projection.bytes);
    expect(inspect().projection.bytes).toBeGreaterThan(900_000);
    // The wake carries on from there: the next step is the one that takes the checkpoint.
    await apply(cold.store, 4, 300_000);
    expect(await snapshotAfter(cold.store)).toBe(8);
    // After a checkpoint, a store that wakes from it and one that wrote it agree.
    for (const i of [5, 6]) await apply(cold.store, i, 100_000);
    const again = durableLog(copyStorage(coldDisk), options);
    expect(again.inspect().projection).toEqual(cold.inspect().projection);
  });

  it("refuses a limit that is not a positive safe integer", () => {
    for (const bad of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])
      expect(
        () =>
          eventSourcedStore(memoryJournal(), {
            ...options,
            snapshotEveryBytes: bad,
          }),
        String(bad),
      ).toThrow("snapshotEveryBytes must be a positive safe integer");
  });
});
