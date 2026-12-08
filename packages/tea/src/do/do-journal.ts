/// <reference types="@cloudflare/workers-types" />
/**
 * A `FencedJournal` over a SQLite-backed Durable Object's own storage
 * (`ctx.storage.sql` and `ctx.storage.transactionSync`).
 *
 * One table, one row per record:
 *
 *   tea_journal(stream TEXT, seq INTEGER, part INTEGER, record BLOB,
 *               PRIMARY KEY (stream, seq, part)) WITHOUT ROWID
 *
 * - **No head row.** A stream's head is `MAX(seq)` over its primary key, read in the
 *   same transaction that writes, so an append writes exactly the rows of its records.
 *   Cloudflare bills rows written ("Rows written ... $1.00 / million rows"; "Row size or
 *   the number of columns in a row does not impact how rows are counted"), so a head
 *   row rewritten per append would cost the DO store's `@@es/meta` over again.
 *   `WITHOUT ROWID` keeps the table its own index: "Indexes will add an additional
 *   written row when writes include the indexed column", and a rowid table with this
 *   primary key writes two rows per insert (measured on workerd).
 * - **The fence is the expected head, checked inside the write.** `appendFenced` reads
 *   the head and writes in one `transactionSync` callback, which cannot yield: no other
 *   handle's write can land between the check and the rows, and a callback that throws
 *   is rolled back whole. A handle holds no state, so two handles over one storage see
 *   the same head.
 * - **A record over `partBytes` is stored as several rows of one transaction** and read
 *   back as the one record. Cloudflare's limits page says "Maximum string, BLOB or table
 *   row size | 8 MB"; workerd 1.20260730.1 refused a row of 2,200,000 bytes with
 *   `string or blob too big: SQLITE_TOOBIG`. The bound sits below the lower of the two,
 *   so a 1,059,458-byte record (a 1 MiB State) is one row and a record of any size is
 *   stored. No layer above sees a part.
 * - The record is stored as UTF-8 bytes in a BLOB, not as TEXT: a part boundary may fall
 *   inside a character, and Node 22's SQLite binding stops a TEXT read at NUL.
 *
 * Every refusal is data and none is uncertain: the platform's output gate holds back
 * outgoing messages until a write is durable, and a `transactionSync` that returned has
 * committed or has thrown and rolled back.
 */
import type {
  FencedJournal,
  JournalAppend,
  JournalConflict,
  JournalEntry,
  JournalRead,
  JournalRefusal,
} from "../internal/journal";
import { readLimitRefusal } from "../internal/journal";

/** The two members of `DurableObjectStorage` `doJournal` uses: pass `ctx.storage`. */
export type DoJournalStorage = Pick<
  DurableObjectStorage,
  "sql" | "transactionSync"
>;

/** Options for `doJournal`: how many bytes of one record go in one row. */
export type DoJournalOptions = {
  /**
   * The most bytes of one record stored in one row. Default 2,000,000: under the 2,200,000
   * workerd refuses and well under the 8 MB the limits page states. A test sets it small to
   * split every record.
   */
  readonly partBytes?: number;
};

const SCHEMA =
  "CREATE TABLE IF NOT EXISTS tea_journal (stream TEXT NOT NULL, seq INTEGER NOT NULL, part INTEGER NOT NULL, record BLOB NOT NULL, PRIMARY KEY (stream, seq, part)) WITHOUT ROWID";
const DEFAULT_PART_BYTES = 2_000_000;

/** The rows one record of `bytes` UTF-8 bytes takes: at least one, so an empty record is stored too. */
export const rowsOf = (
  bytes: number,
  partBytes: number = DEFAULT_PART_BYTES,
): number => Math.max(1, Math.ceil(bytes / partBytes));

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
type Row = Record<string, string | number | ArrayBuffer | null>;

/** The platform binds an `ArrayBuffer`; a view's buffer is not always its bytes. */
const bufferOf = (bytes: Uint8Array): ArrayBuffer =>
  bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
    ? (bytes.buffer as ArrayBuffer)
    : (bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength,
      ) as ArrayBuffer);

class Corrupt extends Error {}

/** The record's bytes in part order, decoded once. Bytes that are not UTF-8 are corrupt, never repaired. */
function textOf(seq: number, pieces: readonly Uint8Array[]): string {
  const [first] = pieces;
  let bytes = first ?? new Uint8Array();
  if (pieces.length > 1) {
    bytes = new Uint8Array(pieces.reduce((sum, p) => sum + p.byteLength, 0));
    let at = 0;
    for (const piece of pieces) {
      bytes.set(piece, at);
      at += piece.byteLength;
    }
  }
  try {
    return decoder.decode(bytes);
  } catch {
    throw new Corrupt(`Record ${seq} of the stream is not valid UTF-8`);
  }
}

