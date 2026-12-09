import { expect, test, vi } from "vitest";
import { z } from "zod";
import {
  defineMachine,
  deliveryIdOf,
  type LogStep,
  logUpdates,
} from "../index";
import {
  type Msg,
  machine,
  options,
  type State,
  type Upload,
} from "../internal/persistence/durable-host.fixture";
import { viewOf } from "../internal/persistence/durable-log/format";
import {
  copyStorage,
  createStorage,
  durableStore,
  onStorageWrite,
  readFrame,
  seedFrame,
  storedLog,
  storedLogs,
} from "../internal/persistence/durable-store.fixture";
import { wokenState } from "../internal/persistence/state-of.fixture";
import { run } from "../promise";

const input = (id: string) =>
  ({
    _tag: "message",
    id: JSON.stringify(["caller", id]),
    at: 1,
    msg: { _tag: "picked", file: id },
  }) as const;
const birth = {
  _tag: "birth",
  at: 0,
  state: { files: [], uploaded: [] },
  cmds: [],
  timers: [],
} satisfies LogStep<State, Msg, Upload>;

test("one atomic Map write stores all deliveries and the source receipt, and not the State; retries return original deliveries", async () => {
  const disk = createStorage();
  const store = durableStore(disk, options);
  await store.commitStep(birth);
  const source = await store.appendMessage(input("one"));
  const before = await store.readLog();
  expect(before.records.map(({ record }) => record._tag)).toEqual([
    "birth",
    "message",
  ]);
  const cmds = [
    { _tag: "upload", file: "one" },
    { _tag: "upload", file: "two" },
  ] as const;
  const step = {
    _tag: "applied",
    sourceId: source.entry.record.id,
    state: { files: ["one"], uploaded: [] },
    cmds,
    timers: [],
  } satisfies LogStep<State, Msg, Upload>;
  let writes = 0;
  onStorageWrite(disk, () => {
    writes += 1;
  });
  const committed = await store.commitStep(step);
  expect(writes).toBe(1);
  expect(committed.owed).toEqual(
    cmds.map((effect, index) => ({ id: index + 1, effect })),
  );
  const after = await store.readLog();
  expect(after.records.at(-1)?.record).toMatchObject({
    _tag: "applied",
    sourceId: step.sourceId,
    owed: [{ id: 1 }, { id: 2 }],
  });
  expect(after.records.at(-1)?.record).not.toHaveProperty("state");
  expect(await store.commitStep({ ...step, cmds: [] })).toEqual(committed);
  expect(writes).toBe(1);
  await store.confirmEffect(2);
  await store.confirmEffect(1);
  expect((await store.confirmEffect(2)).confirmed).toBe(false);
  const second = await store.appendMessage(input("two"));
  expect(
    (
      await store.commitStep({
        ...step,
        sourceId: second.entry.record.id,
        cmds: [cmds[0]],
      })
    ).owed[0]?.id,
  ).toBe(3);
  await expect(
    store.save({ files: ["replacement"], uploaded: [] }),
  ).rejects.toThrow();
  await expect(store.save(step.state)).rejects.toThrow("commitStep");
});

test("manual and automatic checkpoints share an applied-message baseline and retain queries and receipts", async () => {
  const disk = createStorage();
  const store = durableStore(disk, { ...options, snapshotEvery: 3 });
  await store.commitStep(birth);
  expect(await store.checkpoint()).toBe(false);
  const consume = async (
    id: string,
    disposition: "applied" | "ignored" | "rejected",
  ) => {
    const row = await store.appendMessage(input(id));
    return store.commitStep(
      disposition === "applied"
        ? {
            _tag: "applied",
            sourceId: row.entry.record.id,
            state: birth.state,
            cmds: [],
            timers: [],
          }
        : {
            _tag: "receipt",
            sourceId: row.entry.record.id,
            disposition,
          },
    );
  };
  await consume("one", "applied");
  const version = (await store.readLog()).version;
  // A manual checkpoint writes nothing: it asks the next applied commit to carry one.
  expect(await store.checkpoint()).toBe(true);
  expect((await store.readLog()).version).toBe(version);
  expect(await store.checkpoint()).toBe(false);
  await consume("ignored", "ignored");
  await consume("rejected", "rejected");
  expect(await store.checkpoint()).toBe(false);
  expect((await store.readLog()).snapshot).toBeNull();
  await consume("two", "applied");
  const baseline = (await store.readLog()).snapshot;
  expect(baseline?.through).toBeGreaterThan(0);
  // The manual checkpoint reset the shared baseline: the cadence counts from it.
  await consume("three", "applied");
  await consume("four", "applied");
  expect((await store.readLog()).snapshot).toEqual(baseline);
  await consume("five", "applied");
  const log = await store.readLog();
  expect(log.snapshot?.through).toBeGreaterThan(baseline?.through ?? 0);
  expect(await store.checkpoint()).toBe(false);
  expect(
    logUpdates(machine(), log).map((row) => [
      row.seq,
      row.event._tag === "picked" && row.event.file,
    ]),
  ).toEqual([
    [1, "one"],
    [2, "two"],
    [3, "three"],
    [4, "four"],
    [5, "five"],
  ]);
  expect(
    logUpdates(machine(), log, { fromSeq: 2, toSeq: 3 }).map((row) => row.seq),
  ).toEqual([2, 3]);
  expect(logUpdates(machine(), log, { fromSeq: 3, toSeq: 2 })).toEqual([]);
  expect(logUpdates(machine(), log, { fromSeq: 9 })).toEqual([]);
  expect((await store.appendMessage(input("five"))).appended).toBe(false);
  const before = copyStorage(disk);
  logUpdates(machine(), await store.readLog());
  expect(disk).toEqual(before);
});

