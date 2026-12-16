/// <reference types="@cloudflare/workers-types" />
/**
 * Move a run kept by the removed `doEventSourcedStore` into the log `eventSourcedStore`
 * keeps over `doJournal`, inside the same Durable Object.
 *
 * Temporary: it exists so a deploy can move every stored run once. A later
 * release removes it, with the old-format reader behind it.
 *
 * Every step is written through the new store's own calls, the ones a live run
 * makes, so the new log is built by the code that builds every log, and each
 * record passes the store's schemas on the way in. A record whose shape changed
 * is upgraded once, on the way: `rewrite` turns each old State and Msg into the
 * value the new log keeps, before the schemas read it.
 *
 * It keeps what a resume needs and no more: every Msg, and the State the run
 * stopped at. It does not keep each step's State or Cmds (see `convertDoLog`).
 *
 * Safe to repeat, before `run`. With no old log it reads one cell and returns
 * `none`. A conversion that stops part way leaves the old cells
 * in place, and the next call carries on from the last step written. The old
 * cells are deleted only once every step is in the new log, newest first, so a
 * call that stops while it deletes leaves the start of the old log, which still
 * reads, and the next call finishes the deletion.
 */
import { applyCell, type Cmd, type Machine, type Sub } from "../index";
import type { FencedJournal } from "../internal/journal";
import { logStream } from "../internal/persistence/durable-log/format";
import { eventSourcedStore } from "../internal/persistence/log-store";
import type { EventSourcedOptions, Schema } from "../runtime-types";
import { type DoJournalStorage, doJournal } from "./do-journal";
import {
  doEventLogReader,
  type EventLogReaderOptions,
  type StoredFrame,
} from "./old-log-reader";
import { DEFAULT_PART_PREFIX, readStoredCell } from "./stored-cell";

/**
 * The storage `convertDoLog` reads the old log from and writes the new one to: `ctx.storage`.
 * @experimental
 */
export type ConvertDoLogStorage = DurableObjectStorage & DoJournalStorage;

/**
 * Options for `convertDoLog`: the new store's options, and where the old log lives.
 * `snapshotEvery` and `snapshotEveryBytes` are the cadence the run keeps once it
 * goes on; the move itself writes the birth State and the last State, whatever
 * they are.
 * @experimental
 */
export interface ConvertDoLogOptions<S, M, C, Ctx>
  extends EventSourcedOptions<S, M, C> {
  /** The `ctx` the machine's `init` takes. Read only for a log of bare Msgs, whose States are folded again. */
  readonly ctx: Ctx;
  /** The old log's cell keys, when `doEventSourcedStore` was given `keys`. */
  readonly oldKeys?: EventLogReaderOptions<M>["keys"] & {
    readonly restoreAttempt?: string;
  };
  /**
   * Upgrade each old record once, as it moves. The converted log keeps what a
   * rewrite returns, so a host whose stored shape changed, or that keeps large
   * values inside its States and Msgs, needs no old-shape reader after the
   * move. See {@link DoLogRewrite}.
   */
  readonly rewrite?: DoLogRewrite;
}

/**
 * How `convertDoLog` upgrades an old record: each function takes what the old
 * store wrote, parsed JSON, and returns what the new log keeps. The result
 * must be JSON, and it is read by `state` or `message` of the options, which
 * decide whether it is valid: the schemas see the rewritten value, never the
 * old one. A function may be `async`, to move a large value out of the record
 * and keep a reference to it.
 *
 * - `state` runs for the State a recording started from, for each State a
 *   recording recorded after a step, and for the snapshot a log of bare Msgs
 *   starts from. The converted log keeps the birth State and the last State,
 *   and drops the rest, so `state` also runs for States the log does not keep.
 *   A State `machine.init` gives, for a log that recorded none, is the new
 *   code's and is not rewritten.
 * - `message` runs for every Msg. It also sees a Msg that has no `_tag`,
 *   which a log is otherwise refused for, so it can give an old discriminant
 *   its `_tag`.
 *
 * A call that throws or rejects, or gives a value that is not JSON, refuses the
 * conversion at that record and leaves the old log as it is. Fix the cause and
 * call `convertDoLog` again: it carries on from the last step written.
 *
 * A call cut off part way reads the old log again from its start, so a function
 * can run twice for one record. It must give the same value for the same
 * input, and do nothing a second run cannot repeat: a value moved out is stored
 * under a key made from its own bytes, not a counter. A recording's steps that
 * an earlier call moved are not rewritten again. Its birth State, and the steps
 * in flight when that call stopped, are: up to two, one read but not yet
 * written, or with its Msg appended but not committed, and the one read after
 * it. So is every Msg and State of a log of bare Msgs, which is folded again
 * from its start. Give every call for one object the same functions: a step
 * keeps the value it was written with.
 * @experimental
 */
