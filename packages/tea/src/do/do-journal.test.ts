/**
 * `doJournal` over a Durable Object's SQLite storage, judged four ways:
 *
 * 1. the published conformance kit, every case, on the default part bound and on a bound of
 *    7 bytes, where every record is several rows and the interruption points of K3 fall
 *    between parts and inside a character;
 * 2. the row-count (money) checks, as functions that pass on the driver and
 *    fail on a named mutant: one row per record and no head row, a 1,059,458-byte record is
 *    one row, no index besides the primary key;
 * 3. the substrate's refusals: a row the platform would refuse is refused as data with nothing
 *    written, a stored record that is not UTF-8 or has lost a part is `journal_corrupt`;
 * 4. the fence: the expected head is compared inside the write, between two handles over one
 *    storage.
 *
 * Cloudflare, "Storage API": "If callback() throws an exception, the transaction will be rolled
 * back." Cloudflare, "Pricing": "Rows written ... $1.00 / million rows".
 */
import { describe, expect, it } from "vitest";
import {
  clipsLargeRecords,
  type Driver,
  headRow,
  millionBytePart,
  rowidTable,
} from "../__fixtures__/do-journal-mutants";
import { fakeDoSqlStorage } from "../__fixtures__/do-sql-storage";
import type { JournalKitFactory } from "../internal/journal/conformance";
import { describeJournalConformance } from "../internal/journal/describe-conformance";
import { doJournal, rowsOf } from "./do-journal";

const stream = "s";
const encoder = new TextEncoder();

// ---------------------------------------------------------------------------------- 1. the kit

function kitFixture(partBytes?: number): JournalKitFactory {
  return async () => {
    const fake = fakeDoSqlStorage();
    return {
      byteFile: false,
      async open() {
        return doJournal(fake.storage, { partBytes });
      },
      interruptAt: (point) => fake.interruptAt(point),
      // One write per row, then the commit.
      writePoints: (records) =>
        Array.from(
          {
            length:
              records.reduce(
                (rows, record) =>
                  rows + rowsOf(encoder.encode(record).byteLength, partBytes),
                0,
              ) + 1,
          },
          (_, i) => i,
        ),
      async dispose() {
        fake.dispose();
      },
    };
  };
}

describeJournalConformance("Durable Object SQL", kitFixture(), {
  records: 10_000,
  now: () => performance.now(),
});
describeJournalConformance("Durable Object SQL, 7-byte parts", kitFixture(7), {
  records: 1_000,
  runs: 30,
  repeats: 1,
  now: () => performance.now(),
});

// ---------------------------------------------------------------------------------- 2. the money checks

const good: Driver = (storage) => doJournal(storage);

/** The rows a statement sequence writes, against the records it appended: a row per record, no more. */
async function oneRowPerRecord(driver: Driver) {
  const fake = fakeDoSqlStorage();
  const journal = driver(fake.storage);
  // A first append creates the table; the platform bills that once (2 rows on workerd), not per append.
  await journal.append(stream, ["warm"]);
  fake.reset();
  let records = 0;
  for (const batch of [1, 1, 3, 1, 8, 1, 2]) {
    const texts = Array.from(
      { length: batch },
      (_, i) => `r${records + i}`,
    ) as [string, ...string[]];
    const ack = await journal.appendFenced(stream, texts, records + 1);
    expect(ack._tag).toBe("appended");
    records += batch;
  }
  expect(fake.tally.rowsWritten).toBe(records);
  // A transition is two appends (admission, then the commit) and one more per confirmed Cmd.
  expect(fake.tally.transactions).toBe(7);
}

/** A 1,059,458-byte record (the stored form of a 1 MiB State) is one row, and reads back as written. */
async function largeRecordIsOneRow(driver: Driver) {
  const fake = fakeDoSqlStorage();
  const journal = driver(fake.storage);
  const record = JSON.stringify({ state: "x".repeat(1_059_458 - 12) });
  expect(encoder.encode(record).byteLength).toBe(1_059_458);
  await journal.append(stream, ["warm"]);
  fake.reset();
  const ack = await journal.append(stream, [record]);
  expect(ack._tag).toBe("appended");
  expect(fake.tally.rowsWritten).toBe(1);
  expect(await journal.read(stream, 1)).toEqual({
    _tag: "read",
    head: 2,
    entries: [{ seq: 2, record }],
  });
}

