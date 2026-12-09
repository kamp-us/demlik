/**
 * The agent's reducer core, `createAgent` — private to tea. `defineAgent` is
 * the one public builder, and it builds on this. A durable, crash-recoverable
 * AI agent that drives the classic loop `llm → tools → fold → llm` until the
 * model stops asking for tools.
 *
 * This generalizes a production audit agent: the domain specifics are stripped,
 * and what remains — the loop, the durability, the boot-reconcile crash
 * recovery, the serial-vs-fanned tool dispatch — is yours. The consumer
 * supplies the only things that are genuinely domain: the tools, the prompts
 * (via the llm-call message loader), and the model. `createAgent(config)` returns
 * `init`, the verbs (each returning `readonly [State, Cmd[]]`), `subs`, and
 * `toMachine`, the wired machine `defineAgent` runs.
 *
 * ## The composition (three siblings wired into ONE machine)
 *
 *   - `./run` — the lifecycle + safety watchdog. The no-progress
 *     deadline auto-fails a wedged run, and `boot` re-arms it on a cold wake.
 *     The agent slice OWNS this slice and delegates `start` / `finish` /
 *     `progress` / `onDeadline` / `boot` to it.
 *   - `../llm-call` — every brain call. One
 *     `LlmCall` per turn, structured-output parsed, retry composed in. The agent
 *     delegates the resilient slice + verbs, and owns the one Promise handler
 *     that invokes the model (`./model`).
 *   - `../fan-out` — the tool calls a turn produced. Tools dispatch SERIALLY by
 *     default (concurrency 1); fan-out generalizes that to a bounded number
 *     LAUNCHED per transition, `config.toolConcurrency`. Above `1` a router's
 *     tool cells overlap on the clock while `runInterpret` stays serial — the
 *     fan-out is inside the Cmd handler, and its settles fold in emission
 *     order (ADR 0018). Each
 *     tool is an `of(call)` Cmd the consumer's own interpret performs; results
 *     route back through `toolOk` / `toolErr`. When the batch drains, the agent
 *     folds the gathered results back into the conversation and fires the next
 *     brain call (`fold → llm`).
 *
 * ## The flow loop, as TEA
 *
 *   1. `start` seeds a fresh conversation and fires the first brain call.
 *   2. `turn(msg)` folds one model turn:
 *        - no tool calls → the loop is done → `finish` the run to `done`.
 *        - tool calls → `scatter` them across fan-out (≤ concurrency in flight),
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
 *     resilient (retry) slice, the fan-out ledger, and the conversation are all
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
import { createFanOut, initFanOut } from "../internal/flow/fan-out";
import {
  createLlmCall,
  type LlmCall,
  type LlmOk,
  type LlmRunCmd,
} from "../internal/llm-call";
import {
  type deadline,
  deadlinesSub,
  subscribeDeadline,
} from "../internal/resilience/deadline";
import {
  createResilientCall,
  type resilientCall,
} from "../internal/resilience/resilient-call";
import { MsgType } from "../protocol";
import type { RetryPolicy } from "../retry-backoff";
import {
  type AgentCompactErrMsg,
  type AgentCompactOkMsg,
  type AgentCompactRunCmd,
  COMPACTION_PURPOSE,
  type CompactionOutputs,
  type CompactionPurpose,
} from "./compaction";
import {
  dedupeByCallId,
  foldSummary,
  freshConversation,
  NO_USAGE,
  toCompactRunCmd,
  withStateDefaults,
  withTurnUsage,
} from "./internal";
import type {
  AgentCmd,
  AgentLlmErrMsg,
  AgentLlmOkMsg,
  AgentLlmRunCmd,
  AgentMachineMsg,
  AgentTimerMsg,
} from "./machine";
import {
  brainHandler,
  compactHandler,
  type MessageLoader,
  type ModelPort,
} from "./model";
import { createMonitoredRun } from "./run";
import { isMidRun, isSettled, requireAwaiting } from "./status-table";
import {
  type AnyToolDef,
  fanOutInterpret,
  type ToolRouter,
  type ToolsCtx,
  type WiredToolCmd,
  type WiredToolMsg,
} from "./tool";
import {
  createToolLadder,
  isToolTimerId,
  type ToolResilienceState,
  type ToolTimerOutcome,
} from "./tool-resilience";
import {
  type AgentDomain,
  type AgentDomainEvent,
  type AgentFailure,
  type AgentLifecycleNote,
  type AgentState,
  type AgentStateOf,
  type AgentTurn,
  agentTurnSchema,
  type Conversation,
  type DomainRequired,
  MissingAgentDomainError,
  type ToolCall,
  type ToolFailure,
  type ToolOutcome,
  type ToolResilience,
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
 *   - `payloadOf` — build the per-call prompt payload the compaction
 *     `MessageLoader` reads (the turns being folded). Omit → `null` (the loader,
 *     if any, reads the conversation off the agent's own state). Opaque to the
 *     agent, exactly like the brain call's `payloadOf`.
 */
export interface CompactionPolicy<R, Msg = unknown> {
  /** PURE trigger: how many OLDEST turns to fold (`0` = skip). No clock/RNG. */
  readonly planCompaction: (conversation: Conversation<R>) => number;
  /** Build the summarize call's prompt payload from the turns being folded. Omit → `null`. */
  readonly payloadOf?: (
    conversation: Conversation<R>,
    folding: number,
  ) => unknown;
  /** The messages the summarize call sends the agent's model. Omit → `[]`. */
  readonly loadMessages?: MessageLoader<CompactionPurpose, Msg>;
}

// ===========================================================================
// Config — what the agent is configured with. The domain seams (tools /
// model) are required; everything cross-cutting (retry /
// deadline / concurrency / loader / maxTurns) is optional, per the
// resilient-call "omit a composed wrapper → omit its gate".
// ===========================================================================

/**
 * The core (non-compaction) agent configuration. The full `AgentConfig` adds
 * the optional compaction policy.
 *
 * Type parameters:
 *   - `R`       — the consumer's tool-result type (what `toolOk` carries).
 *   - `TC`      — the consumer's per-tool effect Cmd, the discriminated variant
 *                 `toolOf` produces. Kept PRECISE (a closed Cmd variant, not the
 *                 open `Cmd`) so `AgentCmd<TC>` stays a closed discriminated
 *                 union and the wired machine's interpret merge type-checks per
 *                 key — the brain handler maps to `resilient_run`, the tool one to
 *                 `TC["_tag"]` — with no laundering cast. Defaults to `Cmd` for
 *                 the consumer that does not care to name its tool Cmd.
 *   - `Msg`     — the model's message shape (threaded through the llm-call loader).
 *   - `D`       — the host's domain slice ({@link AgentDomain}). Defaults to
 *                 `never`: no `domain` key on the Model.
 */
export interface AgentConfigCore<
  R,
  TC extends Cmd = Cmd,
  Msg = unknown,
  D = never,
