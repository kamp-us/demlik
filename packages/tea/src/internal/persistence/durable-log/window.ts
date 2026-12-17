/** A read of a log's rows that starts at a checkpoint and holds a few frames, never the log. */
import type {
  EventSourcedOptions,
  LogMessage,
  LogRecord,
} from "../../../runtime-types";
import type { Journal, JournalRead } from "../../journal";
import {
  checkpointState,
  decodeAnchor,
  decodeFrame,
  frameAnchor,
  framePointer,
  integer,
} from "./codec";
import { refusalMessage } from "./refusals";

/** Frames read at once. A checkpoint frame holds a State, so a page stays small. */
const PAGE = 4;
const utf8 = new TextEncoder();

export type WindowRow<S, M, C> = {
  readonly seq: number;
  readonly record: LogRecord<S, M, C>;
  /** UTF-8 bytes the journal holds for this frame. */
  readonly bytes: number;
  /** UTF-8 bytes of the message frame this row admits or settles; 0 for any other row. */
  readonly messageBytes: number;
  /** The State a checkpoint on this frame holds, decoded. */
  readonly checkpoint: { readonly through: number; readonly state: S } | null;
};

/**
 * Rows from the newest checkpoint that starts at or before a step, in journal order.
 * `applied` steps came before the first row; `pending` messages were admitted before it
 * and are settled by it or by a row after it.
 */
export type StepWindow<S, M, C> = {
  readonly applied: number;
  readonly pending: readonly {
    readonly seq: number;
    readonly record: LogMessage<M>;
  }[];
  readonly rows: AsyncGenerator<WindowRow<S, M, C>>;
};

/** The step counter a checkpoint frame's anchor holds: steps applied before that frame. */
function appliedBefore(anchor: unknown): number | undefined {
  if (typeof anchor !== "object" || anchor === null) return undefined;
  const applied = integer((anchor as { applied?: unknown }).applied);
  return applied._tag === "ok" ? applied.value : undefined;
}

/** What a store reads of its journal without reading the log. */
export type LogWindow<S, M, C> = {
  /** Rows from the newest checkpoint that begins at or before a step; `null` for an empty log. */
  readonly steps: (fromStep: number) => Promise<StepWindow<S, M, C> | null>;
  /** The log's first frame, read alone; `null` when the log has no birth. */
  readonly birth: () => Promise<{
    readonly state: S;
    readonly provenance: unknown;
    readonly bytes: number;
  } | null>;
};

export function logWindowOf<S, M, C>(
  journal: Journal,
  key: string,
  options: EventSourcedOptions<S, M, C>,
): LogWindow<S, M, C> {
  const readOf = async (after: number, limit: number): Promise<JournalRead> => {
    const result = await journal.read(key, after, limit);
    if (result._tag !== "read")
      throw new Error(result.message, { cause: result });
    return { ...result, entries: result.entries.slice(0, limit) };
  };
  const frameAt = async (seq: number): Promise<string | undefined> => {
    const entry = (await readOf(seq - 1, 1)).entries[0];
    return entry?.seq === seq ? entry.record : undefined;
  };
  // A frame never changes once written, so what the walk learns of one is kept for the next read.
  const links = new Map<
    number,
    {
      readonly pointer: number | undefined;
      readonly applied: number | undefined;
    }
  >();
  const linkAt = async (seq: number) => {
    const known = links.get(seq);
    if (known !== undefined) return known;
    const record = await frameAt(seq);
    const link = {
      pointer: framePointer(record),
      applied: appliedBefore(
        record === undefined ? undefined : frameAnchor(record),
      ),
    };
    if (record !== undefined) links.set(seq, link);
    return link;
  };
  const checkpointBefore = async (head: number, fromStep: number) => {
    let at = (await linkAt(head)).pointer;
    while (at !== undefined) {
      const { applied } = await linkAt(at);
      if (applied !== undefined && applied < fromStep) {
        const record = await frameAt(at);
        const anchor = decodeAnchor(
          record === undefined ? undefined : frameAnchor(record),
          options,
        );
        if (anchor._tag === "ok") return { seq: at, anchor: anchor.value };
      }
      const earlier: number | undefined =
        at > 1 ? (await linkAt(at - 1)).pointer : undefined;
      at = earlier !== undefined && earlier < at ? earlier : undefined;
    }
    return null;
  };
  async function* rowsFrom(
    after: number,
    admitted: Map<string, number>,
  ): AsyncGenerator<WindowRow<S, M, C>> {
    for (;;) {
      const page = await readOf(after, PAGE);
      for (const entry of page.entries) {
        const frame = decodeFrame(entry.record, options);
        if (frame._tag !== "ok")
          throw new Error(
            `The log's frame ${entry.seq} cannot be read: ${refusalMessage(frame)}`,
          );
        if (frame.value.row.seq !== entry.seq)
          throw new Error(`The log's frame ${entry.seq} is out of order`);
        const record = frame.value.row.record;
        const bytes = utf8.encode(entry.record).byteLength;
        let messageBytes = 0;
        if (record._tag === "message") {
          admitted.set(record.id, bytes);
          messageBytes = bytes;
        } else if (record._tag === "applied" || record._tag === "receipt") {
          messageBytes = admitted.get(record.sourceId) ?? 0;
          admitted.delete(record.sourceId);
        }
        const snapshot =
          frame.value.snapshot._tag === "ok"
            ? frame.value.snapshot.value
            : null;
        const held =
          snapshot === null
            ? null
            : checkpointState(snapshot.rawState, options.state);
        if (held !== null && held._tag !== "decoded")
          throw new Error(
            `The log's checkpoint at frame ${entry.seq} cannot be read`,
          );
        yield {
          seq: entry.seq,
          record,
          bytes,
          messageBytes,
          checkpoint:
            snapshot === null || held === null || held._tag !== "decoded"
              ? null
              : { through: snapshot.through, state: held.state },
        };
      }
      after = page.entries.at(-1)?.seq ?? after;
      if (page.entries.length === 0 || after >= page.head) return;
    }
  }
  const steps = async (fromStep: number) => {
    const head = (await readOf(Number.MAX_SAFE_INTEGER, 1)).head;
    if (head === 0) return null;
    const start = fromStep <= 1 ? null : await checkpointBefore(head, fromStep);
    const admitted = new Map<string, number>();
    if (start === null)
      return { applied: 0, pending: [], rows: rowsFrom(0, admitted) };
    for (const { seq, record } of start.anchor.pending) {
      const frame = await frameAt(seq);
      admitted.set(
        record.id,
        frame === undefined ? 0 : utf8.encode(frame).byteLength,
      );
    }
    return {
      applied: start.anchor.applied,
      pending: start.anchor.pending,
      rows: rowsFrom(start.seq - 1, admitted),
    };
  };
  const birth = async () => {
    const entry = (await readOf(0, 1)).entries[0];
    if (entry === undefined) return null;
    const frame = decodeFrame(entry.record, options);
    if (frame._tag !== "ok")
      throw new Error(
        `The log's frame ${entry.seq} cannot be read: ${refusalMessage(frame)}`,
      );
    const record = frame.value.row.record;
    return record._tag === "birth"
      ? {
          state: record.state,
          provenance: record.provenance,
          bytes: utf8.encode(entry.record).byteLength,
        }
      : null;
  };
  return { steps, birth };
}
