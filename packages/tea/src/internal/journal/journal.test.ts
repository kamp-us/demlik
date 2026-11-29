import { describe, expect, it, vi } from "vitest";
import {
  type JournalKitFactory,
  journalConformance,
  type KitCase,
} from "./conformance";
import { describeJournalConformance } from "./describe-conformance";
import { type FencedJournal, type Journal, memoryJournal } from "./index";

const memoryFixture: JournalKitFactory = async () => {
  const journal = memoryJournal({ fenced: true });
  let cut: number | undefined;
  return {
    byteFile: false,
    interruptAt(point) {
      cut = point;
    },
    writePoints: (records) =>
      Array.from({ length: records.length + 2 }, (_, i) => i),
    async open() {
      return {
        ...journal,
        async append(stream, records) {
          if (cut === undefined) return journal.append(stream, records);
          const input = new Proxy(records, {
            get(target, key, receiver) {
              if (cut !== undefined && key === String(cut))
                throw new Error("interrupted allocation");
              return Reflect.get(target, key, receiver);
            },
          });
          const nativeSet = Map.prototype.set;
          const spy = vi
            .spyOn(Map.prototype, "set")
            .mockImplementation(function (
              this: Map<unknown, unknown>,
              key: unknown,
              value: unknown,
            ) {
              if (key === stream && cut === records.length)
                throw new Error("interrupted before commit");
              const result = nativeSet.call(this, key, value);
              if (key === stream && cut === records.length + 1)
                throw new Error("interrupted after commit");
              return result;
            });
          try {
            return await journal.append(stream, input);
          } finally {
            spy.mockRestore();
          }
        },
      };
    },
    async dispose() {},
  };
};

describeJournalConformance("memory", memoryFixture, {
  records: 10000,
  now: () => performance.now(),
});

describe("ranged capability cases", { timeout: 120_000 }, () => {
  it.each([
    false,
    true,
  ])("K10 accepts driver refusal wording, reword=%s", async (reword) => {
    const results = await journalConformance(
      async () => {
        const fixture = await memoryFixture();
        return {
          ...fixture,
          async open() {
            const journal = await fixture.open();
            return {
              ...journal,
              async read(stream: string, after: number, limit?: number) {
                const result = await journal.read(stream, after, limit);
                return reword && result._tag === "journal_io"
                  ? { ...result, message: "bad limit" }
                  : result;
              },
            };
          },
        };
      },
      { records: 16, runs: 1, repeats: 1, now: () => performance.now() },
    );
    expect(results.find((row) => row.id === "K10")?.status).toBe("passed");
    expect(results.filter((row) => row.status === "failed")).toEqual([]);
  });

  it.each([
    true,
    false,
  ])("K9 and K10 run exactly when ranged is %s", async (ranged) => {
    const results = await journalConformance(
      async () => {
        const fixture = await memoryFixture();
        return {
          ...fixture,
          async open() {
            const journal = await fixture.open();
            return ranged
              ? journal
              : {
                  read: (stream: string, after: number) =>
                    journal.read(stream, after),
                  append: journal.append.bind(journal),
                  close: journal.close.bind(journal),
                };
          },
        };
      },
      { records: 16, runs: 1, repeats: 1, now: () => performance.now() },
    );
    for (const id of ["K9", "K10"])
      expect(results.find((row) => row.id === id)?.status).toBe(
        ranged ? "passed" : "skipped",
      );
    expect(results.filter((row) => row.status === "failed")).toEqual([]);
  });
});

/** Every unconditional mutation must fail its named case; failures from other cases are also reported. */
const broken = {
  normalizesJson: "K1",
  normalizesUnicode: "K1",
  trimsRecords: "K1",
  dropsBatchTail: "K3",
  clearsStreamOnInterrupt: "K3",
  checksThenWrites: "K7",
  foldsStreamCase: "K6",
  acknowledgesUnstored: "K3",
  rewritesWholeLog: "K5",
  rewritesWithFixedOverhead: "K5",
  acknowledgesMeasuredUnstored: "K5",
  losesOnReopen: "K4",
  misreportsBatchAcknowledgement: "K4",
  reordersRead: "K1",
  ignoresAfter: "K2",
  slicesFromEnd: "K2",
  forgetsRowsBehindItsCache: "K2",
  ignoresLimit: "K9",
  limitsFromEnd: "K9",
  limitsByOne: "K9",
  headOfPage: "K9",
  crossesStreams: "K6",
  dropsIsolatedStream: "K6",
  acceptsStaleExpected: "K7",
  acknowledgesFencedUnstored: "K7",
  returnsTornTail: "K8",
  truncatesOnRead: "K8",
} satisfies Record<string, KitCase>;
type Broken = keyof typeof broken;
type MutationContext = {
  readonly journal: FencedJournal;
  readonly cut: () => number | undefined;
  readonly torn: () => boolean;
  readonly truncateTail: () => void;
  readonly opens: () => number;
  readonly cleared: Map<string, FencedJournal>;
  readonly batches: Map<string, number>;
  readonly clock: { ticks: number };
};
type Mutation = (context: MutationContext) => FencedJournal;

