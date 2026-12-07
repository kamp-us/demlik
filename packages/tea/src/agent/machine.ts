/**
 * @demlik/tea/agent — the wired-machine surface.
 *
 * The Cmd / Msg vocabulary the agent speaks, the handle interface `createAgent`
 * returns (`AgentKnob` / `AgentToMachine`), the do↔agent boot port, the
 * semantic lifecycle event stream + its projector (`agentEvents`), and the two
 * pure wiring helpers `mergeInterpret` / `liftAgent`. The reducer core (the
 * `createAgent` factory that implements this surface) lives in `./index`.
 */

import type { Cmd, Interpret, Machine, Subscribe } from "../index";
import type { MonitoredRunCmd } from "../internal/flow/monitored-run";
import type {
  LlmCall,
  LlmFailMsg,
  LlmOk,
  LlmRunCmd,
  LlmSucceedMsg,
  LlmTimerMsg,
} from "../internal/llm-call";
import type { deadline } from "../internal/resilience/deadline";
import type { resilientCall } from "../internal/resilience/resilient-call";
import { MsgType } from "../protocol";
import type {
  AgentCompactErrMsg,
  AgentCompactOkMsg,
  AgentCompactRunCmd,
  CompactInterpret,
} from "./compaction";
import { currentStage, freshConversation } from "./internal";
import { endedStatus } from "./status-table";
import type {
  AnyToolDef,
  ToolRouter,
  ToolsCtx,
  WiredToolCmd,
  WiredToolMsg,
} from "./tool";
import type {
  AgentConfigCore,
  AgentEndedStatus,
  AgentLifecycleNote,
  AgentState,
  AgentStateOf,
  AgentTurn,
  ToolFailure,
  TurnUsage,
} from "./types";

/** An agent's `payloadOf` ({@link AgentConfigCore.payloadOf}): its brain-call request, built from the state. */
type PayloadOf<Stage, R> = NonNullable<
  AgentConfigCore<Stage, never, Record<never, AgentTurn>, R>["payloadOf"]
>;

// ===========================================================================
// Cmds + Msgs the agent speaks. Generic over the composed wrappers' shapes.
// ===========================================================================

/** The brain-call effect Cmd, inherited from `../llm-call`. */
export type AgentLlmRunCmd<P extends string> = LlmRunCmd<P>;

/**
 * The Cmd union the agent emits, as a CLOSED discriminated union (precise `TC`,
 * not the open `Cmd`) so `Interpret<M, AgentCmd<P, TC>, Ctx>` maps each key
 * precisely and `toMachine` merges the interpret halves with no laundering cast:
 *
 *   - `AgentLlmRunCmd<P>`     — the brain-call run Cmd (`resilient_run`), folded
 *                              by the wired `brainHandlers` handler.
 *   - `MonitoredRunCmd<unknown>` — the durable checkpoint write the monitored-run
 *                              slice emits, present in the union ONLY when
 *                              checkpointing is on (`Snap = true`). With
 *                              checkpointing off the monitored-run slice never
 *                              emits a `snapshot_write` Cmd, so it is config-derived
 *                              OUT of the emitted set — the consumer is never asked
 *                              to interpret a Cmd that can never fire.
 *   - `TC`                    — the consumer's per-tool effect, mapped to the
 *                              consumer's own tool interpret handler.
 *
 * `Snap` defaults to `true` so the verb-internal usage (which forwards whatever
 * monitored-run emits) and the published type stay a safe superset; the wired
 * machine `toMachine` returns is parametrized on the overload-fixed `Snap` so its
 * Cmd set is exact (`MonitoredRunCmd` present only when checkpointing is on).
 */
export type AgentCmd<
  P extends string,
  TC extends Cmd = Cmd,
  Snap extends boolean = true,
  Compact extends boolean = true,
> =
  | AgentLlmRunCmd<P>
  | (Snap extends true ? MonitoredRunCmd<unknown> : never)
  | (Compact extends true ? AgentCompactRunCmd : never)
  | TC;

