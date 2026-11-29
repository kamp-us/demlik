/** Read and decode journal windows without holding a machine or store. */
import type { Schema } from "../../runtime-types";
import type { Journal, JournalEntry } from "../journal";
import { type DecodeOptions, decodeFrame } from "./durable-log/codec";
import { logStream } from "./durable-log/format";
import {
  plan,
  rangeOf,
  type Scanned,
  type UpdatesPage,
  type UpdatesQuery,
} from "./durable-log/updates";

export type LogReaderOptions<S, M, C = unknown> = {
  readonly state: Schema<S>;
  readonly message: Schema<M>;
  /** Without a schema, effects are returned as stored JSON. */
  readonly command?: Schema<C>;
  readonly key?: string;
  /** Positions searched before a commit for its admission; defaults to 1,024. */
  readonly lookback?: number;
};

export interface LogReader<S, M, C = unknown> {
  head(): Promise<number>;
  updates(query: UpdatesQuery): Promise<UpdatesPage<S, M, C>>;
}

const anything: Schema<unknown> = {
  safeParse: (raw) => ({ success: true, data: raw }),
};

export function logReader<S, M extends { _tag: string }, C = unknown>(
  journal: Journal,
  options: LogReaderOptions<S, M, C>,
): LogReader<S, M, C> {
  const stream = logStream(options.key);
  const decoding: DecodeOptions<S, M, C> = {
    state: options.state,
    message: options.message,
    command: options.command ?? (anything as Schema<C>),
  };

  const window = async (after: number, limit: number) => {
    const result =
      journal.ranged === true
        ? await journal.read(stream, after, limit)
        : await journal.read(stream, after);
    if (result._tag !== "read")
      throw new Error(result.message, { cause: result });
    return {
      head: result.head,
      entries: result.entries.filter(
        (entry) => entry.seq > after && entry.seq <= after + limit,
      ),
    };
  };

  const scan = (entry: JournalEntry): Scanned<S, M, C> => {
    const frame = decodeFrame(entry.record, decoding);
    if (frame._tag !== "ok")
      return { _tag: "unreadable", seq: entry.seq, reason: frame._tag };
    return frame.value.row.seq === entry.seq
      ? { _tag: "record", seq: entry.seq, record: frame.value.row.record }
      : { _tag: "unreadable", seq: entry.seq, reason: "invalid_ordering" };
  };

  const head = async () => (await window(Number.MAX_SAFE_INTEGER, 1)).head;
  return {
    head,
    async updates(query) {
      const currentHead = await head();
      const range = rangeOf(query, currentHead, options.lookback);
      if (range === null) return { head: currentHead, rows: [], next: null };
      let scanned: Scanned<S, M, C>[] = [];
      let last: Scanned<S, M, C>[] = [];
      for (;;) {
        const step = plan(range, scanned, last);
        if (step._tag === "done")
          return { head: currentHead, rows: step.rows, next: step.next };
        const read = await window(step.after, step.limit);
        if (read.entries.length === 0)
          throw new Error(
            `The journal returned no entries after position ${step.after} of a log whose head is ${currentHead}`,
          );
        const rows = read.entries.map(scan);
        last = rows;
        const first = scanned[0];
        scanned =
          first !== undefined && (rows.at(-1)?.seq ?? 0) < first.seq
            ? [...rows, ...scanned]
            : [...scanned, ...rows];
      }
    },
  };
}
