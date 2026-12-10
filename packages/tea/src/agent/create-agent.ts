/**
 * The agent's reducer core, `createAgent` — private to tea. `defineAgent` is
 * the one public builder, and it builds on this. A durable, crash-recoverable
 * AI agent that drives the classic loop `llm → tools → fold → llm` until the
 * model stops asking for tools.
 *
 * This generalizes a production audit agent: the domain specifics are stripped,
 * and what remains — the loop, the durability, the boot-reconcile crash
 * recovery, the serial-vs-fanned tool dispatch — is yours. The consumer
 * supplies the only things that are genuinely domain: the tools (a
 * `toolRouter`), the prompts, and the model.
 * `createAgent(config)` returns
 * `init`, the verbs (each returning `readonly [State, Cmd[]]`), `subs`, and
 * `toMachine`, the wired machine `defineAgent` runs.
 *
 * ## The composition (siblings wired into ONE machine)
 *
 *   - `./run` — the lifecycle + safety watchdog. The no-progress
 *     deadline auto-fails a wedged run, and `boot` re-arms it on a cold wake.
 *     The agent slice OWNS this slice and delegates `start` / `finish` /
 *     `progress` / `onDeadline` / `boot` to it.
 *   - `./call` — every brain call. One `LlmCall` per turn, structured-output
 *     parsed, with its retry. The agent holds the slice and the verbs, and owns
 *     the one Promise handler that invokes the model (`./model`).
 *   - `./ledger` — the tool calls a turn produced. Tools dispatch SERIALLY by
 *     default (concurrency 1); the ledger launches a bounded number per
 *     transition, `config.toolConcurrency`. Above `1` a router's tool cells
 *     overlap on the clock while `runInterpret` stays serial — the overlap is
 *     inside the Cmd handler, and its settles fold in emission order
 *     (ADR 0018). Each
 *     tool is an `of(call)` Cmd its `tool()` handler performs; the router's
 *     settled `<name>_ok` / `<name>_err` Msgs route back through `toolOk` /
 *     `toolErr`. When the batch drains, the agent
 *     folds the gathered results back into the conversation and fires the next
 *     brain call (`fold → llm`).
 *
 * ## The flow loop, as TEA
 *
 *   1. `start` seeds a fresh conversation and fires the first brain call.
 *   2. `turn(msg)` folds one model turn:
 *        - no tool calls → the loop is done → `finish` the run to `done`.
 *        - tool calls → `scatter` them across the ledger (≤ concurrency in flight),
 *          emitting the per-tool effect Cmds. The conversation records the model
 *          turn; `awaiting` flips to `tools`.
 *   3. `toolOk` / `toolErr` fold each settled tool back, launching the next
 *      queued tool. When the batch drains, fold the gathered outcomes into the
 *      conversation, bump the turn count (livelock guard), and fire the next
 *      brain call — `awaiting` flips back to `llm`.
 *   4. The watchdog bounds a stall and the turn boundary's own stop conditions
 *      bound the loop: the deadline fires `failed`, the turn limit fires
 *      `failed { turn_limit }`, the wall-clock cap `failed { elapsed_limit }`,
 *      and the consumer's `stopWhen` settles the run `cancelled`.
 *
 * ## Boot reconcile (crash recovery)
 *
 * Cold wake re-derives the ONE outstanding effect from `phase × awaiting`: a
 * brain call in flight re-fires `call_llm`; tools in flight re-fire the in-flight
 * tool Cmds. Re-fire is Model-idempotent — had the prior effect's result been
 * processed, the durable Model would already have advanced and boot re-emits the
 * NEXT effect. `boot` re-seeds the watchdog clock to NOW (a cold wake is not a
 * no-progress wedge) via the run's `boot`.
 *
 * ## The two non-negotiables (canon, inherited)
 *
 *   - **Durable** — the whole slice is plain data: the run slice, the
 *     call (retry) slices, the tool ledger, and the conversation are all
 *     JSON-serializable. It survives DO eviction / reload.
 *   - **Replayable** — every transition is a pure verb returning new state +
 *     Cmds; nothing here reads the clock or RNG. Time arrives as an `at`
 *     parameter, jitter RNG is injected once at `createAgent`, and the only clock
 *     reads live inside the spliced handlers (the effect boundary).

 */
import {
  type Cmd,
  defineMachine,
  type Interpret,
  type Machine,
  type Reducer,
  type Subscribe,
} from "../index";
import {
  attempt,
  type CallSlice,
  deadlines,
  initCalls,
  onRetryTimer,
  settleErr,
  settleOk,
} from "../internal/call-slice";
import {
  type deadline,
  deadlinesSub,
  subscribeDeadline,
} from "../internal/resilience/deadline";
import { MsgType } from "../protocol";
import { without } from "../pure/core";
import type { RetryPolicy } from "../retry-backoff";
import {
  brainRun,
  callIdOf,
  errOf,
  type LlmCall,
  type LlmErr,
  toolBatchIdOf,
} from "./call";
import {
  type AgentCompactErrMsg,
  type AgentCompactOkMsg,
  type AgentCompactRunCmd,
  COMPACTION_PURPOSE,
  type CompactionPurpose,
} from "./compaction";
import { fanOutInterpret } from "./fan-out-interpret";
import {
  addUsage,
  dedupeByCallId,
  foldSummary,
  freshConversation,
  NO_USAGE,
  withStateDefaults,
  withTurnUsage,
} from "./internal";
import { emptyLedger, isComplete, scatter, settle } from "./ledger";
import {
  type AgentCmd,
  type AgentEvent,
  type AgentLlmErrMsg,
  type AgentLlmOkMsg,
  type AgentLlmRunCmd,
  type AgentMachineMsg,
  type AgentTimerMsg,
  agentEvents,
} from "./machine";
import { type AgentModel, brainHandler, compactHandler } from "./model";
import { createMonitoredRun } from "./run";
import {
  isAwaitingRetry,
  isMidRun,
  isSettled,
  requireAwaiting,
} from "./status-table";
import type {
  AnyToolDef,
  ToolCmd,
  ToolMsg,
  ToolResult,
  ToolRouter,
  ToolsCtx,
} from "./tool";
import {
  type AgentDomain,
  type AgentDomainEvent,
  type AgentFailure,
  type AgentLifecycleNote,
  type AgentState,
  type AgentStateOf,
  type AgentTurn,
  type Conversation,
  type DomainRequired,
  MissingAgentDomainError,
  type ToolCall,
  type ToolFailure,
  type ToolOutcome,
} from "./types";

/**
 * The consumer's compaction policy. One PURE trigger; the agent runs the
 * summarize round-trip itself — its own model, under the reserved `$compact`
 * purpose, with the brain call's retry/backoff (design B1). The summary is the
 * content of the turn the model answers with.
 *
 *   - `planCompaction` — PURE: given the live conversation ABOUT to fire a brain
 *     call, return how many of the OLDEST turns to fold into a summary, or `0`
 *     to skip. No clock, no RNG → replay re-decides identically (design D). A
 *     char-length / turn-count / real deterministic-tokenizer heuristic all
 *     qualify. Returning `>= turns.length` is clamped to "fold all but keep the
 *     loop alive" by the trigger (it never folds the turn currently in flight).
 *   - `payloadOf` — build the per-call prompt payload the model reads for the
 *     summarize call (the turns being folded). Omit → `null`. Opaque to the
 *     agent, exactly like the brain call's `payloadOf`.
 */
export interface CompactionPolicy<R> {
  /** Consecutive failed summarize attempts allowed in one run. Default 3. */
  readonly maxConsecutiveFailures?: number;
  /** PURE trigger: how many OLDEST turns to fold (`0` = skip). No clock/RNG. */
  readonly planCompaction: (conversation: Conversation<R>) => number;
  /** Build the summarize call's prompt payload from the turns being folded. Omit → `null`. */
  readonly payloadOf?: (
    conversation: Conversation<R>,
    folding: number,
  ) => unknown;
}

// ===========================================================================
// Config — what the agent is configured with. The domain seams (tools /
// model) are required; everything cross-cutting (retry /
// deadline / concurrency / loader / maxTurns) is optional, per the
// "omit a knob → omit its behaviour".
// ===========================================================================

/**
 * The core (non-compaction) agent configuration. The full `AgentConfig` adds
 * the optional compaction policy.
 *
 * Type parameters:
 *   - `T`       — the tool defs the `tools` router was built from. The tool
 *                 result type `ToolResult<T>` is what `toolOk` carries, and the
 *                 per-tool effect Cmd `ToolCmd<T>` is a closed discriminated
 *                 union, so `AgentCmd<ToolCmd<T>>` stays closed and the wired
 *                 machine's interpret merge type-checks per key — the brain
 *                 handler maps to `resilient_run`, each tool to its own `_tag`
 *                 — with no laundering cast.
 *   - `D`       — the host's domain slice ({@link AgentDomain}). Defaults to
 *                 `never`: no `domain` key on the Model.
 */
export interface AgentConfigCore<T extends AnyToolDef, D = never> {
  // ---- the run seam (the watchdog) ---------------------------------------
  /** No-progress watchdog budget, in ms. Omit → no watchdog. */
  readonly deadlineMs?: number;