/**
 * The CONFIG-DERIVED snapshot obligation on `toMachine`'s `toolInterpret`.
 * Resolves on the `Snap` discriminant the snapshotting overload of `createAgent`
 * fixes (`true` checkpointing-on / `false` off):
 *
 *   - checkpointing ON  → a REQUIRED `snapshot_write` handler
 *     (`Interpret<M, MonitoredRunCmd<unknown>, Ctx>`). A real checkpoint write
 *     MUST be wired — the agent never defaults it to a no-op.
 *   - checkpointing OFF → `{ snapshot_write?: never }`. The handler is FORBIDDEN:
 *     the Cmd is config-derived out of the emitted set, so wiring it would be
 *     dead code. The consumer cannot even mention `snapshot_write`.
 *
 * This is the type that kills the `snapshot_write: async () => undefined`
 * ceremony: the obligation is present in the contract EXACTLY when the Cmd can
 * fire, never as a silent gap the agent backfills.
 */
export type SnapshotInterpret<
  M extends { _tag: string },
  Snap extends boolean,
  Ctx,
> = Snap extends true
  ? Interpret<M, MonitoredRunCmd<unknown>, Ctx>
  : { readonly snapshot_write?: never };

/**
 * The `toMachine` signature. It returns a `Wired`: the machine and, beside it,
 * the merged `interpret` table and the `deadline` runner its one Sub needs — a
 * machine carries no handlers (#278, #279), so it is run as
 * `run(wired.machine, { ...wired, ctx })`. Parametrized on the `Snap` + `Compact` discriminants
 * so the snapshotting / compaction overloads of `createAgent` hand back the right
 * obligations. The `toolInterpret` requires (ON) or forbids (OFF) the
 * `snapshot_write` handler via {@link SnapshotInterpret} and the `compact_run` handler
 * via {@link CompactInterpret}, and the machine's Cmd type is the config-derived
 * `AgentCmd<P, TC, Snap, Compact>`.
 *
 * `tools` is a `toolRouter`: its handlers are merged in, its settled
 * `<name>_ok` / `<name>_err` Msgs join the machine's `M` and fold into the
 * conversation, and its Cmds leave the `toolInterpret` obligation — a consumer
 * whose `toolOf` is the router's supplies only the snapshot / compaction handlers.
 * With no router (`T = never`) every type here reads exactly as before.
 */
export type AgentToMachine<
  Stage,
  P extends string,
  O extends Record<P, AgentTurn>,
  R,
  TC extends Cmd,
  Snap extends boolean,
  Compact extends boolean,
  D = never,
> = <Ctx = object, T extends AnyToolDef = never>(opts?: {
  readonly tools?: ToolRouter<T>;
  readonly toolInterpret?: Interpret<
    AgentMachineMsg<P, O, R> | WiredToolMsg<T>,
    Exclude<TC, WiredToolCmd<T>>,
    Ctx
  > &
    SnapshotInterpret<AgentMachineMsg<P, O, R> | WiredToolMsg<T>, Snap, Ctx> &
    CompactInterpret<AgentMachineMsg<P, O, R> | WiredToolMsg<T>, Compact, Ctx>;
}) => {
  readonly machine: Machine<
    AgentStateOf<Stage, P, O, R, D>,
    AgentMachineMsg<P, O, R> | WiredToolMsg<T>,
    AgentCmd<P, TC, Snap, Compact>,
    deadline.Subs,
    Ctx & ToolsCtx<T>
  >;
  readonly interpret: Interpret<
    AgentMachineMsg<P, O, R> | WiredToolMsg<T>,
    AgentCmd<P, TC, Snap, Compact>,
    Ctx & ToolsCtx<T>
  >;
  readonly subscribe: Subscribe<
    AgentMachineMsg<P, O, R> | WiredToolMsg<T>,
    deadline.Subs,
    Ctx & ToolsCtx<T>
  >;
};