> {
  // ---- the run seam (the watchdog) ---------------------------------------
  /** No-progress watchdog budget, in ms. Omit → no watchdog. */
  readonly deadlineMs?: number;

  // ---- llm-call seam (the brain) ------------------------------------------
  /**
   * DI port — the brain. `async (messages) => turn` is the common path:
   * the returned turn is validated through `agentTurnSchema`, so a malformed turn is the run's
   * `llm` failure, not a throw. `(modelId) => Llm` is the advanced form for a
   * model that binds the structured-output schema itself.
   */
  readonly model: ModelPort<Msg, AgentTurn>;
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
  /** Backoff policy for brain calls, composed into `../llm-call`. Omit → no backoff. */
  readonly retry?: RetryPolicy;
  /** DI port — the SDK / message loader. Omit → brain calls invoke with `[]`. */
  readonly loadMessages?: MessageLoader<"act", Msg>;

  // ---- fan-out seam (the tools) -------------------------------------------
  /** Map one tool call to the effect Cmd the consumer's interpret performs. */
  readonly toolOf: (call: ToolCall) => TC;
  /**
   * The per-tool timeout / retry knob for a call, read once per launch. `null`
   * (or an omitted seam) → the tool runs bare and its settle path is the plain
   * fan-out one, byte for byte what it was before the knob existed.
   *
   * This is the seam a `toolRouter` fills from the `tool()` specs
   * (`router.resilienceOf`), which is how `defineAgent` grows the knob without
   * growing a lid option: the policy is declared where the tool is. A hand-wired
   * `createAgent` supplies it directly. It must be PURE and config-derived — the
   * reducer calls it on the launch path.
   */
  readonly toolResilienceOf?: (call: ToolCall) => ToolResilience | null;
  /**
   * How many of ONE turn's tool calls a transition LAUNCHES at once. At the
   * default `1` a turn's calls go out one at a time; raise it and up to that
   * many move from `pending` to `running` in the fan-out ledger in a single
   * transition, so the durable Model (and a `store`'s record of it) says what
   * was launched.
   *
   * Above `1` those calls also OVERLAP on the clock, so a turn of two slow
   * tools costs the slower rather than the sum — but only for the tool cells a
   * `toolRouter` owns (the `toMachine({ tools })` path, which `defineAgent`
   * takes). The overlap lives inside those cells, never in the kernel:
   * `runInterpret` still interprets a transition's Cmds one after another and
   * never interleaves two handlers (ADR 0018). A hand-wired `toolInterpret`
   * cell is yours, so it overlaps only if you write it to.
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
    conversation: Conversation<R>,
    instructions: string | null,
    input: string | null,
  ) => unknown;
  /** The model id every brain call invokes. Omit → `null` (the host's default). */
  readonly modelId?: string | null;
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
  readonly stopWhen?: (state: AgentStateOf<R, D>) => boolean;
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
  readonly continueWhen?: (state: AgentStateOf<R, D>) => string | null;
  /**
   * The host's own domain state, folded from the transcript events the kernel
   * settles and kept in the Model under `domain`. See {@link AgentDomain}.
   * Omit → the Model has no `domain` key and the reducer is unchanged.
   */
  readonly domain?: AgentDomain<D, R>;

  // ---- determinism seam ----------------------------------------------------
  /**
   * The impurity-injection seam for the inherited brain-call retry jitter — the
   * ONE place this otherwise-pure machine reads randomness. Pass a fixed
   * `() => 0` to pin backoff (tests, replay, durability proofs). Omit →
   * `Math.random`, read only at the resilient-call verb boundary.
   */
  readonly rng?: () => number;
}

/**
 * The agent configuration — the core seams plus an optional compaction policy.
 * Type parameters are documented on `AgentConfigCore`.
 */
export type AgentConfig<
  R,
  TC extends Cmd = Cmd,
  Msg = unknown,
  D = never,
