/** Pure range, join and window rules; journal calls belong to the reader adapter. */
import type { LogRecord } from "../../../runtime-types";
import type { OwedEffect } from "./durable-effects";
import type { LogRefusal } from "./refusals";

export type Order = "oldest_first" | "newest_first";

/** Inclusive journal positions. `limit` counts transitions and unreadable records. */
export type UpdatesQuery = {
  readonly fromPosition?: number;
  readonly toPosition?: number;
  readonly limit: number;
  readonly order?: Order;
};

export type Scanned<S, M, C> =
  | {
      readonly _tag: "record";
      readonly seq: number;
      readonly record: LogRecord<S, M, C>;
    }
  | {
      readonly _tag: "unreadable";
      readonly seq: number;
      readonly reason: LogRefusal["_tag"];
    };

export type UpdateRow<S, M, C> =
  | {
      readonly _tag: "update";
      /** Journal position of the applied record, rather than a transition count. */
      readonly seq: number;
      /** Admission time. */
      readonly at: number;
      readonly event: M;
      readonly state: S;
      readonly owed: readonly OwedEffect<C>[];
    }
  | {
      readonly _tag: "unreadable";
      readonly seq: number;
      readonly reason: LogRefusal["_tag"] | "admission_not_found";
    };

export type UpdatesPage<S, M, C> = {
  readonly head: number;
  readonly rows: readonly UpdateRow<S, M, C>[];
  /** Continue the pinned range without repeating a row. */
  readonly next: UpdatesQuery | null;
};

export type Range = {
  readonly from: number;
  readonly to: number;
  readonly limit: number;
  readonly order: Order;
  readonly lookback: number;
};

/** A fan-out of K admissions puts each FIFO commit K positions after its admission. */
export const DEFAULT_LOOKBACK = 1024;
const LOOKBACK_STEP = 8;
/** Every transition needs an admission and its applied record. */
const MIN_RECORDS_PER_ROW = 2;

export function rangeOf(
  query: UpdatesQuery,
  head: number,
  lookback: number = DEFAULT_LOOKBACK,
): Range | null {
  const from = Math.max(1, Math.ceil(query.fromPosition ?? 1));
  const to = Math.min(head, Math.floor(query.toPosition ?? head));
  if (!(query.limit >= 1) || !(from <= to)) return null;
  return {
    from,
    to,
    limit: Math.floor(query.limit),
    order: query.order ?? "oldest_first",
    lookback,
  };
}

export type Joined<S, M, C> =
  | { readonly _tag: "row"; readonly row: UpdateRow<S, M, C> }
  | { readonly _tag: "missing"; readonly seq: number };

const seqOf = <S, M, C>(joined: Joined<S, M, C>): number =>
  joined._tag === "row" ? joined.row.seq : joined.seq;

/**
 * Pair commits with the nearest preceding admission of their sourceId. Apply the budget even
 * when the window already holds the admission, so page size cannot change a row's meaning.
 */
export function join<S, M, C>(
  window: readonly Scanned<S, M, C>[],
  lookback: number,
): readonly Joined<S, M, C>[] {
  const admitted = new Map<
    string,
    { readonly seq: number; readonly at: number; readonly msg: M }
  >();
  const out: Joined<S, M, C>[] = [];
  for (const scanned of window) {
    if (scanned._tag === "unreadable") {
      out.push({ _tag: "row", row: scanned });
      continue;
    }
    const readers = {
      birth: () => {},
      receipt: () => {},
      confirmed: () => {},
      message: (record) => {
        admitted.set(record.id, {
          seq: scanned.seq,
          at: record.at,
          msg: record.msg,
        });
      },
      applied: (record) => {
        const message = admitted.get(record.sourceId);
        out.push(
          message === undefined || scanned.seq - message.seq > lookback
            ? { _tag: "missing", seq: scanned.seq }
            : {
                _tag: "row",
                row: {
                  _tag: "update",
                  seq: scanned.seq,
                  at: message.at,
                  event: message.msg,
                  state: record.state,
                  owed: record.owed.map(({ id, effect }) => ({ id, effect })),
                },
              },
        );
      },
    } satisfies {
      [K in LogRecord<S, M, C>["_tag"]]: (
        record: Extract<LogRecord<S, M, C>, { _tag: K }>,
      ) => void;
    };
    readers[scanned.record._tag](scanned.record as never);
  }
  return out;
}

