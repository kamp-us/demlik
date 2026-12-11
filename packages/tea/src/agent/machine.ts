/**
 * @demlik/tea/agent — the wired-machine surface.
 *
 * The Cmd / Msg vocabulary the agent speaks, the do↔agent boot port, and the
 * semantic lifecycle event stream + its projector (`agentEvents`). The reducer
 * core that implements this surface is `./create-agent`, private to tea.
 */

import type { Cmd } from "../index";
import {
  projectCommitted,
  recoveredDelivery,
} from "../internal/engine/builtins";
import type { deadline } from "../internal/resilience/deadline";
import { MsgType } from "../protocol";
import type { LlmErr, LlmFailMsg, LlmRunCmd, LlmSucceedMsg } from "./call";
import {
  type AgentCompactErrMsg,
  type AgentCompactOkMsg,
  type AgentCompactRunCmd,
  COMPACTION_PURPOSE,
} from "./compaction";
import { endedStatus, isAwaitingRetry } from "./status-table";
import type { AnyToolDef, ToolMsg, ToolRouter } from "./tool";
import type {
  AgentEndedStatus,
  AgentLifecycleNote,
  AgentState,
  AgentTurn,
  ToolFailure,
  TurnUsage,
} from "./types";

// ===========================================================================
// Cmds + Msgs the agent speaks. Generic over the composed wrappers' shapes.
// ===========================================================================

/** The brain-call effect Cmd (`resilient_run`). */
export type AgentLlmRunCmd = LlmRunCmd<"act">;

/**
 * The Cmd union the agent emits, as a CLOSED discriminated union (precise `TC`,
 * not the open `Cmd`) so `Interpret<M, AgentCmd<TC>, Ctx>` maps each key
 * precisely and `toMachine` merges the interpret halves with no laundering cast:
 *
 *   - `AgentLlmRunCmd`     — the brain-call run Cmd (`resilient_run`), folded
 *                              by the wired `brainHandlers` handler.
 *   - `AgentCompactRunCmd` — the summarize call (`compact_run`), emitted only
 *                              when a compaction policy is set, and run by the
 *                              agent's own cell with its own model.
 *   - `TC`                    — the tools' effect Cmds, mapped to the
 *                              router's own interpret cells.
 */
export type AgentCmd<TC extends Cmd = Cmd> =
  | AgentLlmRunCmd
  | AgentCompactRunCmd
  | TC;

/** The brain-call SUCCESS settle Msg. */
export type AgentLlmOkMsg = LlmSucceedMsg<"act", { readonly act: AgentTurn }>;
/**
 * The brain-call FAILURE settle Msg — the engine mints it from the brain
 * handler's outcome and it drives the agent's `fail` verb, which backs off via
 * the retry ladder rather than ending the run.
 */
export type AgentLlmErrMsg = LlmFailMsg<"act">;

/**
 * The timer Msg (retry + safety deadline) — `deadline.Exceeded`, the one shape
 * both timers fire. One Msg variant covers both; `onTimer` disambiguates by
 * deadline id. This is also the machine Msg the `subscribeDeadline` runner
 * dispatches directly (no wrapping).
 */
export type AgentTimerMsg = deadline.Exceeded;

// ===========================================================================
// AgentBootPort — the typed do↔agent boot seam.
// ===========================================================================
//
// A run that rehydrated mid-loop must re-fire its one outstanding effect on
// activation. `do/host`'s `autoBoot` is the firing side; this agent reducer's
// `boot` verb is the receiving side. The coupling used to be a RAW string:
// host built `{ _tag: "agent_boot", at }` by hand and the agent string-matched
// it — a literal duplicated across the seam with nothing tying the two ends.
//
// `AgentBootPort` promotes that coupling to a typed contract OWNED by the agent
// (which owns the boot Msg shape): the `AgentBootMsg` type and the
// `agentBootMsg` constructor. `do/host` imports the constructor instead of
// hand-writing the literal. Adding a field to boot (or renaming it) is now a
// one-file change here with the constructor's signature flagging every caller,
// not a silent cross-module string drift.

/** The Msg `do/host`'s `autoBoot` fires to re-enter the agent's `boot` verb on rehydrate. */
export type AgentBootMsg = {
  readonly _tag: typeof MsgType.AgentBoot;
  readonly at: number;
};

