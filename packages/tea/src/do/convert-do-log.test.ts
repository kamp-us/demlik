/**
 * `convertDoLog` on bytes the old store wrote (`fixtures/recording-bytes.main.json`):
 * a recording and a log of bare Msgs, each across a restart and past a
 * snapshot, moved into a `doJournal` log a new run boots from.
 */
import { createHash, randomBytes } from "node:crypto";
import { deflateRawSync } from "node:zlib";
import { createDelta } from "fossil-delta";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { fakeDoSqlStorage } from "../__fixtures__/do-sql-storage";
import { fakeDoStorage } from "../__fixtures__/do-storage";
import {
  applyCell,
  defineMachine,
  foldMsgs,
  logState,
  logUpdates,
  type Machine,
  type Sub,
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

/** The journal positions of the applied steps whose frame stores a State. */
function checkpointSeqs(sql: ReturnType<typeof fakeDoSqlStorage>): number[] {
  const rows = sql.db
    .prepare("SELECT record FROM tea_journal ORDER BY seq, part")
    .all() as { record: Uint8Array | string }[];
  return rows
    .map(({ record }) =>
      JSON.parse(
        typeof record === "string" ? record : new TextDecoder().decode(record),
      ),
    )
    .filter((f) => f.record?._tag === "applied" && f.snapshot)
    .map((f) => f.seq);
}

/** What the old store kept in a Durable Object's cells for a recording of `machine` over `msgs`. */
function oldRecording<S, M extends { _tag: string }>(
  machine: Machine<S, M, Cmd, Sub, undefined>,
  msgs: readonly M[],
  provenance: unknown,
): [string, string][] {
  const utf8 = new TextEncoder();
  const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
  // A step that leaves the State and Cmds as they were gives the same evidence.
  const encoded = new Map<string, { full: string; cmds: string }>();
  const evidence = (state: S, cmds: readonly Cmd[]) => {
    const stateText = JSON.stringify(state);
    const cmdsText = JSON.stringify(cmds);
    const known = encoded.get(`${stateText}${cmdsText}`);
    if (known !== undefined) return known;
    const stateBytes = utf8.encode(stateText);
    const made = {
      full: base64(deflateRawSync(stateBytes)),
      cmds: base64(createDelta(stateBytes, utf8.encode(cmdsText))),
    };
    encoded.set(`${stateText}${cmdsText}`, made);
    return made;
  };
  const key = (seq: number) => `@@es/evt/${String(seq).padStart(16, "0")}`;
  let [state, cmds] = machine.init(null, undefined);
  const cells: [string, string][] = [
    [
      key(1),
      JSON.stringify({
        tea: "recording/1",
        frame: "init",
        restored: false,
        provenance,
        evidence: evidence(state, cmds),
      }),
    ],
  ];
  msgs.forEach((msg, at) => {
    [state, cmds] = applyCell(machine, state, msg);
    cells.push([
      key(at + 2),
      JSON.stringify({
        tea: "recording/1",
        frame: "step",
        msg,
        evidence: evidence(state, cmds),
      }),
    ]);
  });
  cells.push(["@@es/meta", JSON.stringify({ lastSeq: msgs.length + 1 })]);
  cells.push([
    "@@es/snapshot",
    JSON.stringify({ seq: msgs.length + 1, state }),
  ]);
  return cells;
}

/**
 * `cells` with each event cell over 1 MB stored as the old store stored it: a
 * manifest at its key, and parts of `partBytes` under the parts prefix.
 */
function inParts(
  cells: readonly (readonly [string, string])[],
  partBytes: number,
): [string, string][] {
  return cells.flatMap(([key, value]): [string, string][] => {
    if (!key.startsWith("@@es/evt/") || value.length < 1_000_000)
      return [[key, value]];
    const parts = Array.from(
      { length: Math.ceil(value.length / partBytes) },
      (_, at) => value.slice(at * partBytes, (at + 1) * partBytes),
    );
    return [
      [
        key,
        `@@es/cell:1:${JSON.stringify({ parts: parts.length, bytes: value.length })}`,
      ],
      ...parts.map((part, at): [string, string] => [
        `@@es/part/${key}/${String(at).padStart(6, "0")}`,
        part,
      ]),
    ];
  });
}

/** The size of what a storage read gave: the characters of every text it holds. */
function sizeOf(read: unknown): number {
  if (typeof read === "string") return read.length;
  if (read instanceof Map)
    return [...read.values()].reduce((n: number, v) => n + sizeOf(v), 0);
  return 0;
}

/** Watch `storage`: the size of what each `get` and `list` gave, and the keys each `delete` was asked for, in order. */
function watch(storage: DurableObjectStorage) {
  const reads: number[] = [];
  const deleted: string[] = [];
  type Call = (...args: unknown[]) => Promise<unknown>;
  const cells = storage as unknown as {
    get: Call;
    list: Call;
    delete: Call;
  };
  for (const name of ["get", "list"] as const) {
    const read = cells[name].bind(storage);
    cells[name] = async (...args) => {
      const result = await read(...args);
      reads.push(sizeOf(result));
      return result;
    };
  }
  const remove = cells.delete.bind(storage);
  cells.delete = async (keys, ...rest) => {
    deleted.push(...(Array.isArray(keys) ? keys : [String(keys)]));
    return remove(keys, ...rest);
  };
  return { reads, deleted };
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
async function bootNew(
  storage: DurableObjectStorage,
  machine: typeof counter = counter,
) {
  const handled = vi.fn(async () => {});
  const rt = await run(machine, {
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
    // Converted steps keep no Cmds: they ran under the old store.
    expect(updates.map((u) => u.cmds)).toEqual(msgs.map(() => []));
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

  it.each([
    2, 30, 98, 99,
  ])("carries on from the last step after a conversion that stopped at write %i", async (stop) => {
    // The first call is the birth; each step is a Msg and a step after it.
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
    const { storage, backing, sql } = objectWith(
      golden.liveRecording as [string, string][],
    );
    const write = storage.transactionSync;
    let calls = 0;
    (storage as { transactionSync: unknown }).transactionSync = <T>(
      fn: () => T,
    ): T => {
      calls += 1;
      if (calls === stop) throw new Error("the object was evicted");
      return write(fn);
    };
    await expect(convertDoLog(storage, changed, options)).rejects.toThrow(
      "evicted",
    );
    expect(backing.has("@@es/meta")).toBe(true);

    (storage as { transactionSync: unknown }).transactionSync = write;
    expect(await convertDoLog(storage, changed, options)).toEqual({
      _tag: "converted",
      steps: 49,
    });
    expect(
      logUpdates(changed, await openNew(storage).readLog()).map((u) => u.event),
    ).toEqual(msgs);
    // The one State the log stores is the last step's, however the first call stopped.
    expect(checkpointSeqs(sql)).toEqual([1 + 49 * 2]);
    const { state, handled } = await bootNew(storage, changed);
    expect(state).toEqual(foldMsgs(counter, fresh, msgs));
    expect(handled).not.toHaveBeenCalled();
  });

  it("goes on from the old store's State when today's update gives another, and stores it once, at the last step", async () => {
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

    // Every step after the first reset gives another State under today's update
    // (the count it carries differs), and only the last step's frame stores one.
    const old = statesAlong(msgs);
    const diverging = msgs.filter(
      (_, at) =>
        JSON.stringify(foldMsgs(changed, fresh, msgs.slice(0, at + 1))) !==
        JSON.stringify(old[at]),
    );
    expect(diverging.length).toBeGreaterThan(30);
    expect(checkpointSeqs(sql)).toEqual([1 + 49 * 2]);

    // A read of the current State gives the same answer, without waking the run.
    expect(await logState(changed, openNew(storage))).toEqual(
      foldMsgs(counter, fresh, msgs),
    );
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

  it("boots on code that no longer folds the old Msgs: it never runs them again", async () => {
    // Today's `update` has no cell for `inc` any more.
    const refusing = defineMachine({
      types: { model: {} as Model, msg: {} as Msg, cmd: {} as Cmd },
      init: counter.init,
      update: {
        counting: {
          inc: () => {
            throw new Error("inc is gone");
          },
          reset: update.counting.reset,
        },
      } satisfies Transitions<Model, Msg, Cmd>,
    });
    const { storage } = objectWith(golden.liveRecording as [string, string][]);
    expect(await convertDoLog(storage, refusing, options)).toEqual({
      _tag: "converted",
      steps: 49,
    });

    // The current State reads where the old store stopped, though `update` refuses every old Msg.
    expect(await logState(refusing, openNew(storage))).toEqual(
      foldMsgs(counter, fresh, msgs),
    );
    const rt = await run(refusing, {
      store: openNew(storage),
      onError: (error) => {
        throw error;
      },
      interpret: { notify: async () => {}, hello: async () => {} },
    }).ready;
    expect(rt.getState()).toEqual(foldMsgs(counter, fresh, msgs));
    await rt.dispatch({ _tag: "reset" });
    expect(rt.getState().count).toBe(0);
    await rt.stop();
    // The Msgs are still on the log, as history.
    const log = await openNew(storage).readLog();
    expect(
      log.records.filter(({ record }) => record._tag === "message"),
    ).toHaveLength(50);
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

describe("convertDoLog — the recording's provenance and the caller's", () => {
  const msgs = msgsFor(12, 0);
  const birthOf = async (storage: DurableObjectStorage) =>
    (await openNew(storage).readLog()).records[0]?.record;

  it("keeps the provenance option for a recording that kept none", async () => {
    const { storage } = objectWith(oldRecording(counter, msgs, undefined));

    await convertDoLog(storage, counter, {
      ...options,
      provenance: { run: "from-the-caller" },
    });

    expect(await birthOf(storage)).toMatchObject({
      _tag: "birth",
      provenance: { run: "from-the-caller" },
    });
  });

  it("keeps the recording's own provenance over the option", async () => {
    const { storage } = objectWith(
      oldRecording(counter, msgs, { run: "recorded" }),
    );

    await convertDoLog(storage, counter, {
      ...options,
      provenance: { run: "from-the-caller" },
    });

    expect(await birthOf(storage)).toMatchObject({
      _tag: "birth",
      provenance: { run: "recorded" },
    });
  });
});

describe("convertDoLog — a conversion that stopped while it deleted the old cells", () => {
  const msgs = [...msgsFor(40, 0), ...msgsFor(9, 40)];

  /** An object whose `delete` runs whole until `stops` says a call is the one, then deletes only `keep` keys of it and stops. */
  const stoppingDelete = (
    storage: DurableObjectStorage,
    stops: (keys: string | string[], call: number) => boolean,
    keep: number,
  ) => {
    const remove = storage.delete.bind(storage) as (
      keys: string | string[],
    ) => Promise<unknown>;
    const restore = storage.delete;
    let calls = 0;
    (storage as { delete: unknown }).delete = async (
      keys: string | string[],
    ) => {
      calls += 1;
      if (!stops(keys, calls)) return remove(keys);
      if (Array.isArray(keys)) await remove(keys.slice(0, keep));
      throw new Error("the object was evicted");
    };
    return () => {
      (storage as { delete: unknown }).delete = restore;
    };
  };

  const finish = async (
    storage: DurableObjectStorage,
    backing: Map<string, string>,
  ) => {
    expect(await convertDoLog(storage, counter, options)).toEqual({
      _tag: "converted",
      steps: 49,
    });
    expect([...backing.keys()].filter((k) => k.startsWith("@@es/"))).toEqual(
      [],
    );
    expect(await convertDoLog(storage, counter, options)).toEqual({
      _tag: "none",
    });
    const { state, handled } = await bootNew(storage);
    expect(state).toEqual(foldMsgs(counter, fresh, msgs));
    expect(handled).not.toHaveBeenCalled();
    const log = await openNew(storage).readLog();
    expect(logUpdates(counter, log).map((u) => u.event)).toEqual(msgs);
  };

  it("answers every step it moved, not the old cells that were left, when every event cell is gone", async () => {
    const { storage, backing } = objectWith(
      golden.liveRecording as [string, string][],
    );
    // Every event cell goes; the call after them, for the snapshot, stops.
    const restore = stoppingDelete(
      storage,
      (keys) => !(Array.isArray(keys) && keys[0]?.startsWith("@@es/evt/")),
      0,
    );
    await expect(convertDoLog(storage, counter, options)).rejects.toThrow(
      "evicted",
    );
    restore();
    expect(backing.has("@@es/meta")).toBe(true);
    expect([...backing.keys()].some((k) => k.startsWith("@@es/evt/"))).toBe(
      false,
    );

    await finish(storage, backing);
  });

  it("answers every step it moved when only some of the event cells are gone", async () => {
    const { storage, backing } = objectWith(
      golden.liveRecording as [string, string][],
    );
    // The first two pages of event cells go, and the third loses one cell and stops.
    const restore = stoppingDelete(storage, (_, call) => call === 3, 1);
    await expect(convertDoLog(storage, counter, options)).rejects.toThrow(
      "evicted",
    );
    restore();
    const left = [...backing.keys()].filter((k) => k.startsWith("@@es/evt/"));
    expect(left.length).toBeGreaterThan(0);
    expect(left.length).toBeLessThan(51);

    await finish(storage, backing);
  });
});

describe("convertDoLog — deleting an old log of large parts", () => {
  // 44 recording frames of about 3 MB, each stored as three parts of 990 KB: 132
  // parts and 130 MB, past the 128 MB a Durable Object has to run in.
  const PART_BYTES = 990_000;
  const STEPS = 43;
  const large = {
    ...counter,
    init: (): ReturnType<typeof counter.init> => [
      {
        ...fresh,
        items: [...fresh.items, randomBytes(2_200_000).toString("base64")],
      },
      [],
    ],
  };
  const old = () =>
    inParts(
      oldRecording(
        large,
        Array.from({ length: STEPS }, (): Msg => ({ _tag: "reset" })),
        null,
      ),
      PART_BYTES,
    );

  it("reads a few parts at a time and deletes the meta cell last", async () => {
    const cells = old();
    const parts = cells.filter(([key]) => key.startsWith("@@es/part/"));
    expect(parts.length).toBeGreaterThanOrEqual(130);
    expect(Math.min(...parts.map(([, part]) => part.length))).toBeGreaterThan(
      900_000,
    );
    const { storage, backing } = objectWith(cells);
    const { reads, deleted } = watch(storage);

    expect(await convertDoLog(storage, large, options)).toEqual({
      _tag: "converted",
      steps: STEPS,
    });

    expect([...backing.keys()].filter((k) => k.startsWith("@@es/"))).toEqual(
      [],
    );
    // The conversion read the whole log, and the cleanup listed all of it again:
    // one read never held more than a frame's three parts or a page of four.
    expect(reads.reduce((all, one) => all + one, 0)).toBeGreaterThan(
      2 * 128_000_000,
    );
    expect(Math.max(...reads)).toBeLessThan(5_000_000);
    expect(deleted.at(-1)).toBe("@@es/meta");
    expect(deleted.filter((key) => key === "@@es/meta")).toHaveLength(1);
    expect(deleted.filter((key) => key.startsWith("@@es/part/"))).toHaveLength(
      parts.length,
    );
  });

  it("finishes a cleanup that stopped part way in a few parts at a time too", async () => {
    const { storage, backing } = objectWith(old());
    const remove = storage.delete.bind(storage) as (
      keys: string | string[],
    ) => Promise<unknown>;
    // Every step is moved by then. The first page of parts loses two and stops.
    (storage as { delete: unknown }).delete = async (
      keys: string | string[],
    ) => {
      if (!Array.isArray(keys) || !keys[0]?.startsWith("@@es/part/"))
        return remove(keys);
      await remove(keys.slice(0, 2));
      throw new Error("the object was evicted");
    };
    await expect(convertDoLog(storage, large, options)).rejects.toThrow(
      "evicted",
    );
    expect(backing.has("@@es/meta")).toBe(true);
    (storage as { delete: unknown }).delete = remove;

    const { reads } = watch(storage);
    expect(await convertDoLog(storage, large, options)).toEqual({
      _tag: "converted",
      steps: STEPS,
    });
    expect([...backing.keys()].filter((k) => k.startsWith("@@es/"))).toEqual(
      [],
    );
    expect(Math.max(...reads)).toBeLessThan(5_000_000);
  });
});

describe("convertDoLog — a long recording whose every step differs under today's code", () => {
  // 430 steps over a State of about 27 KB. Since the recording was written,
  // `inc` adds one more, so today's `update` never gives a State the old store
  // recorded: the case that made one checkpoint per step.
  const STEPS = 430;
  const msgs = msgsFor(STEPS, 0);
  const written = defineMachine({
    types: { model: {} as Model, msg: {} as Msg, cmd: {} as Cmd },
    init: (loaded) => [
      loaded ?? {
        _tag: "counting",
        count: 0,
        items: Array.from({ length: 1500 }, (_, at) => `item-number-${at}`),
      },
      [{ _tag: "hello" }],
    ],
    update,
  });
  const now = defineMachine({
    types: { model: {} as Model, msg: {} as Msg, cmd: {} as Cmd },
    init: written.init,
    update: {
      counting: {
        ...update.counting,
        inc: (s, m) => {
          const count = s.count + m.by + 1;
          return [
            { ...s, count, items: [...s.items.slice(1), `item-${count}`] },
            [{ _tag: "notify", count }],
          ];
        },
      },
    } satisfies Transitions<Model, Msg, Cmd>,
  });
  const stateBytes = JSON.stringify(written.init(null, undefined)[0]).length;
  const recorded = foldMsgs(written, written.init(null, undefined)[0], msgs);

  it("keeps the Msgs and one State at the end, and a run boots from it", async () => {
    const { storage, sql, backing } = objectWith(
      oldRecording(written, msgs, { run: "long" }),
    );

    expect(await convertDoLog(storage, now, options)).toEqual({
      _tag: "converted",
      steps: STEPS,
    });
    expect([...backing.keys()].filter((k) => k.startsWith("@@es/"))).toEqual(
      [],
    );

    expect(checkpointSeqs(sql)).toEqual([1 + STEPS * 2]);
    const bytes = (
      sql.db
        .prepare("SELECT sum(length(record)) AS bytes FROM tea_journal")
        .get() as { bytes: number }
    ).bytes;
    expect(stateBytes).toBeGreaterThan(10_000);
    // One State per step would be STEPS * stateBytes (11 MB here); this is 3%.
    expect(bytes).toBeLessThan((STEPS * stateBytes) / 20);

    const log = await openNew(storage).readLog();
    expect(
      log.records
        .filter(({ record }) => record._tag === "message")
        .map(({ record }) => (record._tag === "message" ? record.msg : null)),
    ).toEqual(msgs);
    expect(log.snapshot?.state).toEqual(recorded);

    const { state, handled } = await bootNew(storage, now);
    expect(state).toEqual(recorded);
    expect(handled).not.toHaveBeenCalled();
  });

  it.each([
    1, 4, 100,
  ])("writes one checkpoint, at the last step, whatever snapshotEvery of %i the run will go on at", async (snapshotEvery) => {
    const { storage, sql } = objectWith(oldRecording(written, msgs, null));

    expect(
      await convertDoLog(storage, now, { ...options, snapshotEvery }),
    ).toEqual({ _tag: "converted", steps: STEPS });
    expect(checkpointSeqs(sql)).toEqual([1 + STEPS * 2]);

    const bytes = (
      sql.db
        .prepare("SELECT sum(length(record)) AS bytes FROM tea_journal")
        .get() as { bytes: number }
    ).bytes;
    expect(stateBytes).toBeGreaterThan(10_000);
    // One State per step would be STEPS * stateBytes; a State every 4 steps a quarter of it.
    expect(bytes).toBeLessThan((STEPS * stateBytes) / 20);

    const log = await openNew(storage).readLog();
    expect(log.snapshot?.state).toEqual(recorded);
  });

  // A request for a checkpoint straight after one, or before any step, is
  // refused by the store: the last step must still store the recorded State.
  it.each([
    1, 2, 99, 100, 101, 201,
  ])("stores the recorded State at the last of %i steps, whatever the cadence did just before", async (steps) => {
    const few = msgsFor(steps, 0);
    const { storage, sql } = objectWith(oldRecording(written, few, null));
    expect(await convertDoLog(storage, now, options)).toEqual({
      _tag: "converted",
      steps,
    });
    const last = steps * 2 + 1;
    expect(checkpointSeqs(sql).at(-1)).toBe(last);
    const expected = foldMsgs(written, written.init(null, undefined)[0], few);
    expect(expected).not.toEqual(
      foldMsgs(now, now.init(null, undefined)[0], few),
    );
    expect((await openNew(storage).readLog()).snapshot?.state).toEqual(
      expected,
    );
    expect((await bootNew(storage, now)).state).toEqual(expected);
  });

  it("answers none on a second call, and a run goes on from the last step", async () => {
    const { storage } = objectWith(oldRecording(written, msgs, null));
    await convertDoLog(storage, now, options);
    expect(await convertDoLog(storage, now, options)).toEqual({ _tag: "none" });

    const rt = await run(now, {
      store: openNew(storage),
      onError: (error) => {
        throw error;
      },
      interpret: { notify: async () => {}, hello: async () => {} },
    }).ready;
    await rt.dispatch({ _tag: "inc", by: 5 });
    expect(rt.getState().count).toBe(recorded.count + 6);
    await rt.stop();
    const rebooted = await bootNew(storage, now);
    expect(rebooted.state.count).toBe(recorded.count + 6);
  });
});

describe("convertDoLog — a log of bare Msgs", () => {
  it.each([
    { count: 1, interrupted: false },
    { count: 4, interrupted: true },
  ])("keeps all source cells when Msg $count is unreadable (interrupted: $interrupted)", async ({
    count,
    interrupted,
  }) => {
    const cells: [string, string][] = [
      ["@@es/meta", JSON.stringify({ lastSeq: count })],
      ["@@es/snapshot", JSON.stringify({ seq: count, state: fresh })],
      ...msgsFor(count, 0).map((msg, at): [string, string] => [
        `@@es/evt/${String(at + 1).padStart(16, "0")}`,
        JSON.stringify(at === count - 1 ? { type: "inc", by: 1 } : msg),
      ]),
    ];
    const { storage, backing } = objectWith(cells);

    if (interrupted) {
      const write = storage.transactionSync;
      const transaction = vi.spyOn(storage, "transactionSync");
      transaction.mockImplementationOnce(write).mockImplementationOnce(() => {
        throw new Error("the object was evicted");
      });
      await expect(convertDoLog(storage, counter, options)).rejects.toThrow(
        "evicted",
      );
      transaction.mockRestore();
      expect([...backing]).toEqual(cells);
    }

    for (const attempt of [1, 2]) {
      const result = await convertDoLog(storage, counter, options);
      expect({ result, cells: [...backing] }, `attempt ${attempt}`).toEqual({
        result: { _tag: "refused", seq: count, reason: "event" },
        cells,
      });
    }
  });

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

describe("convertDoLog — the move takes no checkpoint of its own by bytes", () => {
  // The move stores the birth State and the last State and no State between. A checkpoint
  // between would persist what `update` made of the Msgs as schema input for a bare log, so
  // the bytes limit the options carry is not the move's (ADR 0050), as `snapshotEvery` is not.
  const checkpointsAfter = async (
    cells: [string, string][],
    limit: number | undefined,
  ) => {
    const { storage } = objectWith(cells);
    await convertDoLog(
      storage,
      counter,
      limit === undefined ? options : { ...options, snapshotEveryBytes: limit },
    );
    const log = await doJournal(storage).read(
      JSON.stringify(["default", "log"]),
      0,
    );
    if (log._tag !== "read") throw new Error("the converted log is unreadable");
    return log.entries.filter(
      (entry) => JSON.parse(entry.record).snapshot !== null,
    ).length;
  };

  it.each([
    ["a recording", golden.liveRecording, 1],
    ["a log of bare Msgs", golden.liveMessages, 0],
  ] as const)("%s: a limit of 1 byte adds no checkpoint to the move", async (_name, cells, count) => {
    const all = cells as [string, string][];
    expect(await checkpointsAfter(all, undefined)).toBe(count);
    expect(await checkpointsAfter(all, 1)).toBe(count);
  });
});

describe("convertDoLog — source and destination boundaries", () => {
  it.each([
    { count: 0, anchorSeq: 10 },
    { count: 3, anchorSeq: 10 },
    { count: 3, anchorSeq: 12 },
  ])("keeps a moved bare snapshot at $anchorSeq with $count retained messages", async ({
    count,
    anchorSeq,
  }) => {
    const anchor = { ...fresh, count: 42 };
    const cells: [string, string][] = [
      ["@@es/meta", JSON.stringify({ lastSeq: 10 + count })],
      ["@@es/snapshot", JSON.stringify({ seq: anchorSeq, state: anchor })],
      ...Array.from({ length: count }, (_, i): [string, string] => [
        `@@es/evt/${String(11 + i).padStart(16, "0")}`,
        JSON.stringify({ _tag: "inc", by: 1 }),
      ]),
    ];
    const { storage, backing } = objectWith(cells);
    expect(await convertDoLog(storage, counter, options)).toEqual({
      _tag: "converted",
      steps: count,
    });
    expect((await bootNew(storage)).state.count).toBe(
      42 + (10 + count - anchorSeq),
    );
    expect(
      (await openNew(storage).readLog()).records.filter(
        ({ record }) => record._tag === "message",
      ),
    ).toHaveLength(count);
    expect(backing.size).toBe(0);
  });

  it.each([
    false,
    true,
  ])("preserves both runs when the destination is occupied (dispatched: %s)", async (dispatched) => {
    const cells = golden.liveMessages as [string, string][];
    const { storage, backing } = objectWith(cells);
    const store = openNew(storage);
    const runtime = await run(counter, {
      store,
      onError: (error) => {
        throw error;
      },
      interpret: { hello: async () => {}, notify: async () => {} },
    }).ready;
    if (dispatched) await runtime.dispatch({ _tag: "inc", by: 1 });
    await runtime.stop();
    const before = await store.readLog();

    expect(await convertDoLog(storage, counter, options)).toMatchObject({
      _tag: "refused",
      seq: null,
    });
    expect([...backing]).toEqual(cells);
    expect(await store.readLog()).toEqual(before);
  });

  it("keeps recorded State and messages in the schemas' input shapes", async () => {
    const { storage } = objectWith(golden.liveRecording as [string, string][]);
    const schemas = {
      ...options,
      state: model.transform((s) => ({ ...s, count: s.count + 100 })),
      message: message
        .refine((msg) => msg._tag === "reset" || msg.by < 100)
        .transform(
          (msg): Msg =>
            msg._tag === "inc" ? { ...msg, by: msg.by + 100 } : msg,
        ),
    };

    expect(await convertDoLog(storage, counter, schemas)).toEqual({
      _tag: "converted",
      steps: 49,
    });
    const store = eventSourcedStore(doJournal(storage), schemas);
    const log = await store.readLog();
    expect(log.records[0]?.record).toMatchObject({
      _tag: "birth",
      state: { count: 100 },
    });
    expect(log.records[1]?.record).toMatchObject({
      _tag: "message",
      msg: { _tag: "inc", by: 100 },
    });
    expect((await logState(counter, store))?.count).toBe(330);
  });

  it("fetches the parts of one large recording frame at a time", async () => {
    const large = {
      ...counter,
      init: (): ReturnType<typeof counter.init> => [
        {
          ...fresh,
          items: [...fresh.items, randomBytes(850_000).toString("base64")],
        },
        [],
      ],
    };
    const cells = oldRecording(
      large,
      [{ _tag: "reset" }, { _tag: "reset" }],
      null,
    );
    for (const [key, value] of cells)
      if (key.startsWith("@@es/evt/"))
        expect(value.length).toBeGreaterThan(1_000_000);
    const multipart = inParts(cells, 900_000);
    const { storage } = objectWith(multipart);
    const get = vi.spyOn(storage, "get");
    const list = vi.spyOn(storage, "list");
    expect(await convertDoLog(storage, large, options)).toEqual({
      _tag: "converted",
      steps: 2,
    });
    const partReads = get.mock.calls
      .map(([keys]) => keys)
      .filter(Array.isArray)
      .filter((keys) => keys.some((key) => key.startsWith("@@es/part/")));
    expect(partReads.length).toBeGreaterThanOrEqual(3);
    expect(partReads.every((keys) => keys.length === 2)).toBe(true);
    expect(
      list.mock.calls
        .filter(([query]) => query?.prefix === "@@es/evt/" && !query.reverse)
        .every(([query]) => query?.limit === 1),
    ).toBe(true);
  });
});

describe("convertDoLog — a rewrite upgrades each old record as it moves", () => {
  // An earlier release of the host wrote this run: its State has `total` where
  // today's has `count`, and its Msg says `add` with an `amount` where today's
  // says `inc` with a `by`. Today's schemas accept only the new shape.
  type LegacyModel = { _tag: "counting"; total: number; items: string[] };
  type LegacyMsg = { _tag: "add"; amount: number } | { _tag: "reset" };
  const legacy = defineMachine({
    types: { model: {} as LegacyModel, msg: {} as LegacyMsg, cmd: {} as Cmd },
    init: (loaded) => [
      loaded ?? { _tag: "counting", total: 0, items: fresh.items },
      [{ _tag: "hello" }],
    ],
    update: {
      counting: {
        add: (s, m) => [
          {
            ...s,
            total: s.total + m.amount,
            items: [...s.items.slice(1), `item-${s.total + m.amount}`],
          },
          [{ _tag: "notify", count: s.total + m.amount }],
        ],
        reset: (s) => [{ ...s, total: 0 }, []],
      },
    } satisfies Transitions<LegacyModel, LegacyMsg, Cmd>,
  });
  const msgs = [...msgsFor(40, 0), ...msgsFor(9, 40)];
  const legacyMsgs = msgs.map(
    (msg): LegacyMsg =>
      msg._tag === "inc" ? { _tag: "add", amount: msg.by } : msg,
  );
  const upgradeState = (raw: unknown) => {
    const { total, ...rest } = raw as LegacyModel;
    return { ...rest, count: total };
  };
  const upgradeMessage = (raw: unknown) => {
    const msg = raw as LegacyMsg;
    return msg._tag === "add" ? { _tag: "inc", by: msg.amount } : msg;
  };
  const rewrite = { state: upgradeState, message: upgradeMessage };
  const old = () => oldRecording(legacy, legacyMsgs, { run: "legacy" });

  /** The records of the new log, without the time the conversion ran at. */
  const recordsOf = async (storage: DurableObjectStorage) => {
    const log = await openNew(storage).readLog();
    return JSON.parse(JSON.stringify({ ...log }), (key, value) =>
      key === "at" ? undefined : value,
    );
  };
  /** The log an uninterrupted conversion of `cells` makes. */
  const uninterrupted = async (cells: [string, string][]) => {
    const { storage } = objectWith(cells);
    expect(
      await convertDoLog(storage, counter, { ...options, rewrite }),
    ).toEqual({ _tag: "converted", steps: 49 });
    return recordsOf(storage);
  };

  it("refuses an old shape the schemas do not accept, and moves it once a rewrite upgrades it", async () => {
    const cells = old();
    const { storage, backing, sql } = objectWith(cells);

    expect(await convertDoLog(storage, counter, options)).toMatchObject({
      _tag: "refused",
      seq: 1,
      reason: "the stored State does not match the new store's schema",
    });
    expect([...backing]).toEqual(cells);

    expect(
      await convertDoLog(storage, counter, { ...options, rewrite }),
    ).toEqual({ _tag: "converted", steps: 49 });
    expect([...backing.keys()].filter((k) => k.startsWith("@@es/"))).toEqual(
      [],
    );

    // The log holds the new shape and nothing of the old one.
    const stored = JSON.stringify(
      sql.db.prepare("SELECT record FROM tea_journal").all(),
    );
    expect(stored).not.toContain("total");
    expect(stored).not.toContain("amount");
    const log = await openNew(storage).readLog();
    expect(log.records[0]?.record).toMatchObject({
      _tag: "birth",
      state: fresh,
      provenance: { run: "legacy" },
    });
    expect(
      logUpdates(counter, log).map(({ event, state }) => ({ event, state })),
    ).toEqual(
      msgs.map((event, at) => ({ event, state: statesAlong(msgs)[at] })),
    );
    expect(log.snapshot?.state).toEqual(foldMsgs(counter, fresh, msgs));

    // A run wakes on schemas that accept only the new shape, with no reader of the old one.
    const { state, handled } = await bootNew(storage);
    expect(state).toEqual(foldMsgs(counter, fresh, msgs));
    expect(handled).not.toHaveBeenCalled();
  });

  it("awaits an async rewrite one record at a time, and keeps a large value out of the log", async () => {
    const blob = randomBytes(60_000).toString("base64");
    const bulky = {
      ...legacy,
      init: (): ReturnType<typeof legacy.init> => [
        { _tag: "counting", total: 0, items: [...fresh.items, blob] },
        [],
      ],
    };
    const { storage, sql } = objectWith(oldRecording(bulky, legacyMsgs, null));
    // A store for large values: it answers after a tick, under the hash of the bytes.
    const stored = new Map<string, string>();
    let inFlight = 0;
    let peak = 0;
    let statesRewritten = 0;
    const tick = async <T>(work: () => T): Promise<T> => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 0));
      const result = work();
      inFlight -= 1;
      return result;
    };
    const moveOut = (text: string) =>
      tick(() => {
        const ref = `blob:${createHash("sha256").update(text).digest("hex")}`;
        stored.set(ref, text);
        return ref;
      });

    expect(
      await convertDoLog(storage, counter, {
        ...options,
        rewrite: {
          state: async (raw) => {
            statesRewritten += 1;
            const { items, ...rest } = upgradeState(raw);
            return {
              ...rest,
              items: await Promise.all(
                items.map((item) =>
                  item.length > 1_000 ? moveOut(item) : item,
                ),
              ),
            };
          },
          message: (raw) => tick(() => upgradeMessage(raw)),
        },
      }),
    ).toEqual({ _tag: "converted", steps: 49 });

    // One call at a time, for the birth State and every step's State and Msg.
    expect(peak).toBe(1);
    expect(statesRewritten).toBe(1 + 49);
    // The same bytes in every State went out once, and the log holds the reference.
    expect([...stored.values()]).toEqual([blob]);
    const [ref] = [...stored.keys()];
    const log = await openNew(storage).readLog();
    const birth = log.records[0]?.record;
    expect(birth?._tag === "birth" ? birth.state.items : []).toContain(ref);
    const bytes = (
      sql.db
        .prepare("SELECT sum(length(record)) AS bytes FROM tea_journal")
        .get() as { bytes: number }
    ).bytes;
    expect(bytes).toBeLessThan(blob.length);
  });

  it.each([
    2, 30, 31, 98, 99,
  ])("carries on after a stop at write %i without rewriting a step it moved, and ends in the log an uninterrupted conversion makes", async (stop) => {
    const cells = old();
    const expected = await uninterrupted(cells);
    const { storage } = objectWith(cells);
    const write = storage.transactionSync;
    let calls = 0;
    (storage as { transactionSync: unknown }).transactionSync = <T>(
      fn: () => T,
    ): T => {
      calls += 1;
      if (calls === stop) throw new Error("the object was evicted");
      return write(fn);
    };
    const seen = { state: 0, message: 0 };
    const counted = {
      state: (raw: unknown) => {
        seen.state += 1;
        return upgradeState(raw);
      },
      message: (raw: unknown) => {
        seen.message += 1;
        return upgradeMessage(raw);
      },
    };
    await expect(
      convertDoLog(storage, counter, { ...options, rewrite: counted }),
    ).rejects.toThrow("evicted");
    (storage as { transactionSync: unknown }).transactionSync = write;
    const moved = (await openNew(storage).readLog()).records.filter(
      ({ record }) => record._tag === "applied",
    ).length;

    seen.state = 0;
    seen.message = 0;
    expect(
      await convertDoLog(storage, counter, { ...options, rewrite: counted }),
    ).toEqual({ _tag: "converted", steps: 49 });
    // The steps the first call moved are read again but not rewritten again; the birth State is.
    expect(seen.message).toBe(49 - moved);
    expect(seen.state).toBe(1 + 49 - moved);
    expect(await recordsOf(storage)).toEqual(expected);
    expect((await bootNew(storage)).state).toEqual(
      foldMsgs(counter, fresh, msgs),
    );
  });

  // The 20th call fails: the Msg at old seq 21, or the State at old seq 20.
  describe.each([
    { name: "a Msg", what: "Msg", fails: "message", seq: 21 },
    { name: "a State", what: "State", fails: "state", seq: 20 },
  ] as const)("a rewrite of $name that fails", ({ what, fails, seq }) => {
    const failures = [
      {
        how: "throws",
        fail: (): never => {
          throw new Error("the blob store is down");
        },
        why: "the blob store is down",
      },
      {
        how: "rejects",
        fail: () => Promise.reject(new Error("the blob store is down")),
        why: "the blob store is down",
      },
      {
        how: "gives no JSON",
        fail: () => undefined,
        why: "it gave no JSON value",
      },
    ];
    it.each(
      failures,
    )("refuses at that record when it $how, leaves the old log as it is, and a later call finishes", async ({
      fail,
      why,
    }) => {
      const cells = old();
      const expected = await uninterrupted(cells);
      const { storage, backing } = objectWith(cells);
      let calls = 0;
      const failing = {
        ...rewrite,
        [fails]: (raw: unknown) => {
          calls += 1;
          return calls === 20 ? fail() : rewrite[fails](raw);
        },
      };

      expect(
        await convertDoLog(storage, counter, { ...options, rewrite: failing }),
      ).toEqual({
        _tag: "refused",
        seq,
        reason: `the rewrite of the stored ${what} failed: ${why}`,
      });
      expect([...backing]).toEqual(cells);

      expect(
        await convertDoLog(storage, counter, { ...options, rewrite }),
      ).toEqual({ _tag: "converted", steps: 49 });
      expect(await recordsOf(storage)).toEqual(expected);
    });
  });

  it("refuses a rewritten value the schema does not accept, naming the rewrite", async () => {
    const cells = old();
    const { storage, backing } = objectWith(cells);

    expect(
      await convertDoLog(storage, counter, {
        ...options,
        rewrite: { ...rewrite, message: (raw) => raw },
      }),
    ).toEqual({
      _tag: "refused",
      seq: 2,
      reason:
        "the stored Msg does not match the new store's schema after its rewrite",
    });
    expect([...backing]).toEqual(cells);
  });

  describe("a log of bare Msgs", () => {
    // 10 Msgs are folded into a snapshot; 3 follow it. The old Msgs name their
    // kind `type`, which no Msg schema reads, so only a rewrite can move them.
    const bare = (): [string, string][] => [
      ["@@es/meta", JSON.stringify({ lastSeq: 13 })],
      [
        "@@es/snapshot",
        JSON.stringify({
          seq: 10,
          state: { _tag: "counting", total: 42, items: fresh.items },
        }),
      ],
      ...[11, 12, 13].map((seq): [string, string] => [
        `@@es/evt/${String(seq).padStart(16, "0")}`,
        JSON.stringify({ type: "add", amount: seq }),
      ]),
    ];
    const rewriting = {
      state: upgradeState,
      message: (raw: unknown) => {
        const { type, amount } = raw as { type: string; amount: number };
        return { _tag: type === "add" ? "inc" : type, by: amount };
      },
    };

    it("upgrades the snapshot and every Msg, which may lack the `_tag` the reader asks for", async () => {
      const { storage, backing } = objectWith(bare());
      expect(await convertDoLog(storage, counter, options)).toMatchObject({
        _tag: "refused",
        seq: 11,
        reason: "event",
      });

      expect(
        await convertDoLog(storage, counter, {
          ...options,
          rewrite: rewriting,
        }),
      ).toEqual({ _tag: "converted", steps: 3 });
      expect(backing.size).toBe(0);
      expect(
        (await openNew(storage).readLog()).records
          .filter(({ record }) => record._tag === "message")
          .map(({ record }) => (record._tag === "message" ? record.msg : null)),
      ).toEqual([
        { _tag: "inc", by: 11 },
        { _tag: "inc", by: 12 },
        { _tag: "inc", by: 13 },
      ]);
      expect((await bootNew(storage)).state.count).toBe(42 + 11 + 12 + 13);
    });

    it("folds the Msgs again after a stop, and ends in the log an uninterrupted conversion makes", async () => {
      const reference = objectWith(bare());
      await convertDoLog(reference.storage, counter, {
        ...options,
        rewrite: rewriting,
      });

      const { storage } = objectWith(bare());
      const write = storage.transactionSync;
      const transaction = vi.spyOn(storage, "transactionSync");
      transaction.mockImplementationOnce(write).mockImplementationOnce(() => {
        throw new Error("the object was evicted");
      });
      await expect(
        convertDoLog(storage, counter, { ...options, rewrite: rewriting }),
      ).rejects.toThrow("evicted");
      transaction.mockRestore();
      expect(
        await convertDoLog(storage, counter, {
          ...options,
          rewrite: rewriting,
        }),
      ).toEqual({ _tag: "converted", steps: 3 });
      expect(await recordsOf(storage)).toEqual(
        await recordsOf(reference.storage),
      );
    });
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