test("two keyed drivers share a Map while isolating history, dedup, revisions, checkpoints and delivery high-water", async () => {
  const storage = createStorage();
  const left = durableStore(storage, { ...options, key: "a/b" });
  const right = durableStore(storage, { ...options, key: "a%2Fb" });
  await left.commitStep(birth);
  await right.commitStep(birth);
  const rightBefore = await right.readLog();
  const source = await left.appendMessage(input("same"));
  await left.commitStep({
    _tag: "applied",
    sourceId: source.entry.record.id,
    state: { files: ["left"], uploaded: [] },
    cmds: [{ _tag: "upload", file: "left" }],
    timers: [],
  });
  await left.checkpoint();
  expect(await right.readLog()).toEqual(rightBefore);
  expect((await right.appendMessage(input("same"))).appended).toBe(true);
  const leftLog = await durableStore(copyStorage(storage), {
    ...options,
    key: "a/b",
  }).readLog();
  expect(logUpdates(machine(), leftLog).map(({ event }) => event)).toEqual([
    input("same").msg,
  ]);
  const logs = storedLogs(storage);
  expect(logs.size).toBe(2);
});

test("schema transformations supply canonical admitted messages to the reducer", async () => {
  const disk = createStorage();
  const transformed = {
    ...options,
    message: z.discriminatedUnion("_tag", [
      z.object({ _tag: z.literal("picked"), file: z.string().trim() }),
      z.object({ _tag: z.literal("uploaded"), file: z.string() }),
    ]),
  };
  const live = await run(machine(), {
    store: durableStore(disk, transformed),
    interpret: { upload: async () => {} },
  }).ready;
  await live.dispatch({ _tag: "picked", file: " a.png " });
  expect(live.getState().files).toEqual(["a.png"]);
  await live.stop();
});

test("invalid derived checkpoint State falls back to committed records; malformed protocol refuses without mutation", async () => {
  const disk = createStorage();
  const store = durableStore(disk, { ...options, snapshotEvery: 1 });
  const live = await run(machine(), {
    store,
    interpret: { upload: async () => {} },
  }).ready;
  await live.dispatch({ _tag: "picked", file: "one" });
  await live.stop();
  const n =
    storedLog(disk).frames.findIndex(
      (bytes) => JSON.parse(bytes)?.snapshot !== null,
    ) + 1;
  if (n === 0) throw new Error("Missing serialized log");
  const valid = readFrame(disk, n);
  if (!valid) throw new Error("Missing log bytes");
  const raw = JSON.parse(valid);
  raw.snapshot.state = { retired: true };
  seedFrame(disk, n, JSON.stringify(raw));
  expect(await wokenState(machine(), durableStore(disk, options))).toEqual({
    files: ["one"],
    uploaded: [],
  });
  for (const bytes of [
    "{",
    JSON.stringify({ ...raw, protocol: 0 }),
    JSON.stringify({ ...raw, seq: -1 }),
    JSON.stringify({
      ...raw,
      record: { _tag: "unknown" },
    }),
  ]) {
    seedFrame(disk, n, bytes);
    const before = copyStorage(disk);
    const invalid = durableStore(disk, options);
    await expect(invalid.readLog()).rejects.toThrow();
    await expect(invalid.commitStep(birth)).rejects.toThrow();
    expect(disk).toEqual(before);
  }
});

