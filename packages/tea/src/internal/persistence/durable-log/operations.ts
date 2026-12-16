/** Pure decisions describe writes; responses use the decoded acknowledgement. */
import type { DeliveryId } from "../../../pure/core";
import type {
  LogAppend,
  LogCommit,
  LogConfirmation,
  LogMessage,
  LogRecord,
  LogStep,
  PersistedLogRecord,
} from "../../../runtime-types";
import { type OwedEffect, pendingEffectsLedger } from "./durable-effects";
import {
  type Admission,
  type Anchor,
  anchorOf,
  type Birth,
  type Projection,
  type SourceCommit,
} from "./projection";
import type { LogRefusal } from "./refusals";

export type AnswerDecision<C> =
  | { readonly _tag: "owed"; readonly delivery: OwedEffect<C> }
  | { readonly _tag: "repeat" }
  | { readonly _tag: "confirm"; readonly id: DeliveryId }
  | { readonly _tag: "refused"; readonly refusal: LogRefusal };

/** One owner for external answer correlation, before Cmd parsing or writing. */
export function decideAnswer<C>(
  owed: readonly OwedEffect<C>[],
  id: DeliveryId,
  admitted: LogMessage<unknown> | null,
  high: DeliveryId,
): AnswerDecision<C> {
  const delivery = owed.find((entry) => entry.id === id);
  const cases = {
    missing: () =>
      delivery !== undefined
        ? { _tag: "owed", delivery }
        : id <= high
          ? { _tag: "repeat" }
          : { _tag: "refused", refusal: { _tag: "unknown_answer" } },
    atomic: () => ({ _tag: "repeat" }),
    ordinary: () =>
      delivery === undefined
        ? { _tag: "repeat" }
        : { _tag: "confirm", id: delivery.id },
  } satisfies Record<
    "missing" | "atomic" | "ordinary",
    () => AnswerDecision<C>
  >;
  return cases[
    admitted === null
      ? "missing"
      : admitted.answerTo === undefined
        ? "ordinary"
        : "atomic"
  ]();
}

export type Operation<S, M, C> =
  | {
      readonly _tag: "append_message";
      readonly message: LogMessage<M>;
      readonly stored: Admission<M> | null;
      readonly settled: boolean;
    }
  | {
      readonly _tag: "birth";
      readonly step: Extract<LogStep<S, M, C>, { _tag: "birth" }>;
      readonly committed: Birth<S, M, C> | null;
      /** The store's `provenance`, written onto the birth record. */
      readonly provenance: unknown;
    }
  | {
      readonly _tag: "applied";
      readonly step: Extract<LogStep<S, M, C>, { _tag: "applied" }>;
      readonly committed: SourceCommit<S, M, C> | null;
      readonly manual: boolean;
    }
  | {
      readonly _tag: "receipt";
      readonly step: Extract<LogStep<S, M, C>, { _tag: "receipt" }>;
      readonly committed: SourceCommit<S, M, C> | null;
    }
  | { readonly _tag: "confirm_effect"; readonly id: DeliveryId }
  | { readonly _tag: "checkpoint"; readonly requested: boolean };
export type Checkpoint = {
  readonly through: number;
  readonly anchor: Anchor;
  /** The State after the frame's step, the checkpoint's State point (ADR 0049). */
  readonly state: unknown;
};
export type Write<S, M, C> = {
  readonly _tag: "append_record";
  readonly record: LogRecord<S, M, C>;
  readonly checkpoint: Checkpoint | null;
};
export type Verb<S, M, C> =
  | readonly [Projection<S, M, C>, readonly Write<S, M, C>[]]
  | LogRefusal;
export type Policy = {
  readonly snapshotEvery: number;
  readonly snapshotEveryBytes: number;
};
export type CheckpointReason = "cadence" | "bytes" | "manual";
/**
 * Why a step carries a checkpoint. `bytes` counts the frames already written since the
 * last checkpoint: the step's own message is among them, its applied frame, the one being
 * decided, is not. A step takes the checkpoint when they have reached the limit, so the
 * tail a wake reads holds at most the limit and the one message that crossed it.
 */
const checkpointDue = {
  cadence: (p, _manual, policy) =>
    p.applied + 1 - p.baseline >= policy.snapshotEvery,
  bytes: (p, _manual, policy) => p.bytes >= policy.snapshotEveryBytes,
  manual: (_p, manual) => manual,
} satisfies Record<
  CheckpointReason,
  (
    p: Projection<unknown, unknown, unknown>,
    manual: boolean,
    policy: Policy,
  ) => boolean