export type Answer<S, M, C> =
  | { readonly _tag: "read"; readonly after: number; readonly limit: number }
  | {
      readonly _tag: "done";
      readonly rows: readonly UpdateRow<S, M, C>[];
      readonly next: UpdatesQuery | null;
    };

/**
 * `window` is adjacent records in ascending position order. Grow only at its edges, estimating
 * records per row from the last chunk alone. A read grows by at most twice that chunk's size,
 * including when it held no rows. Missing admissions grow the lower edge, stopping at the
 * lookback budget. No requested read overlaps a previous one.
 * Cost includes the contiguous position span needed for the rows and their admissions, including
 * sparse stretches. At a 50-row limit the cost checks enforce entries <= 2 * needed + 3 * limit.
 * Calls, including the head probe, are <= ceil(log2(max(1, needed / limit))) + 7 in those checks.
 */
export function plan<S, M, C>(
  range: Range,
  window: readonly Scanned<S, M, C>[],
  last: readonly Scanned<S, M, C>[],
): Answer<S, M, C> {
  const up = range.order === "oldest_first";
  const lo = window[0]?.seq;
  const hi = window.at(-1)?.seq;
  const inRange = join(window, range.lookback).filter(
    (joined) => seqOf(joined) >= range.from && seqOf(joined) <= range.to,
  );
  const chosen = up
    ? inRange.slice(0, range.limit)
    : inRange.slice(Math.max(0, inRange.length - range.limit));
  const records = (rows: number): number => {
    const candidates = join(last, range.lookback).length;
    const estimate =
      candidates === 0
        ? Infinity
        : Math.ceil(
            rows * Math.max(MIN_RECORDS_PER_ROW, last.length / candidates),
          ) + 2;
    const growth = Math.min(estimate, 2 * last.length);
    return Math.min(growth, range.to - range.from + 1);
  };

  if (lo === undefined || hi === undefined) {
    const limit = Math.min(
      MIN_RECORDS_PER_ROW * range.limit + 2,
      range.to - range.from + 1,
    );
    return {
      _tag: "read",
      after: up ? range.from - 1 : range.to - limit,
      limit,
    };
  }
  const full = chosen.length >= range.limit;
  if (!full && (up ? hi < range.to : lo > range.from)) {
    const limit = Math.min(
      records(range.limit - chosen.length),
      up ? range.to - hi : lo - range.from,
    );
    return { _tag: "read", after: up ? hi : lo - 1 - limit, limit };
  }
  const missing = chosen.filter((joined) => joined._tag === "missing");
  const deepest = Math.min(...missing.map(seqOf));
  const target = Math.max(1, deepest - range.lookback);
  if (missing.length > 0 && lo > target) {
    const limit = Math.min(
      Math.max(LOOKBACK_STEP, deepest - lo),
      lo - target,
      2 * last.length,
    );
    return { _tag: "read", after: lo - 1 - limit, limit };
  }
  const rows = chosen.map(
    (joined): UpdateRow<S, M, C> =>
      joined._tag === "row"
        ? joined.row
        : {
            _tag: "unreadable",
            seq: joined.seq,
            reason: "admission_not_found",
          },
  );
  const edge = rows.at(up ? -1 : 0);
  const more =
    full &&
    (inRange.length > chosen.length || (up ? hi < range.to : lo > range.from));
  return {
    _tag: "done",
    rows: up ? rows : rows.reverse(),
    next:
      !more || edge === undefined
        ? null
        : up
          ? {
              fromPosition: edge.seq + 1,
              toPosition: range.to,
              limit: range.limit,
              order: range.order,
            }
          : {
              fromPosition: range.from,
              toPosition: edge.seq - 1,
              limit: range.limit,
              order: range.order,
            },
  };
}