export interface DoLogRewrite {
  /** Upgrade an old State: the birth State, one recorded after a step, or a bare log's snapshot. May be `async`. */
  readonly state?: (raw: unknown) => Promise<unknown> | unknown;
  /** Upgrade an old Msg of any shape, one with no `_tag` included. May be `async`. */
  readonly message?: (raw: unknown) => Promise<unknown> | unknown;
}

/**
 * What `convertDoLog` did: there was no old log (`none`), every step of it is
 * now in the new log and the old cells are gone (`converted`), or a step could
 * not be read, or its `rewrite` failed, and the old log is left as it is
 * (`refused`).
 * @experimental
 */
export type DoLogConversion =
  | { readonly _tag: "none" }
  | {
      readonly _tag: "converted";
      /** Every step now in the new log, also when an earlier call moved some or all of them. */
      readonly steps: number;
    }
  | {
      readonly _tag: "refused";
      /** The old cell that could not be read or rewritten, when one is to blame. */
      readonly seq: number | null;
      readonly reason: string;
    };

const META = "@@es/meta";
const NO_CHECKPOINT = Number.MAX_SAFE_INTEGER;

/**
 * Move the run `doEventSourcedStore` kept in this Durable Object into the log
 * `eventSourcedStore(doJournal(storage), options)` reads, then delete the old
 * cells; temporary, a later release removes it. Call it before `run`, with the
 * options you open the new store with.
 *
 * Convert every stored run once, then upgrade past it: a later release removes
 * `convertDoLog` and everything that reads the old format. Export an old run's
 * step-by-step history first if you want to keep it, because the new log does
 * not (see the how-to, "Convert every stored run once").
 *
 * - **What it keeps.** Every step's Msg, a recording's `provenance`, its first
 *   State as the birth State, and the State the run stopped at, stored as the
 *   log's newest checkpoint. A recording that kept no `provenance` takes the
 *   `provenance` option; one that kept its own keeps it over the option. The last step's State is the recorded one, not
 *   today's `update` run over the Msgs: a wake and every read of the current
 *   State start from it and fold only the Msgs written after it, so no old Msg
 *   is run through `update` again. That holds where today's `update` refuses
 *   an old Msg or gives another State for it.
 * - **What it drops.** The State after every earlier step, and every step's
 *   Cmds. A converted run is a log of Msgs and one State at its end, whatever
 *   `snapshotEvery` the options carry: that is the cadence the run keeps once
 *   it goes on, not the cadence of the move. The log is a few times the size of
 *   its Msgs, where one State per step grew a 428-step run from 3 MB to 125 MB
 *   and a State every few steps grows a run by a State for each few. `logUpdates`
 *   folds the Msgs from birth with today's `update`, so it shows what today's
 *   code makes of the old steps, never the States the old store recorded, and
 *   gives each converted step no Cmds.
 * - **Cmds.** Every converted Cmd ran under the old store, so none is owed:
 *   a run that stopped in a tool call or a model call resumes from its State,
 *   as a run on the new log does, and no handler is handed an old Cmd.
 * - **Rewriting.** With `rewrite`, every old State and Msg goes through it
 *   before the schemas read it, and the log keeps what it returns. A function
 *   that throws refuses the conversion (see {@link DoLogRewrite}).
 * - **A log of bare Msgs** kept no State per step: it is folded again with
 *   `machine`, and the fold is the State.
 * - A restored boot's frame writes nothing: the new log records one birth.
 * - A step written as an oversized marker has lost its Msg, so the log is
 *   `refused` and left as it is, as the old store refuses to load it.
 *
 * The converted records are stamped with the time of the conversion: the old
 * log kept none.
 * @experimental
 */
export async function convertDoLog<
  S,
  M extends { _tag: string },
  C extends Cmd,
  U extends Sub,
  Ctx,
