/**
 * A checkpoint frame carries what a wake needs beyond State: the admissions not yet consumed, the
 * deliveries still owed and the delivery high-water, as they stood before the frame's own record.
 * A cold store installs that, folds the frame and what follows, so these must survive exactly, in
 * the form they were written.
 */
import { expect, it } from "vitest";
import { z } from "zod";
import {
  copyStorage,
  createStorage,
  durableLog,
} from "../durable-store.fixture";
import { durableView, messageId } from "./format";

const options = {
  state: z.object({ n: z.number() }),
  message: z.object({ _tag: z.literal("go"), n: z.number() }),
  command: z.object({ _tag: z.literal("work"), n: z.number() }),
  snapshotEvery: 1,
};
const admit = (id: string, n = 0) =>
  ({
    _tag: "message",
    id: messageId("caller", id),
    at: 1,
    msg: { _tag: "go", n },
  }) as const;

it("installs the pending admissions, the owed deliveries and the high-water a checkpoint was written at", async () => {
  const disk = createStorage();
  const { store } = durableLog(disk, options);
  await store.commitStep({
    _tag: "birth",
    at: 0,
    state: { n: 0 },
    cmds: [],
    timers: [],
  });
  await store.appendMessage(admit("a"));
  await store.appendMessage(admit("b", 2));
  // Applying `a` owes delivery 1 and, with `snapshotEvery: 1`, its frame is a checkpoint with `b` still pending.
  const first = await store.commitStep({
    _tag: "applied",
    sourceId: messageId("caller", "a"),
    state: { n: 1 },
    cmds: [{ _tag: "work", n: 1 }],
    timers: [],
  });
  expect(first.owed.map(({ id }) => id)).toEqual([1]);
  const cold = durableLog(copyStorage(disk), options);
  const recovered = await cold.store[durableView].recover();
  expect(recovered).toMatchObject({
    birth: true,
    state: { n: 1 },
    pending: [{ id: messageId("caller", "b"), msg: { n: 2 } }],
    owed: [{ id: 1, effect: { _tag: "work", n: 1 } }],
  });
  // The store holds the admissions the anchor carried (`a`, consumed by the frame, and `b`) and the frame.
  expect(cold.held()).toMatchObject({ records: 3 });
  // It carries on from there: `b` applies, and the next delivery takes the next id.
  const next = await cold.store.commitStep({
    _tag: "applied",
    sourceId: messageId("caller", "b"),
    state: { n: 3 },
    cmds: [{ _tag: "work", n: 3 }],
    timers: [],
  });
  expect(next.owed.map(({ id }) => id)).toEqual([2]);
  expect(await cold.store.confirmEffect(1)).toMatchObject({ confirmed: true });
  expect(await cold.store[durableView].recover()).toMatchObject({
    owed: [{ id: 2 }],
  });
});