/**
 * The do↔agent boot port: construct the `agent_boot` Msg `autoBoot` dispatches
 * on a resumable rehydrate. The agent owns this constructor so the boot Msg
 * shape lives in ONE place — the host fires it through here, never as a raw
 * `{ _tag: "agent_boot" }` literal.
 */
export function agentBootMsg(at: number): AgentBootMsg {
  return { _tag: MsgType.AgentBoot, at };
}

/**
 * The Msg an aborted `AbortSignal` fires to settle the run `cancelled`. Owned
 * here beside the boot Msg for the same reason: the cancel seam lives on the
 * drive (`driveToDone`'s `cancel`, the lid's `signal`), which is a different
 * module from the reducer that folds it, so the shape gets ONE home and a
 * constructor rather than a literal duplicated across the seam.
 */
export type AgentCancelMsg = {
  readonly _tag: typeof MsgType.AgentCancel;
  readonly at: number;
};

/** Construct the `agent_cancel` Msg an abort dispatches. `at` stamps the outcome. */
export function agentCancelMsg(at: number): AgentCancelMsg {
  return { _tag: MsgType.AgentCancel, at };
}

// ===========================================================================
// The machine Msg union — the closed set of verb entry points `toMachine` wires.
// ===========================================================================

/**
 * The agent machine's own Msg union — one variant per reducer entry point,
 * beside the tools' settled `<name>_ok` / `<name>_err` Msgs (`ToolMsg`). A host
 * dispatches `agent_start` to begin; the brain-call settle Msgs
 * (`resilient_run_ok` / `resilient_run_err`) are minted by the engine from the
 * outcome the FIXED `brainHandlers` returns (ADR 0021), driving `succeed` /
 * `fail`. Time enters via `at` on every variant — the
 * reducer never reads the clock.
 *
 * There is deliberately NO `agent_turn` variant here. The wired loop folds a
 * model turn INSIDE `succeed` from the minted `resilient_run_ok` — a single
 * settle Msg advances both the retry slice and the conversation (the L3 fix).
 * Exposing `agent_turn` as a dispatchable Msg re-opened the stuck-`running` bug:
 * a hand-fed turn folds the conversation without ever settling `resilient_run_ok`,
 * so `succeed` never runs and the resilient slice stays `running`. The
 * `turn` verb remains on the core's handle, but it is not part of the one wired
 * machine's Msg surface.
 */
export type AgentMachineMsg =
  | {
      readonly _tag: typeof MsgType.AgentStart;
      readonly runId: string;
      readonly at: number;
    }
  // The brain-call settle Msgs the engine mints from `brainHandlers`' outcome
  // (ADR 0021) — `resilient_run_ok` runs `succeed` (reset retry + fold the
  // turn), `resilient_run_err` runs `fail` (back off via retry).
  | AgentLlmOkMsg
  | AgentLlmErrMsg
  // The compaction settle Msgs RE-ENTER from the compaction interpret handler
  // — `compact_ok` folds the summary back (drops the oldest N turns +
  // their tool records, then fires the next brain call), `compact_err` backs off
  // via the compaction slice's retry or — on exhaustion — proceeds without
  // compacting (errors are data). Dedicated discriminants, separate from the
  // brain call's.
  | AgentCompactOkMsg
  | AgentCompactErrMsg
  // The timer Msg is `deadline.Exceeded` itself (not wrapped) so the
  // `subscribeDeadline` runner dispatches it straight into `update`.
  | AgentTimerMsg
  | AgentBootMsg
  // The outside-in stop. Unlike every other variant here it is dispatched by the
  // DRIVE rather than re-entered from a handler — an abort is the one transition
  // whose cause is not the machine's own work settling.
  | AgentCancelMsg;

// ===========================================================================
// AgentEvent — the SEMANTIC lifecycle event stream.
// ===========================================================================

