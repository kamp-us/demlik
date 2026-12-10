/// <reference types="@cloudflare/workers-types" />
/**
 * The read side of the log `doEventSourcedStore` wrote, kept after that store
 * was removed so `convertDoLog` can move an old run into `doJournal`. Not part
 * of the public `./do` barrel. It reads the old cells as they are and writes
 * nothing: a log of bare Msgs, or a recording whose cells are frames holding
 * the State and Cmds after each step (see `./recording-frames`).
 */

import {
  type Basis,
  cellFormatOf,
  type EncodedFrame,
  type EvidenceEncoding,
  type FrameEvidence,
  type FrameRefusal,
  FULL_FRAME_EVERY,
  type LogFormat,
  type OversizedMarker,
  parseCellMsg,
  parseFrame,
  RECORDING_PREFIX,
  readEvidence,
  rebuildEvidence,
} from "./recording-frames";
import {
  DEFAULT_PART_PREFIX,
  MissingParts,
  readStoredCell,
  readStoredCells,
} from "./stored-cell";

/** What a read throws for an event cell whose parts do not reassemble. */
const EVENT_PARTS_MISSING =
  "@demlik/tea/do: a stored event's parts are missing";

/** Default cell prefixes. Chosen to sort log keys lexicographically by seq. */
const DEFAULT_SNAPSHOT_KEY = "@@es/snapshot";
const DEFAULT_META_KEY = "@@es/meta";
const DEFAULT_EVENT_PREFIX = "@@es/evt/";
const EVENT_PAGE_SIZE = 128;
/** Zero-pad seq numbers so `storage.list({ prefix })` returns them in order. */
const SEQ_WIDTH = 16;

function eventKey(prefix: string, seq: number): string {
  return prefix + String(seq).padStart(SEQ_WIDTH, "0");
}

/** Persisted meta cell: the highest sequence number ever appended. */
interface MetaCell {
  readonly lastSeq: number;
  readonly marked?: number;
}

/**
 * How a log's events are decoded and where its cells live: the part of
 * {@link EventSourcedOptions} that {@link doEventLogReader} also takes. A
 * reader given the writing store's options finds and decodes the cells that
 * store wrote, so an `EventSourcedOptions` value is accepted as is.
 */
export interface EventLogReaderOptions<M> {
  /** Fetch and reassemble only one cell at a time, even for an unbounded range. */
  readonly streamCells?: boolean;
  /**
   * Boundary parse for a persisted EVENT (one logged `Msg`). Returns the `M` on
   * a recognized shape; returning `null` DROPS the event from replay (use for a
   * removed Msg variant). Must NOT throw. Default accepts any object carrying a
   * string `_tag` as `M`.
   */
  readonly parseEvent?: (raw: unknown) => M | null;
  /** Cell-key overrides (rarely needed; for coexisting actors in one DO). */
  readonly keys?: {
    readonly snapshot?: string;
    readonly meta?: string;
    readonly eventPrefix?: string;
    /**
     * Prefix of the parts a cell over the value bound is stored in; the cell's
     * key follows it. It and `eventPrefix` must not prefix each other, or a
     * part would list as an event; a store or reader built with two that do
     * throws. A host that deletes the log's keys by prefix deletes this prefix
     * too, or the parts stay behind.
     */
    readonly parts?: string;
  };
}

/** The log's cell keys as resolved, one per cell family. */
interface LogKeys {
  readonly snapshot: string;
  readonly meta: string;
  readonly eventPrefix: string;
  readonly parts: string;
}

/**
 * The log's cell keys, each override falling back to its default. The event
 * and part prefixes must not prefix each other: a part row under the event
 * prefix would list as an event.
 */
function logKeys(keys: EventLogReaderOptions<never>["keys"] = {}): LogKeys {
  const resolved = {
    snapshot: keys.snapshot ?? DEFAULT_SNAPSHOT_KEY,
    meta: keys.meta ?? DEFAULT_META_KEY,
    eventPrefix: keys.eventPrefix ?? DEFAULT_EVENT_PREFIX,
    parts: keys.parts ?? DEFAULT_PART_PREFIX,
  };
  const { eventPrefix, parts } = resolved;
  if (eventPrefix.startsWith(parts) || parts.startsWith(eventPrefix)) {
    throw new Error(
      `@demlik/tea/do: keys.eventPrefix and keys.parts must not prefix each other, got ${JSON.stringify(eventPrefix)} and ${JSON.stringify(parts)}`,
    );
  }
  return resolved;
}

