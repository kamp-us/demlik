import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_LOOKBACK,
  join,
  type Order,
  plan,
  type Range,
  rangeOf,
  type Scanned,
  type UpdateRow,
  type UpdatesQuery,
} from "./updates";

type S = { n: number };
type M = { _tag: "go"; n: number };
type C = { _tag: "work" };

const msg = (seq: number, id: string, at = seq): Scanned<S, M, C> => ({
  _tag: "record",
  seq,
  record: { _tag: "message", id, at, msg: { _tag: "go", n: seq } },
});
const applied = (seq: number, sourceId: string): Scanned<S, M, C> => ({
  _tag: "record",
  seq,
  record: {
    _tag: "applied",
    sourceId,
    state: { n: seq },
    owed: [],
    timers: [],
  },
});
const other = (
  seq: number,
  kind: "confirmed" | "receipt" | "birth",
): Scanned<S, M, C> => ({
  _tag: "record",
  seq,
  record:
    kind === "confirmed"
      ? { _tag: "confirmed", event: { _tag: "effect_confirmed", id: 1 } }
      : kind === "receipt"
        ? { _tag: "receipt", sourceId: "x", disposition: "ignored" }
        : { _tag: "birth", at: 0, state: { n: 0 }, owed: [], timers: [] },
});
const unreadable = (seq: number): Scanned<S, M, C> => ({
  _tag: "unreadable",
  seq,
  reason: "payload_rejected",
});

describe("rangeOf: a query, read once at the edge", () => {
  const cases: readonly [string, UpdatesQuery, number, Range | null][] = [
    [
      "defaults to the whole log, oldest first",
      { limit: 5 },
      10,
      {
        from: 1,
        to: 10,
        limit: 5,
        order: "oldest_first",
        lookback: DEFAULT_LOOKBACK,
      },
    ],
    [
      "newest first",
      { limit: 5, order: "newest_first" },
      10,
      {
        from: 1,
        to: 10,
        limit: 5,
        order: "newest_first",
        lookback: DEFAULT_LOOKBACK,
      },
    ],
    [
      "clamps to the head",
      { fromPosition: 3, toPosition: 99, limit: 2 },
      10,
      {
        from: 3,
        to: 10,
        limit: 2,
        order: "oldest_first",
        lookback: DEFAULT_LOOKBACK,
      },
    ],
    [
      "rounds inward",
      { fromPosition: 2.2, toPosition: 7.9, limit: 2.7 },
      10,
      {
        from: 3,
        to: 7,
        limit: 2,
        order: "oldest_first",
        lookback: DEFAULT_LOOKBACK,
      },
    ],
    [
      "positions start at 1",
      { fromPosition: -4, limit: 1 },
      10,
      {
        from: 1,
        to: 10,
        limit: 1,
        order: "oldest_first",
        lookback: DEFAULT_LOOKBACK,
      },
    ],
    ["a limit of 0 reads nothing", { limit: 0 }, 10, null],
    ["NaN reads nothing", { limit: Number.NaN }, 10, null],
    [
      "a reversed range reads nothing",
      { fromPosition: 8, toPosition: 3, limit: 5 },
      10,
      null,
    ],
    ["past the head reads nothing", { fromPosition: 11, limit: 5 }, 10, null],
    ["an empty log reads nothing", { limit: 5 }, 0, null],
    [
      "an unbounded limit is allowed",
      { limit: Number.POSITIVE_INFINITY },
      4,
      {
        from: 1,
        to: 4,
        limit: Number.POSITIVE_INFINITY,
        order: "oldest_first",
        lookback: DEFAULT_LOOKBACK,
      },
    ],
  ];
  it.each(cases)("%s", (_, query, head, expected) => {
    expect(rangeOf(query, head)).toEqual(expected);
  });
});

