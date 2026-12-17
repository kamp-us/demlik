/** The neutral log identities and engine queries. */
import {
  type AnyCmdDef,
  applyCell,
  applyCellOrIgnore,
  type CellResult,
  type CellTable,
  cmdContractOver,
  type DeliveryId,
  missingAnswerIdentity,
} from "../../../pure/core";
import type {
  LoggedStore,
  LogMessage,
  LogRead,
  LogRecord,
} from "../../../runtime-types";
import { StoreRefusedError } from "../../../runtime-types";
import type {
  EffectLedgerEvent,
  EffectOwed,
  OwedEffect,
} from "./durable-effects";
import { pendingEffectsLedger } from "./durable-effects";
import { type AnswerDecision, decideAnswer } from "./operations";
import { type Projection, projectLog, type ReplayMessage } from "./projection";
import { isRefusal, refusalMessage } from "./refusals";
import type { LogWindow } from "./window";

export const logStream = (key?: string): string =>
  JSON.stringify([key ?? "default", "log"]);

/**
 * What one boot needs: the State at the latest State point, the messages applied
 * after it (the engine runs them through `update`, ADR 0049), unfinished
 * admissions and deliveries.
 */
export type Recovery<S, M, C> =
  | { readonly birth: false }
  | {
      readonly birth: true;
      readonly state: S;
      readonly replay: readonly ReplayMessage<M>[];
      readonly pending: readonly LogMessage<M>[];
      readonly owed: readonly OwedEffect<C>[];
      /** How many steps the whole log has applied. */
      readonly applied: number;
    };

/** Engine reads of a logged store; `readLog` remains the public full copy of history. */
export type DurableView<S, M, C> = {
  recover(): Promise<Recovery<S, M, C>>;
  /** An inspection starts from the journal head rather than the activation's view. */
  recoverCurrent?(): Promise<Recovery<S, M, C>>;
  /** The first position a restart of this log reads. */
  retainFrom?(): Promise<number>;
  owes(id: DeliveryId): Promise<boolean>;
  answer(id: DeliveryId, inputId: string): Promise<AnswerDecision<C>>;
  /** The message the log keeps under this input id, inside the repeat window. */
  admitted(inputId: string): Promise<LogMessage<M> | null>;
  /**
   * Whether the message under this input id is on the log and not yet applied or
   * receipted. An `appendMessage` answering `appended: false` says only that the
   * log already holds the id; this tells a won retry (still pending) from a repeat.
   */
  pending(inputId: string): Promise<boolean>;
};

/** Internal capability of a store that keeps a projection. */
export const durableView: unique symbol = Symbol("tea.durableView");
export type ViewCapable<S, M, C> = {
  readonly [durableView]: DurableView<S, M, C>;
};

/** Internal capability of a store that reads its journal a window at a time. */
export const durableWindow: unique symbol = Symbol("tea.durableWindow");
export type WindowCapable<S, M, C> = {
  readonly [durableWindow]: LogWindow<S, M, C>;
};

export type ViewAt<S, M, C> = {
  readonly projection: Projection<S, M, C>;
  readonly admitted: (inputId: string) => LogMessage<M> | null;
};

/**
 * The four reads over one instant of the source. `read` runs `use` synchronously while the
 * source cannot change; clone the values here before user code can hold or mutate them.
 */
export function durableViewOf<S, M, C>(
  read: <T>(use: (at: ViewAt<S, M, C>) => T) => Promise<T>,
): DurableView<S, M, C> {
  return {
    recover: () =>
      read(({ projection: p }): Recovery<S, M, C> => {
        if (!p.birth) return { birth: false };
        const held = structuredClone({
          state: p.state as S,
          replay: p.replay,
          pending: p.pending.map(({ record }) => record),
          owed: p.owed,
        });
        return { birth: true, ...held, applied: p.applied };
      }),
    owes: (id) =>
      read(({ projection }) =>
        projection.owed.some((entry) => entry.id === id),
      ),
    answer: (id, inputId) =>
      read(({ projection, admitted }) =>
        structuredClone(
          decideAnswer(projection.owed, id, admitted(inputId), projection.high),
        ),
      ),
    admitted: (inputId) =>
      read(({ admitted }) => structuredClone(admitted(inputId))),
    pending: (inputId) =>
      read(({ projection }) =>
        projection.pending.some(({ record }) => record.id === inputId),
      ),
  };
}

