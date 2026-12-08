/**
 * `convertDoLog` on bytes the old store wrote (`fixtures/recording-bytes.main.json`):
 * a recording and a log of bare Msgs, each across a restart and past a
 * snapshot, moved into a `doJournal` log a new run boots from.
 */
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { fakeDoSqlStorage } from "../__fixtures__/do-sql-storage";
import { fakeDoStorage } from "../__fixtures__/do-storage";
import {
  defineMachine,
  foldMsgs,
  logUpdates,
  type Transitions,
} from "../index";
import { eventSourcedStore } from "../persistence/index";
import { run } from "../promise/index";
import golden from "./fixtures/recording-bytes.main.json";
import { convertDoLog, doJournal } from "./index";

// The machine the fixture was written with (`fixtures/recording-bytes-scenario.ts`).
const model = z.object({
  _tag: z.literal("counting"),
  count: z.number(),
  items: z.array(z.string()),
});
const message = z.union([
  z.object({ _tag: z.literal("inc"), by: z.number() }),
  z.object({ _tag: z.literal("reset") }),
]);
const command = z.union([
  z.object({ _tag: z.literal("notify"), count: z.number() }),
  z.object({ _tag: z.literal("hello") }),
]);
type Model = z.infer<typeof model>;
type Msg = z.infer<typeof message>;
type Cmd = z.infer<typeof command>;
const update: Transitions<Model, Msg, Cmd> = {
  counting: {
    inc: (s, m) => [
      {
        ...s,
        count: s.count + m.by,
        items: [...s.items.slice(1), `item-${s.count + m.by}`],
      },
      [{ _tag: "notify", count: s.count + m.by }],
    ],
    reset: (s) => [{ ...s, count: 0 }, []],
  },
};
const counter = defineMachine({
  types: { model: {} as Model, msg: {} as Msg, cmd: {} as Cmd },
  init: (loaded) => [
    loaded ?? {
      _tag: "counting",
      count: 0,
      items: Array.from({ length: 30 }, (_, at) => `item-${at}`),
    },
    [{ _tag: "hello" }],
  ],
  update,
});
const msgsFor = (count: number, from: number): Msg[] =>
  Array.from({ length: count }, (_, at) =>
    (from + at) % 11 === 10
      ? { _tag: "reset" }
      : { _tag: "inc", by: from + at },
  );

/** A Durable Object's storage holding `cells` in its key-value cells, with an empty SQLite. */
function objectWith(cells: readonly (readonly [string, string])[]) {
  const backing = new Map<string, string>(cells.map(([k, v]) => [k, v]));
  const kv = fakeDoStorage(backing).storage;
  const sql = fakeDoSqlStorage();
  const storage = {
    ...kv,
    sql: sql.storage.sql,
    transactionSync: sql.storage.transactionSync,
  } as unknown as DurableObjectStorage;
  return { storage, backing, sql };
}

const options = {
  state: model,
  message,
  command,
  ctx: undefined,
  fenced: true as const,
};
const openNew = (storage: DurableObjectStorage) =>
  eventSourcedStore(doJournal(storage), {
    state: model,
    message,
    command,
    fenced: true,
  });

/** Boot a run on the new log, with handlers that record any Cmd handed to them. */
async function bootNew(storage: DurableObjectStorage) {
  const handled = vi.fn(async () => {});
  const rt = await run(counter, {
    store: openNew(storage),
    onError: (error) => {
      throw error;
    },
    interpret: { notify: handled, hello: handled },
  }).ready;
  const state = rt.getState();
  await rt.stop();
  return { state, handled };
}

const fresh = counter.init(null, undefined)[0];
const statesAlong = (msgs: readonly Msg[]) =>
  msgs.map((_, i) => foldMsgs(counter, fresh, msgs.slice(0, i + 1)));