/**
 * The agent's PUBLIC lifecycle events — the semantic stream a consumer
 * subscribes to via `runtime.on(type, …)`. This is the seam that
 * DECOUPLES observability/SSE code from the agent's PRIVATE retry/loop Msg
 * vocabulary: where the old code switched on `resilient_ok` and the tools'
 * settle Msgs (the retry and tool plumbing) off the raw `observe` firehose, a consumer now folds these named events. The private Msg names live
 * ONLY inside `agentEvents` (the projector) — they appear nowhere in this union
 * or any exported type, so a UI built on `TurnSettled` does not break the day
 * the retry plumbing is renamed.
 *
 * Every event carries the run's `runId` and the `at` of the transition that
 * produced it. `runId` is the one the host passed to `agent_start` and it lives
 * on the durable Model, so a run killed and resumed from its `Store` reports
 * the same id on both sides of the kill (#331).
 *
 *   - `BrainStarted` — a model call attempt was issued for conversation turn
 *     `turn`, with the request's `purpose` and `payload`: the brain call
 *     (`act`) or the summarize call (`$compact`). Once per attempt — the
 *     first, each retry, and a cold-wake `boot` that re-fires it. `attempt`
 *     counts from 1 and starts over each turn.
 *   - `BrainFailed` — that attempt failed with `error`. `retrying` says whether
 *     another attempt follows; when it does not, a brain call's failure ends
 *     the run (a `RunDone` follows) and a summarize call's is given up on, the
 *     run going on without the fold.
 *   - `TurnSettled` — a brain turn settled (the model produced an `AgentTurn`).
 *     Carries the parsed `turn`, and — when the provider reported one — that
 *     call's `usage` beside it (#332), so a progress surface reads the context
 *     size without digging into the turn.
 *   - `CompactionSettled` — a summary replaced the `folded` oldest turns. Carries
 *     the `summary` text, and the `usage` and `model` the summarize call
 *     reported, when it did.
 *   - `ToolStarted` — a tool call was issued: launched with its batch, a
 *     queued call backfilling a freed slot, or re-fired by `boot`.
 *   - `ToolSettled` — a tool call settled OK, with the `callId` and `result`.
 *   - `ToolFailed` — a tool call ended on the failure the model will read.
 *     `failure` is the `{ kind, reason, _tag? }` the conversation keeps.
 *   - `RunDone` — the run ended, once. `status` says how: `done` with the
 *     terminal turn, `failed` with the unified failure, or `cancelled`.
 */
export type AgentEvent<R> =
  | (AgentEventHead & {
      readonly _tag: "BrainStarted";
      readonly turn: number;
      readonly purpose: string;
      /** Which attempt of this call, from 1. */
      readonly attempt: number;
      readonly payload: unknown;
    })
  | (AgentEventHead & {
      readonly _tag: "BrainFailed";
      readonly turn: number;
      readonly purpose: string;
      /** Which attempt of this call failed, from 1. */
      readonly attempt: number;
      readonly error: LlmErr<string>;
      /** Whether another attempt of this call follows. */
      readonly retrying: boolean;
    })
  | (AgentEventHead & {
      readonly _tag: "CompactionSettled";
      /** How many of the oldest turns the summary replaced. */
      readonly folded: number;
      readonly summary: string;
      /** The usage the provider reported for the summarize call. Absent → none reported. */
      readonly usage?: TurnUsage;
      /** The model that wrote the summary, as the provider named it. Absent → not reported. */
      readonly model?: string;
    })
  | (AgentEventHead & {
      /** Compaction reached its consecutive failure limit and stopped for this run. */
      readonly _tag: "CompactionDisabled";
      readonly consecutiveFailures: number;
    })
  | (AgentEventHead & {
      readonly _tag: "TurnSettled";
      readonly turn: AgentTurn;
      /** Feedback issued for this empty turn, when the caller refused its finish. */
      readonly nudge?: string;
      /** The usage the provider reported for this turn. Absent → none reported. */
      readonly usage?: TurnUsage;
    })
  | (AgentEventHead & {
      readonly _tag: "ToolStarted";
      readonly callId: string;
      readonly name: string;
      readonly args: Readonly<Record<string, unknown>>;
    })
  | (AgentEventHead & {
      readonly _tag: "ToolSettled";
      readonly callId: string;
      readonly result: R;
    })
  | (AgentEventHead & {
      readonly _tag: "ToolFailed";
      readonly callId: string;
      readonly name: string;
      readonly failure: ToolFailure;
    })
  | (AgentEventHead & {
      readonly _tag: "RunDone";
      readonly status: AgentEndedStatus;
    });