describe("join: an applied record takes the nearest admission before it with its sourceId", () => {
  const rows = (window: readonly Scanned<S, M, C>[]) =>
    join(window, 8).map((j) => (j._tag === "row" ? j.row : { missing: j.seq }));
  it("pairs adjacent records, and ignores birth, receipts and confirmations", () => {
    expect(
      rows([
        other(1, "birth"),
        msg(2, "a"),
        applied(3, "a"),
        msg(4, "b"),
        other(5, "receipt"),
        other(6, "confirmed"),
      ]),
    ).toEqual([
      {
        _tag: "update",
        seq: 3,
        at: 2,
        event: { _tag: "go", n: 2 },
        state: { n: 3 },
        owed: [],
      },
    ]);
  });
  it("takes the admission when two are pending, in the order they were admitted", () => {
    expect(
      rows([msg(1, "a"), msg(2, "b"), applied(3, "a"), applied(4, "b")]).map(
        (r) => ("event" in r ? r.event.n : null),
      ),
    ).toEqual([1, 2]);
  });
  it("takes the later admission when an id is reused after its first commit", () => {
    expect(
      rows([msg(1, "a"), applied(2, "a"), msg(3, "a"), applied(4, "a")]).map(
        (r) => ("event" in r ? r.event.n : null),
      ),
    ).toEqual([1, 3]);
  });
  it("an admission farther than the budget is missing even when the window holds it, so a row reads the same in any window", () => {
    expect(
      rows([
        msg(1, "a"),
        ...Array.from({ length: 8 }, (_, i) => other(i + 2, "confirmed")),
        applied(10, "a"),
      ]),
    ).toEqual([{ missing: 10 }]);
    expect(
      rows([
        msg(2, "a"),
        ...Array.from({ length: 7 }, (_, i) => other(i + 3, "confirmed")),
        applied(10, "a"),
      ]).map((r) => ("event" in r ? r.event.n : null)),
    ).toEqual([2]);
  });
  it("a commit whose admission is before the window is missing; an unreadable record is a row of its own", () => {
    expect(rows([applied(5, "a"), unreadable(6), msg(7, "a")])).toEqual([
      { missing: 5 },
      { _tag: "unreadable", seq: 6, reason: "payload_rejected" },
    ]);
  });
});

/** The journal, as an array: a read of `(after, after + limit]` returns those records, and counts them. */
/** The tests use a small budget so a missing admission is found quickly; the default is for real logs. */
const LOOKBACK = 64;
function drive(
  query: UpdatesQuery,
  log: readonly Scanned<S, M, C>[],
  lookback = LOOKBACK,
): {
  rows: readonly UpdateRow<S, M, C>[];
  next: UpdatesQuery | null;
  read: number;
  reads: number;
} | null {
  const range = rangeOf(query, log.length, lookback);
  if (range === null) return null;
  let window: Scanned<S, M, C>[] = [];
  let last: Scanned<S, M, C>[] = [];
  let read = 0;
  let reads = 0;
  for (;;) {
    const step = plan(range, window, last);
    if (step._tag === "done")
      return { rows: step.rows, next: step.next, read, reads };
    const got = log.filter(
      ({ seq }) => seq > step.after && seq <= step.after + step.limit,
    );
    if (got.length === 0) throw new Error(`no records after ${step.after}`);
    read += got.length;
    last = got;
    reads += 1;
    window =
      got[0] !== undefined &&
      window[0] !== undefined &&
      got[0].seq < window[0].seq
        ? [...got, ...window]
        : [...window, ...got];
  }
}

/** The answer by the plain rule, over the whole log: what the pages must add up to. */
function oracle(log: readonly Scanned<S, M, C>[]): UpdateRow<S, M, C>[] {
  const admitted = new Map<
    string,
    Extract<Scanned<S, M, C>, { _tag: "record" }>["record"]
  >();
  const out: UpdateRow<S, M, C>[] = [];
  for (const [i, scanned] of log.entries()) {
    if (scanned._tag === "unreadable") {
      out.push({
        _tag: "unreadable",
        seq: scanned.seq,
        reason: scanned.reason,
      });
      continue;
    }
    const { record } = scanned;
    if (record._tag === "message") admitted.set(record.id, record);
    if (record._tag !== "applied") continue;
    const before = admitted.get(record.sourceId);
    const near = log
      .slice(Math.max(0, i - LOOKBACK), i)
      .some((s) => s._tag === "record" && s.record === before);
    out.push(
      before?._tag === "message" && near
        ? {
            _tag: "update",
            seq: scanned.seq,
            at: before.at,
            event: before.msg,
            state: record.state,
            owed: [],
          }
        : {
            _tag: "unreadable",
            seq: scanned.seq,
            reason: "admission_not_found",
          },
    );
  }
  return out;
}