/** Use the store's projection view, or fold its public log for each custom-store read. */
export function viewOf<S, M, C>(
  store: LoggedStore<S, M, C> & Partial<ViewCapable<S, M, C>>,
): DurableView<S, M, C> {
  return (
    store[durableView] ??
    durableViewOf(async (use) => {
      const log = await store.readLog();
      const projection = projectLog(log);
      if (isRefusal(projection)) throw new Error(refusalMessage(projection));
      return use({
        projection,
        admitted: (inputId) => {
          for (const { record } of log.records)
            if (record._tag === "message" && record.id === inputId)
              return record;
          return null;
        },
      });
    })
  );
}

type Cases<R extends { _tag: string }, T> = {
  [K in R["_tag"]]: (record: Extract<R, { _tag: K }>) => T;
};

function visit<R extends { _tag: string }, T>(
  record: R,
  cases: Cases<R, T>,
): T {
  return cases[record._tag as R["_tag"]](record as never);
}

/** Encode an admission identity once, before it reaches a storage adapter. */
export function messageId(
  kind: "caller" | "generated" | "answer",
  ...parts: readonly (string | number)[]
): string {
  return JSON.stringify([kind, ...parts]);
}

/** Restore the single delivery ledger, including its consumed high-water mark. */
export function logLedger<S, M, C>(log: LogRead<S, M, C>) {
  const events: EffectLedgerEvent<C>[] = [];
  const owed = (record: { owed: readonly EffectOwed<C>[] }) => {
    events.push(...record.owed);
  };
  const readers: Cases<LogRecord<S, M, C>, void> = {
    birth: owed,
    applied: owed,
    message: (record) => {
      if (record.answerTo !== undefined)
        events.push({ _tag: "effect_confirmed", id: record.answerTo });
    },
    receipt: () => {},
    confirmed: (record) => {
      events.push(record.event);
    },
  };
  for (const { record } of log.records) visit(record, readers);
  return pendingEffectsLedger({ events });
}

type Stepping<S, M extends { _tag: string }> = CellTable<S, M> & {
  readonly cmds?: readonly AnyCmdDef[];
};

/** One applied message: the State after it and the Cmds the log recorded for its step. */
type LogUpdate<S, M, C> = {
  readonly seq: number;
  readonly event: M;
  readonly state: S;
  readonly cmds: readonly C[];
};

/**
 * Folds a log's records, in journal order, into its applied steps. A State point (ADR 0049)
 * gives the State after its step; every other step runs the machine's `update` on the State
 * before it. A fold may begin at a checkpoint, with the steps applied before it and the
 * messages admitted but not yet applied.
 */
function foldSteps<S, M extends { _tag: string }, C>(
  machine: Stepping<S, M>,
  checkpointAt: (admission: number) => S | undefined,
  resume: {
    readonly applied: number;
    readonly pending: readonly {
      readonly seq: number;
      readonly record: LogMessage<M>;
    }[];
  } = { applied: 0, pending: [] },
) {
  const { restore } = cmdContractOver(machine.cmds ?? [], Date.now).logged;
  const whole = (effect: C, at: S): C =>
    (restore(effect as C & { readonly _tag: string }, at) as C | null) ??
    effect;
  const admitted = new Map<string, { readonly seq: number; readonly msg: M }>(
    resume.pending.map(({ seq, record }) => [
      record.id,
      { seq, msg: record.msg },
    ]),
  );
  let state: { readonly value: S } | null = null;
  let admissionSeq = 0;
  let applied = resume.applied;
  let step: LogUpdate<S, M, C> | null = null;
  const readers: Cases<LogRecord<S, M, C>, void> = {
    birth: (record) => {
      state = { value: record.state };
    },
    message: (record) => {
      admitted.set(record.id, { seq: admissionSeq, msg: record.msg });
    },
    applied: (record) => {
      const source = admitted.get(record.sourceId);
      if (source === undefined)
        throw new Error(`A step's message is missing: ${record.sourceId}`);
      admitted.delete(record.sourceId);
      const checkpoint = checkpointAt(source.seq);
      if (state === null && checkpoint === undefined)
        throw new Error("The log has no State to replay its steps from");
      const after =
        checkpoint === undefined
          ? applyCell(
              machine,
              (state as { readonly value: S }).value,
              source.msg,
            )[0]
          : checkpoint;
      state = { value: after };
      applied += 1;
      step = {
        seq: applied,
        event: source.msg,
        state: after,
        cmds: record.owed.map(({ effect }) => whole(effect, after)),
      };
    },
    receipt: (record) => {
      const source = admitted.get(record.sourceId);
      const checkpoint =
        source === undefined ? undefined : checkpointAt(source.seq);
      if (checkpoint !== undefined) state = { value: checkpoint };
      admitted.delete(record.sourceId);
    },
    confirmed: () => {},
  };
  return {
    /** How many steps the fold has applied, those before its start included. */
    applied: () => applied,
    /** The step this record applies, or `null` when it applies none. */
    read: (
      seq: number,
      record: LogRecord<S, M, C>,
    ): LogUpdate<S, M, C> | null => {
      admissionSeq = seq;
      step = null;
      visit(record, readers);
      return step;
    },
  };
}

