/** Protocol bytes and schema decoding stay at the storage boundary. */
import type { DeliveryId } from "../../../pure/core";
import type {
  EventSourcedOptions,
  LoggedTimer,
  LogMessage,
  LogRecord,
  PersistedLogRecord,
  Schema,
} from "../../../runtime-types";
import type { EffectOwed, OwedEffect } from "./durable-effects";
import type { Admission, CheckpointState } from "./projection";
import { ok, type Result } from "./refusals";

export type DecodeOptions<S, M, C> = Pick<
  EventSourcedOptions<S, M, C>,
  "state" | "message" | "command"
>;

function object(raw: unknown): Result<Readonly<Record<string, unknown>>> {
  return typeof raw !== "object" || raw === null || Array.isArray(raw)
    ? { _tag: "invalid_object" }
    : ok(raw as Readonly<Record<string, unknown>>);
}

export function integer(
  raw: unknown,
  min = 0,
):
  | { readonly _tag: "ok"; readonly value: number }
  | { readonly _tag: "invalid_integer" } {
  return typeof raw !== "number" || !Number.isSafeInteger(raw) || raw < min
    ? { _tag: "invalid_integer" }
    : { _tag: "ok", value: raw };
}

function time(raw: unknown): Result<number> {
  return typeof raw !== "number" || !Number.isFinite(raw)
    ? { _tag: "invalid_time" }
    : ok(raw);
}

function identity(raw: unknown): Result<string> {
  return typeof raw !== "string" ? { _tag: "invalid_identity" } : ok(raw);
}

function array<T>(
  raw: unknown,
  parse: (value: unknown) => Result<T>,
): Result<readonly T[]> {
  if (!Array.isArray(raw)) return { _tag: "invalid_array" };
  const values: T[] = [];
  for (const entry of raw) {
    const parsed = parse(entry);
    if (parsed._tag !== "ok") return parsed;
    values.push(parsed.value);
  }
  return ok(values);
}

function value<T>(schema: Schema<T>, raw: unknown): Result<T> {
  const parsed = schema.safeParse(structuredClone(raw));
  return parsed.success ? ok(parsed.data) : { _tag: "payload_rejected" };
}

function timer<M>(raw: unknown, schema: Schema<M>): Result<LoggedTimer<M>> {
  const parsed = object(raw);
  if (parsed._tag !== "ok") return parsed;
  const r = parsed.value;
  if (typeof r.fired !== "boolean") return { _tag: "invalid_timer_status" };
  const id = identity(r.id);
  if (id._tag !== "ok") return id;
  const subId = identity(r.subId);
  if (subId._tag !== "ok") return subId;
  const at = time(r.at);
  if (at._tag !== "ok") return at;
  const msg = value(schema, r.msg);
  if (msg._tag !== "ok") return msg;
  return ok({
    id: id.value,
    subId: subId.value,
    at: at.value,
    msg: msg.value,
    fired: r.fired,
  });
}

function owedEvent<C>(raw: unknown, schema: Schema<C>): Result<EffectOwed<C>> {
  const parsed = object(raw);
  if (parsed._tag !== "ok") return parsed;
  const event = parsed.value;
  if (event._tag !== "effect_owed") return { _tag: "invalid_owed_event" };
  const id = integer(event.id, 1);
  if (id._tag !== "ok") return id;
  const effect = value(schema, event.effect);
  if (effect._tag !== "ok") return effect;
  return ok({ _tag: "effect_owed", id: id.value, effect: effect.value });
}

/**
 * What a frame's `protocol` number says its writer needed a reader to know. An older reader
 * refuses a number it does not list, so a number is how a log keeps a build that would
 * misread it from running it.
 *
 * - 2: the frame holds nothing a build from before answers could misread.
 * - 3: a message that answers an owed delivery (`answerTo`).
 * - 4: a birth or applied frame of a log that holds Cmds in the form their defs keep (ADR 0050).
 */
export type Protocol = 2 | 3 | 4;
const protocols = {
  2: () => ok(undefined),
  3: (record) =>
    record._tag === "message"
      ? integer(record.answerTo, 1)
      : { _tag: "unsupported_log_protocol" },
  4: (record) =>
    record._tag === "birth" || record._tag === "applied"
      ? ok(undefined)
      : { _tag: "unsupported_log_protocol" },
} satisfies Record<
  Protocol,
  (record: Readonly<Record<string, unknown>>) => Result<number | undefined>
>;