type Unit =
  | "tx"
  | "tx_confirmed"
  | "ignored"
  | "pending2"
  | "unreadable"
  | "reused";
const log = (units: readonly Unit[], birth: boolean): Scanned<S, M, C>[] => {
  const out: Scanned<S, M, C>[] = [];
  const push = (make: (seq: number) => Scanned<S, M, C>) =>
    out.push(make(out.length + 1));
  if (birth) push((seq) => other(seq, "birth"));
  units.forEach((unit, i) => {
    const id = `m${i}`;
    if (unit === "tx" || unit === "tx_confirmed" || unit === "reused") {
      push((seq) => msg(seq, unit === "reused" ? "r" : id));
      push((seq) => applied(seq, unit === "reused" ? "r" : id));
      if (unit === "tx_confirmed") push((seq) => other(seq, "confirmed"));
    }
    if (unit === "ignored") {
      push((seq) => msg(seq, id));
      push((seq) => other(seq, "receipt"));
    }
    if (unit === "pending2") {
      push((seq) => msg(seq, `${id}a`));
      push((seq) => msg(seq, `${id}b`));
      push((seq) => applied(seq, `${id}a`));
      push((seq) => applied(seq, `${id}b`));
    }
    if (unit === "unreadable") push(unreadable);
  });
  return out;
};

const units = fc.array(
  fc.constantFrom<Unit>(
    "tx",
    "tx",
    "tx",
    "tx_confirmed",
    "ignored",
    "pending2",
    "unreadable",
    "reused",
  ),
  { maxLength: 120 },
);
const orders = fc.constantFrom<Order>("oldest_first", "newest_first");