describe("convertDoLog — a recording across a restart", () => {
  const msgs = [...msgsFor(40, 0), ...msgsFor(9, 40)];

  it("moves every step, and a new run boots where the old one stopped", async () => {
    const { storage, backing } = objectWith(
      golden.liveRecording as [string, string][],
    );

    expect(await convertDoLog(storage, counter, options)).toEqual({
      _tag: "converted",
      steps: 49,
    });

    const { state, handled } = await bootNew(storage);
    expect(state).toEqual(foldMsgs(counter, fresh, msgs));
    // Every converted Cmd ran under the old store: none is handed out again.
    expect(handled).not.toHaveBeenCalled();
    expect([...backing.keys()].filter((k) => k.startsWith("@@es/"))).toEqual(
      [],
    );
  });

  it("keeps each step's Msg and State, and the recording's provenance", async () => {
    const { storage } = objectWith(golden.liveRecording as [string, string][]);
    await convertDoLog(storage, counter, options);

    const log = await openNew(storage).readLog();
    const updates = logUpdates(counter, log);
    expect(updates.map((u) => u.event)).toEqual(msgs);
    expect(updates.map((u) => u.state)).toEqual(statesAlong(msgs));
    expect(log.records[0]?.record).toMatchObject({
      _tag: "birth",
      state: fresh,
      provenance: { run: "fixture" },
    });
  });

  it("answers none once the old log is gone", async () => {
    const { storage } = objectWith(golden.liveRecording as [string, string][]);
    await convertDoLog(storage, counter, options);
    expect(await convertDoLog(storage, counter, options)).toEqual({
      _tag: "none",
    });
  });

  it("carries on from the last step after a conversion that stopped part way", async () => {
    const { storage, backing } = objectWith(
      golden.liveRecording as [string, string][],
    );
    const write = storage.transactionSync;
    let calls = 0;
    (storage as { transactionSync: unknown }).transactionSync = <T>(
      fn: () => T,
    ): T => {
      calls += 1;
      if (calls === 30) throw new Error("the object was evicted");
      return write(fn);
    };
    await expect(convertDoLog(storage, counter, options)).rejects.toThrow(
      "evicted",
    );
    expect(backing.has("@@es/meta")).toBe(true);

    (storage as { transactionSync: unknown }).transactionSync = write;
    expect(await convertDoLog(storage, counter, options)).toEqual({
      _tag: "converted",
      steps: 49,
    });
    expect(
      logUpdates(counter, await openNew(storage).readLog()).map((u) => u.event),
    ).toEqual(msgs);
    const { state, handled } = await bootNew(storage);
    expect(state).toEqual(foldMsgs(counter, fresh, msgs));
    expect(handled).not.toHaveBeenCalled();
  });

  it("goes on from the old store's State when today's update gives another, and stores it only at the steps that differ", async () => {
    // Since the recording was written, `reset` sets the count to 1, not 0.
    const changed = defineMachine({
      types: { model: {} as Model, msg: {} as Msg, cmd: {} as Cmd },
      init: counter.init,
      update: {
        counting: {
          ...update.counting,
          reset: (s) => [{ ...s, count: 1 }, []],
        },
      } satisfies Transitions<Model, Msg, Cmd>,
    });
    const { storage, sql } = objectWith(
      golden.liveRecording as [string, string][],
    );
    expect(await convertDoLog(storage, changed, options)).toEqual({
      _tag: "converted",
      steps: 49,
    });

    // Each reset step's frame stores the recorded State; every other step is its Msg.
    const rows = sql.db
      .prepare("SELECT record FROM tea_journal ORDER BY seq, part")
      .all() as { record: Uint8Array | string }[];
    const frames = rows.map(({ record }) =>
      JSON.parse(
        typeof record === "string" ? record : new TextDecoder().decode(record),
      ),
    );
    const stored = frames.filter(
      (f) => f.record?._tag === "applied" && f.snapshot,
    );
    const resets = msgs.filter((m) => m._tag === "reset").length;
    expect(resets).toBeGreaterThan(2);
    expect(stored).toHaveLength(resets);

    // A run on today's code boots where the old store stopped, not where today's update would.
    const rt = await run(changed, {
      store: openNew(storage),
      onError: (error) => {
        throw error;
      },
      interpret: { notify: async () => {}, hello: async () => {} },
    }).ready;
    expect(rt.getState()).toEqual(foldMsgs(counter, fresh, msgs));
    expect(rt.getState()).not.toEqual(foldMsgs(changed, fresh, msgs));
    await rt.stop();
  });

  it("refuses a log with an oversized marker and leaves it as it is", async () => {
    const cells = (golden.liveRecording as [string, string][]).map(
      ([k, v]): [string, string] =>
        k === "@@es/meta"
          ? [k, JSON.stringify({ ...JSON.parse(v), marked: 12 })]
          : [k, v],
    );
    const { storage, backing } = objectWith(cells);

    expect(await convertDoLog(storage, counter, options)).toMatchObject({
      _tag: "refused",
      seq: 12,
    });
    expect([...backing]).toEqual(cells);
  });
});

describe("convertDoLog — a log of bare Msgs", () => {
  it("folds the Msgs again and moves every step", async () => {
    const msgs = [...msgsFor(20, 0), ...msgsFor(5, 20)];
    const { storage } = objectWith(golden.liveMessages as [string, string][]);

    expect(await convertDoLog(storage, counter, options)).toEqual({
      _tag: "converted",
      steps: 25,
    });
    expect(
      logUpdates(counter, await openNew(storage).readLog()).map((u) => u.state),
    ).toEqual(statesAlong(msgs));
    const { state, handled } = await bootNew(storage);
    expect(state).toEqual(foldMsgs(counter, fresh, msgs));
    expect(handled).not.toHaveBeenCalled();
  });
});

describe("convertDoLog — no old log", () => {
  it("answers none and writes nothing", async () => {
    const { storage, sql } = objectWith([]);
    expect(await convertDoLog(storage, counter, options)).toEqual({
      _tag: "none",
    });
    expect(sql.db.prepare("SELECT name FROM sqlite_master").all()).toEqual([]);
  });
});