> = AgentConfigCore<R, TC, Msg, D> & {
  /**
   * Summarize the oldest turns once the transcript grows. The agent runs the
   * summarize call with its own `model`. Omit → the transcript is never
   * compacted.
   */
  readonly compaction?: CompactionPolicy<R, Msg>;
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
 * `tools` is a `toolRouter`: its handlers are merged in, its settled
 * `<name>_ok` / `<name>_err` Msgs join the machine's `M` and fold into the
 * conversation, and its Cmds leave the `toolInterpret` obligation — a consumer
 * whose `toolOf` is the router's supplies no cell at all.
 * With no router (`T = never`) every type here reads exactly as before.
 */
export type AgentToMachine<R, TC extends Cmd, D = never> = <
  Ctx = object,
  T extends AnyToolDef = never,
>(opts?: {
  readonly tools?: ToolRouter<T>;
  readonly toolInterpret?: Interpret<
    AgentMachineMsg<R> | WiredToolMsg<T>,
    Exclude<TC, WiredToolCmd<T>>,
    Ctx
  >;
  readonly clock?: () => number;
}) => {
  readonly machine: Machine<
    AgentStateOf<R, D>,
    AgentMachineMsg<R> | WiredToolMsg<T>,
    AgentCmd<TC>,
    deadline.Subs,
    Ctx & ToolsCtx<T>
  >;
  readonly interpret: Interpret<
    AgentMachineMsg<R> | WiredToolMsg<T>,
    AgentCmd<TC>,
    Ctx & ToolsCtx<T>
  >;
  readonly subscribe: Subscribe<
    AgentMachineMsg<R> | WiredToolMsg<T>,
    deadline.Subs,
    Ctx & ToolsCtx<T>
  >;
};

/**
 * The agent handle `createAgent` returns — the uniform verb contract every tea
 * composition exposes, plus the wired `toMachine` and `brainInterpret`, the
 * brain call's handler for a consumer wiring the verbs by hand. The model
 * message shape `Msg` does not appear on the handle's surface (it is internal to the
 * brain call's loader), so it is not a type parameter here — only `createAgent`
 * carries it, to thread the config's `loadMessages` / `model` ports.
 */
export interface AgentKnob<R, TC extends Cmd, D = never> {
  readonly init: () => AgentStateOf<R, D>;
  /**
   * Start the run `runId`: seed a fresh conversation, zero the
   * run's usage, clear its output and failure, and fire the first brain call.
   * The `runId` is the run's identity, so a start for the run the State already
   * holds, in any phase, is a repeat: it returns that State itself and no
   * commands. That is what makes a retried or concurrent start request safe.
   * Only a State with no run, or a different `runId`, starts a run.
   */
  readonly start: AgentVerb1<R, TC, [runId: string, at: number], D>;
  readonly turn: AgentVerb1<R, TC, [result: AgentTurn, at: number], D>;
  readonly toolOk: AgentVerb1<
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
    R,
    TC,
    [callId: string, failure: string | ToolFailure, at: number],
    D
  >;
  readonly succeed: AgentVerb1<R, TC, [msg: AgentLlmOkMsg, at: number], D>;
  readonly fail: AgentVerb1<R, TC, [msg: AgentLlmErrMsg, at: number], D>;
  readonly compactOk: AgentVerb1<
    R,
    TC,
    [key: string, msg: AgentCompactOkMsg, at: number],
    D
  >;
  readonly compactErr: AgentVerb1<
    R,
    TC,
    [key: string, msg: AgentCompactErrMsg, at: number],
    D
  >;
  readonly onTimer: AgentVerb1<R, TC, [msg: AgentTimerMsg], D>;
  readonly boot: AgentVerb1<R, TC, [at: number], D>;
  /**
   * Whether the run has ended: `done`, `failed` (a guard's `failure` counts,
   * though `run.phase` stays `running`) or `cancelled`. Hand it to `run` as
   * `terminal`.
   */
  readonly isSettled: (s: AgentStateOf<R, D>) => boolean;
  readonly brainCall: (s: AgentStateOf<R, D>) => LlmCall<"act">;
  readonly subs: (s: AgentStateOf<R, D>) => readonly deadline.Sub[];
  readonly toMachine: AgentToMachine<R, TC, D>;
  /**
   * The brain call's `resilient_run` handler — the one `toMachine` wires. Its
   * Cmd is `Cmd.define`d, so it returns an outcome and the engine mints the
   * `resilient_run_ok` / `resilient_run_err` Msg that `succeed` / `fail` fold
   * (ADR 0021). List `AgentKnob`'s brain Cmd def in `cmds` when you hand-wire.
   */
  readonly brainInterpret: () => Interpret<
    AgentLlmOkMsg | AgentLlmErrMsg,
    AgentLlmRunCmd,
    unknown
  >;
  /** The brain call's `Cmd.define`d run Cmd def — list it in `cmds` when you hand-wire. */
  readonly brain: resilientCall.RunCmdDef<
    LlmCall<"act">,
    LlmOk<"act", { readonly act: AgentTurn }>
  >;
}

/** A verb taking the state + `Args`, returning the agent's `[State, Cmd[]]` tuple. */
type AgentVerb1<
  R,
  TC extends Cmd,
  Args extends readonly unknown[],
  D = never,
> = (
  s: AgentStateOf<R, D>,
  ...args: Args
) => readonly [AgentStateOf<R, D>, readonly AgentCmd<TC>[]];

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
 * Assemble an agent from `config` — the model and how a tool call is turned
 * into a command — and get back its `init`, verbs and `subs`
 * plus a `toMachine()` that wires all of it into one machine you hand to `run`,
 * which is the layer to reach for only once `defineAgent` cannot express the run
 * you want — a newcomer starts there, not here.
 *
 * Pass `compaction` to have long conversations summarized as they grow; the
 * agent runs the summarize call with its own `model`. `rng` is the determinism
 * seam for the retry backoff — pass a fixed `() => 0` to pin it in tests; omit
 * for `Math.random`.
 */
export function createAgent<R, TC extends Cmd = Cmd, Msg = unknown, D = never>(
  config: AgentConfig<R, TC, Msg, D> & DomainRequired<D, R>,
): AgentKnob<R, TC, D> {
  const rng = config.rng ?? Math.random;
  // ---- The three composed sub-knobs --------------------------------------

  const run = createMonitoredRun({
    ...(config.deadlineMs !== undefined
      ? { deadlineMs: config.deadlineMs }
      : {}),
  });

  const llm = createLlmCall<"act", { readonly act: AgentTurn }>(
    {
      schemas: { act: agentTurnSchema },
      ...(config.retry !== undefined ? { retry: config.retry } : {}),
    },
    rng,
  );
  // The one handler that invokes the model: the config's two ports around the
  // pure `llm` knob, returning the outcome the engine mints into
  // `resilient_run_ok` / `resilient_run_err` (ADR 0021).
  const invokeBrain = brainHandler<Msg>(llm, {
    model: config.model,
    ...(config.loadMessages !== undefined
      ? { loadMessages: config.loadMessages }
      : {}),
  });

  // The DEDICATED compaction round-trip's resilient slice (#85, design B1) — a
  // SECOND resilient-call slice keyed on the reserved `$compact` purpose, so the
  // summarize call inherits the SAME retry/backoff machinery as the brain call
  // WITHOUT sharing its slice (a compaction retry never touches the brain breaker
  // / retry counter). The agent owns the retry ORCHESTRATION (trigger → settle →
  // backoff → re-issue); the agent's own `compact_run` cell does the summarize
  // I/O, one model round-trip per attempt. The slice's `input` is the plain
  // `LlmCall<$compact>` request, its `result` the parsed `LlmOk`. Always
  // built; never driven when no policy is configured (the trigger never fires).
  const compactRc = createResilientCall<
    LlmCall<CompactionPurpose>,
    LlmOk<CompactionPurpose, CompactionOutputs>
  >({ ...(config.retry !== undefined ? { retry: config.retry } : {}) }, rng);

  // Tools fan out at `toolConcurrency` (default 1 = the seed's serial dispatch).
  // The fan-out item is the `ToolCall`; its identity is `callId`; each launch is
  // the consumer's `toolOf(call)` effect. No `join` — the agent reads completion
  // off `isComplete` at the settle boundary (it must fold + fire the next brain
  // call, not emit a single completion Cmd).
  // `TC` is the fan-out's launch-Cmd type and `never` its join-Cmd type (the
  // agent fires no `join` — it reads completion off `isComplete`), so `scatter`
  // / `itemOk` / `itemErr` return `readonly TC[]` (not the widened `Cmd[]`). The
  // agent's verb tuples stay precisely `AgentCmd<TC>` with no widening cast
  // on the launch cmds.
  const fan = createFanOut<ToolCall, ToolOutcome<R>, TC, never>({
    concurrency: config.toolConcurrency ?? 1,
    idOf: (call) => call.callId,
    of: (call) => config.toolOf(call),
  });

  // The PER-TOOL timeout / retry ladders (#117) — one more `resilient-call`
  // composition, the third. `fan.of` still names the effect, but a tool that
  // declared a policy does not reach it directly: every launch the fan-out
  // authorizes is routed through `ladder.launch`, which arms the tool's timeout
  // and emits the run Cmd, and every settle is offered to the ladder first. A
  // tool that declared nothing is passed straight through, so the whole feature
  // is inert for an agent that uses none of it.
  const ladder = createToolLadder<TC>(
    config.toolResilienceOf ?? (() => null),
    config.toolOf,
    rng,
  );

  type State = AgentStateOf<R, D>;

  /** The starting slice — every brick's `init`, no conversation yet. */
  function init(): State {
    return withDomain({
      run: run.init(),
      resilience: llm.init(),
      tools: initFanOut<ToolCall, ToolOutcome<R>>(),
      conversation: null,
      usage: NO_USAGE,
      compaction: compactRc.init(),
      toolResilience: ladder.init(),
      refusedCalls: [],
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
   * The outcome the transcript and the fan-out keep for a settled call: a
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
      model: config.modelId ?? null,
      payload: config.payloadOf
        ? config.payloadOf(conversation, instructions, s.input)
        : null,
    };
  }

  /**
   * Fire the brain call: build the request ({@link brainCall}),
   * thread it through the resilient retry layer, and return the resilience-updated
   * state + the llm run Cmds. THE shared epilogue of every verb that (re-)enters
   * the brain path — `start`, `settleTool`'s drain, `compactOk`,
   * `compactErr`, `boot` — each concats its OWN leading Cmds onto the returned llm
   * Cmds. PURE — `at` is the only clock.
   */
  function fireBrainCall(
    s: State,
    at: number,
  ): readonly [State, readonly AgentCmd<TC>[]] {
    const call = brainCall(s);
    const [resilience, cmds] = llm.attempt(s.resilience, call, at);
    // The note names the call and does not copy it: `llm.attempt` just keyed
    // `call` on `resilience` by its purpose, and every verb that reaches here
    // ends its transition on this call, so the projector reads the request off
    // that slice — and a checkpoint holds the prompt once (#354).
    const started = noted(s, {
      kind: "brain_started",
      turn: s.conversation?.turnCount ?? 0,
      purpose: call.purpose,
      model: call.model,
      at,
    });
    return [{ ...started, resilience }, cmds];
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
      model: config.modelId ?? null,
      payload: payloadOf ? payloadOf(conv, folding) : null,
    };
  }

  /** The dedicated compaction round-trip's resilient slice type (#85, design B1). */
  type CompactionSlice = resilientCall.State<
    LlmCall<CompactionPurpose>,
    LlmOk<CompactionPurpose, CompactionOutputs>
  >;

  /**
   * Re-key a compaction verb's `[slice, resilient_run Cmds]` result so the emitted
   * Cmds carry the dedicated `compact_run` discriminant. The one place the
   * `with-resilience` boundary re-key ({@link toCompactRunCmd}) lives.
   */
  function reKeyCompactCmds(
    result: readonly [CompactionSlice, readonly LlmRunCmd<CompactionPurpose>[]],
  ): readonly [CompactionSlice, readonly AgentCompactRunCmd[]] {
    const [slice, cmds] = result;
    return [slice, cmds.map(toCompactRunCmd)];
  }

  /**
   * The compaction slice's three cmd-emitting verbs, wrapped so each returns its
   * `resilient_run` Cmds ALREADY re-keyed to the dedicated `compact_run`
   * discriminant. The re-key is an INVARIANT of talking to `compactRc` — its Cmds
   * must route to the compaction interpret cell, never the brain `resilient_run`
   * one — so it lives here ONCE instead of at every call boundary, where a single
   * forgotten `.map` would misroute a compaction run Cmd to the brain cell. PURE —
   * pure delegation + re-key. (`init` / `subs` emit no run Cmds → used on
   * `compactRc` directly.)
   */
  const compact = {
    attempt: (
      slice: CompactionSlice,
      key: CompactionPurpose,
      input: LlmCall<CompactionPurpose>,
      at: number,
    ): readonly [CompactionSlice, readonly AgentCompactRunCmd[]] =>
      reKeyCompactCmds(compactRc.attempt(slice, key, input, at)),
    settle: (
      slice: CompactionSlice,
      msg: Parameters<typeof compactRc.settle>[1],
    ) => {
      const { call, cmds, outcome } = compactRc.settle(slice, msg);
      return { call, cmds: cmds.map(toCompactRunCmd), outcome };
    },
    onTimer: (
      slice: CompactionSlice,
      msg: Parameters<typeof compactRc.onTimer>[1],
    ): readonly [CompactionSlice, readonly AgentCompactRunCmd[]] =>
      reKeyCompactCmds(compactRc.onTimer(slice, msg)),
  };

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
      ...s,
      run: runSlice,
      conversation,
      // A new run has cost nothing yet (#332).
      usage: NO_USAGE,
      failure: null,
      // A restart clears the prior run's terminal output — `result()` reads
      // `undefined` again until THIS run finishes (#46).
      output: null,
      tools: initFanOut<ToolCall, ToolOutcome<R>>(),
      // A restart also clears any prior compaction slice — a fresh run never
      // inherits the previous run's summarize retry bookkeeping (#85).
      compaction: compactRc.init(),
      // …and the prior run's refusals: those `callId`s belong to a batch this
      // run will never settle, so carrying them would only grow the Model (#145).
      refusedCalls: [],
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
   *   - non-empty `toolCalls` → `scatter` them across fan-out (≤ concurrency in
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
      if (text === null) return finish(answered, kept, at);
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

    // ── Tool calls → scatter across fan-out (serial by default). ──
    // The fan-out item identity IS `callId` (`idOf`). A model that emits the
    // SAME `callId` twice in one turn is a defect: scattering both would launch
    // the consumer's `toolOf(call)` effect twice for one identity (the dup runs
    // TWICE) while a single settle Msg can only close ONE of the two `running`
    // entries — the other stays in flight forever and the batch never drains.
    // Collapse duplicates by `callId` (keep first occurrence) so every distinct
    // tool launches exactly once and each `callId` settles exactly once.
    const batch = dedupeByCallId(result.toolCalls);
    const [tools] = fan.scatter(initFanOut<ToolCall, ToolOutcome<R>>(), batch);
    const nextConv: Conversation<R> = {
      ...withTurn,
      awaiting: { kind: "tools", batchTurn: withTurn.turns.length - 1 },
    };
    // An advance of the loop is progress — bump the run watchdog.
    const [runSlice] = run.progress(s.run, at);
    const [toolResilience, launchCmds, launched] = armLaunch(
      s,
      [],
      tools.running,
      at,
    );
    return [
      noted(
        {
          ...counted,
          run: runSlice,
          tools,
          toolResilience,
          conversation: nextConv,
        },
        ...toolsStarted(launched, at),
      ),
      launchCmds,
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
    const call = inFlight(s, callId);
    // A success ends the ladder for this call: `ladder.ok` drops its entry, and
    // dropping it is what disarms the timeout Sub — so the value settles and no
    // timer survives to fire against a call that is already folded.
    const laddered =
      call === null
        ? s
        : { ...s, toolResilience: ladder.ok(toolSlice(s), call, at) };
    return settleTool(laddered, callId, { kind: "ok", result }, at);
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
    reported: string | ToolFailure,
    at: number,
  ): readonly [State, readonly AgentCmd<TC>[]] {
    // A bare string is the hand-wired caller's shape and carries no tag — the
    // one untagged arm `ToolFailure`'s optional `_tag` exists for, beside a
    // record a pre-0.13 `Store` hands back.
    const failure: ToolFailure =
      typeof reported === "string"
        ? { kind: "error", reason: reported }
        : reported;
    const call = inFlight(s, callId);
    if (call === null) return settleTool(s, callId, failure, at);
    // Offer the failure to the ladder FIRST. A `null` verdict means it armed
    // another attempt: the fan-out entry stays `running`, nothing is folded, and
    // the wait is a timer Sub on the Model rather than an `await` inside a
    // handler — which is what makes the ladder survive a process kill. Anything
    // else is the failure the call ends on, ladder-authored or the tool's own —
    // and either way it is the STRUCTURED failure, so the `_tag` #115 keeps
    // survives the ladder instead of being flattened by passing through it.
    const [toolResilience, settled] = ladder.err(
      toolSlice(s),
      call,
      failure,
      at,
    );
    const next: State = { ...s, toolResilience };
    if (settled === null) return [next, []];
    return settleTool(next, callId, settled, at);
  }

  /** The in-flight `ToolCall` for `callId`, or `null` if none is running. PURE. */
  function inFlight(s: State, callId: string): ToolCall | null {
    return s.tools.running.find((c) => c.callId === callId) ?? null;
  }

  /**
   * The tool-ladder slice, defaulting to empty. The default is the rehydration
   * guard: a Model persisted before this slice existed comes back without the
   * field, and it must read as "no tool has laddered" rather than crash. PURE.
   */
  function toolSlice(s: State): ToolResilienceState {
    return s.toolResilience ?? {};
  }

  /**
   * The refused-`callId` list, defaulting to empty — the same rehydration guard
   * `toolSlice` carries, for the same reason: a Model persisted before the
   * field existed comes back without it, and it must read as "nothing refused
   * yet" rather than crash. PURE.
   */
  function refusedOf(s: State): readonly string[] {
    return s.refusedCalls ?? [];
  }

  /**
   * Arm every launch the fan-out just authorized. The fan-out's own launch Cmds
   * are DISCARDED in favour of these: a policied tool's effect must be emitted
   * by its resilient gate (which is what records the attempt and arms the
   * timeout), and a bare tool's is re-emitted here identically. The two lists
   * are the same calls either way — `after \ before` is exactly what the
   * fan-out moved into `running`, returned third so the caller can note each
   * one as started (#331). PURE.
   */
  function armLaunch(
    s: State,
    before: readonly ToolCall[],
    after: readonly ToolCall[],
    at: number,
  ): readonly [ToolResilienceState, readonly TC[], readonly ToolCall[]] {
    const known = new Set(before.map((c) => c.callId));
    const launched = after.filter((c) => !known.has(c.callId));
    const [slice, cmds] = ladder.launch(toolSlice(s), launched, at);
    return [slice, cmds, launched];
  }

  /**
   * Shared tool-settle body: route the outcome into fan-out, fold the matching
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
    // for an unknown / already-settled id is a no-op (fan-out also no-ops it).
    const call = prev.tools.running.find((c) => c.callId === callId);
    if (call === undefined) return [prev, []];

    // `step` folds the outcome as it settled; the fan-out results and the
    // tool record keep the projection.
    const kept = keptOutcome(call, outcome, at);
    const [tools] =
      kept.kind === "ok"
        ? fan.itemOk(prev.tools, callId, kept)
        : fan.itemErr(prev.tools, callId, kept);
    // The freed slot backfills from the queue — those launches are armed exactly
    // like the batch's first ones, so a queued tool gets its timeout too.
    const [toolResilience, launchCmds, launched] = armLaunch(
      prev,
      prev.tools.running,
      tools.running,
      at,
    );
    // A failure IS this call's public outcome: `onToolError` reports it now, so
    // any later success for the same `callId` is a late result of an abandoned
    // attempt and must be silent on every public channel (#145). Recorded here,
    // at the one settle body both the ladder's deadline arm and a tool's own
    // error pass through, so the projector needs no second rule per source.
    const refusedCalls =
      outcome.kind === "ok" ? refusedOf(prev) : [...refusedOf(prev), callId];
    // The same settle body is where a failure becomes public, so it is also
    // where it is noted — ahead of the backfilled launches, the order they
    // happened in (#331).
    const s: State = stepDomain(
      noted(
        { ...prev, toolResilience, refusedCalls },
        ...(outcome.kind === "ok"
          ? []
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
    if (!fan.isComplete(tools)) {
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
    const stopped = stopConditions(turned, at);
    if (stopped !== null) return stopped;
    const drained: State = {
      ...turned,
      tools: initFanOut<ToolCall, ToolOutcome<R>>(),
    };
    const compacting = maybeCompact(drained, at);
    if (compacting !== null) return compacting;
    const [runSlice] = run.progress(drained.run, at);
    const [fired, llmCmds] = fireBrainCall({ ...drained, run: runSlice }, at);
    return [fired, [...launchCmds, ...llmCmds]];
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
   *     re-keyed `compact_run` Cmd. `compact_ok` folds the summary back; the loop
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
    if (policy === undefined || conv === null) return null;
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
    // The `compact` adapter re-keys the composed `resilient_run` Cmd(s) to the
    // dedicated `compact_run` discriminant so they route to the compaction
    // interpret cell, never the brain `resilient_run` one (the `with-resilience`
    // boundary-re-key pattern).
    const [compaction, cmds] = compact.attempt(
      s.compaction,
      COMPACTION_PURPOSE,
      input,
      at,
    );
    return [
      { ...s, run: runSlice, conversation: compactConv, compaction },
      cmds,
    ];
  }

  /**
   * The turn boundary's three stop conditions, consulted in declaration order
   * on the state a drained batch just folded. Returns the terminal result when
   * one trips, or `null` for "the loop goes on" — so the caller reads one
   * branch rather than three, and a fourth guard lands here rather than in the
   * middle of the drain.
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
  function stopConditions(
    s: State,
    at: number,
  ): readonly [State, readonly AgentCmd<TC>[]] | null {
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
    return null;
  }

  // === Verb: succeed / fail (brain-call resilient settles) =================

  /**
   * Fold a brain-call SUCCESS — the single entry the engine-minted
   * `resilient_run_ok` Msg drives. Two halves, in order:
   *
   *   1. The RETRY layer: `llm.succeed` closes the breaker and DROPS this key's
   *      retry counter. This is the half the old detached wiring skipped — the
   *      detached handler dispatched the parsed turn directly and never
   *      settled the brain call, so `succeed` never ran, the resilient slice
   *      stayed stuck `running`, the breaker never closed, and the retry counter
   *      ACCUMULATED across the run (a later transient failure would trip
   *      `maxAttempts` prematurely). Running it here resets the retry slice every
   *      turn — a clean retry slice across the whole run.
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
    // or for a turn that already settled) folds nothing, so it projects
    // nothing: the resilient slice settles the call with the message as sent.
    if (requireAwaiting(s, "llm") === null) {
      const [resilience, retryCmds] = llm.succeed(s.resilience, msg);
      return [{ ...s, resilience }, retryCmds];
    }
    // 1) Advance the retry layer — resets retry[key], closes the breaker — with
    //    the kept turn as the call's settled result.
    const kept = keptTurn(msg.value.output, at);
    const [resilience, retryCmds] = llm.succeed(s.resilience, {
      ...msg,
      value: { ...msg.value, output: kept },
    });
    const settled: State = { ...s, resilience };
    // 2) Fold the parsed turn into the loop (scatter tools / finish the run).
    //    `msg.value.output` is the parsed `AgentTurn`.
    const [withTurn, turnCmds] = turn(settled, msg.value.output, at, kept);
    return [withTurn, [...retryCmds, ...turnCmds]];
  }

  /**
   * Record a brain-call failure: back off via the inherited retry (re-arming
   * the retry timer), or — when retry is exhausted / absent — the resilient
   * slice settles the call `failed`. The agent also stamps an `llm` failure on
   * its own slice so a consumer can render the terminal cause — the typed
   * `LlmErr` `llm.errOf` reads off the Msg. PURE.
   */
  function fail(
    s: State,
    msg: AgentLlmErrMsg,
    at: number,
  ): readonly [State, readonly AgentCmd<TC>[]] {
    const [resilience, cmds] = llm.fail(s.resilience, msg);
    // If the resilient slice settled this call terminally (no retry pending),
    // surface the agent-level llm failure too. A `waiting_retry` phase means a
    // retry is armed → not terminal → leave `failure` untouched.
    const call = resilience.calls[msg.cmd.key];
    const failure: AgentFailure | null =
      call?.phase === "failed"
        ? { reason: "llm", error: llm.errOf(msg), at }
        : s.failure;
    return [{ ...s, resilience, failure }, cmds];
  }

  // === Verb: compactOk / compactErr (compaction resilient settles) =========

  /**
   * Fold the compaction SUMMARY back (#85, design A1) — the entry the re-entered
   * `compact_ok` settle Msg drives. Two halves, in order:
   *
   *   1. The RETRY layer: `compactRc.settle` closes the compaction breaker and
   *      DROPS the `$compact` retry counter (the same reset the brain `succeed`
   *      does, on the dedicated compaction slice).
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
    // 1) Advance the compaction retry layer — resets retry[$compact], closes the
    //    compaction breaker. Reuses resilient-call's `settle` on the dedicated
    //    slice; the parsed `LlmOk` the `compact_ok` carries is its value.
    const { call: compaction, cmds: retryCmds } = compact.settle(s.compaction, {
      cmd: { key },
      value: msg.result,
      at: msg.at,
    });
    const settledRetry: State = { ...s, compaction };

    // Stale settle (the run is settled, or advanced/rebooted past this
    // compaction). The retry slice still resets above; emit only its cmds
    // (settling an `_ok` never emits a run Cmd, so `retryCmds` is empty here).
    const conv = requireAwaiting(settledRetry, "compacting");
    if (conv === null) return [settledRetry, retryCmds];

    // 2) Fold-back. `folding` is the count the trigger pinned on `awaiting`; the
    //    summary turn replaces those oldest turns + their records.
    const folding = conv.awaiting.folding;
    const summaryTurn: AgentTurn = {
      content: msg.result.output.summary,
      toolCalls: [],
    };
    const foldedConv = foldSummary(conv, folding, summaryTurn);
    // Resume the loop: fire the next brain call on the shrunk transcript.
    const [fired, llmCmds] = fireBrainCall(
      stepDomain(
        { ...settledRetry, conversation: foldedConv },
        { _tag: "compaction", at, folded: folding, summary: summaryTurn },
      ),
      at,
    );
    return [fired, [...retryCmds, ...llmCmds]];
  }

  /**
   * Record a compaction FAILURE (#85). Back off via the compaction slice's
   * inherited retry (re-arming the `$compact` retry timer), or — when retry is
   * exhausted / absent — PROCEED WITHOUT COMPACTING: flip `awaiting` back to
   * `llm` and fire the brain call on the (un-compacted) transcript. Compaction is
   * an OPTIMIZATION, not correctness: a failed summarize must not wedge or fail
   * the whole run (errors are data). This is the chosen option of design B1's
   * `compact_err` fork — it is strictly weaker than failing the run, and the
   * brain call's OWN resilient retry / the deadline watchdog still bound the
   * un-compacted continuation. A consumer that wants compaction failure to be
   * terminal can detect it on the `compaction` slice's `failed` phase. PURE.
   */
  function compactErr(
    s: State,
    key: string,
    msg: AgentCompactErrMsg,
    at: number,
  ): readonly [State, readonly AgentCmd<TC>[]] {
    const {
      call: compaction,
      cmds,
      outcome,
    } = compact.settle(s.compaction, {
      cmd: { key },
      error: msg.error,
      at: msg.at,
    });
    const settledRetry: State = { ...s, compaction };

    // A retry is armed (`retrying`) → not terminal → keep awaiting the
    // re-issued compaction call (the re-keyed run Cmd, if any, rides here).
    if (outcome.kind === "retrying") {
      return [settledRetry, cmds];
    }

    // Stale settle (run settled, or advanced/rebooted past this compaction).
    // Past the `waiting_retry` guard `fail` emits no run Cmd, so `cmds` is empty.
    const conv = requireAwaiting(settledRetry, "compacting");
    if (conv === null) return [settledRetry, cmds];

    // Exhausted retry (or no retry) → proceed WITHOUT compacting: drop the
    // `compacting` state, fire the next brain call on the un-compacted transcript.
    const resumedConv: Conversation<R> = { ...conv, awaiting: { kind: "llm" } };
    const [fired, llmCmds] = fireBrainCall(
      { ...settledRetry, conversation: resumedConv },
      at,
    );
    return [fired, [...cmds, ...llmCmds]];
  }

  // === Verb: onTimer =======================================================

  /**
   * A timer fired — disambiguated by Sub id across the composed bricks:
   *
   *   - a `monitored:safety:*` id → the no-progress watchdog → fail the run via
   *     the run's `onDeadline`.
   *   - a `resilient:*:$compact` id → a COMPACTION retry/deadline timer →
   *     re-run the compaction call via the compaction slice's `onTimer`, re-keying
   *     its re-issued `resilient_run` to the dedicated `compact_run` (#85).
   *   - any other `resilient:*` id → a brain-call retry timer → re-run the brain
   *     call via the inherited llm-call `onTimer`.
   *
   * Each brick `onTimer` / `onDeadline` verb tolerates a stale fire for another's
   * id (it no-ops on a non-matching id), so the routing is by id prefix/suffix.
   * PURE.
   */
  function onTimer(
    s: State,
    msg: AgentTimerMsg,
  ): readonly [State, readonly AgentCmd<TC>[]] {
    if (msg.id.startsWith("monitored:")) {
      const [runSlice] = run.onDeadline(s.run, msg);
      return [{ ...s, run: runSlice }, []];
    }
    // The compaction slice's timers are keyed on the reserved `$compact` purpose
    // (`resilient:retry:$compact` / `resilient:deadline:$compact`), distinct from
    // every brain purpose, so the suffix routes the fire to the right slice.
    if (msg.id.endsWith(`:${COMPACTION_PURPOSE}`)) {
      const [compaction, cmds] = compact.onTimer(s.compaction, msg);
      return [{ ...s, compaction }, cmds];
    }
    // A `$tool:`-keyed id is one of the per-tool ladders (#117): either a retry
    // timer, whose fire IS the next attempt, or a timeout, whose fire ends the
    // call. Both come back as data the reducer folds — the run cmds to re-issue
    // and, for a timeout, the settle order the fan-out then folds like any
    // other failure, so the model reads `timeout` as an ordinary tool error.
    if (isToolTimerId(msg.id)) return toolTimer(s, msg);
    const [resilience, cmds] = llm.onTimer(s.resilience, msg);
    return [{ ...s, resilience }, cmds];
  }

  /**
   * Fold one tool-ladder timer fire: apply it to the slice, emit whatever next
   * attempt it authorized, and settle every call it gave up on. A timeout's
   * settle runs through `settleTool`, so a timed-out call drains its batch and
   * fires the next brain call exactly as a handler-reported failure would —
   * there is no second completion path to keep in step. PURE.
   */
  function toolTimer(
    s: State,
    msg: AgentTimerMsg,
  ): readonly [State, readonly AgentCmd<TC>[]] {
    const [toolResilience, outcome] = ladder.onTimer(toolSlice(s), msg);
    return applyLadder(s, toolResilience, outcome, msg.atMs);
  }

  /**
   * Fold one ladder outcome onto the Model: adopt the new slice, keep the
   * attempts it authorized, and drive every call it gave up on through
   * `settleTool` so a ladder-ended call drains its batch and fires the next brain
   * call exactly as a handler-reported failure would. Shared by the timer fire
   * and the boot path, which produce the same outcome for the same reason — there
   * is no second completion path to keep in step. PURE.
   */
  function applyLadder(
    s: State,
    toolResilience: ToolResilienceState,
    outcome: ToolTimerOutcome<AgentCmd<TC>>,
    at: number,
  ): readonly [State, readonly AgentCmd<TC>[]] {
    let next: State = { ...s, toolResilience };
    const cmds: AgentCmd<TC>[] = [...outcome.cmds];
    for (const order of outcome.settle) {
      const [settled, more] = settleTool(next, order.callId, order.failure, at);
      next = settled;
      cmds.push(...more);
    }
    return [next, cmds];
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
   *     idempotent at the compaction slice's gate exactly like the brain call.
   *   - no conversation (settled) → no effect.
   *
   * A no-op on a settled run. PURE.
   */
  function boot(
    s: State,
    at: number,
  ): readonly [State, readonly AgentCmd<TC>[]] {
    const [runSlice] = run.boot(s.run, at);
    const resumed: State = { ...s, run: runSlice };
    if (isSettled(resumed)) return [resumed, []];

    const conv = resumed.conversation;
    if (conv === null) return [resumed, []];

    if (conv.awaiting.kind === "llm") {
      // Re-fire the brain call. The resilient slice already tracks it `running`;
      // re-issuing the same key is idempotent at the gate (re-emits the run Cmd).
      return fireBrainCall(resumed, at);
    }

    if (conv.awaiting.kind === "compacting") {
      // Re-fire the in-flight compaction round-trip (#85). The compaction slice
      // already tracks `$compact` running; re-issuing the same key is idempotent
      // at the gate, and the re-emitted `resilient_run` is re-keyed to `compact_run`.
      const input = compactionCall(conv, conv.awaiting.folding);
      const [compaction, cmds] = compact.attempt(
        resumed.compaction,
        COMPACTION_PURPOSE,
        input,
        at,
      );
      return [{ ...resumed, compaction }, cmds];
    }

    // awaiting tools → re-fire every running tool's effect Cmd, through the
    // ladder. It re-arms each policied call's timeout and — the point of the
    // whole exercise — SKIPS a call the kill caught between two attempts: that
    // one's next attempt is already owed to the retry timer `subs` re-arms off
    // the rehydrated slice, so re-firing here would buy an attempt the budget
    // never granted and reset the count that survived the kill.
    //
    // Every call still in flight starts again from THIS process's point of
    // view, whether the ladder re-fires it now or a retry timer owes it: a
    // listener attached after the kill saw none of them start (#331).
    const [toolResilience, outcome] = ladder.boot(
      toolSlice(resumed),
      resumed.tools.running,
      at,
    );
    return applyLadder(
      noted(resumed, ...toolsStarted(resumed.tools.running, at)),
      toolResilience,
      outcome,
      at,
    );
  }

  // === Verb: cancel ========================================================

  /**
   * Settle the run `cancelled` at `at` — the fold of an aborted `AbortSignal`.
   * Delegates the phase move to the run and emits NO Cmd, which is the
   * whole of "stop dispatching new work": from here `isSettled` holds, so every
   * later Msg — a tool settling, a brain call returning, a retry timer firing —
   * folds to a no-op and issues nothing. The effects already in flight are not
   * recallable (a promise cannot be cancelled); they run to their own end, and
   * the `refusedCalls` discipline (#145) keeps their late results off every
   * public channel.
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

  // === Subs ================================================================

  /**
   * The merged deadline list — the brain-call retry timers (`../llm-call`),
   * the COMPACTION retry timers (the dedicated `$compact` slice, #85), the
   * PER-TOOL retry + timeout timers (the `$tool:`-keyed ladders, #117), and the
   * no-progress safety deadline (`./run`). All are `deadline.Sub`s
   * told apart by id (the compaction timers are keyed `resilient:*:$compact`,
   * distinct from every brain timer), armed by ONE `deadline` Sub
   * (`deadlinesSub`) and its `subscribeDeadline` runner. PURE.
   */
  function subs(s: State): readonly deadline.Sub[] {
    return [
      ...llm.deadlines(s.resilience),
      ...compactRc.deadlines(s.compaction),
      ...ladder.subs(toolSlice(s)),
      ...run.deadlines(s.run),
    ];
  }

  // === Handlers ============================================================

  /**
   * The brain-call interpret handler — the `resilient_run` cell `toMachine`
   * wires, built from the config's `model` / `loadMessages` ports (`./model`).
   * It assembles messages, binds the purpose schema, invokes, and RETURNS the
   * outcome `llm.decode` builds: the brain Cmd is `Cmd.define`d, so the engine
   * mints `resilient_run_ok` / `resilient_run_err` from it (ADR 0021), and
   * dispatches them to the reducer's `succeed` / `fail` arms — which advance
   * the inherited retry loop AND fold the parsed turn into the conversation.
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
   * `succeed` (reset retry + close breaker + fold the parsed turn) and the
   * `resilient_run_err` arm runs `fail` (back off via retry, re-arm the timer).
   * This is what drives the loop to a clean terminal `done` with a reset retry
   * slice — fixing the L3 break where the old detached handler dispatched the
   * turn directly, never settled the brain call, and so `succeed` never ran
   * (stuck `running`, accumulating retry).
   *
   * The consumer supplies only the per-tool interpret (the agent owns the brain
   * interpret now; no `ports` to supply — the parsed turn is folded by `succeed`,
   * not by a consumer-built Msg).
   *
   * `HostMsg` is fixed to the agent's own verb-driven Msg union so the machine
   * is self-contained; a consumer needing extra Msgs wires the verbs by hand
   * instead (the knob contract is the escape hatch).
   */
  function toMachine<Ctx = object, T extends AnyToolDef = never>(opts?: {
    /**
     * A `toolRouter` (#56). Its cells join the interpret table, its defs go on
     * `Machine.cmds` (so `run`'s edge parses each `_ok` and stamps `at`), and
     * one reducer cell per settled Msg folds the tool back through `toolOk` /
     * `toolErr` — the router's `toolOf` is the config's, so the consumer wires
     * nothing per tool.
     */
    readonly tools?: ToolRouter<T>;
    /**
     * The consumer's interpret for the per-tool effect `TC`. The brain
     * `resilient_run` and the `compact_run` cells the agent owns are merged in
     * below.
     */
    readonly toolInterpret?: Interpret<
      AgentMachineMsg<R> | WiredToolMsg<T>,
      Exclude<TC, WiredToolCmd<T>>,
      Ctx
    >;
    /** Stamps the summarize settle's `at`. Omit → `Date.now`. */
    readonly clock?: () => number;
  }): {
    readonly machine: Machine<
      State,
      AgentMachineMsg<R> | WiredToolMsg<T>,
      AgentCmd<TC>,
      deadline.Subs,
      Ctx & ToolsCtx<T>
    >;
    readonly interpret: Interpret<
      AgentMachineMsg<R> | WiredToolMsg<T>,
      AgentCmd<TC>,
      Ctx & ToolsCtx<T>
    >;
    readonly subscribe: Subscribe<
      AgentMachineMsg<R> | WiredToolMsg<T>,
      deadline.Subs,
      Ctx & ToolsCtx<T>
    >;
  } {
    type M = AgentMachineMsg<R> | WiredToolMsg<T>;
    const tools = opts?.tools;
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
    // into `update` (the `resilient_run_*` arms below). It is PRECISELY an `Interpret` over the brain Cmd
    // (`AgentLlmRunCmd`); the other half is an `Interpret` over `TC` and
    // `compact_run`. `mergeInterpret` joins the two disjoint halves into the
    // full `Interpret<M, ACmd, Ctx>` — each key maps precisely (`resilient_run`
    // → the brain cell, `TC["_tag"]` → the consumer's cells, `compact_run` →
    // the agent's summarize cell), with the one sound mapped-type identity isolated in
    // the helper rather than laundered through `as unknown as` here.
    //
    // The router's cells (#56) sit under the consumer's: the router owns the
    // tool Cmds' keys (`Exclude<TC, WiredToolCmd<T>>` took them off the consumer's
    // obligation), the consumer owns the rest, so the two never share a key.
    // At `toolConcurrency > 1` the router's cells are the FANNING ones (ADR
    // 0018 option (c)): they launch their tool, return, and settle in
    // Cmd-emission order through `run`'s own edge, so a turn's calls overlap on
    // the clock. At the serial default the cells are the exact functions
    // `toolRouter` built — the knob's own wall-clock promise, and nothing below
    // it changes.
    const toolCellsInterpret =
      tools === undefined
        ? undefined
        : (config.toolConcurrency ?? 1) > 1
          ? fanOutInterpret<T>(tools.interpret)
          : tools.interpret;
    const summarize = compactHandler<Msg>(
      {
        model: config.model,
        loadMessages: config.compaction?.loadMessages,
      },
      opts?.clock ?? Date.now,
    );
    const consumerInterpret = {
      ...toolCellsInterpret,
      ...opts?.toolInterpret,
      [MsgType.CompactRun]: summarize,
    } as Interpret<M, NonBrainCmd, Ctx>;
    const interpret: Interpret<M, ACmd, Ctx> = mergeInterpret<
      M,
      NonBrainCmd,
      AgentLlmRunCmd,
      Ctx
    >(consumerInterpret, brainHandlers<Ctx>());

    // Type the dispatch table explicitly so each cell gets its narrowed Msg
    // and the Reducer-form overload of `defineMachine` matches cleanly (the
    // agent State is not a discriminated union, so the Transitions overload's
    // `update` field collapses to `never` and would otherwise mask inference).
    // The router's settled Msgs (#56) fold exactly as `agent_tool_ok` /
    // `agent_tool_err` do — one cell per `<name>_ok` / `<name>_err`, read off
    // the router's defs, each routed through `outcomeOf` so the `_ok` value and
    // the `{ _tag }` failure's `reason` are rendered in ONE place. The record is
    // built per def at runtime, which is why the reducer is assembled as a
    // record and typed at the `M` union below.
    type ToolCell = (
      s: State,
      m: WiredToolMsg<T>,
    ) => readonly [State, readonly AgentCmd<TC>[]];
    const foldTool: ToolCell = (s, m) => {
      const settled = tools?.outcomeOf(m);
      if (settled === undefined || settled === null) return [s, []];
      // Through `toolOk` / `toolErr` rather than straight to `settleTool`: those
      // two are where the per-tool timeout / retry ladder (#117) sees the
      // settle, and a router tool declaring `retry` must climb it exactly as a
      // bare one does. `toolErr` takes the WHOLE failure the router built, so
      // the `{ _tag, …payload }` beside the reason (#115) rides through the
      // ladder intact — re-deriving it from a string here is exactly the loss.
      return settled.outcome.kind === "ok"
        ? toolOk(s, settled.callId, settled.outcome.result as R, m.at)
        : toolErr(s, settled.callId, settled.outcome, m.at);
    };
    const toolCell: ToolCell = (s, m) =>
      transition(s, m.at, (entered) => foldTool(entered, m));
    const toolCells: Record<string, ToolCell> = {};
    for (const def of tools?.defs ?? []) {
      toolCells[def.okType] = toolCell;
      toolCells[def.errType] = toolCell;
    }
    const ownUpdate: Reducer<State, AgentMachineMsg<R>, AgentCmd<TC>> = {
      [MsgType.AgentStart]: (s, m) => entering.start(s, m.runId, m.at),
      [MsgType.AgentToolOk]: (s, m) =>
        entering.toolOk(s, m.callId, m.result, m.at),
      // `agent_tool_err` is `createAgent`'s own raw settle Msg and its wire
      // shape is a bare `reason` string — a consumer routing their own interpret
      // through it never declared a tag, so the failure it mints carries none.
      [MsgType.AgentToolErr]: (s, m) =>
        entering.toolErr(s, m.callId, m.reason, m.at),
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
      subs: [deadlinesSub(subs)],
      // The brain run Cmd is `Cmd.define`d: listing it is what makes the
      // engine mint `resilient_run_ok` / `resilient_run_err` from the brain
      // handler's outcome. The router's defs ride beside it.
      cmds: [llm.run, ...(tools?.defs ?? [])],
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
    toolErr: (
      s: State,
      callId: string,
      failure: string | ToolFailure,
      at: number,
    ) => transition(s, at, (e) => toolErr(e, callId, failure, at)),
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
    boot: (s: State, at: number) => transition(s, at, (e) => boot(e, at)),
  };

  return {
    init,
    ...entering,
    isSettled,
    brainCall,
    subs,
    // `toMachine` is THE wired path; `brainInterpret` / `brain` are the two
    // pieces a consumer wiring the verbs by hand needs.
    toMachine,
    brainInterpret: brainHandlers,
    brain: llm.run,
  };
}