/**
 * One persisted log entry handed to a {@link EventSourcedStore.readEvents}
 * consumer: the monotonic `seq` the event was appended under, paired with the
 * decoded `event`. `seq` is the store's own append counter (the key the event
 * lives under), so it both orders the stream and bounds an {@link EventLogRange}.
 */
export interface PersistedEvent<M> {
  /** The append sequence number this event was logged under (1-based, gap-free). */
  readonly seq: number;
  /** The decoded `Msg`, parsed through the store's `parseEvent` boundary. */
  readonly event: M;
}

/**
 * Optional inclusive bounds for {@link EventSourcedStore.readEvents}. Both ends
 * are inclusive and match against the event's `seq`; omitting an end leaves it
 * unbounded. `{ fromSeq: 5, toSeq: 10 }` yields seqs 5..10; `{}` (or no
 * argument) yields the whole log.
 */
export interface EventLogRange {
  /** Lowest `seq` to include (inclusive). Default: the first event. */
  readonly fromSeq?: number;
  /** Highest `seq` to include (inclusive). Default: the last event. */
  readonly toSeq?: number;
}

const defaultParseEvent = <M>(raw: unknown): M | null =>
  raw !== null &&
  typeof raw === "object" &&
  !Array.isArray(raw) &&
  typeof (raw as { _tag?: unknown })._tag === "string"
    ? (raw as M)
    : null;

/**
 * What a log's head cells say: the highest committed append sequence (0 when
 * no event was committed) and whether a snapshot cell is present.
 */
export interface EventLogHead {
  readonly lastSeq: number;
  readonly snapshot: boolean;
  /** The format of the log's first cell, or `null` when it has none. */
  readonly format: LogFormat | null;
}

/**
 * An {@link EventLogRange} with an optional cap on how many stored cells are
 * read. `limit` counts every cell in range, refused ones included.
 */
export interface StoredEventRange extends EventLogRange {
  readonly limit?: number;
}

/**
 * Why a stored event cell did not decode: its value is not text (`not-text`),
 * its key carries no integer sequence (`key`), its text is not JSON (`json`),
 * `parseEvent` returned `null` (`event`), it is a cell stored in parts whose
 * parts do not reassemble (`part`), or it is a recording cell that does not
 * decode as a frame, lacks the frame its delta needs, or fails its checksum
 * ({@link FrameRefusal}).
 */
export type StoredEventRefusal =
  | "not-text"
  | "key"
  | "json"
  | "event"
  | "part"
  | FrameRefusal;

/**
 * One stored event cell as read, decoded or refused. `serializedBytes` is the
 * UTF-8 size of the stored text (0 when the value is not text), whether it is
 * stored in one value or, past the value bound, in parts; for a step
 * frame of a recording it is the size of the Msg JSON inside it. A cell refused
 * as `oversized` is the marker written in place of a frame too large for its
 * row; its `bytes` is the size measured for the frame that was not written.
 */
export type StoredEvent<M> =
  | {
      readonly _tag: "decoded";
      readonly key: string;
      readonly seq: number;
      readonly serializedBytes: number;
      readonly event: M;
    }
  | {
      readonly _tag: "refused";
      readonly key: string;
      readonly seq: number | null;
      readonly serializedBytes: number;
      readonly reason: StoredEventRefusal;
      readonly cause?: unknown;
      readonly bytes?: number;
    };

/**
 * One stored cell read as a frame of the log. A `message` is a cell of a log
 * written as bare messages, with no evidence. An `init` or `step` frame is a
 * recording frame; its `evidence` is rebuilt only when the read asked for it.
 * `serializedBytes` is the UTF-8 size of the whole stored text and
 * `messageBytes` the size of the Msg JSON inside it. An `init` frame at a
 * moved anchor carries `skipped`, the transitions before it; a boot has none.
 */
export type StoredFrame<M> =
  | {
      readonly _tag: "message";
      readonly key: string;
      readonly seq: number;
      readonly serializedBytes: number;
      readonly messageBytes: number;
      readonly event: M;
    }
  | {
      readonly _tag: "step";
      readonly key: string;
      readonly seq: number;
      readonly serializedBytes: number;
      readonly messageBytes: number;
      readonly event: M;
      readonly encoding: EvidenceEncoding;
      readonly evidence?: FrameEvidence;
    }
  | {
      readonly _tag: "init";
      readonly key: string;
      readonly seq: number;
      readonly serializedBytes: number;
      readonly restored: boolean;
      readonly provenance: unknown;
      readonly skipped?: number;
      readonly encoding: EvidenceEncoding;
      readonly evidence?: FrameEvidence;
    }
  | Extract<StoredEvent<M>, { _tag: "refused" }>;