describe("plan: a page is a window, and pages add up to the log", () => {
  it("every page is the rows the plain rule gives for its range, and `next` continues it with no gap and no repeat", () => {
    fc.assert(
      fc.property(
        units,
        fc.boolean(),
        orders,
        fc.integer({ min: 1, max: 30 }),
        fc.option(fc.integer({ min: 0, max: 400 }), { nil: undefined }),
        fc.option(fc.integer({ min: 0, max: 400 }), { nil: undefined }),
        (shape, birth, order, limit, fromPosition, toPosition) => {
          const records = log(shape, birth);
          const range = rangeOf(
            { fromPosition, toPosition, limit, order },
            records.length,
            LOOKBACK,
          );
          const want = oracle(records).filter(
            (row) =>
              range !== null && row.seq >= range.from && row.seq <= range.to,
          );
          let seen: UpdateRow<S, M, C>[] = [];
          let read = 0;
          let pages = 0;
          for (
            let q: UpdatesQuery | null = {
              fromPosition,
              toPosition,
              limit,
              order,
            };
            q !== null;
            pages++
          ) {
            const page = drive(q, records);
            if (page === null) break;
            expect(page.rows.length).toBeLessThanOrEqual(limit);
            read += page.read;
            seen = [...seen, ...page.rows];
            q = page.next;
            expect(pages).toBeLessThan(records.length + 2);
          }
          expect(seen).toEqual(
            order === "oldest_first" ? want : [...want].reverse(),
          );
          // The walk reads its range about once: each page over-reads by a chunk and a look back, never by the log.
          expect(read).toBeLessThanOrEqual(
            2 * records.length + pages * (2 * limit + 3 * 8 + 4 + LOOKBACK),
          );
        },
      ),
    );
  });

  it("the first read is the window at the edge the rows are counted from", () => {
    const range: Range = {
      lookback: DEFAULT_LOOKBACK,
      from: 1,
      to: 1000,
      limit: 50,
      order: "oldest_first",
    };
    expect(plan(range, [], [])).toEqual({ _tag: "read", after: 0, limit: 102 });
    expect(plan({ ...range, order: "newest_first" }, [], [])).toEqual({
      _tag: "read",
      after: 898,
      limit: 102,
    });
    expect(plan({ ...range, to: 40 }, [], [])).toEqual({
      _tag: "read",
      after: 0,
      limit: 40,
    });
  });

  it("a page deep in the log costs what a page at its start costs", () => {
    const records = log(
      Array.from({ length: 4000 }, () => "tx" as const),
      true,
    );
    // A birth at 1, then an admission and its commit: the admissions are even positions.
    const at = (fromPosition: number) =>
      drive({ fromPosition, limit: 50 }, records)?.read as number;
    expect(at(2)).toBe(at(3002));
    expect(at(2)).toBeLessThanOrEqual(2 * 50 + 4);
    // Starting on a commit costs one look back for its admission, and no more.
    expect(at(1003)).toBe(at(3003));
    expect(at(3003)).toBeLessThanOrEqual(2 * 50 + 4 + 8);
    const down = (toPosition: number) =>
      drive({ toPosition, limit: 50, order: "newest_first" }, records)
        ?.read as number;
    expect(down(8000)).toBe(down(3000));
    expect(down(8000)).toBeLessThanOrEqual(2 * 50 + 4 + 8);
  });

  it("an admission more than LOOKBACK before its commit is not found, and the look back stops there", () => {
    const far = [
      msg(1, "a"),
      ...Array.from({ length: LOOKBACK + 20 }, (_, i) =>
        other(i + 2, "confirmed"),
      ),
      applied(LOOKBACK + 22, "a"),
    ];
    const page = drive({ fromPosition: LOOKBACK + 22, limit: 5 }, far);
    expect(page?.rows).toEqual([
      { _tag: "unreadable", seq: LOOKBACK + 22, reason: "admission_not_found" },
    ]);
    expect(page?.read).toBeLessThanOrEqual(LOOKBACK + 8);
  });

  it("a burst of concurrent dispatches writes its admissions before its commits, and every commit finds its admission", () => {
    // 300 admissions, then their 300 commits in the same order: the fold commits the first pending one.
    const burst = [
      ...Array.from({ length: 300 }, (_, i) => msg(i + 1, `b${i}`)),
      ...Array.from({ length: 300 }, (_, i) => applied(301 + i, `b${i}`)),
    ];
    const events = (order: Order) => {
      const seen: UpdateRow<S, M, C>[] = [];
      let read = 0;
      for (let q: UpdatesQuery | null = { limit: 50, order }; q !== null; ) {
        const page = drive(q, burst, DEFAULT_LOOKBACK);
        if (page === null) break;
        read += page.read;
        seen.push(...page.rows);
        q = page.next;
      }
      return { seen, read };
    };
    for (const order of ["oldest_first", "newest_first"] as const) {
      const { seen, read } = events(order);
      const rows = order === "oldest_first" ? seen : [...seen].reverse();
      expect(rows.map((row) => row.seq)).toEqual(
        Array.from({ length: 300 }, (_, i) => 301 + i),
      );
      for (const [i, row] of rows.entries())
        expect(row._tag === "update" && row.event.n).toBe(i + 1);
      // A page near the burst reads the burst it must look back across, six pages of 50: about 300 each, never the log.
      expect(read).toBeLessThanOrEqual(6 * (300 + 2 * 50 + 3 * 8 + 4 + 300));
    }
    // With a budget shorter than the burst, the commits are unreadable rows and never a wrong event.
    const short = drive({ fromPosition: 301, limit: 50 }, burst, 100);
    expect(short?.rows.map((row) => row._tag)).toEqual(
      Array.from({ length: 50 }, () => "unreadable"),
    );
  });

  it("a commit with no admission anywhere is not found", () => {
    expect(drive({ limit: 5 }, [applied(1, "ghost")])?.rows).toEqual([
      { _tag: "unreadable", seq: 1, reason: "admission_not_found" },
    ]);
  });
});