/**
 * Every applied message in commit order, with the State after it and the Cmds
 * that step started. The log keeps messages, so the States come from running
 * them through the machine's `update` from birth and resuming at each stored
 * checkpoint State (ADR 0049). A checkpoint row uses its decoded State.
 * The Cmds are the ones the log recorded for the step, never run again, so a
 * machine that changed since still shows what the run asked for. A Cmd the log
 * kept in part is made whole again from the State after its step, by its def's
 * `loggedCmd`, so a trace reads the prompt a model call was given; a step that
 * asked for nothing has none, and so has every step `convertDoLog` wrote. Positions are gap-free and start at 1, rather
 * than keeping journal positions. A range only folds through its upper bound.
 * It needs the whole `LogRead`; `logSteps` reads a window of a store instead.
 */
export function logUpdates<S, M extends { _tag: string }, C>(
  machine: CellTable<S, M> & { readonly cmds?: readonly AnyCmdDef[] },
  log: LogRead<S, M, C>,
  range?: { readonly fromSeq?: number; readonly toSeq?: number },
): readonly {
  readonly seq: number;
  readonly event: M;
  readonly state: S;
  readonly cmds: readonly C[];
}[] {
  const checkpoints = new Map(
    (log.checkpoints ?? (log.snapshot === null ? [] : [log.snapshot])).map(
      (checkpoint) => [checkpoint.through, checkpoint.state],
    ),
  );
  const fold = foldSteps<S, M, C>(machine, (admission) =>
    checkpoints.get(admission),
  );
  const from = range?.fromSeq ?? 1;
  const to = range?.toSeq ?? Number.POSITIVE_INFINITY;
  const transitions: LogUpdate<S, M, C>[] = [];
  for (const { seq, record } of log.records) {
    if (!(fold.applied() + 1 <= to)) break;
    const step = fold.read(seq, record);
    if (step !== null && step.seq >= from) transitions.push(step);
  }
  return transitions;
}

/**
 * A step with what the journal holds for it.
 *
 * @experimental
 */
export type StoredLogUpdate<S, M, C> = {
  readonly seq: number;
  readonly event: M;
  readonly state: S;
  readonly cmds: readonly C[];
  /** UTF-8 bytes the journal holds for the step's message. */
  readonly messageBytes: number;
  /** UTF-8 bytes the journal holds for the step: its message and the commit that applied it. */
  readonly bytes: number;
};

/**
 * The steps `logUpdates` would give from `fromSeq` to `toSeq`, one at a time, read from the
 * store's journal without reading the log. It starts at the newest checkpoint that begins at or
 * before `fromSeq`, reads a few frames at a time and stops after `toSeq`, so a read holds the
 * State it is folding and a page of frames, whatever the log's length. A store that is not
 * `eventSourcedStore` refuses.
 *
 * @experimental
 */
export async function* logSteps<S, M extends { _tag: string }, C>(
  machine: CellTable<S, M> & { readonly cmds?: readonly AnyCmdDef[] },
  store: LoggedStore<S, M, C>,
  range?: { readonly fromSeq?: number; readonly toSeq?: number },
): AsyncGenerator<StoredLogUpdate<S, M, C>> {
  const open = (store as Partial<WindowCapable<S, M, C>>)[durableWindow];
  if (open === undefined)
    throw new StoreRefusedError(
      "logSteps reads a store made by eventSourcedStore",
    );
  const from = range?.fromSeq ?? 1;
  const to = range?.toSeq ?? Number.POSITIVE_INFINITY;
  if (from > to) return;
  const window = await open.steps(from);
  if (window === null) return;
  let held: { readonly through: number; readonly state: S } | null = null;
  const fold = foldSteps<S, M, C>(
    machine,
    (admission) => (held?.through === admission ? held.state : undefined),
    window,
  );
  for await (const row of window.rows) {
    held = row.checkpoint;
    const step = fold.read(row.seq, row.record);
    if (step === null || step.seq < from) continue;
    yield {
      ...step,
      messageBytes: row.messageBytes,
      bytes: row.messageBytes + row.bytes,
    };
    if (step.seq >= to) return;
  }
}