>(
  storage: ConvertDoLogStorage,
  machine: Machine<S, M, C, U, Ctx>,
  options: ConvertDoLogOptions<S, M, C, Ctx>,
): Promise<DoLogConversion> {
  const keys = options.oldKeys;
  const metaKey = keys?.meta ?? META;
  const metaText = await storage.get<string>(metaKey);
  if (metaText === undefined) return { _tag: "none" };
  const meta = readObject(metaText);
  const { marked, lastSeq } = meta ?? {};
  if (
    typeof lastSeq !== "number" ||
    !Number.isSafeInteger(lastSeq) ||
    lastSeq < 0
  )
    return refused("the old log's metadata is unreadable");
  if (typeof marked === "number")
    return refused(
      "a step was stored as an oversized marker and has no Msg",
      marked,
    );

  const snapshotKey = keys?.snapshot ?? "@@es/snapshot";
  const parts = keys?.parts ?? DEFAULT_PART_PREFIX;
  const source = JSON.stringify([
    metaKey,
    metaText,
    snapshotKey,
    keys?.eventPrefix ?? "@@es/evt/",
    parts,
  ]);
  const destination = await openConversion(
    doJournal(storage),
    logStream(options.key),
    source,
  );
  if (destination === null)
    return refused("the destination belongs to another run");
  const finish = async (steps: number): Promise<DoLogConversion> => {
    if (!(await destination.atExpectedHead()))
      return refused("the destination changed during conversion");
    await deleteOldLog(storage, metaKey, keys);
    return { _tag: "converted", steps };
  };
  const { written } = destination;
  if (destination.complete) return finish(written);

  const { rewrite } = options;
  const reader = doEventLogReader<M>(storage, {
    keys,
    streamCells: true,
    // A rewrite reads a Msg of any shape: it may be the one that adds the `_tag`.
    ...(rewrite?.message === undefined
      ? {}
      : { parseEvent: (raw: unknown) => (raw === null ? null : (raw as M)) }),
  });
  const frames = reader.readFrames(undefined, { evidence: true });
  let first: StoredFrame<M> | undefined;
  for await (const frame of reader.readFrames({ limit: 1 })) first = frame;
  if (first?._tag === "refused") return refused(first.reason, first.seq);
  const recording = first?._tag === "init" || first?._tag === "step";
  const open = (snapshotEvery: number) =>
    eventSourcedStore(destination.journal, {
      ...options,
      snapshotEvery,
      // The move stores the birth State and the last State and no State between, so the
      // bytes row is off as the cadence is, whichever the options ask for (ADR 0050).
      snapshotEveryBytes: NO_CHECKPOINT,
      fenced: true,
      // The reader gives `null` for a recording that kept none.
      ...(first?._tag === "init" &&
      first.provenance !== undefined &&
      first.provenance !== null
        ? { provenance: first.provenance }
        : {}),
    });
  // The move stores the birth State and the last State, and no State between.
  // The options' `snapshotEvery` is the cadence the host's run keeps once it
  // goes on; a log of bare Msgs also has no stored State to checkpoint.
  let store = open(NO_CHECKPOINT);
  const at = Date.now();
  const birth = async (rawState: unknown, complete: boolean) => {
    if (destination.born) return;
    destination.stampNextWrite({ steps: 0, complete });
    await store.commitStep({
      _tag: "birth",
      at,
      // The store validates and persists schema input, then decodes it on wake.
      state: rawState as S,
      cmds: [],
      timers: [],
    });
  };

  let state: S | undefined;
  let birthState: unknown;
  let anchorSeq = 0;
  if ((!first && lastSeq > 0) || (first?._tag === "message" && first.seq > 1)) {
    const raw = await readStoredCell(
      storage,
      parts,
      snapshotKey,
      await storage.get(snapshotKey),
      true,
    );
    if (typeof raw !== "string")
      return refused(
        "the bare log's starting snapshot is missing or unreadable",
      );
    const snapshot = readObject(raw);
    const earliestAnchor = first === undefined ? lastSeq : first.seq - 1;
    if (
      snapshot === null ||
      typeof snapshot.seq !== "number" ||
      !Number.isSafeInteger(snapshot.seq) ||
      snapshot.seq < earliestAnchor ||
      snapshot.seq > lastSeq
    )
      return refused("the bare log's snapshot cannot anchor its retained tail");
    anchorSeq = snapshot.seq;
    const upgraded = await upgrade(
      options.state,
      rewrite?.state,
      snapshot.state,
      anchorSeq,
      "State",
    );
    if (upgraded._tag === "refused") return upgraded;
    ({ raw: birthState, value: state } = upgraded);
  }

  type Step = {
    readonly index: number;
    readonly seq: number;
    readonly msg: unknown;
    readonly rawState: unknown;
  };
  // Hold one step until the next so the final recorded State can be a checkpoint.
  const write = async (step: Step, last: boolean): Promise<void> => {
    if (step.index <= written) return;
    const id = `converted:${step.seq}`;
    const target =
      (last && recording) || step.seq === anchorSeq ? open(1) : store;
    destination.stampNextWrite({ steps: step.index - 1, complete: false });
    await target.appendMessage({
      _tag: "message",
      id,
      at,
      msg: step.msg as M,
    });
    destination.stampNextWrite({ steps: step.index, complete: last });
    await target.commitStep({
      _tag: "applied",
      sourceId: id,
      state: step.rawState as S,
      cmds: [],
      timers: [],
    });
    if (target !== store && !last) store = open(NO_CHECKPOINT);
  };

  let steps = 0;
  let lastRead = first === undefined ? lastSeq : first.seq - 1;
  let held: Step | undefined;
  for await (const frame of frames) {
    if (frame._tag === "refused") return refused(frame.reason, frame.seq);
    if (frame.seq !== lastRead + 1)
      return refused("an old log frame is missing", lastRead + 1);
    lastRead = frame.seq;
    if (frame._tag === "init") {
      if (state !== undefined) continue;
      const upgraded = await upgrade(
        options.state,
        rewrite?.state,
        frame.evidence?.state,
        frame.seq,
        "State",
      );
      if (upgraded._tag === "refused") return upgraded;
      ({ raw: birthState, value: state } = upgraded);
      continue;
    }
    // A step of a recording that an earlier call moved is not read again.
    if (recording && frame._tag === "step" && steps < written) {
      steps += 1;
      continue;
    }

    const msg = await upgrade(
      options.message,
      rewrite?.message,
      frame.event,
      frame.seq,
      "Msg",
    );
    if (msg._tag === "refused") return msg;
    if (state === undefined) {
      birthState = machine.init(null, options.ctx)[0];
      const fresh = await upgrade(
        options.state,
        undefined,
        birthState,
        frame.seq,
        "State",
      );
      if (fresh._tag === "refused") return fresh;
      state = fresh.value;
    }
    let rawState: unknown;
    if (frame._tag === "step") {
      const upgraded = await upgrade(
        options.state,
        rewrite?.state,
        frame.evidence?.state,
        frame.seq,
        "State",
      );
      if (upgraded._tag === "refused") return upgraded;
      rawState = upgraded.raw;
    } else {
      // A later snapshot can cover some retained messages. Keep those for
      // history and checkpoint at the old boundary so wake only folds its tail.
      if (frame.seq > anchorSeq)
        state = applyCell<S, M, C>(machine, state, msg.value)[0];
      rawState = frame.seq === anchorSeq ? birthState : state;
    }
    steps += 1;
    if (steps === 1) await birth(birthState, false);
    if (held !== undefined) await write(held, false);
    held = { index: steps, seq: frame.seq, msg: msg.raw, rawState };
  }
  if (lastRead !== lastSeq || (destination.born && steps <= written))
    return refused("the old log ended before conversion was complete");
  if (held !== undefined) await write(held, true);
  else if (state !== undefined) await birth(birthState, true);
  return finish(steps);
}