function transformRecords(
  journal: FencedJournal,
  transform: (record: string) => string,
): FencedJournal {
  const batch = ([first, ...rest]: Parameters<
    Journal["append"]
  >[1]): Parameters<Journal["append"]>[1] => [
    transform(first),
    ...rest.map(transform),
  ];
  return {
    ...journal,
    append: (stream, records) => journal.append(stream, batch(records)),
    appendFenced: (stream, records, expected) =>
      journal.appendFenced(stream, batch(records), expected),
  };
}

async function acknowledgeUnstored(
  journal: Journal,
  stream: string,
  records: Parameters<Journal["append"]>[1],
): ReturnType<Journal["append"]> {
  const prior = await journal.read(stream, 0);
  if (prior._tag !== "read") return prior;
  return {
    _tag: "appended",
    head: prior.head + records.length,
    entries: records.map((record, i) => ({ seq: prior.head + i + 1, record })),
  };
}

const mutations = {
  normalizesJson: ({ journal }) =>
    transformRecords(journal, (record) => {
      try {
        const value: unknown = JSON.parse(record);
        return JSON.stringify(value) ?? record;
      } catch {
        return record;
      }
    }),
  normalizesUnicode: ({ journal }) =>
    transformRecords(journal, (record) => record.normalize("NFC")),
  trimsRecords: ({ journal }) =>
    transformRecords(journal, (record) => record.trim()),
  clearsStreamOnInterrupt: ({ journal, cut, cleared }) => ({
    ...journal,
    async append(stream, records) {
      if (cut() === undefined)
        return (cleared.get(stream) ?? journal).append(stream, records);
      cleared.set(stream, memoryJournal({ fenced: true }));
      return {
        _tag: "journal_io",
        operation: "append",
        uncertain: true,
        message: "cleared on interrupt",
      };
    },
    read: (stream, after, limit) =>
      (cleared.get(stream) ?? journal).read(stream, after, limit),
    appendFenced: (stream, records, expected) =>
      (cleared.get(stream) ?? journal).appendFenced(stream, records, expected),
  }),
  checksThenWrites: ({ journal }) => ({
    ...journal,
    async appendFenced(stream, records, expected) {
      const before = await journal.read(stream, 0);
      if (before._tag !== "read") return before;
      return before.head === expected
        ? journal.append(stream, records)
        : { _tag: "journal_conflict", expected, head: before.head };
    },
  }),
  foldsStreamCase: ({ journal }) => ({
    ...journal,
    read: (stream, after, limit) =>
      journal.read(stream.toLowerCase(), after, limit),
    append: (stream, records) => journal.append(stream.toLowerCase(), records),
    appendFenced: (stream, records, expected) =>
      journal.appendFenced(stream.toLowerCase(), records, expected),
  }),
  dropsBatchTail: ({ journal, cut }) => ({
    ...journal,
    async append(stream, records) {
      const point = cut();
      if (point === undefined) return journal.append(stream, records);
      for (let i = 0; i < records.length; i++) {
        if (i === point) break;
        const record = records[i];
        if (record !== undefined) await journal.append(stream, [record]);
      }
      return {
        _tag: "journal_io",
        operation: "append",
        message: "partial batch",
        uncertain: true,
      };
    },
  }),
  acknowledgesUnstored: ({ journal, cut }) => ({
    ...journal,
    async append(stream, records) {
      if (cut() === undefined) return journal.append(stream, records);
      return acknowledgeUnstored(journal, stream, records);
    },
  }),
  rewritesWholeLog: ({ journal, clock }) => ({
    ...journal,
    async append(stream, records) {
      const prior = await journal.read(stream, 0);
      if (prior._tag === "read") clock.ticks += prior.entries.length;
      return journal.append(stream, records);
    },
  }),
  // A whole-log read behind a fixed cost per call: 1,000 ms + 1 ms per record
  // (one tick is one ms) grows 11x and by seconds, so K5 must still fail it.
  rewritesWithFixedOverhead: ({ journal, clock }) => ({
    ...journal,
    async append(stream, records) {
      const prior = await journal.read(stream, 0);
      clock.ticks += 1000;
      if (prior._tag === "read") clock.ticks += prior.entries.length;
      return journal.append(stream, records);
    },
  }),
  acknowledgesMeasuredUnstored: ({ journal }) => ({
    ...journal,
    append: (stream, records) =>
      stream.startsWith("n") && records.length === 1
        ? acknowledgeUnstored(journal, stream, records)
        : journal.append(stream, records),
  }),
  losesOnReopen: ({ journal, opens }) => ({
    ...journal,
    async read(stream, after, limit) {
      const result = await journal.read(stream, after, limit);
      return result._tag === "read" && opens() > 1 && result.head > 32
        ? { _tag: "read", head: 0, entries: [] }
        : result;
    },
  }),
  misreportsBatchAcknowledgement: ({ journal }) => ({
    ...journal,
    async append(stream, records) {
      const ack = await journal.append(stream, records);
      return ack._tag === "appended" && stream === "s" && records.length > 3
        ? { ...ack, head: ack.head + 1 }
        : ack;
    },
  }),
  reordersRead: ({ journal, batches }) => ({
    ...journal,
    async read(stream, after, limit) {
      const result = await journal.read(stream, after, limit);
      return result._tag === "read" &&
        after === 0 &&
        (batches.get(stream) ?? 0) > 2
        ? { ...result, entries: [...result.entries].reverse() }
        : result;
    },
  }),
  ignoresAfter: ({ journal }) => ({
    ...journal,
    read: (stream, _after, limit) => journal.read(stream, 0, limit),
  }),
  slicesFromEnd: ({ journal }) => ({
    ...journal,
    async read(stream, after, limit) {
      const result = await journal.read(stream, 0, limit);
      return result._tag === "read"
        ? { ...result, entries: result.entries.slice(after) }
        : result;
    },
  }),
  forgetsRowsBehindItsCache: ({ journal }) => ({
    ...journal,
    async read(stream, after, limit) {
      const result = await journal.read(stream, after, limit);
      return result._tag === "read"
        ? { ...result, entries: result.entries.slice(-8) }
        : result;
    },
  }),
  ignoresLimit: ({ journal }) => ({
    ...journal,
    read: (stream, after) => journal.read(stream, after),
  }),
  limitsFromEnd: ({ journal }) => ({
    ...journal,
    async read(stream, after, limit) {
      const result = await journal.read(stream, after);
      return result._tag === "read" && limit !== undefined
        ? { ...result, entries: result.entries.slice(-limit) }
        : result;
    },
  }),
  limitsByOne: ({ journal }) => ({
    ...journal,
    read: (stream, after, limit) =>
      journal.read(stream, after, limit === undefined ? limit : limit + 1),
  }),
  headOfPage: ({ journal }) => ({
    ...journal,
    async read(stream, after, limit) {
      const result = await journal.read(stream, after, limit);
      const last = result._tag === "read" ? result.entries.at(-1) : undefined;
      return result._tag === "read" && limit !== undefined && last
        ? { ...result, head: last.seq }
        : result;
    },
  }),
  crossesStreams: ({ journal }) => ({
    ...journal,
    append: (stream, records) =>
      journal.append(stream === "a" ? "b" : stream, records),
  }),
  dropsIsolatedStream: ({ journal }) => ({
    ...journal,
    append: (stream, records) =>
      stream === "a"
        ? acknowledgeUnstored(journal, stream, records)
        : journal.append(stream, records),
  }),
  acceptsStaleExpected: ({ journal }) => ({
    ...journal,
    appendFenced: (stream, records) => journal.append(stream, records),
  }),
  acknowledgesFencedUnstored: ({ journal }) => ({
    ...journal,
    async appendFenced(stream, records, expected) {
      const prior = await journal.read(stream, 0);
      return prior._tag === "read" && expected === prior.head
        ? acknowledgeUnstored(journal, stream, records)
        : journal.appendFenced(stream, records, expected);
    },
  }),
  truncatesOnRead: ({ journal, torn, truncateTail }) => ({
    ...journal,
    async read(stream, after, limit) {
      if (torn()) truncateTail();
      return journal.read(stream, after, limit);
    },
  }),
  returnsTornTail: ({ journal, torn }) => ({
    ...journal,
    async read(stream, after, limit) {
      const result = await journal.read(stream, after, limit);
      return result._tag === "read" && torn()
        ? {
            ...result,
            head: result.head + 1,
            entries: [
              ...result.entries,
              { seq: result.head + 1, record: '["半' },
            ],
          }
        : result;
    },
  }),
} satisfies Record<Broken, Mutation>;