>;
const dueFor = (
  p: Projection<unknown, unknown, unknown>,
  manual: boolean,
  policy: Policy,
): boolean =>
  Object.values(checkpointDue).some((due) => due(p, manual, policy));

type Replies<S, M, C> = {
  readonly append_message: LogAppend<M>;
  readonly birth: LogCommit<S, C>;
  readonly applied: LogCommit<S, C>;
  readonly receipt: LogCommit<S, C>;
  readonly confirm_effect: LogConfirmation;
  readonly checkpoint: boolean;
};
type Tag = Operation<unknown, unknown, unknown>["_tag"];
type Table<S, M, C> = {
  [K in Tag]: {
    readonly decide: (
      p: Projection<S, M, C>,
      op: Extract<Operation<S, M, C>, { _tag: K }>,
      policy: Policy,
    ) => Verb<S, M, C>;
    readonly response: (
      p: Projection<S, M, C>,
      op: Extract<Operation<S, M, C>, { _tag: K }>,
      stored: PersistedLogRecord<LogRecord<S, M, C>> | null,
      writes: readonly Write<S, M, C>[],
    ) => Replies<S, M, C>[K] | LogRefusal;
  };
};

type RecordCases<S, M, C, R> = {
  [K in LogRecord<S, M, C>["_tag"]]: (
    record: Extract<LogRecord<S, M, C>, { _tag: K }>,
  ) => R;
};

const invalidCommitment = (): LogRefusal => ({
  _tag: "invalid_committed_record",
});

function committed<S, M, C>(
  record: LogRecord<S, M, C> | null,
  version: number,
): LogCommit<S, C> | LogRefusal {
  if (record === null) return invalidCommitment();
  const readers = {
    birth: (r): LogCommit<S, C> => ({
      version,
      state: r.state,
      owed: r.owed.map(({ id, effect }) => ({ id, effect })),
    }),
    // A step stores no State; a checkpoint's State is added where it is written.
    applied: (r): LogCommit<S, C> => ({
      version,
      owed: r.owed.map(({ id, effect }) => ({ id, effect })),
    }),
    receipt: (): LogCommit<S, C> => ({ version, owed: [] }),
    message: invalidCommitment,
    confirmed: invalidCommitment,
  } satisfies RecordCases<S, M, C, LogCommit<S, C> | LogRefusal>;
  return readers[record._tag](record as never);
}

function appended<S, M, C>(
  stored: PersistedLogRecord<LogRecord<S, M, C>> | null,
): LogAppend<M> | LogRefusal {
  if (stored === null) return invalidCommitment();
  const readers = {
    birth: invalidCommitment,
    message: (record) => ({
      version: stored.seq,
      appended: true,
      entry: { seq: stored.seq, record },
    }),
    applied: invalidCommitment,
    receipt: invalidCommitment,
    confirmed: invalidCommitment,
  } satisfies RecordCases<S, M, C, LogAppend<M> | LogRefusal>;
  return readers[stored.record._tag](stored.record as never);
}

