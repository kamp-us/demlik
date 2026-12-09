/**
 * @demlik/tea/agent — the wired-machine surface.
 *
 * The Cmd / Msg vocabulary the agent speaks, the handle interface `createAgent`
 * returns (`AgentKnob` / `AgentToMachine`), the do↔agent boot port, the
 * semantic lifecycle event stream + its projector (`agentEvents`), and the two
 * pure wiring helpers `mergeInterpret` / `liftAgent`. The reducer core (the
 * `createAgent` factory that implements this surface) lives in `./index`.
 */

import type { Cmd } from "../index";
import type {
  LlmFailMsg,
  LlmRunCmd,
  LlmSucceedMsg,
  LlmTimerMsg,
} from "../internal/llm-call";
import { MsgType } from "../protocol";
import type {
  AgentCompactErrMsg,
  AgentCompactOkMsg,
  AgentCompactRunCmd,
} from "./compaction";
import { endedStatus } from "./status-table";
import type { AnyToolDef, ToolRouter, WiredToolMsg } from "./tool";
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

/** The brain-call effect Cmd, inherited from `../llm-call`. */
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
 *   - `TC`                    — the consumer's per-tool effect, mapped to the
 *                              consumer's own tool interpret handler.
 */
export type AgentCmd<TC extends Cmd = Cmd> =
  | AgentLlmRunCmd
  | AgentCompactRunCmd
  | TC;

/** The brain-call SUCCESS settle Msg, inherited from `../llm-call`. */
export type AgentLlmOkMsg = LlmSucceedMsg<"act", { readonly act: AgentTurn }>;
/**
 * The brain-call FAILURE settle Msg, inherited from `../llm-call` — the engine
 * mints it from the brain handler's outcome and it drives the agent's `fail` verb, which backs off via the retry ladder rather than
 * ending the run.
 */
export type AgentLlmErrMsg = LlmFailMsg<"act">;

/**
 * The timer Msg (retry + safety deadline) — `deadline.Exceeded`, the shared
 * shape of both timers' Msgs (`LlmTimerMsg` and the run's watchdog Msg are
 * both `deadline.Exceeded`). One Msg variant covers both timers; `onTimer`
 * disambiguates by deadline id. This is also the machine Msg the
 * `subscribeDeadline` runner dispatches directly (no wrapping), matching the
 * sibling gold standard.
 */
export type AgentTimerMsg = LlmTimerMsg;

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
 * The agent machine's Msg union — one variant per reducer entry point. A
 * consumer using `toMachine` dispatches `agent_start` to begin and `agent_tool_ok`
 * / `agent_tool_err` to route settled tools back; the brain-call settle Msgs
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
 * `turn` verb remains on the handle for the consumer that wires the verbs by hand
 * (manual wiring), but it is not part of the one wired machine's Msg surface.
 */