/**
 * The agent handle `createAgent` returns — the uniform verb contract every tea
 * composition exposes, plus the wired `toMachine` and `brainInterpret`, the
 * brain call's handler for a consumer wiring the verbs by hand. `Snap` flows
 * ONLY into `toMachine`'s `toolInterpret` obligation
 * (the snapshot derivation); every verb is snapshot-agnostic. The model
 * message shape `Msg` does not appear on the handle's surface (it is internal to the
 * brain call's loader), so it is not a type parameter here — only `createAgent`
 * carries it, to thread the config's `loadMessages` / `model` ports.
 */
export interface AgentKnob<
  Stage,
  P extends string,
  O extends Record<P, AgentTurn>,
  R,
  TC extends Cmd,
  Snap extends boolean,
  Compact extends boolean,
  D = never,
> {
  readonly init: () => AgentStateOf<Stage, P, O, R, D>;
  /**
   * Start the run `runId`: seed the pipeline and a fresh conversation, zero the
   * run's usage, clear its output and failure, and fire the first brain call.
   * The `runId` is the run's identity, so a start for the run the State already
   * holds, in any phase, is a repeat: it returns that State itself and no
   * commands. That is what makes a retried or concurrent start request safe.
   * Only a State with no run, or a different `runId`, starts a run.
   */
  readonly start: AgentVerb1<
    Stage,
    P,
    O,
    R,
    TC,
    [runId: string, at: number],
    D
  >;
  readonly turn: AgentVerb1<
    Stage,
    P,
    O,
    R,
    TC,
    [result: AgentTurn, at: number],
    D
  >;
  readonly toolOk: AgentVerb1<
    Stage,
    P,
    O,
    R,
    TC,
    [callId: string, result: R, at: number],
    D
  >;
  /**
   * A bare `reason` string still works and settles an untagged failure — the
   * hand-wired shape this verb has always had. Hand it a whole `ToolFailure`
   * instead to keep the `{ _tag, …payload }` beside that reason, which is what
   * `onToolError` and any host code discriminating on `_tag` then read (#115).
   */
  readonly toolErr: AgentVerb1<
    Stage,
    P,
    O,
    R,
    TC,
    [callId: string, failure: string | ToolFailure, at: number],
    D
  >;
  readonly succeed: AgentVerb1<
    Stage,
    P,
    O,
    R,
    TC,
    [msg: AgentLlmOkMsg<P, O>, at: number],
    D
  >;
  readonly fail: AgentVerb1<
    Stage,
    P,
    O,
    R,
    TC,
    [msg: AgentLlmErrMsg<P>, at: number],
    D
  >;
  readonly compactOk: AgentVerb1<
    Stage,
    P,
    O,
    R,
    TC,
    [key: string, msg: AgentCompactOkMsg, at: number],
    D
  >;
  readonly compactErr: AgentVerb1<
    Stage,
    P,
    O,
    R,
    TC,
    [key: string, msg: AgentCompactErrMsg, at: number],
    D
  >;
  readonly onTimer: AgentVerb1<Stage, P, O, R, TC, [msg: AgentTimerMsg], D>;
  readonly boot: AgentVerb1<Stage, P, O, R, TC, [at: number], D>;
  /**
   * Whether the run has ended: `done`, `failed` (a guard's `failure` counts,
   * though `run.phase` stays `running`) or `cancelled`. Hand it to `run` as
   * `terminal`.
   */
  readonly isSettled: (s: AgentStateOf<Stage, P, O, R, D>) => boolean;
  readonly currentStage: (
    s: AgentStateOf<Stage, P, O, R, D>,
  ) => Stage | undefined;
  readonly brainCall: (s: AgentStateOf<Stage, P, O, R, D>) => LlmCall<P>;
  readonly subs: (
    s: AgentStateOf<Stage, P, O, R, D>,
  ) => readonly deadline.Sub[];
  readonly toMachine: AgentToMachine<Stage, P, O, R, TC, Snap, Compact, D>;
  /**
   * The brain call's `resilient_run` handler — the one `toMachine` wires. Its
   * Cmd is `Cmd.define`d, so it returns an outcome and the engine mints the
   * `resilient_run_ok` / `resilient_run_err` Msg that `succeed` / `fail` fold
   * (ADR 0021). List `AgentKnob`'s brain Cmd def in `cmds` when you hand-wire.
   */
  readonly brainInterpret: () => Interpret<
    AgentLlmOkMsg<P, O> | AgentLlmErrMsg<P>,
    AgentLlmRunCmd<P>,
    unknown
  >;
  /** The brain call's `Cmd.define`d run Cmd def — list it in `cmds` when you hand-wire. */
  readonly brain: resilientCall.RunCmdDef<LlmCall<P>, LlmOk<P, O>>;
}