/**
 * Where a recording's evidence is broken. With `frame`, `basis` or `checksum`,
 * the evidence cannot be rebuilt where the next frame would take its delta
 * from: frames `fromSeq` to `toSeq` (the log's last) are the ones that depend
 * on the first frame that does not rebuild, and `reason` is the refusal
 * {@link EventLogReader.readFrames} gives that frame. With `oversized`, a save
 * wrote a refusal marker at `seq` in place of a frame of `bytes` bytes (its
 * key plus its encoded cell); `fromSeq` and `toSeq` are both `seq`, and `seq`
 * and `bytes` are present only then.
 */
export interface RecordingBreak {
  readonly fromSeq: number;
  readonly toSeq: number;
  readonly reason: FrameRefusal;
  readonly seq?: number;
  readonly bytes?: number;
}

/** The evidence bytes a delta is taken from, or why there are none. */
interface BasisRead {
  readonly basis: Basis | null;
  readonly broken: RecordingBreak | null;
}

/** Options for {@link EventLogReader.readFrames}. */
export interface FrameReadOptions {
  /**
   * Rebuild each recording frame's evidence. `"verify"` rebuilds and checks
   * it, refusing a frame that does not rebuild, but yields no evidence.
   * Default `false`.
   */
  readonly evidence?: boolean | "verify";
  /** Read the range from its highest `seq` down. Evidence is not rebuilt. */
  readonly reverse?: boolean;
}

/**
 * A read-only view over a durable agent's event log, built by
 * {@link doEventLogReader}. Every call reads storage afresh; none writes a
 * cell, sets an alarm, or loads the agent.
 */
export interface EventLogReader<M> {
  /**
   * The log's head, or `null` when neither meta nor snapshot cell exists.
   * Throws when the first cell is stored in parts that do not reassemble: its
   * format cannot be told.
   */
  readHead(): Promise<EventLogHead | null>;
  /** Highest committed append sequence from the meta cell, or 0 when absent. */
  readCommittedSeq(): Promise<number>;
  /**
   * Every stored event cell in range, in `seq` order, with refusals reported
   * instead of thrown. Read in pages of at most 128 rows.
   */
  readStoredEvents(range?: StoredEventRange): AsyncIterable<StoredEvent<M>>;
  /**
   * Decoded events in range, in `seq` order, exactly as the store's
   * {@link EventSourcedStore.readEvents}: events `parseEvent` refuses are
   * dropped, and text that is not JSON, or a cell whose parts do not
   * reassemble, throws.
   */
  readEvents(range?: EventLogRange): AsyncIterable<PersistedEvent<M>>;
  /**
   * Every stored cell in range as a {@link StoredFrame}, in `seq` order, with
   * refusals reported instead of thrown. With `evidence`, each recording
   * frame's State and Cmds are rebuilt; a delta whose basis is missing or whose
   * checksum fails is refused. Only the current basis is held, and the frames
   * before the range that a delta needs are read in one bounded page.
   */
  readFrames(
    range?: StoredEventRange,
    options?: FrameReadOptions,
  ): AsyncIterable<StoredFrame<M>>;
}

const utf8 = new TextEncoder();

function parseMeta(raw: string): number {
  return parseMetaCell(raw).lastSeq;
}

function parseMetaCell(raw: string): {
  readonly lastSeq: number;
  readonly marked: number | null;
} {
  const meta = JSON.parse(raw) as MetaCell;
  if (!Number.isSafeInteger(meta.lastSeq) || meta.lastSeq < 0) {
    throw new Error("@demlik/tea/do: invalid committed sequence");
  }
  if (
    meta.marked !== undefined &&
    (!Number.isSafeInteger(meta.marked) || meta.marked < 1)
  ) {
    throw new Error("@demlik/tea/do: invalid marked sequence");
  }
  return { lastSeq: meta.lastSeq, marked: meta.marked ?? null };
}