const refusal = (
  operation: "read" | "append",
  error: unknown,
): JournalRefusal => ({
  _tag: "journal_io",
  operation,
  message: error instanceof Error ? error.message : String(error),
  uncertain: false,
});

/** A stream's head: the highest `seq`, 0 when it has none. One row read, whatever the stream's length. */
function headOf(sql: SqlStorage, stream: string): number {
  const head = sql
    .exec<Row>(
      "SELECT MAX(seq) AS head FROM tea_journal WHERE stream = ?",
      stream,
    )
    .toArray()[0]?.head;
  return typeof head === "number" ? head : 0;
}

/** Check the expected head, then write every row of every record: all inside one synchronous transaction. */
function append(
  storage: DoJournalStorage,
  partBytes: number,
  stream: string,
  records: readonly [string, ...string[]],
  expected: number | undefined,
): JournalAppend | JournalConflict | JournalRefusal {
  const { sql } = storage;
  try {
    // Free once the table exists; a handle that outlives `deleteAll()` finds it again.
    sql.exec(SCHEMA);
    return storage.transactionSync(() => {
      const head = headOf(sql, stream);
      if (expected !== undefined && expected !== head)
        return { _tag: "journal_conflict", expected, head } as const;
      const entries: JournalEntry[] = records.map((record, i) => {
        const bytes = encoder.encode(record);
        const seq = head + i + 1;
        for (let part = 0; part < rowsOf(bytes.byteLength, partBytes); part++)
          sql.exec(
            "INSERT INTO tea_journal (stream, seq, part, record) VALUES (?, ?, ?, ?)",
            stream,
            seq,
            part,
            bufferOf(bytes.subarray(part * partBytes, (part + 1) * partBytes)),
          );
        return { seq, record };
      });
      return {
        _tag: "appended",
        head: head + records.length,
        entries,
      } as const;
    });
  } catch (error) {
    return refusal("append", error);
  }
}

/** Limit adjacent record positions, rather than SQL parts, so split records remain whole. */
function readEntries(
  sql: SqlStorage,
  stream: string,
  after: number,
  limit: number,
): JournalRead | JournalRefusal {
  try {
    sql.exec(SCHEMA);
    const rows = sql
      .exec<Row>(
        "SELECT seq, part, record FROM tea_journal WHERE stream = ? AND seq > ? AND seq <= ? ORDER BY seq, part",
        stream,
        after,
        Math.max(0, Math.floor(after)) + limit,
      )
      .toArray();
    const entries: JournalEntry[] = [];
    for (let i = 0; i < rows.length; ) {
      const seq = rows[i]?.seq;
      if (typeof seq !== "number")
        throw new Corrupt("A stored row has no position");
      const pieces: Uint8Array[] = [];
      for (let part = 0; rows[i]?.seq === seq; part++, i++) {
        const piece = rows[i]?.record;
        if (rows[i]?.part !== part || !(piece instanceof ArrayBuffer))
          throw new Corrupt(
            `Record ${seq} of the stream has a missing or invalid part`,
          );
        pieces.push(new Uint8Array(piece));
      }
      entries.push({ seq, record: textOf(seq, pieces) });
    }
    const last = entries.at(-1);
    return {
      _tag: "read",
      head:
        last !== undefined && limit === Number.POSITIVE_INFINITY
          ? last.seq
          : headOf(sql, stream),
      entries,
    };
  } catch (error) {
    return error instanceof Corrupt
      ? { _tag: "journal_corrupt", message: error.message }
      : refusal("read", error);
  }
}

/**
 * A fenced `Journal` over a SQLite-backed Durable Object's own storage, for
 * `eventSourcedStore`: pass the object's `ctx.storage`. Every record of a run
 * is one row of one table, `tea_journal`; a record over `partBytes` is stored
 * as several rows of one transaction and read back as one record.
 *
 * `appendFenced` compares the head and writes in one `transactionSync`, so two
 * handles over one storage cannot both append at the same head.
 *
 * The factory remains experimental on the stable `./do` subpath.
 * @experimental
 */
export function doJournal(
  storage: DoJournalStorage,
  options: DoJournalOptions = {},
): FencedJournal {
  const partBytes = options.partBytes ?? DEFAULT_PART_BYTES;
  if (!Number.isSafeInteger(partBytes) || partBytes < 1)
    throw new Error(
      `@demlik/tea/do: partBytes must be a positive safe integer, got ${partBytes}`,
    );
  return {
    fenced: true,
    ranged: true,
    async read(stream, after, limit = Number.POSITIVE_INFINITY) {
      const invalid = readLimitRefusal(limit);
      if (invalid !== null) return invalid;
      return readEntries(storage.sql, stream, after, limit);
    },
    async append(stream, records) {
      return append(storage, partBytes, stream, records, undefined) as
        | JournalAppend
        | JournalRefusal;
    },
    async appendFenced(stream, records, expected) {
      return append(storage, partBytes, stream, records, expected);
    },
    async close() {},
  };
}