/** A verb taking the state + `Args`, returning the agent's `[State, Cmd[]]` tuple. */
type AgentVerb1<
  Stage,
  P extends string,
  O extends Record<P, AgentTurn>,
  R,
  TC extends Cmd,
  Args extends readonly unknown[],
  D = never,
> = (
  s: AgentStateOf<Stage, P, O, R, D>,
  ...args: Args
) => readonly [AgentStateOf<Stage, P, O, R, D>, readonly AgentCmd<P, TC>[]];

/** The brain-call SUCCESS settle Msg, inherited from `../llm-call`. */
export type AgentLlmOkMsg<
  P extends string,
  O extends Record<P, unknown>,
> = LlmSucceedMsg<P, O>;
/**
 * The brain-call FAILURE settle Msg, inherited from `../llm-call` — the engine
 * mints it from the brain handler's outcome and it drives the agent's `fail` verb, which backs off via the retry ladder rather than
 * ending the run.
 */
export type AgentLlmErrMsg<P extends string> = LlmFailMsg<P>;

/**
 * The timer Msg (retry + safety deadline) — `deadline.Exceeded`, the shared
 * shape of both composed wrappers' timer Msgs (`LlmTimerMsg` and `MonitoredRunTimerMsg`
 * are both `deadline.Exceeded`). One Msg variant covers both timers; `onTimer`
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
export type AgentMachineMsg<P extends string, O extends Record<P, unknown>, R> =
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
  | AgentLlmOkMsg<P, O>
  | AgentLlmErrMsg<P>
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
  // the resilient-call / llm-call / monitored-run gold standards wire it.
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
 * @typeParam P     Brain-call purposes.
 * @typeParam O     Per-purpose outputs (bound to `AgentTurn`, the agentic shape).
 * @typeParam R     Tool result type.
 * @typeParam Stage Pipeline stage type.
 * @typeParam T     The router's tool defs, when one is wired.
 */
export function agentEvents<
  Stage,
  P extends string,
  O extends Record<P, AgentTurn>,
  R,
  T extends AnyToolDef = never,
