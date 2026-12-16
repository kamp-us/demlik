import { describe, expect, it } from "vitest";
import { z } from "zod";
import { defineMachine } from "../../../index";
import { deepFreeze } from "../../../pure/core";
import type { LogMessage } from "../../../runtime-types";
import {
  createStorage,
  durableLog,
  storageOf,
  storedLog,
  withoutView,
} from "../durable-store.fixture";
import { stateOf, wokenState } from "../state-of.fixture";
import { decodeFrame, encodeFrame } from "./codec";
import legacy from "./fixtures/protocol-2.json";
import {
  durableView,
  logLedger,
  messageId,
  type ViewCapable,
  viewOf,
} from "./format";
import { decide, decideAnswer } from "./operations";
import { emptyProjection, fold } from "./projection";

const pendingOf = async (store: ViewCapable<unknown, unknown, unknown>) => {
  const recovered = await store[durableView].recover();
  return recovered.birth ? recovered.pending : [];
};

const options = {
  state: z.object({ n: z.number() }),
  message: z.object({ _tag: z.literal("go"), n: z.number() }),
  command: z.object({ _tag: z.literal("work"), n: z.number() }),
};
type Msg = z.infer<typeof options.message>;
/** What the steps below commit by hand: each `go` sets `n`. */
const machine = defineMachine({
  types: { model: {} as { n: number }, msg: {} as Msg },
  init: () => [{ n: 0 }, []],
  update: { go: (_s, m) => [{ n: m.n }, []] },
});
const delivery = { id: 1, effect: { _tag: "work" as const, n: 3 } };
const answer: LogMessage<Msg> = {
  _tag: "message",
  id: messageId("answer", 1, 0),
  at: 2,
  msg: { _tag: "go", n: 7 },
  answerTo: 1,
};
const ordinary: LogMessage<Msg> = {
  _tag: "message",
  id: answer.id,
  at: 1,
  msg: { _tag: "go", n: 5 },
};