function decodeStoredEvent<M>(
  eventPrefix: string,
  parseEvent: (raw: unknown) => M | null,
  key: string,
  value: unknown,
): StoredEvent<M> {
  const seq = Number(key.slice(eventPrefix.length));
  const position = Number.isSafeInteger(seq) ? seq : null;
  if (value instanceof MissingParts) {
    return {
      _tag: "refused",
      key,
      seq: position,
      serializedBytes: value.serializedBytes,
      reason: "part",
    };
  }
  if (typeof value !== "string") {
    return {
      _tag: "refused",
      key,
      seq: position,
      serializedBytes: 0,
      reason: "not-text",
    };
  }
  const serializedBytes = utf8.encode(value).byteLength;
  if (position === null) {
    return { _tag: "refused", key, seq: null, serializedBytes, reason: "key" };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(value);
  } catch (cause) {
    return {
      _tag: "refused",
      key,
      seq: position,
      serializedBytes,
      reason: "json",
      cause,
    };
  }
  const event = parseEvent(raw);
  if (event === null) {
    return {
      _tag: "refused",
      key,
      seq: position,
      serializedBytes,
      reason: "event",
    };
  }
  return { _tag: "decoded", key, seq: position, serializedBytes, event };
}

function jsonBytes(value: unknown): number {
  return utf8.encode(JSON.stringify(value)).byteLength;
}

/**
 * The log's first cell, reassembled, or `undefined` when it has none. Throws
 * when the cell is stored in parts that do not reassemble: its format is then
 * unknown, and reading it as bare messages would be a guess.
 */
async function firstCell(
  storage: DurableObjectStorage,
  keys: LogKeys,
  noCache: boolean,
  atOne?: unknown,
): Promise<unknown> {
  const { eventPrefix, parts } = keys;
  const oneKey = eventKey(eventPrefix, 1);
  const one =
    atOne !== undefined
      ? atOne
      : await storage.get<unknown>(oneKey, noCache ? { noCache } : {});
  if (one !== undefined && one !== null)
    return wholeCell(
      await readStoredCell(storage, parts, oneKey, one, noCache),
    );
  const rows = await storage.list<unknown>({
    prefix: eventPrefix,
    limit: 1,
    ...(noCache ? { noCache } : {}),
  });
  for (const [key, value] of rows)
    return wholeCell(await readStoredCell(storage, parts, key, value, noCache));
  return undefined;
}

/** `cell`, or a throw when it is a cell whose parts do not reassemble. */
function wholeCell(cell: unknown): unknown {
  if (cell instanceof MissingParts) throw new Error(EVENT_PARTS_MISSING);
  return cell;
}

type Refused = Extract<StoredFrame<never>, { _tag: "refused" }>;

/** A recording cell's text, parsed, with the seq its key names; or why it is not one. */
function openRecordingCell(
  eventPrefix: string,
  key: string,
  value: string,
):
  | Refused
  | {
      readonly seq: number;
      readonly serializedBytes: number;
      readonly raw: unknown;
    } {
  const serializedBytes = utf8.encode(value).byteLength;
  const seq = Number(key.slice(eventPrefix.length));
  const refused = (reason: Refused["reason"], cause?: unknown): Refused => ({
    _tag: "refused",
    key,
    seq: Number.isSafeInteger(seq) ? seq : null,
    serializedBytes,
    reason,
    ...(cause === undefined ? {} : { cause }),
  });
  if (!Number.isSafeInteger(seq)) return refused("key");
  if (!value.startsWith(RECORDING_PREFIX)) return refused("frame");
  try {
    return { seq, serializedBytes, raw: JSON.parse(value) };
  } catch (cause) {
    return refused("json", cause);
  }
}

/**
 * Decode one stored cell as a frame, in whichever format it was written. The
 * parsed recording cell is returned beside it, evidence still encoded, for a
 * read that rebuilds it. A cell of a log written as bare messages has none. A
 * step whose Msg the host refuses (`event`) keeps its parsed cell: only its Msg
 * is refused, and the deltas after it still rebuild against its evidence.
 */