/** Rows written equal rows stored; a second index would write a second row for each. */
async function noIndexBesidesThePrimaryKey(driver: Driver) {
  const fake = fakeDoSqlStorage();
  await driver(fake.storage).append(stream, ["warm"]);
  expect(fake.tally.secondaryIndexes()).toBe(0);
}

/** The cases `describe.each` runs the checks over: the driver passes, each mutant fails its own check. */
const checks = {
  oneRowPerRecord,
  largeRecordIsOneRow,
  noIndexBesidesThePrimaryKey,
} satisfies Record<string, (driver: Driver) => Promise<void>>;

const mutants: Record<string, { driver: Driver; fails: keyof typeof checks }> =
  {
    headRow: { driver: headRow, fails: "oneRowPerRecord" },
    millionBytePart: { driver: millionBytePart, fails: "largeRecordIsOneRow" },
    clipsLargeRecords: {
      driver: clipsLargeRecords,
      fails: "largeRecordIsOneRow",
    },
    rowidTable: { driver: rowidTable, fails: "noIndexBesidesThePrimaryKey" },
  };

describe("the money checks", { timeout: 120_000 }, () => {
  for (const [name, check] of Object.entries(checks))
    it(`${name} passes on doJournal`, async () => {
      await check(good);
    });
  for (const [name, { driver, fails }] of Object.entries(mutants))
    it(`${name} fails ${fails}`, async () => {
      // The check's own assertion fails, not some other error in the mutant.
      await expect(checks[fails](driver)).rejects.toMatchObject({
        name: "AssertionError",
      });
    });
});

// ---------------------------------------------------------------------------------- 3. the substrate

describe(
  "the platform's limits and the stored bytes",
  { timeout: 120_000 },
  () => {
    it("a record of any size is stored: 5 MB takes three rows and reads back as written", async () => {
      const fake = fakeDoSqlStorage();
      const journal = doJournal(fake.storage);
      // Astral and combining characters straddle the part boundaries.
      const record = "🌱é半".repeat(Math.ceil(5_000_000 / 12));
      const bytes = encoder.encode(record).byteLength;
      await journal.append(stream, ["warm"]);
      fake.reset();
      expect((await journal.append(stream, [record]))._tag).toBe("appended");
      expect(fake.tally.rowsWritten).toBe(rowsOf(bytes));
      expect(rowsOf(bytes)).toBe(3);
      expect(await journal.read(stream, 1)).toEqual({
        _tag: "read",
        head: 2,
        entries: [{ seq: 2, record }],
      });
      // A position is a record's, never a row's: the 3-row record is `seq` 2, once.
      expect(await journal.read(stream, 0)).toMatchObject({
        head: 2,
        entries: [{ seq: 1 }, { seq: 2 }],
      });
    });

    it("a bound the platform refuses is refused as data, with nothing written and nothing uncertain", async () => {
      const fake = fakeDoSqlStorage({ rowLimitBytes: 100 });
      const journal = doJournal(fake.storage, { partBytes: 1_000 });
      expect(await journal.append(stream, ["a"])).toMatchObject({
        _tag: "appended",
      });
      const refused = await journal.append(stream, ["b", "c".repeat(500)]);
      expect(refused).toMatchObject({
        _tag: "journal_io",
        operation: "append",
        uncertain: false,
      });
      expect(await journal.read(stream, 0)).toEqual({
        _tag: "read",
        head: 1,
        entries: [{ seq: 1, record: "a" }],
      });
    });

    it("opening an existing table writes no row", async () => {
      const fake = fakeDoSqlStorage();
      await doJournal(fake.storage).append(stream, ["a"]);
      const reopened = fake.reopen();
      const later = doJournal(reopened.storage);
      expect(await later.read(stream, 0)).toEqual({
        _tag: "read",
        head: 1,
        entries: [{ seq: 1, record: "a" }],
      });
      expect(reopened.tally.rowsWritten).toBe(0);
    });

    it("bytes that are not UTF-8, and a record that lost a part, are journal_corrupt", async () => {
      const fake = fakeDoSqlStorage();
      const journal = doJournal(fake.storage, { partBytes: 4 });
      await journal.append(stream, ["abcdefghij", "k"]);
      fake.db.exec("DELETE FROM tea_journal WHERE seq = 1 AND part = 1");
      expect(await journal.read(stream, 0)).toMatchObject({
        _tag: "journal_corrupt",
      });
      fake.db.exec("DELETE FROM tea_journal WHERE seq = 1");
      fake.db.exec(
        "UPDATE tea_journal SET record = x'ff' WHERE seq = 2 AND part = 0",
      );
      expect(await journal.read(stream, 0)).toMatchObject({
        _tag: "journal_corrupt",
      });
    });

    it("an empty record, a BOM and a NUL come back as written", async () => {
      const fake = fakeDoSqlStorage();
      const journal = doJournal(fake.storage);
      const records = [
        "",
        "\ufeff",
        "\u0000",
        "a\u0000b",
        "\u2028\u2029",
      ] as const;
      await journal.append(stream, records);
      expect(await journal.read(stream, 0)).toMatchObject({
        entries: records.map((record, i) => ({ seq: i + 1, record })),
      });
    });
  },
);