function message<M>(
  r: Readonly<Record<string, unknown>>,
  schema: Schema<M>,
  answerTo: number | undefined,
): Result<LogMessage<M>> {
  const id = identity(r.id);
  if (id._tag !== "ok") return id;
  const at = time(r.at);
  if (at._tag !== "ok") return at;
  const msg = value(schema, r.msg);
  if (msg._tag !== "ok") return msg;
  return ok({
    _tag: "message",
    id: id.value,
    at: at.value,
    msg: msg.value,
    ...(answerTo === undefined ? {} : { answerTo }),
  });
}

function record<S, M, C>(
  raw: unknown,
  options: DecodeOptions<S, M, C>,
  protocol: Protocol,
): Result<LogRecord<S, M, C>> {
  const parsed = object(raw);
  if (parsed._tag !== "ok") return parsed;
  const r = parsed.value;
  const answerTo = protocols[protocol](r);
  if (answerTo._tag !== "ok") return answerTo;
  const deliveries = () => {
    const owed = array(r.owed, (raw) => owedEvent(raw, options.command));
    if (owed._tag !== "ok") return owed;
    const timers = array(r.timers, (raw) => timer(raw, options.message));
    if (timers._tag !== "ok") return timers;
    return ok({ owed: owed.value, timers: timers.value });
  };
  const work = () => {
    const state = value(options.state, r.state);
    if (state._tag !== "ok") return state;
    const rest = deliveries();
    if (rest._tag !== "ok") return rest;
    return ok({ state: state.value, ...rest.value });
  };
  const parsers = {
    birth: (): Result<LogRecord<S, M, C>> => {
      const at = time(r.at);
      if (at._tag !== "ok") return at;
      const decoded = work();
      if (decoded._tag !== "ok") return decoded;
      return ok({
        _tag: "birth",
        at: at.value,
        ...decoded.value,
        ...(r.provenance === undefined ? {} : { provenance: r.provenance }),
      });
    },
    message: () => message(r, options.message, answerTo.value),
    applied: (): Result<LogRecord<S, M, C>> => {
      const sourceId = identity(r.sourceId);
      if (sourceId._tag !== "ok") return sourceId;
      // A step written before ADR 0049 carries its State; the log's checkpoints
      // already hold every State a wake starts from, so it is not read.
      const decoded = deliveries();
      if (decoded._tag !== "ok") return decoded;
      return ok({
        _tag: "applied",
        sourceId: sourceId.value,
        ...decoded.value,
      });
    },
    receipt: (): Result<LogRecord<S, M, C>> => {
      const disposition = r.disposition;
      if (disposition !== "ignored" && disposition !== "rejected")
        return { _tag: "invalid_disposition" };
      if (
        ["state", "owed", "timers", "cmds"].some((key) => Object.hasOwn(r, key))
      )
        return { _tag: "receipt_carries_work" };
      const failure =
        r.failure === undefined ? ok(undefined) : object(r.failure);
      if (failure._tag !== "ok") return failure;
      const kind = failure.value?.kind;
      if (failure.value && kind !== "reduce" && kind !== "no_cell")
        return { _tag: "invalid_failure" };
      const sourceId = identity(r.sourceId);
      if (sourceId._tag !== "ok") return sourceId;
      if (!failure.value)
        return ok({ _tag: "receipt", sourceId: sourceId.value, disposition });
      const description = identity(failure.value.message);
      if (description._tag !== "ok") return description;
      return ok({
        _tag: "receipt",
        sourceId: sourceId.value,
        disposition,
        failure: {
          kind: kind as "reduce" | "no_cell",
          message: description.value,
        },
      });
    },
    confirmed: (): Result<LogRecord<S, M, C>> => {
      const event = object(r.event);
      if (event._tag !== "ok") return event;
      if (event.value._tag !== "effect_confirmed")
        return { _tag: "invalid_confirmation" };
      const id = integer(event.value.id, 1);
      if (id._tag !== "ok") return id;
      return ok({
        _tag: "confirmed",
        event: { _tag: "effect_confirmed", id: id.value },
      });
    },
  } satisfies Record<
    LogRecord<S, M, C>["_tag"],
    () => Result<LogRecord<S, M, C>>
  >;
  const tag = identity(r._tag);
  if (tag._tag !== "ok") return tag;
  if (!Object.hasOwn(parsers, tag.value)) return { _tag: "unknown_record" };
  return parsers[tag.value as keyof typeof parsers]();
}