function cases<S, M, C>(): Table<S, M, C> {
  const plain = (record: LogRecord<S, M, C>): Write<S, M, C> => ({
    _tag: "append_record",
    record,
    checkpoint: null,
  });
  const confirmation = (id: DeliveryId): Write<S, M, C> =>
    plain({ _tag: "confirmed", event: { _tag: "effect_confirmed", id } });
  const owe = (p: Projection<S, M, C>, cmds: readonly C[]) => {
    const recorder = pendingEffectsLedger<C>({ lastId: p.high });
    return cmds.map((cmd) => recorder.owe(cmd).event);
  };
  const sourceRefusal = (
    p: Projection<S, M, C>,
    sourceId: string,
  ): LogRefusal | null =>
    p.pending[0]?.record.id === sourceId
      ? null
      : {
          _tag: p.pending.some(({ record }) => record.id === sourceId)
            ? "not_first_pending_source"
            : "commit_outside_window",
        };
  const commitment = (
    p: Projection<S, M, C>,
    op: {
      readonly committed: Birth<S, M, C> | SourceCommit<S, M, C> | null;
    },
    stored: PersistedLogRecord<LogRecord<S, M, C>> | null,
  ) =>
    committed(op.committed ?? stored?.record ?? null, stored?.seq ?? p.version);
  const operationCases = {
    append_message: {
      decide: (p, op) => {
        if (!p.birth) return { _tag: "admission_before_birth" };
        const append = (): Verb<S, M, C> => [
          p,
          op.stored === null && !op.settled ? [plain(op.message)] : [],
        ];
        if (op.message.answerTo === undefined) return append();
        const answer = decideAnswer(
          p.owed,
          op.message.answerTo,
          op.stored?.record ?? null,
          p.high,
        );
        const outcomes = {
          owed: append,
          repeat: () => [p, []],
          confirm: (result) => [p, [confirmation(result.id)]],
          refused: (result) => result.refusal,
        } satisfies {
          [K in AnswerDecision<C>["_tag"]]: (
            result: Extract<AnswerDecision<C>, { _tag: K }>,
          ) => Verb<S, M, C>;
        };
        return outcomes[answer._tag](answer as never);
      },
      response: (p, op, stored) => {
        if (op.stored !== null)
          return {
            version: stored?.seq ?? p.version,
            appended: false,
            entry: op.stored,
          };
        if (stored === null)
          return {
            version: p.version,
            appended: false,
            entry: { seq: 0, record: op.message },
          };
        return appended(stored);
      },
    },
    birth: {
      decide: (p, op) => {
        if (op.committed !== null || p.birth) return [p, []];
        if (p.version !== 0) return { _tag: "birth_on_nonempty_log" };
        return [
          p,
          [
            plain({
              _tag: "birth",
              at: op.step.at,
              state: op.step.state,
              owed: owe(p, op.step.cmds),
              timers: op.step.timers,
              ...(op.provenance === undefined
                ? {}
                : { provenance: op.provenance }),
            }),
          ],
        ];
      },
      response: (p, op, stored) =>
        op.committed === null && stored === null && p.birth
          ? { version: p.version, state: p.state as S, owed: [] }
          : commitment(p, op, stored),
    },
    applied: {
      decide: (p, op, policy) => {
        if (op.committed !== null) return [p, []];
        const refusal = sourceRefusal(p, op.step.sourceId);
        if (refusal !== null) return refusal;
        const admission = p.pending[0] as Admission<M>;
        return [
          p,
          [
            {
              _tag: "append_record",
              record: {
                _tag: "applied",
                sourceId: op.step.sourceId,
                owed: owe(p, op.step.cmds),
                timers: op.step.timers,
              },
              checkpoint: dueFor(p, op.manual, policy)
                ? {
                    through: admission.seq,
                    anchor: anchorOf(p),
                    state: op.step.state,
                  }
                : null,
            },
          ],
        ];
      },
      response: commitment,
    },
    receipt: {
      decide: (p, op) => {
        if (op.committed !== null) return [p, []];
        const refusal = sourceRefusal(p, op.step.sourceId);
        if (refusal !== null) return refusal;
        return [
          p,
          [
            plain({
              _tag: "receipt",
              sourceId: op.step.sourceId,
              disposition: op.step.disposition,
              ...(op.step.failure ? { failure: op.step.failure } : {}),
            }),
          ],
        ];
      },
      response: commitment,
    },
    confirm_effect: {
      decide: (p, op) => [
        p,
        p.owed.some(({ id }) => id === op.id) ? [confirmation(op.id)] : [],
      ],
      response: (p, _op, stored) => ({
        version: stored?.seq ?? p.version,
        confirmed: stored !== null,
      }),
    },
    checkpoint: {
      decide: (p) => [p, []],
      response: (p, op) => p.birth && p.applied !== p.baseline && !op.requested,
    },
  } satisfies Table<S, M, C> satisfies Record<Tag, Table<S, M, C>[Tag]>;
  return operationCases;
}

export function decide<S, M, C>(
  p: Projection<S, M, C>,
  op: Operation<S, M, C>,
  policy: Policy,
): Verb<S, M, C> {
  return cases<S, M, C>()[op._tag].decide(p, op as never, policy);
}

export function response<S, M, C, K extends Tag>(
  p: Projection<S, M, C>,
  op: Operation<S, M, C> & { readonly _tag: K },
  stored: PersistedLogRecord<LogRecord<S, M, C>> | null,
  writes: readonly Write<S, M, C>[],
): Replies<S, M, C>[K] | LogRefusal {
  return cases<S, M, C>()[op._tag].response(p, op as never, stored, writes);
}