/** The two fields every {@link AgentEvent} carries. */
export interface AgentEventHead {
  /** The run this event belongs to — stable across a kill and resume. */
  readonly runId: string;
  /** When the transition that produced it happened. */
  readonly at: number;
}

/**
 * Every {@link AgentEvent} `_tag`. A subscriber that wants the whole stream
 * off `runtime.on` subscribes once per entry. `satisfies` proves each entry is
 * a real type; a type test proves no real type is missing.
 */
export const AGENT_EVENT_TYPES = [
  "BrainStarted",
  "BrainFailed",
  "CompactionSettled",
  "CompactionDisabled",
  "TurnSettled",
  "ToolStarted",
  "ToolSettled",
  "ToolFailed",
  "RunDone",
] as const satisfies readonly AgentEvent<unknown>["_tag"][];

/**
 * Project one APPLIED agent transition `(msg, state)` to its semantic
 * {@link AgentEvent}s — the `events` projector a consumer passes to
 * `run(machine, { events: agentEvents() })` to light up `runtime.on(...)`.
 *
 * Two sources, in this order:
 *
 *   1. The Msg. `resilient_run_ok` → `TurnSettled`, a router's `<name>_ok` →
 *      `ToolSettled`. This is the ONE place the
 *      agent's PRIVATE Msg names are read; the switch is total over the Msg
 *      union, so a private name never escapes into `AgentEvent`.
 *   2. The transition's lifecycle outbox, `state.lifecycle` — what the reducer
 *      noted as it started a brain call or a tool, failed a tool, or ended the
 *      run. These cannot be read off `(msg, state)`: a brain call issued after
 *      a batch drains, a queued tool backfilling a slot and the transition that
 *      ended the run all leave a state that looks like the one before (#331).
 *
 * So a turn that asks for tools reads `TurnSettled`, then one `ToolStarted`
 * per launched call; the last tool of a batch reads `ToolSettled` (or
 * `ToolFailed`), then the next `BrainStarted`; and the final turn reads
 * `TurnSettled`, then `RunDone`.
 *
 * A Msg-shaped event is projected only when the reducer folded the Msg, and the
 * reducer says so with a note (`turn_settled`, `tool_settled`). A run that has
 * ended for any reason — done, failed on a guard, cancelled — ignores a late
 * tool or model answer, and so projects nothing for it; the run's own `RunDone`
 * still comes through, because it is noted, not Msg-shaped.
 *
 * A run cancelled before it ever started has no `runId`, and projects nothing.
 *
 * The agent settles its tools through the router's `<name>_ok` Msgs, so this
 * needs the same router: without it those settles project to no `ToolSettled`.
 * `defineAgent(...).machine(input)` carries a projector built with its own, as
 * `events` beside `machine` and `interpret`.
 *
 * Each outbox is projected once per projector (#355). A host that folds a Msg
 * of its own leaves `state.lifecycle` as the
 * previous agent transition left it, and that transition's notes are not
 * projected a second time.
 *
 * The runtime supplies the outgoing command for each live model call.
 * When called directly with only a Msg and State, the wired projector instead
 * rebuilds the prompt using the agent's builder.
 *
 * @typeParam R     Tool result type.
 * @typeParam T     The router's tool defs, when one is wired.
 */