function decodeStoredFrame<M>(
  eventPrefix: string,
  parseEvent: (raw: unknown) => M | null,
  key: string,
  value: unknown,
): { readonly frame: StoredFrame<M>; readonly encoded: EncodedFrame | null } {
  if (typeof value !== "string" || cellFormatOf(value) === "messages") {
    const stored = decodeStoredEvent(eventPrefix, parseEvent, key, value);
    if (stored._tag === "refused") return { frame: stored, encoded: null };
    const { event, serializedBytes } = stored;
    return {
      frame: {
        _tag: "message",
        key,
        seq: stored.seq,
        serializedBytes,
        messageBytes: serializedBytes,
        event,
      },
      encoded: null,
    };
  }
  const opened = openRecordingCell(eventPrefix, key, value);
  if ("_tag" in opened) return { frame: opened, encoded: null };
  const { seq, serializedBytes } = opened;
  const refused = (reason: Refused["reason"]) => ({
    frame: {
      _tag: "refused",
      key,
      seq,
      serializedBytes,
      reason,
    } satisfies Refused,
    encoded: null,
  });
  const marker = oversizedAt(seq, opened.raw);
  if (marker !== null) {
    return {
      frame: {
        _tag: "refused",
        key,
        seq,
        serializedBytes,
        reason: "oversized",
        bytes: marker.bytes,
      },
      encoded: null,
    };
  }
  const encoded = parseFrame(opened.raw);
  if (encoded === null) return refused("frame");
  const { encoding } = encoded.evidence;
  if (encoded.frame === "init") {
    const { restored, provenance, skipped } = encoded;
    return {
      frame: {
        _tag: "init",
        key,
        seq,
        serializedBytes,
        restored,
        provenance,
        ...(skipped > 0 ? { skipped } : {}),
        encoding,
      },
      encoded,
    };
  }
  const event = parseEvent(encoded.msg);
  if (event === null) return { frame: refused("event").frame, encoded };
  return {
    frame: {
      _tag: "step",
      key,
      seq,
      serializedBytes,
      messageBytes: jsonBytes(encoded.msg),
      event,
      encoding,
    },
    encoded,
  };
}

function oversizedAt(seq: number, raw: unknown): OversizedMarker | null {
  const cell = parseCellMsg(raw);
  return cell?.frame === "oversized" && cell.seq === seq ? cell : null;
}

/** What a fold of a log's Msgs takes from one cell: nothing (an init frame), a Msg, or why it cannot. */
type FoldCell<M> =
  | { readonly _tag: "init" }
  | { readonly _tag: "decoded"; readonly event: M }
  | Refused;

/**
 * Decode one stored cell for a fold of the log's Msgs. A recording cell's
 * evidence is not read, so a cell whose evidence is unreadable still gives its
 * Msg: the Msgs and the snapshot rebuild the State, whatever the evidence holds.
 */
function decodeFoldCell<M>(
  eventPrefix: string,
  parseEvent: (raw: unknown) => M | null,
  key: string,
  value: unknown,
): FoldCell<M> {
  if (typeof value !== "string" || cellFormatOf(value) === "messages") {
    const stored = decodeStoredEvent(eventPrefix, parseEvent, key, value);
    return stored._tag === "refused"
      ? stored
      : { _tag: "decoded", event: stored.event };
  }
  const opened = openRecordingCell(eventPrefix, key, value);
  if ("_tag" in opened) return opened;
  const refused = (reason: Refused["reason"]): Refused => ({
    _tag: "refused",
    key,
    seq: opened.seq,
    serializedBytes: opened.serializedBytes,
    reason,
  });
  const cell = parseCellMsg(opened.raw);
  if (cell === null) return refused("frame");
  if (cell.frame === "oversized") {
    if (cell.seq !== opened.seq) return refused("frame");
    return cell.of === "init" ? { _tag: "init" } : refused("oversized");
  }
  if (cell.frame === "init") return { _tag: "init" };
  const event = parseEvent(cell.msg);
  return event === null ? refused("event") : { _tag: "decoded", event };
}

/**
 * Read a durable agent's event log without waking it.
 *
 * A host holding the agent's `DurableObjectStorage` reads the log's head, its
 * committed sequence and its events in a range. The reader never writes
 * storage, never runs a restore or a fold, and sets no alarm. Every call reads
 * the cells afresh (`noCache`), and events are listed in bounded pages.
 *
 * Cells the store cannot write — a value that is not a string, or a key whose
 * suffix is not an integer sequence — are skipped by `readEvents` and reported
 * as refused by `readStoredEvents`.
 */
export function doEventLogReader<M extends { _tag: string } = { _tag: string }>(
  storage: DurableObjectStorage,
  opts: EventLogReaderOptions<M> = {},
): EventLogReader<M> {
  return openLogReader(storage, opts).reader;
}

