/**
 * Drivers that are wrong in one way each, over the same storage as `doJournal`, for the checks that
 * must pass on the driver and fail on them (`do-journal.test.ts`, `do-journal.acceptance.test.ts`).
 * A check that no mutant fails is a check that has never been shown to fail.
 */
import { type DoJournalStorage, doJournal } from "../do/do-journal";
import type { FencedJournal } from "../internal/journal";

/** What a driver under test is: a handle factory over one storage. */
export type Driver = (storage: DoJournalStorage) => FencedJournal;

/** A head row beside the records, rewritten per append: today's `@@es/meta`, measured at 1.99x to 2.98x the DO store's rows per transition. */
export const headRow: Driver = (storage) => {
  const inner = doJournal(storage);
  const note = (stream: string, head: number) =>
    storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS head (stream TEXT PRIMARY KEY, head INTEGER) WITHOUT ROWID",
    ) &&
    storage.sql.exec(
      "INSERT OR REPLACE INTO head (stream, head) VALUES (?, ?)",
      stream,
      head,
    );
  return {
    ...inner,
    async append(stream, records) {
      const ack = await inner.append(stream, records);
      if (ack._tag === "appended") note(stream, ack.head);
      return ack;
    },
    async appendFenced(stream, records, expected) {
      const ack = await inner.appendFenced(stream, records, expected);
      if (ack._tag === "appended") note(stream, ack.head);
      return ack;
    },
  };
};
/** The DO store's own part bound: a 1 MiB State costs a second row (measured at 2.22x the DO store's rows). */
export const millionBytePart: Driver = (storage) =>
  doJournal(storage, { partBytes: 1_000_000 });
/** A driver that clips what it cannot hold. */
export const clipsLargeRecords: Driver = (storage) => {
  const inner = doJournal(storage);
  const clip = <T extends readonly [string, ...string[]]>(records: T) =>
    records.map((r) =>
      r.length > 1_000_000 ? r.slice(0, 1_000_000) : r,
    ) as unknown as T;
  return {
    ...inner,
    append: (s, records) => inner.append(s, clip(records)),
    appendFenced: (s, records, e) => inner.appendFenced(s, clip(records), e),
  };
};
/** A rowid table with a composite primary key: the platform writes two rows per insert. */
export const rowidTable: Driver = (storage) => {
  storage.sql.exec(
    "CREATE TABLE tea_journal (stream TEXT NOT NULL, seq INTEGER NOT NULL, part INTEGER NOT NULL, record BLOB NOT NULL, PRIMARY KEY (stream, seq, part))",
  );
  return doJournal(storage);
};