  // ---- the brain seam ------------------------------------------------------
  /**
   * The model. It gets the whole request (`purpose` and the opaque `payload`
   * the config's `payloadOf` built) and answers with a turn: the one function
   * the brain call and the summarize call both go through. The answer is
   * validated through `agentTurnSchema`, so a malformed turn is the run's
   * `llm` failure, not a throw.
   */
  readonly model: AgentModel;
  /**
   * The system prompt, stored ON THE MODEL at `init` (`AgentState.instructions`)
   * rather than closed over — so a replay reproduces the exact prompt that ran,
   * a rehydrated run keeps the prompt it started with, and a compaction fold
   * (which touches only the conversation) can never lose it (ADR 0004). It
   * reaches the brain call through `payloadOf`'s second argument. Omit → `null`.
   */
  readonly instructions?: string;
  /**
   * The user's request this run answers, stored ON THE MODEL at `init` and
   * again at every `start` (`AgentState.input`) for the same reasons as
   * `instructions`. It reaches the brain call through `payloadOf`'s third
   * argument. Omit → `null`.
   */
  readonly input?: string;
  /**
   * Backoff policy for the brain call and the summarize call. Its jitter is
   * drawn from the run id, the call and the attempt, so a replay waits as the
   * run did. Omit → no backoff.
   */
  readonly retry?: RetryPolicy;

  // ---- the tool ledger seam (the tools) ------------------------------------
  /**
   * The tool list, as a `toolRouter`. It maps a model's call to the tool's Cmd
   * (`toolOf`), carries the cells that run it (`interpret`), and reads a settled
   * Msg back into an outcome (`outcomeOf`). There is no other way to give the
   * agent a tool.
   */
  readonly tools: ToolRouter<T>;
  /**
   * How many of ONE turn's tool calls a transition LAUNCHES at once. At the
   * default `1` a turn's calls go out one at a time; raise it and up to that
   * many move from `pending` to `running` in the tool ledger in a single
   * transition, so the durable Model (and a `store`'s record of it) says what
   * was launched.
   *
   * Above `1` those calls also OVERLAP on the clock, so a turn of two slow
   * tools costs the slower rather than the sum. The overlap lives inside the
   * router's tool cells, never in the kernel: `runInterpret` still interprets a
   * transition's Cmds one after another and never interleaves two handlers
   * (ADR 0018).
   *
   * Overlapping does NOT reorder the fold. Settle Msgs are dispatched in
   * Cmd-EMISSION order whichever call finishes first, so a replayed log
   * reproduces the same Model — invariant 2's serializability, which the knob
   * was never allowed to spend.
   *
   * Omit (or `1`) → serial dispatch, exactly as before.
   */
  readonly toolConcurrency?: number;

  // ---- the loop wiring -----------------------------------------------------
  /**
   * Build the brain-call payload from the durable state: the conversation and
   * the Model's `instructions` and `input` slots. Omit → `null`.
   */
  readonly payloadOf?: (
    conversation: Conversation<ToolResult<T>>,
    instructions: string | null,
    input: string | null,
  ) => unknown;
  /**
   * Livelock guard: bound on model round-trips within one run. On
   * `turnCount >= maxTurns` the run fails `{ reason: "turn_limit" }`. Omit → no
   * turn guard (the other stop conditions still bound the loop).
   */
  readonly maxTurns?: number;
  /**
   * Wall-clock guard: total milliseconds from `run.startedAt` the run may take.
   * At the turn boundary, `at - run.startedAt >= maxElapsedMs` fails the run
   * `{ reason: "elapsed_limit" }`. Unlike `deadlineMs` — a no-progress watchdog
   * that RESTARTS on every advance — this budget never restarts, so a run that
   * keeps progressing is bounded by it. Omit → no wall-clock cap.
   *
   * `startedAt` is durable, so a resumed run continues the ORIGINAL budget
   * rather than starting a fresh one; the elapsed span a killed run spent dead
   * counts against it.
   */
  readonly maxElapsedMs?: number;
  /**
   * The consumer's own stop condition, consulted at the turn boundary once the
   * turn-count and wall-clock guards have passed. `true` settles the run
   * `cancelled` at `at` — the same terminal an aborted `signal` reaches, so the
   * transcript stands and no further model call goes out. Omit → no predicate.
   *
   * Where `maxTurns` and `maxElapsedMs` bound a quantity this agent counts,
   * this bounds one only the caller can see (an external flag, a condition on
   * the turns so far) — or a token budget: `state.usage` is the run's running
   * total of provider-reported usage, so a budget stop is a predicate over it
   * and needs no knob of its own (#332). It must be PURE and total over the state
   * it is handed — the reducer calls it, so a replay of the same Msg log calls
   * it with the same state and must get the same answer. It is config, not
   * Model: a resumed run consults the predicate the config passed to THIS boot.
   */
  readonly stopWhen?: (state: AgentStateOf<ToolResult<T>, D>) => boolean;
  /**
   * Consulted when a turn asks for no tools. `null` lets the run finish;
   * a string keeps it running and is read next turn as a user message.
   * Omit → the run finishes on its first turn without tools.
   *
   * It must be PURE and total over the state it is handed — the reducer calls
   * it, so a replay of the same Msg log calls it with the same state and must
   * get the same answer. It is config, not Model: a resumed run consults the
   * predicate the config passed to THIS boot.
   */
  readonly continueWhen?: (
    state: AgentStateOf<ToolResult<T>, D>,
  ) => string | null;
  /**
   * The host's own domain state, folded from the transcript events the kernel
   * settles and kept in the Model under `domain`. See {@link AgentDomain}.
   * Omit → the Model has no `domain` key and the reducer is unchanged.
   */
  readonly domain?: AgentDomain<D, ToolResult<T>>;
}

/**
 * The agent configuration — the core seams plus an optional compaction policy.
 * Type parameters are documented on `AgentConfigCore`.
 */
export type AgentConfig<T extends AnyToolDef, D = never> = AgentConfigCore<
  T,
  D
> & {
  /**
   * Summarize the oldest turns once the transcript grows. The agent runs the
   * summarize call with its own `model`. Omit → the transcript is never
   * compacted.
   */
  readonly compaction?: CompactionPolicy<ToolResult<T>>;
};

// ===========================================================================
// The handle's types — private, like `createAgent` itself.
// ===========================================================================

/**
 * The `toMachine` signature. It returns a `Wired`: the machine and, beside it,
 * the merged `interpret` table and the `deadline` runner its one Sub needs — a
 * machine carries no handlers (#278, #279), so it is run as
 * `run(wired.machine, { ...wired, ctx })`. The agent wires its own brain and
 * `compact_run` cells; `clock` stamps the summarize settle (omit → `Date.now`).
 *
 * It also returns `events`, the semantic projector for this machine, built over
 * the config's tool router so a settled tool projects to `ToolSettled`. It is
 * the run's `events` option, so the spread above lights up `runtime.on(...)`
 * with nothing more to wire.
 *
 * The config's `tools` router supplies the rest: its handlers are merged in, its
 * settled `<name>_ok` / `<name>_err` Msgs join the machine's `M` and fold into
 * the conversation, and `Ctx` is what its handlers read.
 */
export type AgentToMachine<T extends AnyToolDef, D = never> = (opts?: {
  readonly clock?: () => number;
}) => {
  readonly machine: Machine<
    AgentStateOf<ToolResult<T>, D>,
    AgentMachineMsg | ToolMsg<T>,
    AgentCmd<ToolCmd<T>>,
    deadline.Subs,
    ToolsCtx<T>
  >;
  readonly interpret: Interpret<
    AgentMachineMsg | ToolMsg<T>,
    AgentCmd<ToolCmd<T>>,
    ToolsCtx<T>
  >;
  readonly subscribe: Subscribe<
    AgentMachineMsg | ToolMsg<T>,
    deadline.Subs,
    ToolsCtx<T>
  >;
  readonly events: (
    msg: AgentMachineMsg | ToolMsg<T>,
    state: AgentStateOf<ToolResult<T>, D>,
  ) => readonly AgentEvent<ToolResult<T>>[];
};

/**
 * The agent handle `createAgent` returns — the uniform verb contract every tea
 * composition exposes, plus the wired `toMachine`.
 */
export interface AgentKnob<T extends AnyToolDef, D = never> {
  readonly init: () => AgentStateOf<ToolResult<T>, D>;
  /**
   * Start the run `runId`: seed a fresh conversation, zero the
   * run's usage, clear its output and failure, and fire the first brain call.
   * The `runId` is the run's identity, so a start for the run the State already
   * holds, in any phase, is a repeat: it returns that State itself and no
   * commands. That is what makes a retried or concurrent start request safe.
   * Only a State with no run, or a different `runId`, starts a run.
   */
  readonly start: AgentVerb<T, [runId: string, at: number], D>;
  readonly turn: AgentVerb<T, [result: AgentTurn, at: number], D>;
  readonly toolOk: AgentVerb<
    T,
    [callId: string, result: ToolResult<T>, at: number],
    D
  >;
  /**
   * Settle a call as failed. Hand it the whole `ToolFailure` — the `{ _tag,
   * …payload }` beside its `reason` — which is what `onToolError` and any host
   * code discriminating on `_tag` then read (#115).
   */
  readonly toolErr: AgentVerb<
    T,
    [callId: string, failure: ToolFailure, at: number],
    D
  >;
  readonly succeed: AgentVerb<T, [msg: AgentLlmOkMsg, at: number], D>;
  readonly fail: AgentVerb<T, [msg: AgentLlmErrMsg, at: number], D>;
  readonly compactOk: AgentVerb<
    T,
    [key: string, msg: AgentCompactOkMsg, at: number],
    D
  >;
  readonly compactErr: AgentVerb<
    T,
    [key: string, msg: AgentCompactErrMsg, at: number],
    D
  >;
  readonly onTimer: AgentVerb<T, [msg: AgentTimerMsg], D>;
  readonly boot: AgentVerb<T, [at: number], D>;
  /**
   * Whether the run has ended: `done`, `failed` (a guard's `failure` counts,
   * though `run.phase` stays `running`) or `cancelled`. Hand it to `run` as
   * `terminal`.
   */
  readonly isSettled: (s: AgentStateOf<ToolResult<T>, D>) => boolean;
  readonly brainCall: (s: AgentStateOf<ToolResult<T>, D>) => LlmCall<"act">;
  readonly subs: (s: AgentStateOf<ToolResult<T>, D>) => readonly deadline.Sub[];
  readonly toMachine: AgentToMachine<T, D>;
}