describe("answer log rules and protocol", () => {
  it.each([
    ["owed", [delivery], 1, null, { _tag: "owed", delivery }],
    ["repeat", [], 1, answer, { _tag: "repeat" }],
    [
      "unknown",
      [delivery],
      2,
      null,
      { _tag: "refused", refusal: { _tag: "unknown_answer" } },
    ],
    [
      "F2 ordinary reply still owed",
      [delivery],
      1,
      ordinary,
      { _tag: "confirm", id: 1 },
    ],
    [
      "F2 ordinary reply already confirmed",
      [],
      1,
      ordinary,
      { _tag: "repeat" },
    ],
    ["F2 atomic reply", [delivery], 1, answer, { _tag: "repeat" }],
    ["settled, admission behind a checkpoint", [], 1, null, { _tag: "repeat" }],
  ] as const)("pure correlation: %s", (_name, owed, id, admitted, expected) => {
    deepFreeze(owed);
    expect(decideAnswer(owed, id, admitted, 1)).toEqual(expected);
    expect(decideAnswer(owed, id, admitted, 1)).toEqual(expected);
  });

  it("the store's own view and the one folded from its public log answer alike, with owed work, a pending admission and an atomic answer", async () => {
    const { store } = durableLog(createStorage(), options);
    await store.commitStep({
      _tag: "birth",
      at: 0,
      state: { n: 0 },
      cmds: [],
      timers: [],
    });
    await store.appendMessage({ ...ordinary, id: "m1" });
    await store.commitStep({
      _tag: "applied",
      sourceId: "m1",
      state: { n: 1 },
      cmds: [1, 2, 3].map((n) => ({ _tag: "work" as const, n })),
      timers: [],
    });
    await store.confirmEffect(2);
    await store.appendMessage({ ...ordinary, id: "m2" });
    await store.appendMessage({ ...answer, id: messageId("answer", 1, 0) });

    const own = store[durableView];
    const folded = viewOf(withoutView(store));
    const recovered = await own.recover();
    expect(recovered).toEqual(await folded.recover());
    // No checkpoint yet: the birth's State, and m1 to replay (ADR 0049).
    expect(recovered).toMatchObject({
      birth: true,
      state: { n: 0 },
      replay: [{ id: "m1" }],
      owed: [{ id: 3, effect: { _tag: "work", n: 3 } }],
    });
    expect(recovered.birth && recovered.pending.map(({ id }) => id)).toEqual([
      "m2",
      messageId("answer", 1, 0),
    ]);
    for (const id of [1, 2, 3, 4]) {
      expect(await own.owes(id)).toBe(id === 3);
      expect(await own.owes(id)).toEqual(await folded.owes(id));
      for (const inputId of ["m1", "m2", messageId("answer", 1, 0), "absent"])
        expect(await own.answer(id, inputId)).toEqual(
          await folded.answer(id, inputId),
        );
    }
  });

  it("F2: append confirms an ordinary canonical reply with one existing record", async () => {
    const disk = storageOf(legacy);
    const live = durableLog(disk, options);
    await live.store.appendMessage(ordinary);
    await live.store.commitStep({
      _tag: "applied",
      sourceId: ordinary.id,
      state: { n: 5 },
      cmds: [],
      timers: [],
    });
    const before = storedLog(disk).frames.length;
    const result = await live.store.appendMessage(answer);
    expect(storedLog(disk).frames).toHaveLength(before + 1);
    expect(JSON.parse(storedLog(disk).frames.at(-1) ?? "null").record).toEqual({
      _tag: "confirmed",
      event: { _tag: "effect_confirmed", id: 1 },
    });
    expect(result.appended).toBe(false);
    expect(result.entry.record).toEqual(ordinary);
    expect(result.version).toBe(live.inspect().projection.version);
    expect(stateOf(machine, live.inspect().projection)).toEqual({ n: 5 });
    expect(live.inspect().projection.owed).toEqual([]);
    expect(live.inspect().projection).toEqual(
      durableLog(storageOf(storedLog(disk)), options).inspect().projection,
    );
    const confirmed = storedLog(disk).frames.length;
    await live.store.appendMessage(answer);
    expect(storedLog(disk).frames).toHaveLength(confirmed);
  });

  it("the append row produces one answer record or no writes, with the same owner refusing unknown ids", async () => {
    const disk = storageOf(legacy);
    const live = durableLog(disk, options);
    await live.store.readLog();
    const before = deepFreeze(live.inspect().projection);
    const op = deepFreeze({
      _tag: "append_message" as const,
      message: answer,
      stored: null,
      settled: false,
    });
    expect(
      decide(before, op, {
        snapshotEvery: 1,
        snapshotEveryBytes: Number.MAX_SAFE_INTEGER,
      }),
    ).toEqual([
      before,
      [{ _tag: "append_record", record: answer, checkpoint: null }],
    ]);
    expect(
      decide(
        before,
        { ...op, message: { ...answer, answerTo: 2 } },
        { snapshotEvery: 1, snapshotEveryBytes: Number.MAX_SAFE_INTEGER },
      ),
    ).toEqual({ _tag: "unknown_answer" });
    const size = storedLog(disk).frames.length;
    await expect(
      live.store.appendMessage({ ...answer, answerTo: 2 }),
    ).rejects.toThrow("Answer id is not owed");
    expect(storedLog(disk).frames).toHaveLength(size);
    const first = await live.store.appendMessage(answer);
    expect(first.appended).toBe(true);
    expect(storedLog(disk).frames).toHaveLength(size + 1);
    expect(live.inspect().projection.owed).toEqual([]);
    expect(await pendingOf(live.store)).toEqual([answer]);
    expect(logLedger(await live.store.readLog()).surviving()).toEqual([]);
    const duplicate = await live.store.appendMessage({
      ...answer,
      msg: { _tag: "go", n: 99 },
    });
    expect(duplicate.appended).toBe(false);
    expect(duplicate.entry).toEqual(first.entry);
    expect(storedLog(disk).frames).toHaveLength(size + 1);
    expect(live.inspect().projection).toEqual(
      durableLog(storageOf(storedLog(disk)), options).inspect().projection,
    );
  });

  it("the message fold refuses an impossible receipt and leaves its input untouched", () => {
    const p = deepFreeze({
      ...emptyProjection<
        z.infer<typeof options.state>,
        Msg,
        typeof delivery.effect
      >(),
      version: 1,
      birth: true,
    });
    expect(
      fold(
        p,
        [
          {
            row: { seq: 2, record: answer },
            bytes: 0,
            storedState: undefined,
            stored: null,
            snapshot: null,
          },
        ],
        { decodeCheckpointState: () => ({ _tag: "state_rejected" }) },
      ),
    ).toEqual({ _tag: "invalid_delivery_receipt" });
    expect(p.pending).toEqual([]);
    expect(p.owed).toEqual([]);
  });

  it("reads actual protocol-2 frames encoded at d87f2d8f, leaves them unchanged, and replays the State an old step carries", async () => {
    const disk = storageOf(legacy);
    const live = durableLog(disk, options);
    // The old step's State is not read; its message rebuilds it (ADR 0049).
    expect(await wokenState(machine, live.store)).toEqual({ n: 3 });
    expect(logLedger(await live.store.readLog()).surviving()).toEqual([
      delivery,
    ]);
    expect(storedLog(disk).frames).toEqual(legacy.frames);
    for (const bytes of legacy.frames) {
      const frame = decodeFrame(bytes, options);
      expect(frame._tag).toBe("ok");
      if (frame._tag !== "ok") throw new Error("legacy frame refused");
      const { state: _old, ...stored } = JSON.parse(bytes).record;
      if (stored._tag === "applied") {
        expect(frame.value.row.record).toEqual(stored);
        continue;
      }
      expect(frame.value.row.record).toEqual(JSON.parse(bytes).record);
      expect(
        encodeFrame(
          frame.value.row.record,
          frame.value.row.seq,
          null,
          null,
          options,
          false,
        ),
      ).toMatchObject({ _tag: "ok", value: { bytes } });
    }
  });

  it.each([
    null,
    5,
    "ignored",
    false,
    { id: 5 },
    [5],
  ])("F3: protocol 2 ignores extra answerTo %j and leaves delivery 5 owed", async (answerTo) => {
    const oldFrames = legacy.frames.map((bytes) => {
      const frame = JSON.parse(bytes);
      if (frame.record._tag === "applied") frame.record.owed[0].id = 5;
      return JSON.stringify(frame);
    });
    const record = {
      _tag: "message" as const,
      id: "old-extra",
      at: 2,
      msg: { _tag: "go" as const, n: 7 },
    };
    const bytes = JSON.stringify({
      protocol: 2,
      seq: 4,
      record: { ...record, answerTo },
      snapshot: null,
    });
    const decoded = decodeFrame(bytes, options);
    expect(decoded).toMatchObject({ _tag: "ok", value: { row: { record } } });
    if (decoded._tag !== "ok") throw new Error("old frame refused");
    expect(Object.hasOwn(decoded.value.row.record, "answerTo")).toBe(false);
    const before = durableLog(storageOf({ frames: oldFrames }), options);
    const after = durableLog(
      storageOf({ frames: [...oldFrames, bytes] }),
      options,
    );
    expect(logLedger(await before.store.readLog()).surviving()).toEqual([
      { id: 5, effect: delivery.effect },
    ]);
    expect(logLedger(await after.store.readLog()).surviving()).toEqual(
      logLedger(await before.store.readLog()).surviving(),
    );
    expect(after.inspect().projection.owed).toEqual(
      before.inspect().projection.owed,
    );
    expect(await pendingOf(after.store)).toEqual([record]);
    expect(await wokenState(machine, after.store)).toEqual(
      await wokenState(machine, before.store),
    );
  });

  it.each([
    {},
    { answerTo: null },
    { answerTo: 0 },
    { answerTo: 1.5 },
    { answerTo: Number.MAX_SAFE_INTEGER + 1 },
  ])("F3: protocol 3 requires a valid receipt %j", (metadata) => {
    const record = {
      _tag: "message",
      id: "new-answer",
      at: 2,
      msg: answer.msg,
      ...metadata,
    };
    expect(
      decodeFrame(
        JSON.stringify({ protocol: 3, seq: 4, record, snapshot: null }),
        options,
      ),
    ).toEqual({ _tag: "invalid_integer" });
  });

  it("F3: protocol 3 refuses records that cannot carry a message receipt", () => {
    const birth = JSON.parse(legacy.frames[0] ?? "null");
    expect(
      decodeFrame(JSON.stringify({ ...birth, protocol: 3 }), options)._tag,
    ).not.toBe("ok");
  });

  it("writes protocol 3 only for answer metadata, and reads both protocols", () => {
    const ordinary = {
      _tag: "message" as const,
      id: "ordinary",
      at: 1,
      msg: answer.msg,
    };
    for (const [record, protocol] of [
      [ordinary, 2],
      [answer, 3],
    ] as const) {
      const encoded = encodeFrame(record, 4, null, null, options, false);
      if (encoded._tag !== "ok") throw new Error("frame rejected");
      expect(JSON.parse(encoded.value.bytes).protocol).toBe(protocol);
      expect(decodeFrame(encoded.value.bytes, options)).toMatchObject({
        _tag: "ok",
        value: { row: { record } },
      });
    }
    expect(
      decodeFrame(
        JSON.stringify({ protocol: 5, seq: 4, record: answer }),
        options,
      ),
    ).toEqual({ _tag: "unsupported_log_protocol" });
    expect(
      decodeFrame(
        JSON.stringify({ protocol: "2", seq: 4, record: ordinary }),
        options,
      ),
    ).toEqual({ _tag: "unsupported_log_protocol" });
  });

  it.each([
    0,
    -1,
    1.5,
    Number.MAX_SAFE_INTEGER + 1,
    "1",
    null,
  ])("refuses malformed answerTo %s at the codec boundary", (answerTo) => {
    const bytes = JSON.stringify({
      protocol: 3,
      seq: 4,
      record: { ...answer, answerTo },
      snapshot: null,
    });
    expect(decodeFrame(bytes, options)).toEqual({ _tag: "invalid_integer" });
  });

  it("ordinary append does not clear a delivery, and confirmEffect keeps its first/repeat contract", async () => {
    const live = durableLog(storageOf(legacy), options);
    await live.store.appendMessage({
      _tag: "message",
      id: "1",
      at: 2,
      msg: answer.msg,
    });
    expect(logLedger(await live.store.readLog()).surviving()).toEqual([
      delivery,
    ]);
    expect((await live.store.confirmEffect(1)).confirmed).toBe(true);
    expect((await live.store.confirmEffect(1)).confirmed).toBe(false);
    expect(logLedger(await live.store.readLog()).surviving()).toEqual([]);
  });
});