type ConversionProgress = {
  readonly steps: number;
  readonly complete: boolean;
};

/**
 * Stamp progress inside the same fenced append as the record it describes.
 * Every converter write advances the previously verified head, so a stamped
 * tail proves that the birth and every intervening write are ours. The last
 * stamp authorizes retrying cleanup even after all source events are gone.
 */
async function openConversion(
  base: FencedJournal,
  stream: string,
  source: string,
) {
  const readHead = async () => {
    const read = await base.read(stream, Number.MAX_SAFE_INTEGER);
    if (read._tag !== "read") throw new Error(read.message);
    return read.head;
  };
  let head = await readHead();
  const born = head > 0;
  let progress: ConversionProgress = { steps: 0, complete: false };
  if (born) {
    const last = await base.read(stream, head - 1, 1);
    if (last._tag !== "read") throw new Error(last.message);
    const entry = last.entries[0];
    if (last.head !== head || entry?.seq !== head) return null;
    const stamp = readObject(entry.record)?.doLogConversion;
    if (
      stamp === null ||
      typeof stamp !== "object" ||
      !("source" in stamp) ||
      stamp.source !== source ||
      !("steps" in stamp) ||
      typeof stamp.steps !== "number" ||
      !Number.isSafeInteger(stamp.steps) ||
      stamp.steps < 0 ||
      !("complete" in stamp) ||
      typeof stamp.complete !== "boolean"
    )
      return null;
    progress = { steps: stamp.steps, complete: stamp.complete };
  }
  let next = progress;
  const journal: FencedJournal = {
    ...base,
    async appendFenced(key, records, expected) {
      if (expected !== head)
        return { _tag: "journal_conflict", expected: head, head: expected };
      const stamp = (bytes: string): string =>
        JSON.stringify({
          ...JSON.parse(bytes),
          doLogConversion: { source, ...next },
        });
      const [first, ...rest] = records;
      const result = await base.appendFenced(
        key,
        [stamp(first), ...rest.map(stamp)],
        head,
      );
      if (result._tag === "appended") head = result.head;
      return result;
    },
  };
  return {
    journal,
    born,
    written: progress.steps,
    complete: progress.complete,
    stampNextWrite: (value: ConversionProgress) => {
      next = value;
    },
    atExpectedHead: async () => (await readHead()) === head,
  };
}