export type DecodedFrame<S, M, C> = {
  readonly protocol: Protocol;
  readonly row: PersistedLogRecord<LogRecord<S, M, C>>;
  readonly storedRecord: Readonly<Record<string, unknown>>;
  readonly storedState: unknown;
  readonly snapshot: Result<CheckpointMetadata | null>;
};

export type CheckpointMetadata = {
  readonly through: number;
  readonly rawState: unknown;
};

export function decodeFrame<S, M, C>(
  bytes: string,
  options: DecodeOptions<S, M, C>,
): Result<DecodedFrame<S, M, C>> {
  let json: unknown;
  try {
    json = JSON.parse(bytes);
  } catch {
    return { _tag: "invalid_object" };
  }
  const raw = object(json);
  if (raw._tag !== "ok") return raw;
  if (
    typeof raw.value.protocol !== "number" ||
    !Object.hasOwn(protocols, raw.value.protocol)
  )
    return { _tag: "unsupported_log_protocol" };
  const seq = integer(raw.value.seq, 1);
  if (seq._tag !== "ok") return seq;
  const decoded = record(
    raw.value.record,
    options,
    raw.value.protocol as Protocol,
  );
  if (decoded._tag !== "ok") return decoded;
  const stored = object(raw.value.record);
  if (stored._tag !== "ok") return stored;
  const snapshot = checkpointMetadata(raw.value.snapshot ?? null);
  return ok({
    protocol: raw.value.protocol as Protocol,
    row: { seq: seq.value, record: decoded.value },
    storedRecord: stored.value,
    storedState: stored.value.state,
    snapshot,
  });
}

export type FrameCheckpoint = {
  readonly through: number;
  readonly anchor: StoredAnchor;
  /** The State after the frame's step: a checkpoint is a State point (ADR 0049). */
  readonly state: unknown;
};

export function encodeFrame<S, M, C>(
  entry: LogRecord<S, M, C>,
  seq: number,
  checkpoint: FrameCheckpoint | null,
  checkpointAt: number | null,
  options: EventSourcedOptions<S, M, C>,
  kept: boolean,
): Result<DecodedFrame<S, M, C> & { readonly bytes: string }> {
  // A checkpoint rides on an applied frame and holds the Cmds still owed, so once a log
  // holds a kept Cmd every birth and applied frame after it is protocol 4, not only the
  // frame that wrote the Cmd.
  const protocol: Protocol =
    entry._tag === "message" && entry.answerTo !== undefined
      ? 3
      : kept && (entry._tag === "birth" || entry._tag === "applied")
        ? 4
        : 2;
  let bytes = JSON.stringify({
    protocol,
    seq,
    record: entry,
    snapshot: null,
  });
  const raw = JSON.parse(bytes) as {
    readonly record: unknown;
    snapshot: unknown;
    anchor?: unknown;
    checkpointAt?: number;
  };
  const stored = object(raw.record);
  if (stored._tag !== "ok") return stored;
  if (checkpoint !== null || checkpointAt !== null) {
    if (checkpoint !== null) {
      raw.snapshot = { through: checkpoint.through, state: checkpoint.state };
      raw.anchor = checkpoint.anchor;
    }
    if (checkpointAt !== null) raw.checkpointAt = checkpointAt;
    bytes = JSON.stringify(raw);
  }
  const decoded = record(stored.value, options, protocol);
  if (decoded._tag !== "ok") return decoded;
  // Read the checkpoint back from the bytes, so its State is the stored form a wake reads.
  const snapshot = checkpointMetadata(
    checkpoint === null
      ? raw.snapshot
      : (JSON.parse(bytes) as { snapshot: unknown }).snapshot,
  );
  // Refuse a checkpoint whose State a wake could not decode, before it is written.
  if (snapshot._tag === "ok" && snapshot.value !== null) {
    const state = value(options.state, snapshot.value.rawState);
    if (state._tag !== "ok") return state;
  }
  return ok({
    bytes,
    protocol,
    row: { seq, record: decoded.value },
    storedRecord: stored.value,
    storedState: stored.value.state,
    snapshot,
  });
}

export function decodeCheckpoint(
  bytes: string,
): Result<CheckpointMetadata | null> {
  const raw = object(JSON.parse(bytes));
  if (raw._tag !== "ok") return raw;
  return raw.value.protocol === 2
    ? checkpointMetadata(raw.value.snapshot)
    : { _tag: "unsupported_checkpoint_protocol" };
}