export type AgentMachineMsg<R> =
  | {
      readonly _tag: typeof MsgType.AgentStart;
      readonly runId: string;
      readonly at: number;
    }
  | {
      readonly _tag: typeof MsgType.AgentToolOk;
      readonly callId: string;
      readonly result: R;
      readonly at: number;
    }
  | {
      readonly _tag: typeof MsgType.AgentToolErr;
      readonly callId: string;
      readonly reason: string;
      readonly at: number;
    }
  // The brain-call settle Msgs the engine mints from `brainHandlers`' outcome
  // (ADR 0021) — `resilient_run_ok` runs `succeed` (reset retry + fold the
  // turn), `resilient_run_err` runs `fail` (back off via retry). This is the
  // inherited llm-call settle shape.
  | AgentLlmOkMsg
  | AgentLlmErrMsg
  // The compaction settle Msgs RE-ENTER from the compaction interpret handler
  // — `compact_ok` folds the summary back (drops the oldest N turns +
  // their tool records, then fires the next brain call), `compact_err` backs off
  // via the compaction slice's retry or — on exhaustion — proceeds without
  // compacting (errors are data). Dedicated discriminants, re-keyed off the
  // composed resilient settle at the handler boundary.
  | AgentCompactOkMsg
  | AgentCompactErrMsg
  // The timer Msg is `deadline.Exceeded` itself (not wrapped) so the
  // `subscribeDeadline` runner dispatches it straight into `update`, exactly as
  // the resilient-call / llm-call / run gold standards wire it.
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
 * vocabulary: where the old code switched on `resilient_ok` / `agent_tool_ok`
 * (the inherited resilient-call / tool-fan-out plumbing) off the raw `observe`
 * firehose, a consumer now folds these named events. The private Msg names live
 * ONLY inside `agentEvents` (the projector) — they appear nowhere in this union
 * or any exported type, so a UI built on `TurnSettled` does not break the day
 * the retry plumbing is renamed.
 *
 * Every event carries the run's `runId` and the `at` of the transition that
 * produced it. `runId` is the one the host passed to `agent_start` and it lives
 * on the durable Model, so a run killed and resumed from its `Store` reports
 * the same id on both sides of the kill (#331).
 *
 *   - `BrainStarted` — a brain call was issued for conversation turn `turn`,
 *     with the request's `purpose`, `model` and `payload`. Once per turn: a
 *     retry of the same turn is not a new start, a cold-wake `boot` that
 *     re-fires it is.
 *   - `TurnSettled` — a brain turn settled (the model produced an `AgentTurn`).
 *     Carries the parsed `turn`, and — when the provider reported one — that
 *     call's `usage` beside it (#332), so a progress surface reads the context
 *     size without digging into the turn.
 *   - `ToolStarted` — a tool call was issued: launched with its batch, a
 *     queued call backfilling a freed slot, or re-fired by `boot`. A laddered
 *     retry is not a new start.
 *   - `ToolSettled` — a tool call settled OK, with the `callId` and `result`.
 *   - `ToolFailed` — a tool call ended on the failure the model will read: its
 *     own error, a spent retry budget, or its timeout. `failure` is the
 *     `{ kind, reason, _tag? }` the conversation keeps.
 *   - `RunDone` — the run ended, once. `status` says how: `done` with the
 *     terminal turn, `failed` with the unified failure, or `cancelled`.
 */
export type AgentEvent<R> =
  | (AgentEventHead & {
      readonly _tag: "BrainStarted";
      readonly turn: number;
      readonly purpose: string;
      readonly model: string | null;
      readonly payload: unknown;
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
 *   1. The Msg. `resilient_run_ok` → `TurnSettled`, `agent_tool_ok` (or a
 *      router's `<name>_ok`) → `ToolSettled`. This is the ONE place the
 *      agent's PRIVATE Msg names are read; the switch is total over the Msg
 *      union, so a private name never escapes into `AgentEvent`.
 *   2. The transition's lifecycle outbox, `state.lifecycle` — what the reducer
 *      noted as it started a brain call or a tool, failed a tool, or ended the
 *      run. These cannot be read off `(msg, state)`: a brain call issued after
 *      a batch drains, a queued tool backfilling a slot, a timeout the ladder
 *      settled and the transition that ended the run all leave a state that
 *      looks like the one before (#331).
 *
 * So a turn that asks for tools reads `TurnSettled`, then one `ToolStarted`
 * per launched call; the last tool of a batch reads `ToolSettled` (or
 * `ToolFailed`), then the next `BrainStarted`; and the final turn reads
 * `TurnSettled`, then `RunDone`.
 *
 * A `ToolSettled` is gated on `state.refusedCalls` (#145): a call whose public
 * outcome was already a failure — the ladder's `timeout` / `retry_exhausted`,
 * or the tool's own error — never emits a success here, however late its
 * abandoned attempt resolves. Both settle arms read the same list, so a
 * router-wired agent and a fan-out-wired one are silent on the same calls.
 * A cancelled run's Msg-shaped events are closed the same way — a tool that
 * was in flight when the abort landed pushes nothing — while the cancel's own
 * `RunDone` still comes through, because it is noted, not Msg-shaped.
 *
 * A run cancelled before it ever started has no `runId`, and projects nothing.
 *
 * A machine wired with `toMachine({ tools })` settles tools through the
 * router's `<name>_ok` Msgs instead of `agent_tool_ok`; pass the same router
 * here so those settles project to `ToolSettled` too.
 *
 * Each outbox is projected once per projector (#355). A host that wires the
 * verbs by hand and folds a Msg of its own leaves `state.lifecycle` as the
 * previous agent transition left it, and that transition's notes are not
 * projected a second time.
 *
 * Reads only the passed `(msg, state)` and the set of outboxes it has already
 * projected; no clock, no RNG, no throw.
 *
 * @typeParam R     Tool result type.
 * @typeParam T     The router's tool defs, when one is wired.
 */
export function agentEvents<R, T extends AnyToolDef = never>(opts?: {
  readonly tools?: ToolRouter<T>;
}): (
  msg: AgentMachineMsg<R> | WiredToolMsg<T>,
  state: AgentState<R>,
) => readonly AgentEvent<R>[] {
  const tools = opts?.tools;
  // The outboxes this projector has already projected (#355). A transition
  // that notes anything builds a fresh outbox array, and one that enters an
  // agent verb with a non-empty outbox empties it into a fresh one, so an
  // outbox array belongs to exactly one transition. A host that embeds the
  // verbs and folds a Msg of its own leaves the agent slice — and so this
  // array — untouched, and it must not project the same notes again.
  const projected = new WeakSet<readonly AgentLifecycleNote[]>();
  return (msg, state) => {
    const events: AgentEvent<R>[] = [];
    const run = state.run;
    const runId = run.phase === "idle" ? null : run.runId;
    if (runId === null) return events;
    const nudge = state.lifecycle?.find(
      (note) => note.kind === "nudge_recorded",
    )?.text;
    if (run.phase !== "cancelled" || nudge !== undefined) {
      // A call the ladder already settled is silent on EVERY public channel: the
      // fan-out drops its late value, and `state.refusedCalls` is what lets this
      // projector drop the matching event (#145). The `??` is the same
      // rehydration guard the reducer's own reader carries.
      const refused = new Set(state.refusedCalls ?? []);
      const routed = tools === undefined ? null : tools.outcomeOf(msg);
      if (routed !== null) {
        // A router-settled tool: its `_ok` is the public ToolSettled; its
        // `_err` is noted by the reducer and projected below.
        if (routed.outcome.kind === "ok" && !refused.has(routed.callId)) {
          events.push({
            _tag: "ToolSettled",
            runId,
            // The router claimed it, so it is one of its settled Msgs.
            at: (msg as WiredToolMsg<T>).at,
            callId: routed.callId,
            result: routed.outcome.result as R,
          });
        }
      } else {
        projectOwn(msg as AgentMachineMsg<R>, runId, events, refused, nudge);
      }
    }
    const outbox = state.lifecycle ?? [];
    if (outbox.length === 0 || projected.has(outbox)) return events;
    projected.add(outbox);
    for (const note of outbox) {
      const event = projectNote<R>(note, runId, state);
      if (event !== null) events.push(event);
    }
    return events;
  };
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
): AgentEvent<R> | null {
  switch (note.kind) {
    case "nudge_recorded":
      return null;
    case "brain_started":
      return {
        _tag: "BrainStarted",
        runId,
        at: note.at,
        turn: note.turn,
        purpose: note.purpose,
        model: note.model,
        payload: inFlightPayload(state, note.purpose),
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

// The request `payload` of the brain call in flight under `key` (#354). A
// `brain_started` note carries no copy of it, because the call is already on
// `state.resilience`: every verb that notes one ends its transition on the
// `llm.attempt` that put it there, so the post-transition state the projector
// reads holds it `running` (or `waiting_retry`, which keeps the same input).
// The `null` arm is unreachable while that holds, and stays silent rather than
// inventing a request if it ever stops holding.
function inFlightPayload<R>(state: AgentState<R>, key: string): unknown {
  const call = state.resilience.calls[key];
  return call?.phase === "running" || call?.phase === "waiting_retry"
    ? call.input.payload
    : null;
}

// The agent's own Msg union, projected exhaustively. A Msg the router did not
// claim is one of these: `WiredToolMsg<T>` and `AgentMachineMsg` are disjoint on
// `_tag`, which the cast at the one call site records.
function projectOwn<R>(
  msg: AgentMachineMsg<R>,
  runId: string,
  events: AgentEvent<R>[],
  refused: ReadonlySet<string>,
  nudge?: string,
): void {
  switch (msg._tag) {
    case MsgType.ResilientOk:
      // The PRIVATE brain-call settle Msg → the public TurnSettled. Its
      // `value.output` is the parsed `AgentTurn`.
      events.push(turnSettled(msg.value.output, runId, msg.at, nudge));
      break;
    case MsgType.AgentToolOk:
      // The PRIVATE tool-fan-out settle Msg → the public ToolSettled, unless
      // this `callId` already ended in a failure the model was told about: then
      // this is the abandoned attempt resolving late, and it is refused (#145).
      if (!refused.has(msg.callId)) {
        events.push({
          _tag: "ToolSettled",
          runId,
          at: msg.at,
          callId: msg.callId,
          result: msg.result,
        });
      }
      break;
    // start / boot / cancel / timer / the *_err arms / the compaction settles
    // carry no Msg-shaped event. What they start, fail or end is noted by the
    // reducer and projected off `state.lifecycle`. (No `default`: the switch is
    // exhaustive over the Msg discriminant, so a new Msg variant forces a
    // decision here at compile time.) Compaction is an internal optimization,
    // not a semantic lifecycle moment a UI folds, so its settles stay silent.
    case MsgType.AgentStart:
    case MsgType.AgentCancel:
    case MsgType.AgentToolErr:
    case MsgType.ResilientErr:
    case MsgType.CompactOk:
    case MsgType.CompactErr:
    case "deadline_exceeded":
    case MsgType.AgentBoot:
      break;
  }
}