// ---------------------------------------------------------------------------------- 4. the fence

describe(
  "the fence is the expected head, checked inside the write",
  { timeout: 120_000 },
  () => {
    /** Two handles over one storage: what two stores of one Durable Object are. */
    const handles = () => {
      const fake = fakeDoSqlStorage();
      return { fake, a: doJournal(fake.storage), b: doJournal(fake.storage) };
    };

    it("a second handle's write moves the head the first handle is refused at", async () => {
      const { a, b } = handles();
      expect(await a.appendFenced(stream, ["a1"], 0)).toMatchObject({
        _tag: "appended",
        head: 1,
      });
      expect(await b.appendFenced(stream, ["b1"], 1)).toMatchObject({
        _tag: "appended",
        head: 2,
      });
      expect(await a.appendFenced(stream, ["a2"], 1)).toEqual({
        _tag: "journal_conflict",
        expected: 1,
        head: 2,
      });
      expect(await a.read(stream, 0)).toMatchObject({
        head: 2,
        entries: [
          { seq: 1, record: "a1" },
          { seq: 2, record: "b1" },
        ],
      });
    });

    it("two writes started together: one lands, the other is refused with the real head", async () => {
      const { a, b } = handles();
      const [first, second] = await Promise.all([
        a.appendFenced(stream, ["a"], 0),
        b.appendFenced(stream, ["b"], 0),
      ]);
      expect([first._tag, second._tag]).toEqual([
        "appended",
        "journal_conflict",
      ]);
      expect(second).toEqual({
        _tag: "journal_conflict",
        expected: 0,
        head: 1,
      });
    });

    it("a refused write changes no row, and an interrupted one is rolled back whole", async () => {
      const { fake, a } = handles();
      await a.appendFenced(stream, ["a"], 0);
      fake.reset();
      await a.appendFenced(stream, ["x", "y"], 0);
      expect(fake.tally.rowsWritten).toBe(0);
      for (const point of [0, 1, 2]) {
        fake.interruptAt(point);
        expect(await a.appendFenced(stream, ["x", "y"], 1)).toMatchObject({
          _tag: "journal_io",
          uncertain: false,
        });
      }
      fake.interruptAt(undefined);
      expect(await a.read(stream, 0)).toMatchObject({
        head: 1,
        entries: [{ seq: 1, record: "a" }],
      });
    });

    it("an unfenced append is atomic and assigns positions from the stored head", async () => {
      const { a, b } = handles();
      await a.append(stream, ["a1", "a2"]);
      expect(await b.append(stream, ["b1"])).toMatchObject({
        _tag: "appended",
        head: 3,
        entries: [{ seq: 3, record: "b1" }],
      });
    });
  },
);