export function agentEvents<R, T extends AnyToolDef = never>(opts?: {
  readonly tools?: ToolRouter<T>;
  /**
   * Pure prompt builder for direct projection from a Msg and State. Omitting
   * it gives live `BrainStarted` events a null payload when no Cmd is supplied.
   */
  readonly payloadOf?: (state: AgentState<R>, purpose: string) => unknown;
}): (
  msg: AgentMachineMsg | ToolMsg<T>,
  state: AgentState<R>,
) => readonly AgentEvent<R>[] {
  const tools = opts?.tools;
  const payloadOf = opts?.payloadOf ?? (() => null);
  // The outboxes this projector has already projected (#355). A transition
  // that notes anything builds a fresh outbox array, and one that enters an
  // agent verb with a non-empty outbox empties it into a fresh one, so an
  // outbox array belongs to exactly one transition. A host that embeds the
  // verbs and folds a Msg of its own leaves the agent slice — and so this
  // array — untouched, and it must not project the same notes again.
  const projected = new WeakSet<readonly AgentLifecycleNote[]>();
  const project = (
    msg: AgentMachineMsg | ToolMsg<T>,
    state: AgentState<R>,
    cmds: readonly Cmd[] = [],
  ) => {
    const events: AgentEvent<R>[] = [];
    // Boot leaves a retry wait untouched, including its saved outbox from the
    // failure that armed it. A fresh projector must not publish that note again.
    if (msg._tag === MsgType.AgentBoot && isAwaitingRetry(state)) return events;
    const run = state.run;
    const runId = run.phase === "idle" ? null : run.runId;
    if (runId === null) return events;
    const nudge = state.lifecycle?.find(
      (note) => note.kind === "nudge_recorded",
    )?.text;
    // An outbox this projector has already seen belongs to an earlier
    // transition, so it witnesses nothing about this Msg.
    const outbox = state.lifecycle ?? [];
    const fresh = outbox.length > 0 && !projected.has(outbox);
    // The Msg-shaped events are the ones the reducer witnessed folding: a late
    // answer to a call the run no longer waits on, or a settle for a run that
    // has ended, is ignored by the reducer and so projects nothing here.
    const routed = tools === undefined ? null : tools.outcomeOf(msg);
    if (routed !== null) {
      // A router-settled tool: its `_ok` is the public ToolSettled; its
      // `_err` is noted by the reducer and projected below.
      if (
        routed.outcome.kind === "ok" &&
        fresh &&
        outbox.some(
          (note) =>
            note.kind === "tool_settled" && note.callId === routed.callId,
        )
      ) {
        events.push({
          _tag: "ToolSettled",
          runId,
          // The router claimed it, so it is one of its settled Msgs.
          at: (msg as ToolMsg<T>).at,
          callId: routed.callId,
          result: routed.outcome.result as R,
        });
      }
    } else {
      projectOwn(
        msg as AgentMachineMsg,
        runId,
        events,
        fresh ? outbox : [],
        nudge,
      );
    }
    if (!fresh) return events;
    projected.add(outbox);
    for (const note of outbox) {
      const event = projectNote<R>(note, runId, state, cmds, payloadOf);
      if (event !== null) events.push(event);
    }
    return events;
  };
  return Object.assign(project, {
    [projectCommitted]: project,
    [recoveredDelivery]: projectRecoveredDelivery<R>,
  });
}

// Recovery hands over each owed Cmd just before interpretation. Its input is
// the actual request, even if later commits cleared the lifecycle outbox.
function projectRecoveredDelivery<R>(
  cmd: Cmd,
  state: AgentState<R>,
  at: number,
): readonly AgentEvent<R>[] {
  const { run } = state;
  const runId = run.phase === "idle" ? null : run.runId;
  if (runId === null) return [];
  if (cmd._tag === MsgType.ResilientRun || cmd._tag === MsgType.CompactRun) {
    const { key, input } = cmd as AgentLlmRunCmd | AgentCompactRunCmd;
    const slice =
      key === COMPACTION_PURPOSE ? state.compaction : state.resilience;
    return [
      {
        _tag: "BrainStarted",
        runId,
        at,
        turn: state.conversation?.turnCount ?? 0,
        purpose: key,
        attempt: (slice.retry[key]?.attempt ?? 0) + 1,
        payload: input.payload,
      },
    ];
  }
  if (!("callId" in cmd)) return [];
  const call = state.tools.running.find((call) => call.callId === cmd.callId);
  return call === undefined
    ? []
    : [
        {
          _tag: "ToolStarted",
          runId,
          at,
          callId: call.callId,
          name: call.name,
          args: call.args,
        },
      ];
}

/** The `TurnSettled` for one settled turn — `usage` beside it only when reported. PURE. */
function turnSettled<R>(
  turn: AgentTurn,
  runId: string,
  at: number,
  nudge?: string,
): AgentEvent<R> {
  return {
    _tag: "TurnSettled",
    runId,
    at,
    turn,
    ...(turn.usage === undefined ? {} : { usage: turn.usage }),
    ...(nudge === undefined ? {} : { nudge }),
  };
}