async function brokenFixture(name: Broken, clock: { ticks: number }) {
  // A logical byte-file fixture lets the portable kit isolate its K8 detector;
  // physical UTF-8 cuts against the real file driver live in node/journal.test.ts.
  const fixture = await memoryFixture();
  let cut: number | undefined;
  let torn = false;
  // Portable byte-image test double; the Node fixtures expose actual disk bytes.
  let storedBytes = Uint8Array.of(1, 2);

  let opens = 0;
  const cleared = new Map<string, FencedJournal>();
  const batches = new Map<string, number>();
  return {
    ...fixture,
    byteFile: broken[name] === "K8",
    interruptAt(point: number | undefined) {
      cut = point;
      if (name !== "dropsBatchTail") fixture.interruptAt(point);
    },
    async tearTail() {
      torn = true;
      storedBytes = Uint8Array.of(1, 2, 0xe5, 0x8d);
    },
    async readStoredBytes() {
      return storedBytes.slice();
    },
    async open(): Promise<Journal> {
      opens++;
      const base = await fixture.open();
      if (
        !("fenced" in base) ||
        base.fenced !== true ||
        !("appendFenced" in base)
      )
        throw new Error("Expected a fenced memory fixture");
      const journal = base as FencedJournal;
      const mutant = mutations[name]({
        journal,
        cleared,
        cut: () => cut,
        torn: () => torn,
        truncateTail: () => {
          storedBytes = storedBytes.slice(0, 2);
        },
        opens: () => opens,
        batches,
        clock,
      });
      return {
        ...mutant,
        async append(stream, records) {
          clock.ticks += 1;
          const ack = await mutant.append(stream, records);
          batches.set(stream, (batches.get(stream) ?? 0) + 1);
          return ack;
        },
      };
    },
  };
}