>(opts?: {
  readonly tools?: ToolRouter<T>;
  /**
   * The agent's own `payloadOf`, which `BrainStarted.payload` is rebuilt with.
   * An in-flight brain call keeps no payload on the state (the agent attaches
   * it to the run Cmd it emits), so the projector builds it again from the
   * post-transition state. Omit → `BrainStarted.payload` is `null`.
   */
  readonly payloadOf?: PayloadOf<Stage, R>;
}): (
  msg: AgentMachineMsg<P, O, R> | WiredToolMsg<T>,
  state: AgentState<Stage, P, O, R>,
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
        projectOwn(
          msg as AgentMachineMsg<P, O, R>,
          runId,
          events,
          refused,
          nudge,
        );
      }
    }
    const outbox = state.lifecycle ?? [];
    if (outbox.length === 0 || projected.has(outbox)) return events;
    projected.add(outbox);
    for (const note of outbox) {
      const event = projectNote<Stage, P, O, R>(
        note,
        runId,
        state,
        opts?.payloadOf,
      );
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
function projectNote<Stage, P extends string, O extends Record<P, unknown>, R>(
  note: AgentLifecycleNote,
  runId: string,
  state: AgentState<Stage, P, O, R>,
  payloadOf: PayloadOf<Stage, R> | undefined,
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
        payload: inFlightPayload(state, note.purpose, payloadOf),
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

// The request `payload` of the brain call in flight under `key` (#354). Neither
// a `brain_started` note nor the resilient slice keeps a copy of it: the slice
// keeps the in-flight input with `payload: null`, and the payload is a pure
// function of what the post-transition state already holds (its stage,
// conversation and instructions), so the projector rebuilds it with the agent's
// own `payloadOf`, as the agent does for the Cmd it emits. Every verb that
// notes one ends its transition on the `llm.attempt` that put the call
// `running` (or `waiting_retry`). The `null` arm is unreachable while that
// holds, and stays silent rather than inventing a request if it ever stops
// holding.
function inFlightPayload<
  Stage,
  P extends string,
  O extends Record<P, unknown>,
  R,
>(
  state: AgentState<Stage, P, O, R>,
  key: string,
  payloadOf: PayloadOf<Stage, R> | undefined,
): unknown {
  const call = state.resilience.calls[key];
  if (call?.phase !== "running" && call?.phase !== "waiting_retry") return null;
  return payloadOf === undefined
    ? null
    : payloadOf(
        currentStage(state),
        state.conversation ?? freshConversation<R>(),
        state.instructions ?? null,
      );
}

// The agent's own Msg union, projected exhaustively. A Msg the router did not
// claim is one of these: `WiredToolMsg<T>` and `AgentMachineMsg` are disjoint on
// `_tag`, which the cast at the one call site records.
function projectOwn<P extends string, O extends Record<P, AgentTurn>, R>(
  msg: AgentMachineMsg<P, O, R>,
  runId: string,
  events: AgentEvent<R>[],
  refused: ReadonlySet<string>,
  nudge?: string,
): void {
  switch (msg._tag) {
    case MsgType.ResilientOk:
      // The PRIVATE brain-call settle Msg → the public TurnSettled. Its
      // `value.output` is the parsed `AgentTurn` (the `O extends Record<P,
      // AgentTurn>` bound pins every purpose's output to an `AgentTurn`, the
      // same reasoning `state.output` relies on, #46/#48).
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

/**
 * Join two `Interpret` dictionaries over DISJOINT Cmd subsets `A` and `B` (over
 * the same Msg union `M` and Ctx) into the full `Interpret<M, A | B, Ctx>`. The
 * agent uses it to merge the consumer's per-tool / snapshot interpret (`A`) with
 * the agent-owned brain-call handler (`B = AgentLlmRunCmd`) into the wired
 * machine's single interpret table.
 *
 * The runtime result is exactly the spread of the two key-disjoint records. The
 * single `as` is a SOUND mapped-type identity, not a laundering cast: `Interpret`
 * is a homomorphic mapped type keyed by `Cmd["_tag"]`, so
 * `Interpret<M, A, Ctx> & Interpret<M, B, Ctx>` IS `Interpret<M, A | B, Ctx>`
 * (`(A | B)["_tag"] = A["_tag"] | B["_tag"]`). TypeScript does not reduce that
 * intersection of two GENERIC mapped types on its own, so the equality is
 * asserted ONCE here — preserving `M` and `Ctx` exactly — rather than smuggled
 * through `as unknown as Interpret<...>` at every wiring site. Pure.
 */
export function mergeInterpret<
  M extends { _tag: string },
  A extends Cmd,
  B extends Cmd,
  Ctx,
>(
  a: Interpret<M, A, Ctx> | undefined,
  b: Interpret<M, B, Ctx>,
): Interpret<M, A | B, Ctx> {
  return { ...(a ?? {}), ...b } as Interpret<M, A | B, Ctx>;
}

/**
 * Lift an agent result `[slice, cmds]` into a host `[State, cmds]` where the slice
 * lives at `state.agent`. Convenience for a host that nests the agent slice
 * under a named field; the single-slice host uses the verbs' tuple directly.
 * PURE — a thin record rebuild, no clock / RNG.
 */
export function liftAgent<
  S extends { agent: AgentState<Stage, P, O, R> },
  Stage,
  P extends string,
  O extends Record<P, unknown>,
  R,
  C extends Cmd,
>(
  state: S,
  [slice, cmds]: readonly [AgentState<Stage, P, O, R>, readonly C[]],
): readonly [S, readonly C[]] {
  return [{ ...state, agent: slice }, cmds];
}