test.each([
  ["birth", "state"],
  ["birth", "command"],
  ["step", "state"],
  ["step", "command"],
] as const)("schema-normalized %s %s returns the decoded Cmd, and the decoded State where it stores one", async (phase, changed) => {
  const disk = createStorage();
  const store = durableStore(disk, {
    state: z.object({ value: z.string().trim() }),
    message: z.object({ _tag: z.literal("go") }),
    command: z.object({ _tag: z.literal("upload"), value: z.string().trim() }),
  });
  if (phase === "step") {
    await store.commitStep({
      _tag: "birth",
      at: 0,
      state: { value: "hello" },
      cmds: [],
      timers: [],
    });
    await store.appendMessage({
      _tag: "message",
      id: "go",
      at: 1,
      msg: { _tag: "go" },
    });
  }
  const payload = {
    state: { value: changed === "state" ? " hello " : "hello" },
    cmds: [
      {
        _tag: "upload" as const,
        value: changed === "command" ? " hello " : "hello",
      },
    ],
    timers: [],
  };
  const result =
    phase === "birth"
      ? store.commitStep({ _tag: "birth", at: 0, ...payload })
      : store.commitStep({
          _tag: "applied",
          sourceId: "go",
          ...payload,
        });
  const committed = await result;
  expect(committed.owed).toEqual([
    { id: 1, effect: { _tag: "upload", value: "hello" } },
  ]);
  // A birth stores its State; a step stores none, so it answers with none (ADR 0049).
  if (phase === "step") {
    expect(committed.state).toBeUndefined();
    return;
  }
  expect(committed.state).toEqual({ value: "hello" });
  const woken = durableStore(copyStorage(disk), {
    state: z.object({ value: z.string().trim() }),
    message: z.object({ _tag: z.literal("go") }),
    command: z.object({
      _tag: z.literal("upload"),
      value: z.string().trim(),
    }),
  });
  const recovered = await viewOf(woken).recover();
  expect(recovered).toMatchObject({ birth: true, state: committed.state });
});

test("valid delivered payload is identical live and after wake for the same delivery ID", async () => {
  const disk = createStorage();
  const typed = {
    state: z.object({ value: z.string().trim() }),
    message: z.object({ _tag: z.literal("go") }),
    command: z.object({ _tag: z.literal("upload"), value: z.string().trim() }),
  };
  const program = defineMachine({
    types: {
      model: {} as { value: string },
      msg: {} as { _tag: "go" },
      cmd: {} as { _tag: "upload"; value: string },
    },
    init: (): readonly [
      { value: string },
      readonly { _tag: "upload"; value: string }[],
    ] => [{ value: "hello" }, [{ _tag: "upload", value: "hello" }]],
    update: { go: (s) => [s, []] },
  });
  const handouts: unknown[] = [];
  const interrupted = new Error("drop");
  for (let activation = 0; activation < 2; activation += 1) {
    const store = durableStore(
      activation === 0 ? disk : copyStorage(disk),
      typed,
    );
    await expect(
      run(program, {
        store,
        onError: () => {},
        interpret: {
          upload: async (cmd, ctx) => {
            handouts.push({ id: deliveryIdOf(ctx), cmd });
            throw interrupted;
          },
        },
      }).ready,
    ).rejects.toBe(interrupted);
  }
  expect(handouts).toEqual([
    { id: 1, cmd: { _tag: "upload", value: "hello" } },
    { id: 1, cmd: { _tag: "upload", value: "hello" } },
  ]);
});

test("appending a fixed-size record validates and writes only that record, independent of retained history", async () => {
  const disk = createStorage();
  const validate = vi.fn((raw: unknown) => options.message.safeParse(raw));
  const store = durableStore(disk, {
    ...options,
    message: { safeParse: validate },
  });
  await store.commitStep(birth);
  const sizes: number[] = [];
  onStorageWrite(disk, (bytes) => {
    sizes.push(bytes.length);
  });
  for (let index = 0; index < 200; index += 1)
    await store.appendMessage(input(String(index).padStart(3, "0")));
  expect(validate.mock.calls.length).toBeLessThanOrEqual(800);
  expect(sizes).toHaveLength(200);
  expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(2);
  expect(Math.max(...sizes)).toBeLessThan(256);
  expect(
    (await durableStore(copyStorage(disk), options).readLog()).records,
  ).toHaveLength(201);
});