/** A verb taking the state + `Args`, returning the agent's `[State, Cmd[]]` tuple. */
type AgentVerb<
  T extends AnyToolDef,
  Args extends readonly unknown[],
  D = never,
> = (
  s: AgentStateOf<ToolResult<T>, D>,
  ...args: Args
) => readonly [AgentStateOf<ToolResult<T>, D>, readonly AgentCmd<ToolCmd<T>>[]];

/** The four Msgs that settle a model call: the brain's and the summarize call's. */
type ModelSettle =
  | AgentLlmOkMsg
  | AgentLlmErrMsg
  | AgentCompactOkMsg
  | AgentCompactErrMsg;

function isModelSettle(msg: { readonly _tag: string }): msg is ModelSettle {
  return (
    msg._tag === MsgType.ResilientOk ||
    msg._tag === MsgType.ResilientErr ||
    msg._tag === MsgType.CompactOk ||
    msg._tag === MsgType.CompactErr
  );
}

/** The id of the call a model settle answers; none when its Cmd names no call. */
function settledCallId(msg: ModelSettle): string | undefined {
  return msg._tag === MsgType.ResilientOk || msg._tag === MsgType.ResilientErr
    ? msg.cmd.id
    : msg.id;
}

/**
 * Join two `Interpret` dictionaries over DISJOINT Cmd subsets `A` and `B` (over
 * the same Msg union `M` and Ctx) into the full `Interpret<M, A | B, Ctx>`. The
 * agent uses it to merge the consumer's per-tool interpret (`A`) with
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

// ===========================================================================
// The knob factory.
// ===========================================================================

/**
 * Assemble an agent from `config` — the model and the tool router — and get
 * back its `init`, verbs and `subs` plus a `toMachine()` that wires all of it
 * into one machine you hand to `run`. It is private to tea: `defineAgent` is the
 * one public builder and builds on this.
 *
 * Pass `compaction` to have long conversations summarized as they grow; the
 * agent runs the summarize call with its own `model`.
 */