describe(
  "every broken driver is caught by its named case",
  { timeout: 120_000 },
  () => {
    it.each(
      Object.entries(broken) as [Broken, KitCase][],
    )("%s is detected by %s", async (name, expected) => {
      const clock = { ticks: 0 };
      const results = await journalConformance(
        () => brokenFixture(name, clock),
        {
          records: 64,
          now: () => clock.ticks,
          repeats: 1,
        },
      );
      const failed = results
        .filter((result) => result.status === "failed")
        .map((result) => result.id);
      console.info(JSON.stringify({ broken: name, expected, failed }));
      expect(failed).toContain(expected);
    });
  },
);

// It runs the whole K1–K10 kit, like the broken-driver cases above, so its suite takes their
// budget on its `describe` (#575): about 1 s alone and over 5 s when the full suite shares the CPU.
describe("a slow but conforming driver", { timeout: 120_000 }, () => {
  it("K5 passes a driver whose append grows 3.5x by under a millisecond, as SQLite did on CI", async () => {
    const clock = { ticks: 0 };
    const results = await journalConformance(
      async () => {
        const fixture = await memoryFixture();
        return {
          ...fixture,
          async open() {
            const journal = await fixture.open();
            return {
              ...journal,
              // The CI run that failed: 0.22 ms at 10 records, 0.77 ms at 10,000
              // (3.5x), the cost of a deeper index, not of reading the log.
              async append(
                stream: string,
                records: readonly [string, ...string[]],
              ) {
                const prior = await journal.read(stream, 0);
                clock.ticks += 0.22;
                if (prior._tag === "read" && prior.head >= 1000)
                  clock.ticks += 0.55;
                return journal.append(stream, records);
              },
            };
          },
        };
      },
      { records: 64, now: () => clock.ticks, repeats: 1 },
    );
    const k5 = results.find((result) => result.id === "K5");
    expect(k5?.status, k5?.detail).toBe("passed");
  });
});

it("refuses a racing expected head on shared memory storage", async () => {
  const journal = memoryJournal({ fenced: true });
  const acks = await Promise.all([
    journal.appendFenced("s", ['"a"'], 0),
    journal.appendFenced("s", ['"b"'], 0),
  ]);
  expect(acks.map((ack) => ack._tag)).toEqual(["appended", "journal_conflict"]);
  const stored = await journal.read("s", 0);
  expect(stored).toEqual({
    _tag: "read",
    head: 1,
    entries: [{ seq: 1, record: '"a"' }],
  });
});
