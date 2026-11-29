/**
 * Opaque, well-formed Unicode text, returned exactly, code unit for code unit.
 * A driver never parses, trims, normalizes or re-encodes it. Tea writes JSON
 * text into it; a driver must not rely on that.
 */
export type EncodedRecord = string;
export type JournalEntry = {
  readonly seq: number;
  readonly record: EncodedRecord;
};
export type JournalRefusal =
  | {
      readonly _tag: "journal_io";
      readonly operation: "read" | "append";
      readonly message: string;
      readonly uncertain: boolean;
    }
  | { readonly _tag: "journal_corrupt"; readonly message: string };
export type JournalConflict = {
  readonly _tag: "journal_conflict";
  readonly expected: number;
  readonly head: number;
};
export type JournalRead = {
  readonly _tag: "read";
  readonly head: number;
  readonly entries: readonly JournalEntry[];
};
export type JournalAppend = {
  readonly _tag: "appended";
  readonly head: number;
  readonly entries: readonly JournalEntry[];
};

export function readLimitRefusal(limit: number): JournalRefusal | null {
  return limit === Number.POSITIVE_INFINITY ||
    (Number.isInteger(limit) && limit > 0)
    ? null
    : {
        _tag: "journal_io",
        operation: "read",
        uncertain: false,
        message: "Journal read limit must be a positive integer or Infinity",
      };
}

/**
 * Ordered storage of opaque text. One active writer per stream is required.
 * An append stores the entire nonempty batch or none of it.
 * `read(stream, after)` returns every stored entry whose `seq` is greater than `after`, in order, for ANY number; it never refuses a position.
 * `JournalRead.head` is always the stream's head, including when a page cuts the entries.
 * A driver with `ranged: true` honors `limit`, a positive integer or `Infinity`, returning the
 * first `limit` entries. For any other limit it must return a `journal_io` refusal with
 * `operation: "read"` and `uncertain: false` (K10); the diagnostic `message` is driver-defined.
 * Other drivers return the entire tail; readers cut it locally.
 * After an uncertain append, reopen and read;
 * the refusal does not authorize blindly retrying the batch.
 */
export interface Journal {
  /** This driver honors `read`'s limit, as checked by K9. */
  readonly ranged?: true;
  read(
    stream: string,
    after: number,
    limit?: number,
  ): Promise<JournalRead | JournalRefusal>;
  append(
    stream: string,
    records: readonly [EncodedRecord, ...EncodedRecord[]],
  ): Promise<JournalAppend | JournalRefusal>;
  close(): Promise<void>;
}
/** Methods beside the base methods, matching FencedStore's widening pattern. */
export interface FencedJournal extends Journal {
  readonly fenced: true;
  appendFenced(
    stream: string,
    records: readonly [EncodedRecord, ...EncodedRecord[]],
    expected: number,
  ): Promise<JournalAppend | JournalRefusal | JournalConflict>;
}

/** In-process storage; opt into atomic expected-head comparison explicitly. */
export function memoryJournal(options: {
  readonly fenced: true;
}): FencedJournal;
export function memoryJournal(options?: { readonly fenced?: false }): Journal;
export function memoryJournal(
  options: { readonly fenced?: boolean } = {},
): Journal | FencedJournal {
  const streams = new Map<
    string,
    { head: number; batches: JournalEntry[][] }
  >();
  const base: Journal = {
    ranged: true,
    async read(stream, after, limit = Number.POSITIVE_INFINITY) {
      const invalid = readLimitRefusal(limit);
      if (invalid !== null) return invalid;
      const stored = streams.get(stream);
      const entries: JournalEntry[] = [];
      if (stored) {
        // Batch ends are ascending: locate the first one after the cursor without walking the tail.
        let low = 0;
        let high = stored.batches.length;
        while (low < high) {
          const mid = Math.floor((low + high) / 2);
          if (
            ((stored.batches[mid] as JournalEntry[]).at(-1)?.seq ?? 0) > after
          )
            high = mid;
          else low = mid + 1;
        }
        for (
          let i = low;
          i < stored.batches.length && entries.length < limit;
          i++
        ) {
          const batch = stored.batches[i] as JournalEntry[];
          const at = Math.max(0, Math.floor(after) - (batch[0]?.seq ?? 1) + 1);
          for (let j = at; j < batch.length && entries.length < limit; j++)
            entries.push(batch[j] as JournalEntry);
        }
      }
      return { _tag: "read", head: stored?.head ?? 0, entries };
    },
    async append(stream, records) {
      try {
        const stored = streams.get(stream) ?? { head: 0, batches: [] };
        const entries = records.map((record, i) => ({
          seq: stored.head + i + 1,
          record,
        }));
        stored.batches.push(entries);
        stored.head += entries.length;
        streams.set(stream, stored);
        return { _tag: "appended", head: stored.head, entries };
      } catch (error) {
        return {
          _tag: "journal_io",
          operation: "append",
          message: String(error),
          uncertain: true,
        };
      }
    },
    async close() {},
  };
  if (options.fenced !== true) return base;
  return {
    ...base,
    fenced: true,
    async appendFenced(stream, records, expected) {
      const head = streams.get(stream)?.head ?? 0;
      return expected === head
        ? base.append(stream, records)
        : { _tag: "journal_conflict", expected, head };
    },
  };
}