/**
 * The State a log was born with, the provenance its birth recorded and the bytes its frame holds,
 * read from the first frame alone; `null` for a log nothing has written to.
 *
 * @experimental
 */
export async function logBirth<S, M extends { _tag: string }, C>(
  store: LoggedStore<S, M, C>,
): Promise<{
  readonly state: S;
  readonly provenance: unknown;
  readonly bytes: number;
} | null> {
  const open = (store as Partial<WindowCapable<S, M, C>>)[durableWindow];
  if (open === undefined)
    throw new StoreRefusedError(
      "logBirth reads a store made by eventSourcedStore",
    );
  return open.birth();
}

/**
 * How many steps the store's log has applied, read from its newest checkpoint on.
 *
 * @experimental
 */
export async function logStepCount<S, M extends { _tag: string }, C>(
  store: LoggedStore<S, M, C>,
): Promise<number> {
  const view = viewOf(store);
  const recovered = await (view.recoverCurrent?.() ?? view.recover());
  return recovered.birth ? recovered.applied : 0;
}

/**
 * The deliveries the store's log still owes: what a wake hands back to their handlers, and what
 * `logLedger(await store.readLog()).surviving()` gives, read from the newest checkpoint and the
 * frames after it instead of from the whole log. A store that is not `eventSourcedStore` reads
 * its whole log. A log nothing has written to owes nothing.
 *
 * @experimental
 */
export async function logOwed<S, M extends { _tag: string }, C>(
  store: LoggedStore<S, M, C>,
): Promise<readonly OwedEffect<C>[]> {
  const view = viewOf(store);
  const recovered = await (view.recoverCurrent?.() ?? view.recover());
  return recovered.birth ? recovered.owed : [];
}

/**
 * The first frame a restart of the store's log reads, or falls back to reading: the lowest frame the
 * two newest checkpoints read from (a checkpoint's own frame, or the frame of the oldest commit it
 * still answers a repeated step from); 1 for a log with no checkpoint. A wake, `logState`, `logOwed`
 * and the repeat check of a message id start there, and a wake whose newest checkpoint does not
 * decode starts from the one before it, so a journal that can delete may drop the frames below it
 * and still wake. `readLog()`, `logSteps` and `logBirth` need the frames below it and read less than
 * the whole log, or nothing, once they are gone. A store that is not made by `eventSourcedStore`
 * recovers from its first frame, so it answers 1.
 *
 * @experimental
 */
export async function logRetainFrom<S, M extends { _tag: string }, C>(
  store: LoggedStore<S, M, C>,
): Promise<number> {
  const view = viewOf(store);
  return (await view.retainFrom?.()) ?? 1;
}

/** Replay the committed tail without starting Cmds or Subs. */
export function replayApplied<S, M extends { _tag: string }, C>(
  state: S,
  messages: readonly ReplayMessage<M>[],
  reduce: (state: S, msg: M) => CellResult<S, C>,
): S {
  for (const { msg, seq } of messages) {
    const record = `the log could not be replayed: message record seq ${seq} ("${msg._tag}")`;
    let next: CellResult<S, C>;
    try {
      next = reduce(state, msg);
    } catch (cause) {
      throw new StoreRefusedError(`${record} threw (${String(cause)})`, {
        cause,
      });
    }
    if (next === missingAnswerIdentity)
      throw new StoreRefusedError(
        `${record} is an applied answer without a call identity. The run was written by an earlier version mid-call`,
      );
    if (next === null)
      throw new StoreRefusedError(
        `${record} was applied, and update now ignores it`,
      );
    state = next[0];
  }
  return state;
}

/**
 * The State a stored run stands for now, read in one call without waking it.
 *
 * Each call reads the current journal head and starts from its newest checkpoint.
 * The machine's `update` folds the applied messages after that checkpoint (ADR 0049).
 * An incompatible applied message refuses the read with `StoreRefusedError`, as on wake.
 * A store that is not `eventSourcedStore` reads its whole log. Messages admitted but not
 * yet applied are not folded. A log with no birth has no State and answers `null`.
 */
export async function logState<S, M extends { _tag: string }, C>(
  machine: CellTable<S, M>,
  store: LoggedStore<S, M, C>,
): Promise<S | null> {
  const view = viewOf(store);
  const recovered = await (view.recoverCurrent?.() ?? view.recover());
  if (!recovered.birth) return null;
  return replayApplied(recovered.state, recovered.replay, (state, msg) =>
    applyCellOrIgnore(machine, state, msg),
  );
}