export function checkpointMetadata(
  raw: unknown,
): Result<CheckpointMetadata | null> {
  if (raw === null) return ok(null);
  const r = object(raw);
  if (r._tag !== "ok") return r;
  const through = integer(r.value.through, 1);
  if (through._tag !== "ok") return through;
  return ok({ through: through.value, rawState: r.value.state });
}

export function checkpointState<S>(
  raw: unknown,
  schema: Schema<S>,
): CheckpointState<S> {
  const parsed = schema.safeParse(structuredClone(raw));
  return parsed.success
    ? { _tag: "decoded", state: parsed.data }
    : { _tag: "state_rejected" };
}

/** Stored forms keep schema transforms from running a second time on checkpointed work. */
export type StoredAnchor = {
  readonly applied: number;
  readonly baseline: number;
  readonly through: number;
  readonly high: DeliveryId;
  readonly pending: readonly {
    readonly seq: number;
    readonly record: unknown;
  }[];
  readonly owed: readonly unknown[];
  readonly settled: readonly { readonly id: string; readonly seq: number }[];
};

export type DecodedAnchor<M, C> = {
  readonly applied: number;
  readonly baseline: number;
  readonly through: number;
  readonly high: DeliveryId;
  readonly pending: readonly Admission<M>[];
  readonly owed: readonly OwedEffect<C>[];
  readonly settled: StoredAnchor["settled"];
  readonly stored: StoredAnchor;
};

export function framePointer(bytes: string | undefined): number | undefined {
  if (bytes === undefined) return undefined;
  try {
    const raw = object(JSON.parse(bytes));
    if (raw._tag !== "ok") return undefined;
    const at = integer(raw.value.checkpointAt, 1);
    return at._tag === "ok" ? at.value : undefined;
  } catch {
    return undefined;
  }
}

export function frameAnchor(bytes: string): unknown {
  try {
    const raw = object(JSON.parse(bytes));
    return raw._tag === "ok" ? raw.value.anchor : undefined;
  } catch {
    return undefined;
  }
}

export function decodeAnchor<S, M, C>(
  raw: unknown,
  options: EventSourcedOptions<S, M, C>,
): Result<DecodedAnchor<M, C>> {
  const parsed = object(raw);
  if (parsed._tag !== "ok") return parsed;
  const a = parsed.value;
  const applied = integer(a.applied);
  if (applied._tag !== "ok") return applied;
  const baseline = integer(a.baseline);
  if (baseline._tag !== "ok") return baseline;
  const through = integer(a.through);
  if (through._tag !== "ok") return through;
  const high = integer(a.high);
  if (high._tag !== "ok") return high;
  const pending = array(a.pending, (raw): Result<Admission<M>> => {
    const entry = object(raw);
    if (entry._tag !== "ok") return entry;
    const seq = integer(entry.value.seq, 1);
    if (seq._tag !== "ok") return seq;
    const stored = object(entry.value.record);
    if (stored._tag !== "ok") return stored;
    const decoded = record(
      stored.value,
      options,
      stored.value.answerTo === undefined ? 2 : 3,
    );
    if (decoded._tag !== "ok") return decoded;
    return decoded.value._tag === "message"
      ? ok({ seq: seq.value, record: decoded.value })
      : { _tag: "invalid_checkpoint_anchor" };
  });
  if (pending._tag !== "ok") return pending;
  const owed = array(a.owed, (raw): Result<OwedEffect<C>> => {
    const event = owedEvent(raw, options.command);
    return event._tag === "ok"
      ? ok({ id: event.value.id, effect: event.value.effect })
      : event;
  });
  if (owed._tag !== "ok") return owed;
  const settled = array(a.settled, (raw) => {
    const entry = object(raw);
    if (entry._tag !== "ok") return entry;
    const id = identity(entry.value.id);
    if (id._tag !== "ok") return id;
    const seq = integer(entry.value.seq, 1);
    return seq._tag === "ok" ? ok({ id: id.value, seq: seq.value }) : seq;
  });
  if (settled._tag !== "ok") return settled;
  return ok({
    applied: applied.value,
    baseline: baseline.value,
    through: through.value,
    high: high.value,
    pending: pending.value,
    owed: owed.value,
    settled: settled.value,
    stored: {
      applied: applied.value,
      baseline: baseline.value,
      through: through.value,
      high: high.value,
      pending: a.pending as StoredAnchor["pending"],
      owed: a.owed as StoredAnchor["owed"],
      settled: settled.value,
    },
  });
}