/**
 * The reader, and the two reads the writing store also needs: the evidence
 * bytes of the frame before `seq`, which the next delta is taken from, and the
 * cells after `afterSeq` as a fold of the Msgs reads them.
 */
function openLogReader<M extends { _tag: string }>(
  storage: DurableObjectStorage,
  opts: EventLogReaderOptions<M>,
): {
  readonly reader: EventLogReader<M>;
  basisBefore(seq: number): Promise<BasisRead>;
  foldCells(afterSeq: number): AsyncGenerator<FoldCell<M>>;
} {
  const parseEvent = opts.parseEvent ?? defaultParseEvent<M>;
  const keys = logKeys(opts.keys);
  const { snapshot: snapshotKey, meta: metaKey, eventPrefix, parts } = keys;

  async function readCommittedSeq(): Promise<number> {
    const raw = await storage.get<string>(metaKey, { noCache: true });
    if (raw === undefined || raw === null) return 0;
    return parseMeta(raw);
  }

  async function readHead(): Promise<EventLogHead | null> {
    const firstKey = eventKey(eventPrefix, 1);
    const cells = await storage.get<string>([metaKey, snapshotKey, firstKey], {
      noCache: true,
    });
    const meta = cells.get(metaKey);
    const snapshot = cells.get(snapshotKey);
    const first =
      meta === undefined || meta === null
        ? wholeCell(
            await readStoredCell(
              storage,
              parts,
              firstKey,
              cells.get(firstKey),
              true,
            ),
          )
        : await firstCell(storage, keys, true, cells.get(firstKey) ?? null);
    const absent = (
      cell: string | undefined | null,
    ): cell is undefined | null => cell === undefined || cell === null;
    if (absent(meta) && absent(snapshot)) return null;
    return {
      lastSeq: absent(meta) ? 0 : parseMeta(meta),
      snapshot: !absent(snapshot),
      format:
        first === undefined || first === null ? null : cellFormatOf(first),
    };
  }

  /** The raw cells in range, a page at a time, from the lowest `seq` or, reversed, the highest. */
  async function* listCells(
    range: StoredEventRange,
    reverse: boolean,
  ): AsyncGenerator<readonly [string, unknown]> {
    const fromSeq = Math.max(1, Math.ceil(range.fromSeq ?? 1));
    const toSeq = Math.floor(range.toSeq ?? Number.POSITIVE_INFINITY);
    const limit = range.limit ?? Number.POSITIVE_INFINITY;
    const pageSize = opts.streamCells ? 1 : EVENT_PAGE_SIZE;
    if (fromSeq > toSeq || fromSeq === Number.POSITIVE_INFINITY || limit < 1)
      return;
    const start = eventKey(eventPrefix, fromSeq);
    const end = Number.isFinite(toSeq)
      ? eventKey(eventPrefix, toSeq + 1)
      : undefined;
    let startAfter: string | undefined;
    let endBefore = end;
    let yielded = 0;
    while (true) {
      const bounds = reverse
        ? { start, ...(endBefore === undefined ? {} : { end: endBefore }) }
        : {
            ...(startAfter === undefined ? { start } : { startAfter }),
            ...(end === undefined ? {} : { end }),
          };
      const rows = await storage.list<unknown>({
        prefix: eventPrefix,
        ...bounds,
        reverse,
        limit: Math.min(pageSize, limit - yielded),
        noCache: true,
      });
      const cells = await readStoredCells(storage, parts, rows, true);
      for (const [key, value] of cells) {
        if (reverse) endBefore = key;
        else startAfter = key;
        yielded += 1;
        yield [key, value];
      }
      if (rows.size < pageSize || yielded >= limit) return;
    }
  }

  async function basisBefore(seq: number): Promise<BasisRead> {
    if (seq <= 1) return { basis: null, broken: null };
    const toSeq = seq - 1;
    const broke = (
      fromSeq: number,
      reason: Exclude<FrameRefusal, "oversized">,
    ): BasisRead => ({
      basis: null,
      broken: { fromSeq, toSeq, reason },
    });
    const rows = await readStoredCells(
      storage,
      parts,
      await storage.list<unknown>({
        prefix: eventPrefix,
        end: eventKey(eventPrefix, seq),
        reverse: true,
        limit: FULL_FRAME_EVERY,
        noCache: true,
      }),
      true,
    );
    // Walk back to the last whole frame, then rebuild forward from it.
    const chain: (readonly [number, EncodedFrame])[] = [];
    let expected = toSeq;
    for (const [key, value] of rows) {
      const { frame, encoded } = decodeStoredFrame(
        eventPrefix,
        parseEvent,
        key,
        value,
      );
      if (frame.seq !== expected) return broke(expected, "basis");
      if (frame._tag === "refused" && frame.reason === "oversized") {
        return chain.length === 0
          ? { basis: null, broken: null }
          : broke(expected, "basis");
      }
      if (encoded === null) return broke(expected, "frame");
      chain.push([expected, encoded]);
      if (encoded.evidence.encoding === "full") break;
      expected -= 1;
    }
    if (chain.length === 0) return broke(toSeq, "basis");
    let basis: Basis | null = null;
    for (const [at, encoded] of chain.reverse()) {
      const rebuilt = await rebuildEvidence(at, encoded.evidence, basis);
      if (typeof rebuilt === "string") return broke(at, rebuilt);
      basis = rebuilt;
    }
    return { basis, broken: null };
  }

  async function* readFrames(
    range: StoredEventRange = {},
    options: FrameReadOptions = {},
  ): AsyncGenerator<StoredFrame<M>> {
    const evidence = options.evidence ?? false;
    const rebuild = evidence !== false && options.reverse !== true;
    // `undefined`: the frame before the range is not looked up yet.
    let basis: Basis | null | undefined;
    for await (const [key, value] of listCells(
      range,
      options.reverse === true,
    )) {
      const decoded = decodeStoredFrame(eventPrefix, parseEvent, key, value);
      const { frame, encoded } = decoded;
      if (
        !rebuild ||
        encoded === null ||
        frame._tag === "message" ||
        frame.seq === null
      ) {
        basis = null;
        yield frame;
        continue;
      }
      if (basis === undefined && encoded.evidence.encoding === "delta") {
        basis = (await basisBefore(frame.seq)).basis;
      }
      const rebuilt = await rebuildEvidence(
        frame.seq,
        encoded.evidence,
        basis ?? null,
      );
      const read =
        typeof rebuilt === "string" ? null : readEvidence(rebuilt.bytes);
      if (typeof rebuilt === "string" || read === null) {
        basis = null;
        yield frame._tag === "refused"
          ? frame
          : {
              _tag: "refused",
              key,
              seq: frame.seq,
              serializedBytes: frame.serializedBytes,
              reason: typeof rebuilt === "string" ? rebuilt : "frame",
            };
        continue;
      }
      basis = rebuilt;
      yield frame._tag === "refused" || evidence === "verify"
        ? frame
        : { ...frame, evidence: read };
    }
  }

  async function* foldCells(afterSeq: number): AsyncGenerator<FoldCell<M>> {
    for await (const [key, value] of listCells(
      { fromSeq: afterSeq + 1 },
      false,
    )) {
      yield decodeFoldCell(eventPrefix, parseEvent, key, value);
    }
  }

  async function* readStoredEvents(
    range: StoredEventRange = {},
  ): AsyncGenerator<StoredEvent<M>> {
    for await (const frame of readFrames(range)) {
      if (frame._tag === "init") continue;
      if (frame._tag === "refused") {
        yield frame;
        continue;
      }
      yield {
        _tag: "decoded",
        key: frame.key,
        seq: frame.seq,
        serializedBytes: frame.messageBytes,
        event: frame.event,
      };
    }
  }

  async function* readEvents(
    range: EventLogRange = {},
  ): AsyncGenerator<PersistedEvent<M>> {
    const fromSeq = Math.max(1, Math.ceil(range.fromSeq ?? 1));
    const toSeq = Math.floor(range.toSeq ?? Number.POSITIVE_INFINITY);
    for await (const stored of readStoredEvents(range)) {
      if (stored._tag === "decoded") {
        if (stored.seq < fromSeq || stored.seq > toSeq) continue;
        yield { seq: stored.seq, event: stored.event };
        continue;
      }
      if (stored.reason === "json") throw stored.cause;
      if (stored.reason === "part") throw new Error(EVENT_PARTS_MISSING);
    }
  }

  return {
    reader: {
      readHead,
      readCommittedSeq,
      readStoredEvents,
      readEvents,
      readFrames,
    },
    basisBefore,
    foldCells,
  };
}
