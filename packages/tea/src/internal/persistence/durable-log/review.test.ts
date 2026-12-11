import { expect, it } from "vitest";
import { z } from "zod";
import { defineMachine, logState, logUpdates } from "../../../index";
import { memoryJournal } from "../../../mem";
import { eventSourcedStore } from "../../../persistence";
import { run } from "../../../promise";

const state = z.object({ _tag: z.literal("counting"), count: z.number() });
const message = z.object({ _tag: z.literal("inc") });
const initial = { _tag: "counting" as const, count: 0 };
const inc = { _tag: "inc" as const };
const counter = (by = 1) =>
  defineMachine({
    types: {
      model: {} as z.infer<typeof state>,
      msg: {} as z.infer<typeof message>,
    },
    init: (loaded) => [loaded ?? initial, []],
    update: { counting: { inc: (s) => [{ ...s, count: s.count + by }, []] } },
  });
const options = { state, message, command: z.never(), ctx: undefined };

it("reports step States across multiple checkpoints and inside a range", async () => {
  const store = eventSourcedStore(memoryJournal(), {
    ...options,
    state: state.transform((s) => ({ ...s, count: s.count + 100 })),
    snapshotEvery: 3,
  });
  const machine = counter();
  const live = await run(machine, { store }).ready;
  const counts = [];
  for (let i = 0; i < 7; i++) {
    await live.dispatch(inc);
    counts.push(live.getState().count);
  }
  await live.stop();

  const log = await store.readLog();
  expect(counts).toEqual([101, 102, 203, 204, 205, 306, 307]);
  expect(logUpdates(machine, log).map((row) => row.state.count)).toEqual(
    counts,
  );
  expect(
    logUpdates(machine, log, { fromSeq: 4, toSeq: 6 }).map(
      (row) => row.state.count,
    ),
  ).toEqual(counts.slice(3, 6));
});

it("refuses wake when the deployed identity would now ignore an applied message", async () => {
  const journal = memoryJournal();
  const open = () => eventSourcedStore(journal, options);
  const machine = counter();
  const live = await run(machine, { store: open() }).ready;
  await live.dispatch(inc);
  expect(live.getState().count).toBe(1);
  await live.stop();

  const changed = {
    ...machine,
    identity: { ofState: () => "new-request", ofMsg: () => "old-request" },
  };
  await expect(
    run(changed, { store: open(), onError: () => {} }).ready,
  ).rejects.toThrow(/applied.*ignores/);
});

it("replays only the tail after a legacy side-stream checkpoint on each wake", async () => {
  const journal = memoryJournal();
  const records = [
    { _tag: "birth", at: 0, state: initial, owed: [], timers: [] },
    ...[1, 2, 3].flatMap((count) => [
      { _tag: "message", at: 0, id: String(count), msg: inc },
      {
        _tag: "applied",
        sourceId: String(count),
        state: { ...initial, count },
        owed: [],
        timers: [],
      },
    ]),
  ];
  const frame = (record: (typeof records)[number], i: number) =>
    JSON.stringify({ protocol: 2, seq: i + 1, record, snapshot: null });
  const [first, ...rest] = records.map(frame);
  if (first === undefined) throw new Error("missing birth");
  await journal.append(JSON.stringify(["default", "log"]), [first, ...rest]);
  await journal.append(JSON.stringify(["default", "checkpoint"]), [
    JSON.stringify({
      protocol: 2,
      snapshot: { through: 4, state: { ...initial, count: 2 } },
    }),
  ]);

  const open = () =>
    eventSourcedStore(journal, { ...options, snapshotEvery: 3 });
  const store = open();
  expect(
    logUpdates(counter(10), await store.readLog()).map(
      (row) => row.state.count,
    ),
  ).toEqual([10, 2, 12]);

  for (const expected of [12, 22, 32]) {
    const live = await run(counter(10), {
      store: open(),
    }).ready;
    expect(live.getState().count).toBe(expected);
    await live.dispatch(inc);
    await live.stop();
  }

  // Simulate a crash after admission and before the applied record was written.
  await open().appendMessage({
    _tag: "message",
    id: "interrupted",
    at: 0,
    msg: inc,
  });
  for (let i = 0; i < 2; i++) {
    const resumed = await run(counter(10), { store: open() }).ready;
    expect(resumed.getState().count).toBe(52);
    await resumed.stop();
  }
  expect(
    logUpdates(counter(10), await store.readLog()).map(
      (row) => row.state.count,
    ),
  ).toEqual([10, 2, 12, 22, 32, 42, 52]);
});

it("logState sees a fenced writer's commits on subsequent reads", async () => {
  const journal = memoryJournal({ fenced: true });
  const open = () =>
    eventSourcedStore(journal, { ...options, fenced: true, snapshotEvery: 2 });
  const reader = open();
  const machine = counter();
  const writer = await run(machine, {
    store: open(),
    onError: (error) => {
      throw error;
    },
  }).ready;
  try {
    await writer.dispatch(inc);
    expect(await logState(machine, reader)).toMatchObject({ count: 1 });
    await writer.dispatch(inc);
    await writer.dispatch(inc);
    expect(
      logUpdates(machine, await reader.readLog()).at(-1)?.state.count,
    ).toBe(3);
    expect(await logState(machine, reader)).toMatchObject({ count: 3 });
  } finally {
    await writer.stop();
  }
});

it("logUpdates returns an earlier range before an incompatible message", async () => {
  const store = eventSourcedStore(memoryJournal(), options);
  const writer = await run(counter(), { store }).ready;
  for (const msg of [inc, inc, inc]) await writer.dispatch(msg);
  await writer.stop();
  const deployed = counter();
  const incompatible = {
    ...deployed,
    update: {
      counting: {
        inc: (s: typeof initial) => {
          if (s.count >= 2) throw new Error("old format");
          return [{ ...s, count: s.count + 1 }, []] as const;
        },
      },
    },
  };
  const log = await store.readLog();
  expect(
    logUpdates(incompatible, log, { fromSeq: 2, toSeq: 2 }).map(
      (row) => row.state.count,
    ),
  ).toEqual([2]);
  expect(() => logUpdates(incompatible, log)).toThrow("old format");
});
