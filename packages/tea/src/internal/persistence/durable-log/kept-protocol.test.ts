/**
 * A log that holds a Cmd in its kept form is written with protocol 4 (ADR 0050).
 *
 * A def's `loggedCmd` leaves what a wake can rebuild out of the Cmd the log holds, so an
 * agent's owed model call carries `payload: null`. A build from before that cannot rebuild
 * it and would send `null` to the model. Such a build refuses a frame whose protocol it does
 * not list, so the frames that carry or summarise those Cmds say 4, and it does not run the
 * Run. A log with no kept Cmd stays protocol 2.
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  copyStorage,
  createStorage,
  durableLog,
  storedLog,
} from "../durable-store.fixture";
import { decodeFrame, encodeFrame } from "./codec";
import { messageId } from "./format";

const options = {
  state: z.object({ n: z.number() }),
  message: z.object({ _tag: z.literal("go"), n: z.number() }),
  command: z.object({ _tag: z.literal("ask"), prompt: z.string().nullable() }),
  snapshotEvery: 3,
};
type Store = ReturnType<typeof durableLog>["store"];
const ask = { _tag: "ask" as const, prompt: null };

const open = (disk = createStorage()) => ({
  disk,
  ...durableLog(disk, options),
});
const protocols = (disk: ReturnType<typeof createStorage>) =>
  storedLog(disk).frames.map((bytes) => {
    const frame = JSON.parse(bytes) as {
      protocol: number;
      record: { _tag: string };
    };
    return `${frame.record._tag}:${frame.protocol}`;
  });

let counter = 0;
/** Admit and apply one message; `kept` says its Cmds are in the form their defs keep. */
async function step(
  store: Store,
  cmds: readonly (typeof ask)[],
  kept: boolean,
) {
  const id = messageId("caller", `m${++counter}`);
  await store.appendMessage({
    _tag: "message",
    id,
    at: 1,
    msg: { _tag: "go", n: counter },
  } as never);
  await store.commitStep({
    _tag: "applied",
    sourceId: id,
    state: { n: counter },
    cmds,
    timers: [],
    ...(kept ? { kept: true as const } : {}),
  });
}
const birth = (store: Store, kept: boolean) =>
  store.commitStep({
    _tag: "birth",
    at: 0,
    state: { n: 0 },
    cmds: [],
    timers: [],
    ...(kept ? { kept: true as const } : {}),
  });

describe("a log with no kept Cmd", () => {
  it("is written with protocol 2 throughout, as before", async () => {
    const { disk, store } = open();
    await birth(store, false);
    for (let i = 0; i < 4; i++) await step(store, [], false);
    expect(new Set(protocols(disk).map((p) => p.split(":")[1]))).toEqual(
      new Set(["2"]),
    );
  });
});

describe("a log that holds a kept Cmd", () => {
  it("writes the frame that carries it as protocol 4, and its message as protocol 2", async () => {
    const { disk, store } = open();
    await birth(store, false);
    await step(store, [ask], true);
    expect(protocols(disk)).toEqual(["birth:2", "message:2", "applied:4"]);
  });

  it("writes every later birth or applied frame as protocol 4, so a checkpoint is too", async () => {
    const { disk, store } = open();
    await birth(store, false);
    await step(store, [ask], true);
    // These steps keep nothing; the checkpoint at the third applied step holds the owed Cmd.
    await step(store, [], false);
    await step(store, [], false);
    const written = protocols(disk);
    expect(written.filter((p) => p.startsWith("applied"))).toEqual([
      "applied:4",
      "applied:4",
      "applied:4",
    ]);
    expect(
      storedLog(disk).frames.filter(
        (bytes) => (JSON.parse(bytes) as { snapshot: unknown }).snapshot,
      ),
    ).toHaveLength(1);
    // A message holds no Cmd and a receipt neither: those stay as an older reader knows them.
    expect(
      written.filter((p) => p.startsWith("message")).map((p) => p),
    ).toEqual(["message:2", "message:2", "message:2"]);
  });

  it("keeps writing protocol 4 after a cold start that reads only the newest checkpoint", async () => {
    const { disk, store } = open();
    await birth(store, false);
    await step(store, [ask], true);
    await step(store, [], false);
    await step(store, [], false);
    const cold = open(copyStorage(disk));
    await step(cold.store, [], false);
    expect(protocols(cold.disk).at(-1)).toBe("applied:4");
  });

  it("is written with protocol 4 from its birth when the birth keeps a Cmd", async () => {
    const { disk, store } = open();
    await store.commitStep({
      _tag: "birth",
      at: 0,
      state: { n: 0 },
      cmds: [ask],
      timers: [],
      kept: true,
    });
    expect(protocols(disk)).toEqual(["birth:4"]);
  });
});

describe("the codec", () => {
  const applied = {
    _tag: "applied" as const,
    sourceId: "caller:m1",
    owed: [{ _tag: "effect_owed" as const, id: 1, effect: ask }],
    timers: [],
  };
  const frame = (record: Parameters<typeof encodeFrame>[0], kept: boolean) => {
    const encoded = encodeFrame(record, 2, null, null, options, kept);
    if (encoded._tag !== "ok") throw new Error("frame rejected");
    return encoded.value;
  };

  it("writes 4 for an applied record of a log with a kept Cmd, and 2 otherwise", () => {
    expect(frame(applied, true).protocol).toBe(4);
    expect(frame(applied, false).protocol).toBe(2);
  });

  it("writes 2 for a record that holds no Cmd, whatever the log holds", () => {
    const message = {
      _tag: "message" as const,
      id: "caller:m1",
      at: 1,
      msg: { _tag: "go" as const, n: 1 },
    };
    const receipt = {
      _tag: "receipt" as const,
      sourceId: "caller:m1",
      disposition: "ignored" as const,
    };
    expect(frame(message, true).protocol).toBe(2);
    expect(frame(receipt, true).protocol).toBe(2);
  });

  it("reads protocol 4 on a birth or an applied record, and refuses it on any other", () => {
    const four = (record: unknown) =>
      decodeFrame(JSON.stringify({ protocol: 4, seq: 2, record }), options)
        ._tag;
    expect(four({ ...applied })).toBe("ok");
    expect(
      four({ _tag: "message", id: "a", at: 1, msg: { _tag: "go", n: 1 } }),
    ).toBe("unsupported_log_protocol");
    expect(
      four({ _tag: "receipt", sourceId: "a", disposition: "ignored" }),
    ).toBe("unsupported_log_protocol");
  });

  it("refuses a protocol it does not list, as a build that knows only 2 and 3 refuses 4", () => {
    const bytes = frame(applied, true).bytes;
    expect(JSON.parse(bytes).protocol).toBe(4);
    const unlisted = JSON.stringify({ ...JSON.parse(bytes), protocol: 5 });
    expect(decodeFrame(unlisted, options)).toEqual({
      _tag: "unsupported_log_protocol",
    });
  });
});