export function createAgent<T extends AnyToolDef, D = never>(
  config: AgentConfig<T, D> & DomainRequired<D, ToolResult<T>>,
): AgentKnob<T, D> {
  /** The tools' result type — what the conversation carries and `toolOk` folds. */
  type R = ToolResult<T>;
  /** The per-tool effect Cmd the router emits. */
  type TC = ToolCmd<T>;
  const concurrency = config.toolConcurrency ?? 1;
  const maxCompactionFailures = config.compaction?.maxConsecutiveFailures ?? 3;
  if (
    !Number.isSafeInteger(maxCompactionFailures) ||
    maxCompactionFailures < 1
  ) {
    throw new RangeError(
      "compaction.maxConsecutiveFailures must be a positive integer",
    );
  }

  const run = createMonitoredRun({
    ...(config.deadlineMs !== undefined
      ? { deadlineMs: config.deadlineMs }
      : {}),
  });

  // The one handler that invokes the model: the config's `model` around the
  // brain call's parse, returning the outcome the engine mints into
  // `resilient_run_ok` / `resilient_run_err` (ADR 0021).
  const invokeBrain = brainHandler(config.model);

  type State = AgentStateOf<R, D>;

  function resetCompactionFailures(s: State): State {
    return s.compactionFailures === undefined
      ? s
      : { ...s, compactionFailures: { consecutive: 0, disabled: false } };
  }

  /** The starting slice — every brick's `init`, no conversation yet. */
  function init(): State {
    return withDomain({
      run: run.init(),
      resilience: initCalls(),
      tools: emptyLedger(),
      conversation: null,
      usage: NO_USAGE,
      compaction: initCalls(),
      lifecycle: [],
      failure: null,
      output: null,
      instructions: config.instructions ?? null,
      input: config.input ?? null,
    });
  }

  function withDomain(base: AgentState<R>): State {
    return (
      config.domain === undefined
        ? base
        : { ...base, domain: config.domain.init() }
    ) as State;
  }

  function domainOf(s: State): D | undefined {
    const held: AgentState<R> & { readonly domain?: D } = s;
    return held.domain;
  }

  function stepDomain(s: State, event: AgentDomainEvent<R>): State {
    const domain = config.domain;
    if (domain === undefined) return s;
    const slice = domainOf(s);
    if (slice === undefined) throw new MissingAgentDomainError(runIdOf(s));
    return { ...s, domain: domain.step(slice, event) };
  }

  /**
   * The turn the transcript keeps once `step` has folded the original: its
   * `provider` projected by `retain.turnProvider`, everything else as it
   * settled. A turn without a `provider`, or a domain without the row, is kept
   * as it is. PURE.
   */
  function keptTurn<T extends AgentTurn>(turn: T, at: number): T {
    const project = config.domain?.retain?.turnProvider;
    if (project === undefined || turn.provider === undefined) return turn;
    return { ...turn, provider: project({ _tag: "turn", at, turn }) };
  }

  /**
   * The outcome the transcript and the tool ledger keep for a settled call: a
   * success's `result` projected by `retain.toolResult`, a failure as it
   * settled. PURE.
   */
  function keptOutcome(
    call: ToolCall,
    outcome: ToolOutcome<R>,
    at: number,
  ): ToolOutcome<R> {
    const project = config.domain?.retain?.toolResult;
    if (project === undefined || outcome.kind !== "ok") return outcome;
    return {
      kind: "ok",
      result: project({ _tag: "tool", at, call, outcome }),
    };
  }

  function runIdOf(s: State): string | null {
    return s.run.phase === "idle" ? null : s.run.runId;
  }

  /**
   * What a retry's jitter is drawn from, beside the call's key and attempt: the
   * run's id. It is on the Model, so a replay draws the same number the run did.
   */
  function seedOf(s: State): string {
    return runIdOf(s) ?? "";
  }

  /**
   * The identity of the model call `key` is on now: this run, this turn, and the
   * attempt the slice has reached. The Cmd that starts the call carries it, and
   * the settle Msg carries the Cmd back, so an answer can be matched to the call
   * it is for (see `identity` in `toMachine`). PURE.
   */
  function callIdFor(
    s: State,
    key: string,
    slice: Pick<CallSlice<unknown, unknown>, "retry">,
  ): string {
    return callIdOf(
      seedOf(s),
      s.conversation?.turnCount ?? 0,
      key,
      slice.retry[key]?.attempt ?? 0,
    );
  }

  /**
   * Which attempt of the model call `key` the slice is on, counting from 1: one
   * more than the failures its backoff counter holds. A success drops the
   * counter, so each turn's first attempt is 1 again. PURE.
   */
  function attemptOf(
    key: string,
    slice: Pick<CallSlice<unknown, unknown>, "retry">,
  ): number {
    return (slice.retry[key]?.attempt ?? 0) + 1;
  }

  /** The `brain_started` note for the attempt of `key` about to go out. PURE. */
  function attemptStarted(
    s: State,
    key: string,
    slice: Pick<CallSlice<unknown, unknown>, "retry">,
    at: number,
  ): AgentLifecycleNote {
    return {
      kind: "brain_started",
      turn: s.conversation?.turnCount ?? 0,
      purpose: key,
      attempt: attemptOf(key, slice),
      at,
    };
  }

  /**
   * The `brain_failed` note for the attempt of `key` that just failed with
   * `error`. `before` is the slice the attempt ran on, `after` the one the
   * failure left: a call `after` holds `waiting_retry` is retrying. PURE.
   */
  function attemptFailed(
    s: State,
    key: string,
    before: Pick<CallSlice<unknown, unknown>, "retry">,
    after: CallSlice<unknown, unknown>,
    error: LlmErr<string>,
    at: number,
  ): AgentLifecycleNote {
    return {
      kind: "brain_failed",
      turn: s.conversation?.turnCount ?? 0,
      purpose: key,
      attempt: attemptOf(key, before),
      error,
      retrying: after.calls[key]?.phase === "waiting_retry",
      at,
    };
  }

  /**
   * The Cmd that runs `call`, addressed to the batch of tool calls the Model is
   * in: this run and this turn. A turn's `turnCount` holds from the model's
   * answer until the batch drains, so every Cmd of the batch, a launch, a
   * backfill or a boot's re-fire, carries the same id (see `identity` in
   * `toMachine`). PURE.
   */
  function toolCmd(s: State, call: ToolCall): TC {
    return config.tools.toolOf(
      call,
      toolBatchIdOf(seedOf(s), s.conversation?.turnCount ?? 0),
    );
  }

  function seededDomain(s: State): State {
    const domain = config.domain;
    if (domain === undefined || domainOf(s) !== undefined) return s;
    if (isMidRun(s)) throw new MissingAgentDomainError(runIdOf(s));
    return { ...s, domain: domain.init() };
  }

  /** Build the brain-call request for the conversation. PURE. */
  function brainCall(s: State): LlmCall<"act"> {
    const conversation = s.conversation ?? freshConversation<R>();
    // `?? null`: a Model persisted before the slot existed rehydrates without it.
    const instructions = s.instructions ?? null;
    return {
      purpose: "act",
      payload: config.payloadOf
        ? config.payloadOf(conversation, instructions, s.input)
        : null,
    };
  }

  /**
   * Fire the brain call: build the request ({@link brainCall}), mark it
   * running on the brain slice, and return the updated state + the run Cmd. THE
   * shared epilogue of every verb that (re-)enters the brain path — `start`,
   * `settleTool`'s drain, `compactOk`, `compactErr`, `boot` — each concats its
   * OWN leading Cmds onto the returned Cmd. PURE — `at` is the only clock.
   */
  function fireBrainCall(
    s: State,
    at: number,
  ): readonly [State, readonly AgentCmd<TC>[]] {
    const call = brainCall(s);
    const resilience = attempt(s.resilience, call.purpose, call);
    // The note names the call and does not copy it: `attempt` just keyed
    // `call` on `resilience` by its purpose, and every verb that reaches here
    // ends its transition on this call, so the projector reads the request off
    // that slice — and a checkpoint holds the prompt once (#354).
    const started = noted(s, attemptStarted(s, call.purpose, s.resilience, at));
    return [
      { ...started, resilience },
      [
        brainRun({
          key: call.purpose,
          id: callIdFor(s, call.purpose, s.resilience),
          input: call,
        }),
      ],
    ];
  }

  /**
   * Append facts to this transition's lifecycle outbox (#331). The `??` is the
   * rehydration guard: a Model persisted before the field existed has none.
   * PURE.
   */
  function noted(s: State, ...notes: readonly AgentLifecycleNote[]): State {
    if (notes.length === 0) return s;
    return { ...s, lifecycle: [...(s.lifecycle ?? []), ...notes] };
  }

  /** One `tool_started` note per call just issued. PURE. */
  function toolsStarted(
    calls: readonly ToolCall[],
    at: number,
  ): readonly AgentLifecycleNote[] {
    return calls.map((call) => ({ kind: "tool_started", call, at }));
  }

  /**
   * Build the compaction summarize request for a conversation + fold count — the
   * `$compact` sibling of {@link brainCall}, so the summarize-request shape lives
   * in ONE spot and both the trigger (`maybeCompact`) and the boot re-fire emit a
   * byte-identical `LlmCall<$compact>`. PURE.
   */
  function compactionCall(
    conv: Conversation<R>,
    folding: number,
  ): LlmCall<CompactionPurpose> {
    const payloadOf = config.compaction?.payloadOf;
    return {
      purpose: COMPACTION_PURPOSE,
      payload: payloadOf ? payloadOf(conv, folding) : null,
    };
  }

  /**
   * The summarize call's run Cmd — the dedicated `compact_run`, never the
   * brain's. It carries the id of the call it starts, from the state it starts
   * it in.
   */
  function compactRun(
    s: State,
    input: LlmCall<CompactionPurpose>,
  ): AgentCompactRunCmd {
    return {
      _tag: MsgType.CompactRun,
      key: COMPACTION_PURPOSE,
      id: callIdFor(s, COMPACTION_PURPOSE, s.compaction),
      input,
    };
  }

  // === Verb: start =========================================================

  /**
   * Begin the run for `runId` at `at`, entering the agentic loop: seed the
   * run, seed a fresh conversation, and fire the first
   * brain call. It always resets: whether a Model should be reset is decided in
   * `entering.start` ({@link STARTS}), before this runs. PURE — `at` is the only
   * clock.
   */
  function start(
    s: State,
    runId: string,
    at: number,
  ): readonly [State, readonly AgentCmd<TC>[]] {
    const [runSlice] = run.start(s.run, runId, at);
    const conversation = freshConversation<R>();
    const withRun: State = {
      ...resetCompactionFailures(s),
      run: runSlice,
      conversation,
      // A new run has cost nothing yet (#332).
      usage: NO_USAGE,
      failure: null,
      // A restart clears the prior run's terminal output — `result()` reads
      // `undefined` again until THIS run finishes (#46).
      output: null,
      tools: emptyLedger(),
      // A restart also clears both call slices — a fresh run never inherits the
      // previous run's retry count, so a run that spent its retries does not
      // leave the next one none (#85).
      resilience: initCalls(),
      compaction: initCalls(),
      input: config.input ?? null,
      ...(config.domain === undefined ? {} : { domain: config.domain.init() }),
    };
    return fireBrainCall(withRun, at);
  }

  // === Verb: turn ==========================================================

  /**
   * Fold ONE model turn (the brain call resolved with an `AgentTurn`). The core
   * of the loop — the seed's `applyAiTurn`, generalized:
   *
   *   - empty `toolCalls` → consult `continueWhen`; feedback continues the
   *     loop, otherwise finish the run to `done`.
   *   - non-empty `toolCalls` → `scatter` them across the ledger (≤ concurrency in
   *     flight), recording the turn and flipping `awaiting` to `tools`. The
   *     returned Cmds are the launched per-tool effects.
   *
   * A no-op when the run is settled or the slice is not awaiting a brain call
   * (stale settle after boot / finish). PURE — `at` is the only clock.
   */
  function turn(
    s: State,
    result: AgentTurn,
    at: number,
    projected?: AgentTurn,
  ): readonly [State, readonly AgentCmd<TC>[]] {
    const conv = requireAwaiting(s, "llm");
    if (conv === null) return [s, []];

    // The turn's reported usage (#332) joins the run's total and becomes the
    // latest context size — both read off the settled turn, never estimated.
    const [usage, measured] = withTurnUsage(s, conv, result);
    // `step` folds the turn as it settled; the transcript keeps the projection.
    const counted: State = stepDomain(
      { ...s, usage },
      { _tag: "turn", at, turn: result },
    );
    const kept = projected ?? keptTurn(result, at);
    const withTurn: Conversation<R> = {
      ...measured,
      turns: [...conv.turns, kept],
    };

    if (result.toolCalls.length === 0) {
      const answered: State = { ...counted, conversation: withTurn };
      const text = config.continueWhen?.(answered) ?? null;
      if (text === null)
        return atTurnBoundary(answered, at, () => finish(answered, kept, at));
      const nudge = { turn: withTurn.turns.length - 1, text };
      return nextTurn(
        stepDomain(noted(answered, { kind: "nudge_recorded", text, at }), {
          _tag: "nudge",
          at,
          nudge,
        }),
        { ...withTurn, nudges: [...withTurn.nudges, nudge] },
        at,
      );
    }

    // ── Tool calls → scatter across the ledger (serial by default). ──
    // The ledger's identity for a call IS its `callId`. A model that emits the
    // SAME `callId` twice in one turn is a defect: scattering both would launch
    // the consumer's `toolOf(call)` effect twice for one identity (the dup runs
    // TWICE) while a single settle Msg can only close ONE of the two `running`
    // entries — the other stays in flight forever and the batch never drains.
    // Collapse duplicates by `callId` (keep first occurrence) so every distinct
    // tool launches exactly once and each `callId` settles exactly once.
    const batch = dedupeByCallId(result.toolCalls);
    const [tools, launched] = scatter<R>(batch, concurrency);
    const nextConv: Conversation<R> = {
      ...withTurn,
      awaiting: { kind: "tools", batchTurn: withTurn.turns.length - 1 },
    };
    // An advance of the loop is progress — bump the run watchdog.
    const [runSlice] = run.progress(s.run, at);
    return [
      noted(
        { ...counted, run: runSlice, tools, conversation: nextConv },
        ...toolsStarted(tools.running, at),
      ),
      launched.map((call) => toolCmd(s, call)),
    ];
  }

  /**
   * Finish the run on a turn that asked for no tools: the run goes `done`, the
   * conversation clears, and `terminatingTurn` becomes the run's output —
   * stamped on `state.output` so it survives the clear and `runtime.result()`
   * can read it (#46). The usage total lives on `s.usage`, so it survives too
   * (#354). PURE.
   */
  function finish(
    s: State,
    terminatingTurn: AgentTurn,
    at: number,
  ): readonly [State, readonly AgentCmd<TC>[]] {
    const [runSlice] = run.finish(s.run, at);
    return [
      { ...s, run: runSlice, conversation: null, output: terminatingTurn },
      [],
    ];
  }

  // === Verb: toolOk / toolErr ==============================================

  /**
   * Record a tool's success for `callId` and launch the next queued tool to
   * backfill the freed slot (the seed's queue-drain → next-tool). When the batch
   * drains, fold every gathered outcome into the conversation, bump the turn
   * count (livelock guard), and fire the next brain call — `awaiting` flips back
   * to `llm` ("fold → llm"). PURE.
   */
  function toolOk(
    s: State,
    callId: string,
    result: R,
    at: number,
  ): readonly [State, readonly AgentCmd<TC>[]] {
    return settleTool(s, callId, { kind: "ok", result }, at);
  }

  /**
   * Record a tool's failure for `callId` — symmetric to `toolOk`. A failed tool
   * still counts toward batch completion (the model sees the error reason and
   * recovers — "errors are data"); same fold → llm tail when the batch drains.
   * PURE.
   */
  function toolErr(
    s: State,
    callId: string,
    failure: ToolFailure,
    at: number,
  ): readonly [State, readonly AgentCmd<TC>[]] {
    return settleTool(s, callId, failure, at);
  }

  /**
   * Shared tool-settle body: route the outcome into the ledger, fold the matching
   * call+outcome onto the conversation, and — if the batch is now complete —
   * fold the turn and fire the next brain call. PURE.
   */
  function settleTool(
    prev: State,
    callId: string,
    outcome: ToolOutcome<R>,
    at: number,
  ): readonly [State, readonly AgentCmd<TC>[]] {
    const conv = requireAwaiting(prev, "tools");
    if (conv === null) return [prev, []];

    // Find the original call (by id) so the folded record carries it. A settle
    // for an unknown / already-settled id is a no-op.
    const call = prev.tools.running.find((c) => c.callId === callId);
    if (call === undefined) return [prev, []];

    // `step` folds the outcome as it settled; the ledger's results and the
    // tool record keep the projection.
    const kept = keptOutcome(call, outcome, at);
    // The freed slot backfills from the queue.
    const [tools, launched] = settle(prev.tools, call, kept, concurrency);
    const launchCmds = launched.map((c) => toolCmd(prev, c));
    // The settle body is where a failure becomes public, so it is also where
    // it is noted — ahead of the backfilled launches, the order they happened
    // in (#331).
    const s: State = stepDomain(
      noted(
        prev,
        ...(outcome.kind === "ok"
          ? [{ kind: "tool_settled" as const, callId: call.callId, at }]
          : [{ kind: "tool_failed" as const, call, failure: outcome, at }]),
        ...toolsStarted(launched, at),
      ),
      { _tag: "tool", at, call, outcome },
    );

    const foldedConv: Conversation<R> = {
      ...conv,
      toolRecords: [
        ...conv.toolRecords,
        { call, outcome: kept, turn: conv.turns.length - 1 },
      ],
    };

    // Batch still draining → record + keep launching the next queued tool.
    if (!isComplete(tools)) {
      const [runSlice] = run.progress(s.run, at);
      return [
        { ...s, run: runSlice, tools, conversation: foldedConv },
        launchCmds,
      ];
    }

    return nextTurn({ ...s, tools }, foldedConv, at, launchCmds);
  }

  function nextTurn(
    s: State,
    conversation: Conversation<R>,
    at: number,
    launchCmds: readonly AgentCmd<TC>[] = [],
  ): readonly [State, readonly AgentCmd<TC>[]] {
    const turned: State = {
      ...s,
      conversation: {
        ...conversation,
        turnCount: conversation.turnCount + 1,
        awaiting: { kind: "llm" },
      },
    };
    return atTurnBoundary(turned, at, () => {
      const drained: State = { ...turned, tools: emptyLedger() };
      const compacting = maybeCompact(drained, at);
      if (compacting !== null) return compacting;
      const [runSlice] = run.progress(drained.run, at);
      const [fired, llmCmds] = fireBrainCall({ ...drained, run: runSlice }, at);
      return [fired, [...launchCmds, ...llmCmds]];
    });
  }

  /**
   * The compaction trigger (#85, design B1) — PURE. Given the drained-batch
   * state about to fire a brain call, consult `config.compaction.planCompaction`
   * (the consumer's PURE heuristic). Returns:
   *
   *   - `null` — no policy, or the policy returned `0`, or there is nothing to
   *     fold (`< 2` turns: folding 0 or 1 turns into a summary cannot shrink the
   *     transcript, so it is a no-op the trigger skips rather than spend a round
   *     trip). The caller fires the brain call as normal.
   *   - `[state, cmds]` — fire the dedicated compaction round-trip: flip
   *     `awaiting` to `compacting { folding: N }`, bump the watchdog (liveness,
   *     decision C — NOT `turnCount`, so `maxTurns` is untouched), and emit the
   *     `compact_run` Cmd. `compact_ok` folds the summary back; the loop
   *     resumes with the next brain call there.
   *
   * `folding` is clamped to `turns.length` so a policy returning a count larger
   * than the transcript folds the WHOLE transcript into one summary (never more).
   * The launched `launchCmds` from the final tool settle are NOT this function's
   * concern — the caller composes them.
   */
  function maybeCompact(
    s: State,
    at: number,
  ): readonly [State, readonly AgentCmd<TC>[]] | null {
    const policy = config.compaction;
    const conv = s.conversation;
    if (policy === undefined || conv === null || s.compactionFailures?.disabled)
      return null;
    const requested = policy.planCompaction(conv);
    // Nothing to gain: a fold of 0 or 1 turns cannot shrink the transcript
    // (`turns[0..N]` → one summary turn only shrinks when N >= 2).
    const folding = Math.min(requested, conv.turns.length);
    if (folding < 2) return null;

    const compactConv: Conversation<R> = {
      ...conv,
      awaiting: { kind: "compacting", folding },
    };
    // Compaction is forward progress (liveness) — bump the watchdog, NOT the
    // turn count (decision C: it is not model reasoning, must not trip maxTurns).
    const [runSlice] = run.progress(s.run, at);
    const input = compactionCall(conv, folding);
    const compaction = attempt(s.compaction, COMPACTION_PURPOSE, input);
    return [
      noted(
        { ...s, run: runSlice, conversation: compactConv, compaction },
        attemptStarted(s, COMPACTION_PURPOSE, s.compaction, at),
      ),
      [compactRun(s, input)],
    ];
  }

  /**
   * The turn boundary's three stop conditions, consulted in declaration order
   * before accepting an answer, advancing the loop, or resuming it after
   * compaction. The continuation runs only once every guard has passed.
   *
   *   - `maxTurns`      → `failure { turn_limit }`. The count the loop keeps.
   *   - `maxElapsedMs`  → `failure { elapsed_limit }`. `at - run.startedAt`,
   *                       both of them durable numbers, so the comparison is as
   *                       replayable as the turn count's — no clock is read
   *                       here.
   *   - `stopWhen`      → `cancelled`, the caller's own stop. Not a failure:
   *                       nothing went wrong, someone asked to stop, which is
   *                       the same reading an aborted `signal` gets.
   *
   * PURE — `at` is the only clock, and `stopWhen` is required pure by contract.
   */
  function atTurnBoundary(
    s: State,
    at: number,
    proceed: () => readonly [State, readonly AgentCmd<TC>[]],
  ): readonly [State, readonly AgentCmd<TC>[]] {
    const turnCount = s.conversation?.turnCount ?? 0;
    if (config.maxTurns !== undefined && turnCount >= config.maxTurns) {
      return [{ ...s, failure: { reason: "turn_limit", at } }, []];
    }
    if (
      config.maxElapsedMs !== undefined &&
      at - s.run.startedAt >= config.maxElapsedMs
    ) {
      return [{ ...s, failure: { reason: "elapsed_limit", at } }, []];
    }
    if (config.stopWhen?.(s) === true) return cancel(s, at);
    return proceed();
  }

  // === Verb: succeed / fail (brain-call resilient settles) =================

  /**
   * Fold a brain-call SUCCESS — the single entry the engine-minted
   * `resilient_run_ok` Msg drives. Two halves, in order:
   *
   *   1. The RETRY layer: `settleOk` DROPS this key's retry counter. This is
   *      the half the old detached wiring skipped — the detached handler
   *      dispatched the parsed turn directly and never settled the brain call,
   *      so the slice stayed stuck `running` and the retry counter ACCUMULATED
   *      across the run (a later transient failure would trip `maxAttempts`
   *      prematurely). Running it here resets the retry slice every turn — a
   *      clean retry slice across the whole run.
   *   2. The LOOP: fold the parsed `AgentTurn` (`msg.value.output`) through
   *      `turn`, which scatters this turn's tools (or finishes the run on an
   *      empty turn). One engine-minted settle Msg now advances BOTH the resilient
   *      slice AND the conversation, so the loop actually progresses to a
   *      terminal `done`.
   *
   * PURE — `at` is the only clock.
   */
  function succeed(
    s: State,
    msg: AgentLlmOkMsg,
    at: number,
  ): readonly [State, readonly AgentCmd<TC>[]] {
    // A settle the conversation is not awaiting (a late result after cancel,
    // after the run ended, or for a turn that already settled) changes nothing
    // and projects nothing. Settling the call anyway would let an answer that
    // belongs to no live call rewrite the slice of one that is.
    if (requireAwaiting(s, "llm") === null) return [s, []];
    // 1) Advance the retry layer — resets retry[key] — with the kept turn as the
    //    call's settled result.
    const kept = keptTurn(msg.value.output, at);
    const resilience = settleOk(s.resilience, msg.cmd.key, {
      ...msg.value,
      output: kept,
    });
    // 2) Fold the parsed turn into the loop (scatter tools / finish the run).
    //    `msg.value.output` is the parsed `AgentTurn`. The note is the
    //    projector's witness that this Msg was folded, not merely received.
    return turn(
      noted({ ...s, resilience }, { kind: "turn_settled", at }),
      msg.value.output,
      at,
      kept,
    );
  }

  /**
   * Record a brain-call failure: back off via the retry (re-arming the retry
   * timer), or — when retry is exhausted / absent — the slice settles the call
   * `failed`. The agent also stamps an `llm` failure on its own slice so a
   * consumer can render the terminal cause — the typed `LlmErr` `errOf` reads off
   * the Msg. PURE.
   */
  function fail(
    s: State,
    msg: AgentLlmErrMsg,
    at: number,
  ): readonly [State, readonly AgentCmd<TC>[]] {
    const { key } = msg.cmd;
    // Only the call in flight can fail. A failure that arrives while a retry
    // waits, after the call already succeeded or failed, while the tools run, or
    // once the run has ended answers a call that is no longer this run's, and
    // folding it would spend an attempt or end a run that is fine.
    if (
      requireAwaiting(s, "llm") === null ||
      s.resilience.calls[key]?.phase !== "running"
    ) {
      return [s, []];
    }
    const resilience = settleErr(
      s.resilience,
      key,
      errOf(msg),
      msg.at,
      config.retry,
      seedOf(s),
    );
    // If the slice settled this call terminally (no retry pending), surface the
    // agent-level llm failure too. A `waiting_retry` phase means a retry is
    // armed → not terminal → leave `failure` untouched.
    const failure: AgentFailure | null =
      resilience.calls[key]?.phase === "failed"
        ? { reason: "llm", error: errOf(msg), at }
        : s.failure;
    return [
      noted(
        { ...s, resilience, failure },
        attemptFailed(s, key, s.resilience, resilience, errOf(msg), at),
      ),
      [],
    ];
  }

  // === Verb: compactOk / compactErr (compaction settles) ====================

  /**
   * Fold the compaction SUMMARY back (#85, design A1) — the entry the re-entered
   * `compact_ok` settle Msg drives. Two halves, in order:
   *
   *   1. The RETRY layer: `settleOk` DROPS the `$compact` retry counter (the
   *      same reset the brain `succeed` does, on the dedicated compaction
   *      slice).
   *   2. The FOLD-BACK: replace `turns[0..folding]` AND every `toolRecord` whose
   *      `turn < folding` with a SINGLE synthetic summary `AgentTurn` (no tool
   *      calls, carrying the summary text), then RE-INDEX the surviving records'
   *      `turn` so the new head (the summary) is index 0. `turnCount` is
   *      UNCHANGED (compaction is not a model round-trip — decision C), and
   *      `awaiting` flips back to `llm`. The next brain call fires on the shrunk
   *      transcript — the loop the trigger paused resumes here.
   *
   * A no-op if the run is settled or not awaiting compaction (a stale settle).
   * PURE — `at` is the only clock.
   */
  function compactOk(
    s: State,
    key: string,
    msg: AgentCompactOkMsg,
    at: number,
  ): readonly [State, readonly AgentCmd<TC>[]] {
    // Stale settle (the run is settled, or advanced/rebooted past this
    // compaction): nothing changes.
    const conv = requireAwaiting(s, "compacting");
    if (conv === null) return [s, []];

    // 1) Advance the compaction retry layer — resets retry[$compact] — with the
    //    parsed `LlmOk` the `compact_ok` carries as the call's result. The
    //    summarize call is a model call the run paid for, so what it reported
    //    joins the run's total like a brain turn's. It is not the context size:
    //    the fold clears that until the next brain turn reports one.
    const spent = msg.result.output.usage;
    const settledRetry: State = {
      ...resetCompactionFailures(s),
      compaction: settleOk(s.compaction, key, msg.result),
      usage: spent === undefined ? s.usage : addUsage(s.usage, spent),
    };

    // 2) Fold-back. `folding` is the count the trigger pinned on `awaiting`; the
    //    summary turn replaces those oldest turns + their records.
    const folding = conv.awaiting.folding;
    const summaryTurn: AgentTurn = {
      content: msg.result.output.summary,
      toolCalls: [],
    };
    const foldedConv = foldSummary(conv, folding, summaryTurn);
    const folded = stepDomain(
      noted(
        { ...settledRetry, conversation: foldedConv },
        { kind: "compaction_settled", folded: folding, at },
      ),
      { _tag: "compaction", at, folded: folding, summary: summaryTurn },
    );
    // The summary was a model call the run paid for, and the turn boundary's
    // stops were read before it: read them again, so a budget the summary
    // took the run past stops it here rather than after one more brain call.
    return atTurnBoundary(folded, at, () => fireBrainCall(folded, at));
  }

  /**
   * Back off after a failed summarize attempt while both the retry policy and
   * the run's failure streak allow it. When compaction ends without a summary,
   * the agent keeps the transcript and returns to the turn boundary. PURE.
   */
  function compactErr(
    s: State,
    key: string,
    msg: AgentCompactErrMsg,
    at: number,
  ): readonly [State, readonly AgentCmd<TC>[]] {
    // Only the summarize call in flight can fail: a failure for one the run has
    // moved past (it ended, it carried on, a retry is already armed) changes
    // nothing.
    const conv = requireAwaiting(s, "compacting");
    if (conv === null || s.compaction.calls[key]?.phase !== "running") {
      return [s, []];
    }
    const consecutive = (s.compactionFailures?.consecutive ?? 0) + 1;
    const disabled = consecutive >= maxCompactionFailures;
    const compaction = settleErr(
      s.compaction,
      key,
      msg.error,
      msg.at,
      disabled ? undefined : config.retry,
      seedOf(s),
    );
    const settledRetry: State = noted(
      { ...s, compaction, compactionFailures: { consecutive, disabled } },
      attemptFailed(s, key, s.compaction, compaction, msg.error, at),
    );

    // A retry is armed (`waiting_retry`) → not terminal → keep awaiting the
    // compaction call its timer re-issues.
    if (compaction.calls[key]?.phase === "waiting_retry") {
      return [settledRetry, []];
    }

    // Exhausted retry (or no retry) → proceed WITHOUT compacting: drop the
    // `compacting` state, fire the next brain call on the un-compacted transcript.
    // The summarize call has ended, so its backoff counter ends with it, as a
    // success's does: the next compaction is a new call, starting at attempt 1
    // with its whole retry budget.
    const resumed: State = {
      ...settledRetry,
      compaction: { ...compaction, retry: without(compaction.retry, key) },
      conversation: { ...conv, awaiting: { kind: "llm" } },
    };
    const next = disabled
      ? noted(resumed, {
          kind: "compaction_disabled",
          consecutiveFailures: consecutive,
          at,
        })
      : resumed;
    return atTurnBoundary(next, at, () => fireBrainCall(next, at));
  }

  // === Verb: onTimer =======================================================

  /**
   * A timer fired — disambiguated by Sub id across the composed bricks:
   *
   *   - a `monitored:safety:*` id → the no-progress watchdog → fail the run via
   *     the run's `onDeadline`.
   *   - a `resilient:retry:$compact` id → a COMPACTION retry timer → re-run the
   *     compaction call as the dedicated `compact_run` (#85).
   *   - any other `resilient:*` id → a brain-call retry timer → re-run the brain
   *     call.
   *
   * A retry timer is taken only for the wait that armed it: the call must be
   * waiting, and the fire's `atMs` must be that wait's `retryAtMs`. A second copy
   * of an earlier wait's timer no-ops, so it cannot call the model before the
   * backoff has run out. The routing is by id prefix/suffix. PURE.
   */
  function onTimer(
    s: State,
    msg: AgentTimerMsg,
  ): readonly [State, readonly AgentCmd<TC>[]] {
    // A run that has ended arms no timer, so a fire that was already on its way
    // is stale: it must not call the model for a run nobody is waiting on.
    if (isSettled(s)) return [s, []];
    if (msg.id.startsWith("monitored:")) {
      const [runSlice] = run.onDeadline(s.run, msg);
      return [{ ...s, run: runSlice }, []];
    }
    // The compaction slice's timer is keyed on the reserved `$compact` purpose
    // (`resilient:retry:$compact`), distinct from every brain purpose, so the
    // suffix routes the fire to the right slice.
    if (msg.id.endsWith(`:${COMPACTION_PURPOSE}`)) {
      const [compaction, due] = onRetryTimer(s.compaction, msg);
      return due === null
        ? [{ ...s, compaction }, []]
        : [
            noted(
              { ...s, compaction },
              attemptStarted(s, due.key, s.compaction, msg.atMs),
            ),
            [compactRun(s, due.input)],
          ];
    }
    const [resilience, due] = onRetryTimer(s.resilience, msg);
    return [
      due === null
        ? { ...s, resilience }
        : noted(
            { ...s, resilience },
            attemptStarted(s, due.key, s.resilience, msg.atMs),
          ),
      due === null
        ? []
        : [
            brainRun({
              key: due.key,
              id: callIdFor(s, due.key, s.resilience),
              input: due.input,
            }),
          ],
    ];
  }

  // === Verb: boot ==========================================================

  /**
   * Resume after a reload (cold wake) — the seed's boot reconcile, generalized.
   * Re-seeds the watchdog clock to `at` (a cold wake is not a no-progress wedge)
   * via the run's `boot`, then RE-EMITS the ONE outstanding effect derived
   * from `phase × awaiting`:
   *
   *   - awaiting `llm`   → re-fire the brain call (idempotent:
   *     had the response been processed, the durable Model would already have
   *     advanced + persisted, so boot re-emits the NEXT effect).
   *   - awaiting `tools` → re-fire every in-flight tool Cmd (idempotent via
   *     `callId` — the consumer's tool runner dedupes a re-issued call).
   *   - awaiting `compacting` → re-fire the in-flight compaction call (#85),
   *     exactly like the brain call.
   *   - no conversation (settled) → no effect.
   *
   * A no-op on a settled run. PURE.
   */
  function boot(
    s: State,
    at: number,
  ): readonly [State, readonly AgentCmd<TC>[]] {
    if (isSettled(s)) return [s, []];
    const [runSlice] = run.boot(s.run, at);
    const resumed: State = { ...s, run: runSlice };

    const conv = resumed.conversation;
    if (conv === null) return [resumed, []];

    if (conv.awaiting.kind === "llm") {
      // Re-fire the brain call. The slice already tracks it `running`;
      // re-issuing the same key just re-marks it and re-emits the run Cmd.
      return fireBrainCall(resumed, at);
    }

    if (conv.awaiting.kind === "compacting") {
      // Re-fire the in-flight compaction round-trip (#85). The compaction slice
      // already tracks `$compact` running; re-issuing the same key just
      // re-marks it and re-emits the `compact_run` Cmd.
      const input = compactionCall(conv, conv.awaiting.folding);
      const compaction = attempt(resumed.compaction, COMPACTION_PURPOSE, input);
      return [
        noted(
          { ...resumed, compaction },
          attemptStarted(resumed, COMPACTION_PURPOSE, resumed.compaction, at),
        ),
        [compactRun(resumed, input)],
      ];
    }

    // awaiting tools → re-fire every running tool's effect Cmd. Every call still
    // in flight starts again from THIS process's point of view: a listener
    // attached after the kill saw none of them start (#331).
    const running = resumed.tools.running;
    return [
      noted(resumed, ...toolsStarted(running, at)),
      running.map((c) => toolCmd(resumed, c)),
    ];
  }

  // === Verb: cancel ========================================================

  /**
   * Settle the run `cancelled` at `at` — the fold of an aborted `AbortSignal`.
   * Delegates the phase move to the run and emits NO Cmd, which is the
   * whole of "stop dispatching new work": from here `isSettled` holds, so every
   * later Msg — a tool settling, a brain call returning, a retry timer firing —
   * folds to a no-op and issues nothing. The effects already in flight are not
   * recallable (a promise cannot be cancelled); they run to their own end, and
   * the projector reads a cancelled run as closed to their late results.
   *
   * The conversation is left exactly as it stood. Clearing it would destroy the
   * transcript of the work that DID happen before the stop, and a cancelled run
   * is a run someone may still want to read.
   *
   * A no-op on a settled run — the run's own guard — so an abort racing a
   * finish never overwrites the outcome that won. PURE.
   */
  function cancel(
    s: State,
    at: number,
  ): readonly [State, readonly AgentCmd<TC>[]] {
    const [runSlice] = run.cancel(s.run, at);
    return [{ ...s, run: runSlice }, []];
  }

  // === Identity =============================================================

  const noAwaitedCall = { kind: "noAwaitedCall" } as const;

  /**
   * What this Model is waiting on, by id: the brain call while it awaits a turn,
   * the summarize call while it awaits a summary, the turn's batch of tool calls
   * while it awaits tools. When nothing is awaited, an identity distinct from
   * any answer also lets the filter report drops after a run has ended. Within
   * a batch the ledger tells the calls apart by `callId`. PURE.
   */
  function awaitedId(s: State): string | typeof noAwaitedCall {
    if (isSettled(s)) return noAwaitedCall;
    switch (s.conversation?.awaiting.kind) {
      case "llm":
        return callIdFor(s, "act", s.resilience);
      case "compacting":
        return callIdFor(s, COMPACTION_PURPOSE, s.compaction);
      case "tools":
        return toolBatchIdOf(seedOf(s), s.conversation.turnCount);
      default:
        return noAwaitedCall;
    }
  }

  // === Subs ================================================================

  /**
   * The merged deadline list — the brain-call retry timers, the COMPACTION
   * retry timers (the dedicated `$compact` slice, #85), and the no-progress
   * safety deadline (`./run`). All are `deadline.Sub`s told apart by id (the
   * compaction timers are keyed `resilient:retry:$compact`, distinct from every
   * brain timer), armed by ONE `deadline` Sub (`deadlinesSub`) and its
   * `subscribeDeadline` runner. PURE.
   */
  function subs(s: State): readonly deadline.Sub[] {
    // A run that has ended waits for nothing. This includes a run a guard
    // stopped, whose `run.phase` is still `running`: its safety deadline and
    // any retry still armed must not wake a host (a Durable Object alarm) for
    // a run that is over.
    if (isSettled(s)) return [];
    return [
      ...deadlines(s.resilience),
      ...deadlines(s.compaction),
      ...run.deadlines(s.run),
    ];
  }

  // === Handlers ============================================================

  /**
   * The brain-call interpret handler — the `resilient_run` cell `toMachine`
   * wires, built from the config's `model` (`./model`).
   * It invokes the model and RETURNS the outcome of parsing its answer: the
   * brain Cmd is `Cmd.define`d, so the engine mints `resilient_run_ok` /
   * `resilient_run_err` from it (ADR 0021), and dispatches them to the
   * reducer's `succeed` / `fail` arms — which advance the retry loop AND fold
   * the parsed turn into the conversation.
   */
  function brainHandlers<Ctx>(): Interpret<
    AgentLlmOkMsg | AgentLlmErrMsg,
    AgentLlmRunCmd,
    Ctx
  > {
    return { resilient_run: invokeBrain };
  }

  /**
   * Wire the agent into a single runnable `defineMachine`, returned as a
   * `Wired` beside its handlers. The host Msg union is the closed set of verb
   * entry points; `update` routes each to the matching verb, `subs` declares
   * one `deadline` Sub over every brick's deadlines, `subscribe` carries its
   * runner, and `interpret` is the FIXED brain-call handler.
   *
   * The brain call uses the FIXED no-arg handler (`brainHandlers`): it returns
   * the call's outcome, and the engine mints `resilient_run_ok` /
   * `resilient_run_err` from it (ADR 0021). The `resilient_run_ok` arm runs
   * `succeed` (reset retry + fold the parsed turn) and the
   * `resilient_run_err` arm runs `fail` (back off via retry, re-arm the timer).
   * This is what drives the loop to a clean terminal `done` with a reset retry
   * slice — fixing the L3 break where the old detached handler dispatched the
   * turn directly, never settled the brain call, and so `succeed` never ran
   * (stuck `running`, accumulating retry).
   *
   * The consumer supplies nothing to interpret: the tool cells are the config's
   * router's, and the agent owns the brain and `compact_run` cells.
   *
   * The Msg union is fixed to the agent's own verb-driven Msgs plus the router's
   * settled `<name>_ok` / `<name>_err`, so the machine is self-contained.
   */
  function toMachine(opts?: {
    /** Stamps the summarize settle's `at`. Omit → `Date.now`. */
    readonly clock?: () => number;
  }): ReturnType<AgentToMachine<T, D>> {
    type M = AgentMachineMsg | ToolMsg<T>;
    type Ctx = ToolsCtx<T>;
    const { tools } = config;
    // `ACmd` unions `NonBrainCmd` with the brain Cmd — fully concrete (no
    // pending conditional) and built from the SAME pieces `mergeInterpret`
    // joins, so the merge result is syntactically `Interpret<M, ACmd, Ctx>`.
    // `NonBrainCmd` is the per-tool `TC` and the `compact_run` Cmd (#85). The
    // agent owns the `compact_run` cell: one summarize attempt with its own
    // model, returning `compact_ok` / `compact_err`; the slice verbs own the
    // retry. Without a policy the Cmd never fires.
    type NonBrainCmd = TC | AgentCompactRunCmd;
    type ACmd = AgentLlmRunCmd | NonBrainCmd;
    // The FIXED brain handler returns an outcome; the engine mints the
    // `resilient_run_ok` / `resilient_run_err` Msg from it and dispatches that
    // into `update` (the `resilient_run_*` arms below). It is PRECISELY an
    // `Interpret` over the brain Cmd (`AgentLlmRunCmd`); the other half is an
    // `Interpret` over `TC` and `compact_run`. `mergeInterpret` joins the two
    // disjoint halves into the full `Interpret<M, ACmd, Ctx>` — each key maps
    // precisely (`resilient_run` → the brain cell, `TC["_tag"]` → the router's
    // cells, `compact_run` → the agent's summarize cell), with the one sound
    // mapped-type identity isolated in the helper rather than laundered through
    // `as unknown as` here.
    //
    // At `toolConcurrency > 1` the router's cells are the FANNING ones (ADR
    // 0018 option (c)): they launch their tool, return, and settle in
    // Cmd-emission order through `run`'s own edge, so a turn's calls overlap on
    // the clock. At the serial default the cells are the exact functions
    // `toolRouter` built — the knob's own wall-clock promise, and nothing below
    // it changes.
    const toolCellsInterpret =
      concurrency > 1 ? fanOutInterpret<T>(tools.interpret) : tools.interpret;
    const summarize = compactHandler(config.model, opts?.clock ?? Date.now);
    const nonBrainInterpret = {
      ...toolCellsInterpret,
      [MsgType.CompactRun]: summarize,
    } as Interpret<M, NonBrainCmd, Ctx>;
    const interpret: Interpret<M, ACmd, Ctx> = mergeInterpret<
      M,
      NonBrainCmd,
      AgentLlmRunCmd,
      Ctx
    >(nonBrainInterpret, brainHandlers<Ctx>());

    // Type the dispatch table explicitly so each cell gets its narrowed Msg
    // and the Reducer-form overload of `defineMachine` matches cleanly (the
    // agent State is not a discriminated union, so the Transitions overload's
    // `update` field collapses to `never` and would otherwise mask inference).
    // The router's settled Msgs (#56) fold one cell per `<name>_ok` /
    // `<name>_err`, read off the router's defs, each routed through `outcomeOf`
    // so the `_ok` value and the `{ _tag }` failure's `reason` are rendered in
    // ONE place. The record is built per def at runtime, which is why the
    // reducer is assembled as a record and typed at the `M` union below.
    type ToolCell = (
      s: State,
      m: ToolMsg<T>,
    ) => readonly [State, readonly AgentCmd<TC>[]];
    const foldTool: ToolCell = (s, m) => {
      const settled = tools.outcomeOf(m);
      if (settled === undefined || settled === null) return [s, []];
      // `toolErr` takes the WHOLE failure the router built, so the
      // `{ _tag, …payload }` beside the reason (#115) rides through intact —
      // re-deriving it from a string here is exactly the loss.
      return settled.outcome.kind === "ok"
        ? toolOk(s, settled.callId, settled.outcome.result as R, m.at)
        : toolErr(s, settled.callId, settled.outcome, m.at);
    };
    const toolCell: ToolCell = (s, m) =>
      transition(s, m.at, (entered) => foldTool(entered, m));
    // `null` is "addressed to no one": it equals no id, so the engine drops it.
    // `undefined` is "not an answer", and goes through.
    const addressedId = (m: M): string | null | undefined => {
      if (isModelSettle(m)) return settledCallId(m) ?? null;
      const settled = tools.outcomeOf(m);
      return settled === null ? undefined : (settled.id ?? null);
    };
    const toolCells: Record<string, ToolCell> = {};
    for (const def of tools.defs) {
      toolCells[def.okType] = toolCell;
      toolCells[def.errType] = toolCell;
    }
    const ownUpdate: Reducer<State, AgentMachineMsg, AgentCmd<TC>> = {
      [MsgType.AgentStart]: (s, m) => entering.start(s, m.runId, m.at),
      // The engine-minted brain-call settle Msgs (from `brainHandlers`' outcome):
      // success runs `succeed` (reset retry + fold the turn), failure runs `fail`.
      [MsgType.ResilientOk]: (s, m) => entering.succeed(s, m, m.at),
      [MsgType.ResilientErr]: (s, m) => entering.fail(s, m, m.at),
      // The re-entered compaction settle Msgs (from the agent's `compact_run`
      // cell, #85): `compact_ok` folds the summary back (drop oldest turns +
      // their records, fire the next brain call), `compact_err` backs off via the
      // compaction retry or proceeds without compacting.
      [MsgType.CompactOk]: (s, m) => entering.compactOk(s, m.key, m, m.at),
      [MsgType.CompactErr]: (s, m) => entering.compactErr(s, m.key, m, m.at),
      deadline_exceeded: (s, m) => entering.onTimer(s, m),
      [MsgType.AgentBoot]: (s, m) => entering.boot(s, m.at),
      [MsgType.AgentCancel]: (s, m) =>
        transition(s, m.at, (entered) => cancel(entered, m.at)),
    };
    // `ownUpdate` carries every `AgentMachineMsg` cell (checked above);
    // `toolCells` carries one per router def. The join is `Reducer` over the
    // union `M` — a mapped type over a generic `T` that TS cannot enumerate,
    // so the identity is asserted once here.
    const update = { ...ownUpdate, ...toolCells } as Reducer<
      State,
      M,
      AgentCmd<TC>
    >;

    // Build the machine as a fully-typed `Machine<...>` const, then pass it
    // through `defineMachine`'s identity. Annotating the const pins the concrete
    // type params here; calling `defineMachine` with explicit type args instead
    // would defer the `Machine` type's conditionals over the generic `TC` and
    // fail the overload.
    const machine: Omit<
      Machine<State, M, ACmd, deadline.Subs, Ctx>,
      "update"
    > & {
      readonly update: Reducer<State, M, ACmd>;
    } = {
      init: (loaded) => (loaded !== null ? [loaded, []] : [init(), []]),
      update,
      // An answer is addressed to what it settles: a model answer to its call
      // (`callIdFor`), a tool answer to its turn's batch (`toolBatchIdOf`). The
      // engine drops one that is not what this Model awaits before `update`
      // runs, so a late or repeated answer from an earlier run, turn or attempt
      // never reaches a verb, even when a model reuses a call id. A tool answer
      // whose Cmd names no turn is addressed to no turn, and is dropped as one
      // for another run is: the agent issues every tool Cmd with its turn, so
      // such an answer was built by hand or comes from another producer. A Msg
      // that answers no call (a start, a boot, a timer), or a model answer that
      // names none, is not addressed and goes through to the verb's own guard.
      identity: { ofState: awaitedId, ofMsg: addressedId },
      subs: [deadlinesSub(subs)],
      // The brain run Cmd is `Cmd.define`d: listing it is what makes the
      // engine mint `resilient_run_ok` / `resilient_run_err` from the brain
      // handler's outcome. The router's defs ride beside it.
      cmds: [brainRun, ...tools.defs],
    };
    // The machine carries no handlers (#278, #279): `interpret` and the
    // `deadline` runner ride beside it, for the caller to hand `run`.
    // `interpret` is already checked as `Interpret<M, ACmd, Ctx>` where it is
    // built; each cell's form is conditional on whether its Cmd is
    // `Cmd.define`d (ADR 0021), and over the generic `TC` TS defers that and
    // cannot relate the two mapped types, so the checked table is handed over
    // unrelated here.
    return {
      machine: defineMachine(machine),
      interpret: interpret as never,
      subscribe: { deadline: subscribeDeadline },
      // One projector per machine: it keeps the set of outboxes it has already
      // projected, so it belongs to the one run this machine drives.
      events: agentEvents<R, T>({ tools }),
    };
  }

  // === The transition boundary (#331) ======================================

  /**
   * Run `verb` as ONE transition: empty the lifecycle outbox on the way in,
   * bring a Model persisted before `state.usage` up to it
   * ({@link withStateDefaults}), and note `run_ended` on the way out when this
   * is the transition that ended the run. Reading the end off `isSettled`
   * before and after, rather than at each site that can end a run, is what
   * makes `RunDone` once-only whichever of them did it — `done`, a turn or
   * time limit, a spent brain retry, a watchdog, a cancel.
   *
   * Every way a Msg enters goes through here: the knob's verbs and
   * `toMachine`'s cells. The verbs calling one another inside a transition do
   * not, so their notes accumulate in the order they happened. Emptying and
   * noting both build a fresh array, so a non-empty outbox belongs to the one
   * transition that filled it — `agentEvents` keys its once-only projection
   * on that (#355). PURE.
   */
  function transition(
    s: State,
    at: number,
    verb: (entered: State) => readonly [State, readonly AgentCmd<TC>[]],
  ): readonly [State, readonly AgentCmd<TC>[]] {
    const current = seededDomain(withStateDefaults(s));
    const entered: State =
      (current.lifecycle ?? []).length === 0
        ? current
        : { ...current, lifecycle: [] };
    const [next, cmds] = verb(entered);
    return !isSettled(entered) && isSettled(next)
      ? [noted(next, { kind: "run_ended", at }), cmds]
      : [next, cmds];
  }

  /**
   * What a start for `runId` means to the Model it meets. The `runId` is the
   * run's identity, so the stored one decides:
   *
   *   - `begin`   — the Model holds no run (`idle`): this is its first.
   *   - `repeat`  — the Model holds a run with this `runId`, in any phase: a
   *                 retried or concurrent request for the run it already has.
   *   - `restart` — the Model holds a run with another `runId` (a cancelled run
   *                 that never started has none): a new run replaces it.
   */
  type StartCase = "begin" | "repeat" | "restart";
  const startCaseOf = (s: State, runId: string): StartCase =>
    s.run.phase === "idle"
      ? "begin"
      : s.run.runId === runId
        ? "repeat"
        : "restart";

  type Entered = readonly [State, readonly AgentCmd<TC>[]];
  const begun = (s: State, runId: string, at: number): Entered =>
    transition(s, at, (e) => start(e, runId, at));
  /**
   * One interpreter for the start decision, one row per {@link StartCase}. A
   * `repeat` is the Model itself and no Cmd, ahead of `transition`, so it leaves
   * a Model with lifecycle notes exactly as it found it and a settled run
   * settled. Only a `begin` or a `restart` runs the one reset, `start`.
   */
  const STARTS = {
    begin: begun,
    restart: begun,
    repeat: (s): Entered => [s, []],
  } satisfies Record<
    StartCase,
    (s: State, runId: string, at: number) => Entered
  >;

  /** The verbs as entry points — each one a whole transition. */
  const entering = {
    start: (s: State, runId: string, at: number) =>
      STARTS[startCaseOf(s, runId)](s, runId, at),
    turn: (s: State, result: AgentTurn, at: number) =>
      transition(s, at, (e) => turn(e, result, at)),
    toolOk: (s: State, callId: string, result: R, at: number) =>
      transition(s, at, (e) => toolOk(e, callId, result, at)),
    toolErr: (s: State, callId: string, failure: ToolFailure, at: number) =>
      transition(s, at, (e) => toolErr(e, callId, failure, at)),
    succeed: (s: State, msg: AgentLlmOkMsg, at: number) =>
      transition(s, at, (e) => succeed(e, msg, at)),
    fail: (s: State, msg: AgentLlmErrMsg, at: number) =>
      transition(s, at, (e) => fail(e, msg, at)),
    compactOk: (s: State, key: string, msg: AgentCompactOkMsg, at: number) =>
      transition(s, at, (e) => compactOk(e, key, msg, at)),
    compactErr: (s: State, key: string, msg: AgentCompactErrMsg, at: number) =>
      transition(s, at, (e) => compactErr(e, key, msg, at)),
    onTimer: (s: State, msg: AgentTimerMsg) =>
      transition(s, msg.atMs, (e) => onTimer(e, msg)),
    boot: (s: State, at: number): Entered => {
      // Restored subscriptions already use the saved retryAtMs. Leave the wait
      // (and its watchdog) intact on both cold wake and duplicate boot.
      if (isAwaitingRetry(s)) return [s, []];
      return transition(s, at, (e) => boot(e, at));
    },
  };

  return {
    init,
    ...entering,
    isSettled,
    brainCall,
    subs,
    toMachine,
  };
}