// One outbox note → its public event. `run_ended` reads the ending off the
// post-transition state through `status`, the same channel `runtime.result()`
// callers read, so `RunDone` and `status` never disagree about how a run ended.
function projectNote<R>(
  note: AgentLifecycleNote,
  runId: string,
  state: AgentState<R>,
  cmds: readonly Cmd[],
  payloadOf: (state: AgentState<R>, purpose: string) => unknown,
): AgentEvent<R> | null {
  switch (note.kind) {
    case "nudge_recorded":
    case "turn_settled":
    case "tool_settled":
    case "compaction_settled":
      return null;
    case "compaction_disabled":
      return {
        _tag: "CompactionDisabled",
        runId,
        at: note.at,
        consecutiveFailures: note.consecutiveFailures,
      };
    case "brain_started": {
      const cmd = cmds.find(
        (cmd): cmd is AgentLlmRunCmd | AgentCompactRunCmd =>
          (cmd._tag === MsgType.ResilientRun ||
            cmd._tag === MsgType.CompactRun) &&
          "key" in cmd &&
          cmd.key === note.purpose,
      );
      return {
        _tag: "BrainStarted",
        runId,
        at: note.at,
        turn: note.turn,
        purpose: note.purpose,
        attempt: note.attempt,
        payload:
          cmd === undefined
            ? payloadOf(state, note.purpose)
            : cmd.input.payload,
      };
    }
    case "brain_failed":
      return {
        _tag: "BrainFailed",
        runId,
        at: note.at,
        turn: note.turn,
        purpose: note.purpose,
        attempt: note.attempt,
        error: note.error,
        retrying: note.retrying,
      };
    case "tool_started":
      return {
        _tag: "ToolStarted",
        runId,
        at: note.at,
        callId: note.call.callId,
        name: note.call.name,
        args: note.call.args,
      };
    case "tool_failed":
      return {
        _tag: "ToolFailed",
        runId,
        at: note.at,
        callId: note.call.callId,
        name: note.call.name,
        failure: note.failure,
      };
    case "run_ended": {
      const status = endedStatus(state);
      return status === null
        ? null
        : { _tag: "RunDone", runId, at: note.at, status };
    }
  }
}

// The agent's own Msg union, projected exhaustively. A Msg the router did not
// claim is one of these: `ToolMsg<T>` and `AgentMachineMsg` are disjoint on
// `_tag`, which the cast at the one call site records.
function projectOwn<R>(
  msg: AgentMachineMsg,
  runId: string,
  events: AgentEvent<R>[],
  notes: readonly AgentLifecycleNote[],
  nudge?: string,
): void {
  switch (msg._tag) {
    case MsgType.ResilientOk:
      // The PRIVATE brain-call settle Msg → the public TurnSettled, when the
      // reducer folded it. Its `value.output` is the parsed `AgentTurn`.
      if (notes.some((note) => note.kind === "turn_settled")) {
        events.push(turnSettled(msg.value.output, runId, msg.at, nudge));
      }
      break;
    case MsgType.CompactOk: {
      // The summary, when the reducer folded it: the note says how many turns
      // it replaced, the Msg carries what the summarize call answered.
      const settled = notes.find((note) => note.kind === "compaction_settled");
      if (settled?.kind === "compaction_settled") {
        const { summary, usage, model } = msg.result.output;
        events.push({
          _tag: "CompactionSettled",
          runId,
          at: settled.at,
          folded: settled.folded,
          summary,
          ...(usage === undefined ? {} : { usage }),
          ...(model === undefined ? {} : { model }),
        });
      }
      break;
    }
    // start / boot / cancel / timer / the failures carry no Msg-shaped event.
    // What they start, fail or end is noted by the reducer and projected off
    // `state.lifecycle`. (No `default`: the switch is exhaustive over the Msg
    // discriminant, so a new Msg variant forces a decision here at compile
    // time.)
    case MsgType.AgentStart:
    case MsgType.AgentCancel:
    case MsgType.ResilientErr:
    case MsgType.CompactErr:
    case "deadline_exceeded":
    case MsgType.AgentBoot:
      break;
  }
}