function readObject(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return value !== null && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

type Refused = Extract<DoLogConversion, { readonly _tag: "refused" }>;

function refused(reason: string, seq: number | null = null): Refused {
  return { _tag: "refused", seq, reason };
}

/**
 * An old record as the new log keeps it, and as the schema reads it: `raw` is
 * written, `value` is what the schema made of it.
 */
type Upgraded<T> =
  | { readonly _tag: "upgraded"; readonly raw: unknown; readonly value: T }
  | Refused;

/**
 * Run `rewrite`, if the host gave one, on the old record `raw`, then read the
 * result with `schema`. What the schema reads is what is written, so the
 * rewritten value goes through JSON first, as the log will store it.
 */
async function upgrade<T>(
  schema: Schema<T>,
  rewrite: ((raw: unknown) => Promise<unknown> | unknown) | undefined,
  raw: unknown,
  seq: number,
  what: "State" | "Msg",
): Promise<Upgraded<T>> {
  let upgraded = raw;
  if (rewrite !== undefined) {
    try {
      const text = JSON.stringify(await rewrite(raw));
      if (text === undefined) throw new Error("it gave no JSON value");
      upgraded = JSON.parse(text);
    } catch (cause) {
      return refused(
        `the rewrite of the stored ${what} failed: ${cause instanceof Error ? cause.message : String(cause)}`,
        seq,
      );
    }
  }
  const parsed = schema.safeParse(structuredClone(upgraded));
  return parsed.success
    ? { _tag: "upgraded", raw: upgraded, value: parsed.data }
    : refused(
        `the stored ${what} does not match the new store's schema${rewrite === undefined ? "" : " after its rewrite"}`,
        seq,
      );
}

/**
 * Cells a delete page lists. A listing loads the values, and every cell of the
 * old log, a part included, is under 1 MB (`STORED_VALUE_BYTES`), so a page
 * holds under 4 MB however large the old log is. A page of 128 parts could load
 * 128 MB, all of a Durable Object's memory.
 */
const DELETE_PAGE = 4;

/**
 * Delete every cell of the old log, the newest first and the meta cell last, so a
 * stop part way leaves the meta cell to find and a start of the log that reads:
 * a recording's frames are deltas, and a frame whose earlier ones are gone
 * cannot be read. A page at a time, so the memory it needs does not grow with
 * the log.
 */
async function deleteOldLog(
  storage: DurableObjectStorage,
  metaKey: string,
  keys: ConvertDoLogOptions<never, never, never, never>["oldKeys"],
): Promise<void> {
  for (const prefix of [
    keys?.eventPrefix ?? "@@es/evt/",
    keys?.parts ?? "@@es/part/",
  ]) {
    for (;;) {
      const page = await storage.list({
        prefix,
        limit: DELETE_PAGE,
        reverse: true,
        // The values are not read again: keep them out of the object's cache.
        noCache: true,
      });
      if (page.size === 0) break;
      await storage.delete([...page.keys()]);
    }
  }
  await storage.delete([
    keys?.snapshot ?? "@@es/snapshot",
    keys?.restoreAttempt ?? `${metaKey}/restore-attempt`,
  ]);
  await storage.delete(metaKey);
}
