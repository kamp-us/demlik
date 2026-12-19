# @kampus/tea/do

> Durable Object adapter for `@kampus/tea`.

Tier: `stable`

```ts
import { … } from "@kampus/tea/do";
```

## Exports (81)

| Symbol | Kind | Tier | Summary |
| --- | --- | --- | --- |
| [`acceptCommandSocket`](#acceptCommandSocket) | Function | stable | Accept a command-runner WebSocket on the DO's `fetch`. |
| [`acceptDurableCommandSocket`](#acceptDurableCommandSocket) | Function | stable | Accept a command-runner WebSocket using the Cloudflare **Hibernation API** so the socket survives DO eviction. |
| [`AgentHost`](#AgentHost) | Interface | stable | The assembled host: the runtime handle + the SSE hub + the framework test seam, owned ONCE. |
| [`AgentHostConfig`](#AgentHostConfig) | Type | stable | What the consumer supplies to createAgentHost — the domain mappings, nothing of the wiring. |
| [`AgentHostWiring`](#AgentHostWiring) | Interface | stable | The part of AgentHostConfig that is not the store and its sink. |
| [`agentIsResumable`](#agentIsResumable) | Function | stable | True iff an agent slice loaded from storage is mid-flight: `running` or `suspended`. |
| [`AlarmStorage`](#AlarmStorage) | Interface | stable | The DO-native alarm slice `stepHost` re-arms. |
| [`autoBoot`](#autoBoot) | Function | stable | The AGENT specialization of bootResume: after `runtime.ready`, self-dispatch `agent_boot` iff the rehydrated slice is resumable, a no-op on a fresh DO. |
| [`bootResume`](#bootResume) | Function | stable | After `runtime.ready`, derive the single resume Msg from the rehydrated State via `port` and dispatch it exactly once — the generalized AgentBoot. |
| [`broadcast`](#broadcast) | Function | stable | Broadcast a JSON frame to every connected command-runner socket. |
| [`broadcastHibernatable`](#broadcastHibernatable) | Function | stable | Broadcast a JSON frame to every hibernatable command-runner socket. |
| [`constantTimeEqual`](#constantTimeEqual) | Function | stable | Constant-time string equality. |
| [`convertDoLog`](#convertDoLog) | Function | experimental | Move the run `doEventSourcedStore` kept in this Durable Object into the log `eventSourcedStore(doJournal(storage), options)` reads, then delete the old cells; temporary, a later release removes it. |
| [`ConvertDoLogOptions`](#ConvertDoLogOptions) | Interface | experimental | Options for `convertDoLog`: the new store's options, and where the old log lives. |
| [`ConvertDoLogStorage`](#ConvertDoLogStorage) | Type | experimental | The storage `convertDoLog` reads the old log from and writes the new one to: `ctx.storage`. |
| [`createAgentHost`](#createAgentHost) | Function | stable | Build an AgentHost from the consumer's domain mappings. |
| [`deferredGateway`](#deferredGateway) | Function | stable | Build a deferred-tool gateway. |
| [`DeferredGateway`](#DeferredGateway) | Interface | stable | The deferred-tool gateway. |
| [`DeferredStepOutcome`](#DeferredStepOutcome) | Type | stable | The `/step` outcome a DEFER-RESUME host returns — like StepOutcome but its 200 body is the 3-arm DeferredStepResponse (it can carry the not-ready arm). |
| [`DeferredStepResponse`](#DeferredStepResponse) | Type | stable | The 3-arm response a DEFER-RESUME host returns — the inline StepResponse arms PLUS StepWorking. |
| [`DeferResumeHook`](#DeferResumeHook) | Interface | stable | The DEFER-RESUME hook — the opt-in seam that drives `engine.resume` OUT of the held `/step` request. |
| [`DeferStepHostConfig`](#DeferStepHostConfig) | Interface | stable | `StepHostConfig` with the defer-resume hook engaged — the presence of `deferResume` is the type-level switch that selects the 3-arm response (see the `stepHost` overloads). |
| [`doJournal`](#doJournal) | Function | experimental | A fenced `Journal` over a SQLite-backed Durable Object's own storage, for `eventSourcedStore`: pass the object's `ctx.storage`. |
| [`DoJournalOptions`](#DoJournalOptions) | Type | stable | Options for `doJournal`: how many bytes of one record go in one row. |
| [`DoJournalStorage`](#DoJournalStorage) | Type | stable | The two members of `DurableObjectStorage` `doJournal` uses: pass `ctx.storage`. |
| [`DoLogConversion`](#DoLogConversion) | Type | experimental | What `convertDoLog` did: there was no old log (`none`), every step of it is now in the new log and the old cells are gone (`converted`), or a step could not be read, or its `rewrite` failed, and the old log is left as it is (`refused`). |
| [`DoLogRewrite`](#DoLogRewrite) | Interface | experimental | How `convertDoLog` upgrades an old record: each function takes what the old store wrote, parsed JSON, and returns what the new log keeps. |
| [`doStore`](#doStore) | Function | stable | `Store<S>` over `DurableObjectStorage`. |
| [`DoStoreOptions`](#DoStoreOptions) | Interface | stable | Options for doStore. |
| [`driveProjections`](#driveProjections) | Function | stable | Wire a ProjectionRegistry to a runtime's transition stream. |
| [`durableCommandCarrier`](#durableCommandCarrier) | Function | stable | Build a durable command carrier over a (volatile) `DeferredGateway<R>` and a `PendingEffectsRecorder`. |
| [`DurableCommandCarrier`](#DurableCommandCarrier) | Type | stable | The durable command carrier — a DurableDeferredGateway whose every tool round-trip is also a durable owed effect. |
| [`durableDeferredGateway`](#durableDeferredGateway) | Function | stable | Wrap a `DeferredGateway<R>` so every round-trip is also recorded in a durable `PendingEffectsRecorder`. |
| [`durableTimer`](#durableTimer) | Function | stable | Build a DurableTimer over an injected alarm carrier, a next-deadline computation, and a fire handler. |
| [`DurableTimer`](#DurableTimer) | Interface | stable | The activated durable timer. |
| [`DurableTimerConfig`](#DurableTimerConfig) | Interface | stable | The construction inputs for durableTimer — the impure edges the grain injects, kept out of the pure reducer exactly like raft/do's `RaftGrainCtx`/room's `ArenaPorts`. |
| [`ExecutedStep`](#ExecutedStep) | Interface | stable | What ExecutedSteps holds for a step that ran. |
| [`ExecutedSteps`](#ExecutedSteps) | Interface | stable | The hands' memory of the steps they already ran, keyed by `callId`. |
| [`ExecuteStep`](#ExecuteStep) | Type | stable | Execute one tool call and produce its result (the consumer's hands). |
| [`HibernatableCtx`](#HibernatableCtx) | Interface | stable | The slice of `DurableObjectState` the durable carrier needs: the Hibernation API accept + the registry of hibernatable sockets. |
| [`HostOverlapError`](#HostOverlapError) | Class | stable | Thrown by `createAgentHost` when a call overlaps a lifecycle step that has to finish first: a `reset()` while another `reset()` is still stopping the run, a `reset()` from inside `run()`, or a `runtime()` while a `reset()` is still stopping the run. |
| [`mintRunToken`](#mintRunToken) | Function | stable | Mint a fresh per-run capability token: 32 random bytes, hex-encoded. |
| [`NextStep`](#NextStep) | Interface | stable | The next tool call to execute — the "continue" arm of a `/step` response. |
| [`Projection`](#Projection) | Interface | stable | A named CQRS projection: an independent fold of the write model's `(Msg\|Model)` stream into a private `View`, plus a sink to publish it. |
| [`ProjectionErrorContext`](#ProjectionErrorContext) | Interface | stable | Context handed to a ProjectionOnError sink alongside the throw. |
| [`ProjectionId`](#ProjectionId) | Interface | stable | A projection's identity: `name` (the view) + `key` (the instance). |
| [`projectionIdString`](#projectionIdString) | Function | stable | Render a `ProjectionId` to its canonical `name-key` string. |
| [`ProjectionOnError`](#ProjectionOnError) | Type | stable | Sink for a projection `apply`/`emit` throw the driver isolated. |
| [`projectionRegistry`](#projectionRegistry) | Function | stable | Build an empty ProjectionRegistry. |
| [`ProjectionRegistry`](#ProjectionRegistry) | Interface | stable | A driver over a set of projections sharing one write-model stream. |
| [`ProjectionRunner`](#ProjectionRunner) | Interface | stable | A live, running projection instance: the projection's current `View`, its exclusive stored `offset`, and the `present`/`reset` operations the driver (or a rebuild) calls. |
| [`ProjectionUpdate`](#ProjectionUpdate) | Interface | stable | One unit the projection driver presents to a projection's `apply`. |
| [`rebuildProjection`](#rebuildProjection) | Function | stable | Rebuild a projection's view by folding an ordered event stream from the `NoOffset` start. |
| [`reissueSurvivingEffects`](#reissueSurvivingEffects) | Function | stable | Re-fire every round-trip a rehydrated actor still owes, on wake. |
| [`ResumePort`](#ResumePort) | Interface | stable | The typed cold-wake resume port `bootResume` fires through — the agent's `AgentBootPort`, generalized to any DO-hosted machine. |
| [`runProjection`](#runProjection) | Function | stable | Build a ProjectionRunner for a projection, starting from a stored offset (default 0 = `NoOffset`, a fresh run). |
| [`runStepLoop`](#runStepLoop) | Function | stable | Drive the pull loop to completion. |
| [`RunStepLoopConfig`](#RunStepLoopConfig) | Interface | stable | Tuning for runStepLoop. |
| [`SseFrame`](#SseFrame) | Interface | stable | The SSE fields one event is written as, per the event stream format of the HTML Living Standard ("Server-sent events"). |
| [`SseFrameError`](#SseFrameError) | Class | stable | Thrown when an SseFrame has a field the event stream cannot carry. |
| [`sseFromAgentEvents`](#sseFromAgentEvents) | Function | stable | Wire an SseHub to a runtime's semantic AgentEvent stream. |
| [`sseHub`](#sseHub) | Function | stable | Build an SSE hub for event type `E` (the consumer's domain event shape). |
| [`SseHub`](#SseHub) | Interface | stable | A set of SSE sinks plus the plumbing to fan an event out to all of them and to open a `text/event-stream` Response wired to a fresh sink. |
| [`SseHubOptions`](#SseHubOptions) | Interface | stable | Options for sseHub. |
| [`sseProjection`](#sseProjection) | Function | stable | Express an SseHub as a Projection. |
| [`SseStreamHub`](#SseStreamHub) | Interface | stable | An SseHub that can also end every stream it has opened. |
| [`StepCtx`](#StepCtx) | Interface | stable | The minimal `ctx` slice `stepHost` reads — just the alarm-bearing storage. |
| [`StepEngine`](#StepEngine) | Interface | stable | The run-specific operations `stepHost` orchestrates. |
| [`stepHost`](#stepHost) | Function | stable | Build the `/step` handler for a DO that drives one or more runs over the pull carrier. |
| [`StepHostConfig`](#StepHostConfig) | Interface | stable | Tuning for `stepHost`'s give-up alarm. |
| [`StepLoopCmd`](#StepLoopCmd) | Type | stable | The effects of a runStepLoop drive, all of them plain data. |
| [`stepLoopMachine`](#stepLoopMachine) | Function | stable | The decisions of runStepLoop as a machine: when to POST, what a response means, when to run a step, retry, back off, give up, stop at the deadline or finish. |
| [`StepLoopMsg`](#StepLoopMsg) | Type | stable | What a runStepLoop drive's Cmds report back. |
| [`StepLoopOutcome`](#StepLoopOutcome) | Type | stable | The terminal outcome of a full runStepLoop drive. |
| [`StepLoopState`](#StepLoopState) | Type | stable | The phases of a runStepLoop drive. |
| [`StepOutcome`](#StepOutcome) | Type | stable | A structured `/step` outcome `stepHost` returns — the response body plus the HTTP status the consumer's route should send. |
| [`StepRequest`](#StepRequest) | Interface | stable | A `/step` request. |
| [`StepResponse`](#StepResponse) | Type | stable | A `/step` response — a discriminated union on `done`: - `{ done: false, step }` — execute `step`, POST its result, ask again. |
| [`StepResult`](#StepResult) | Interface | stable | The tool result the hands POST back for the step they just executed. |
| [`StepTransport`](#StepTransport) | Type | stable | The `/step` transport the hands POST through (injected; faked in tests). |
| [`StepWorking`](#StepWorking) | Interface | stable | The NOT-READY arm — the run is computing OUT-OF-BAND under a defer-resume host (a production incident: a non-blocking pull carrier must answer a pull with an explicit "computing, poll again" instead of holding the request across a multi-second step). |

## Declarations

<a id="acceptCommandSocket"></a>

### `acceptCommandSocket`

```ts
function acceptCommandSocket(
  clients: Set<WebSocket>,
  onFrame: (data: string) => void,
): Response
```

<a id="acceptDurableCommandSocket"></a>

### `acceptDurableCommandSocket`

```ts
function acceptDurableCommandSocket(ctx: HibernatableCtx): Response
```

<a id="AgentHost"></a>

### `AgentHost`

```ts
interface AgentHost<R, Frame, M extends Tagged = AgentMachineMsg, D = never> {
  /**
   * The SSE hub — the route (`host.sse.open()`) AND the test seam
   * (`host.sse.register(sink)`). The host drives `hub.emit` off the semantic
   * event stream; the consumer never touches it except to open / register.
   */
  readonly sse: SseHub<Frame>;
  /**
   * Tear down the cached runtime (drain its tail via `stop()`, up to
   * `disposeTimeoutMs`, then drop the handle) so the next `runtime()` rebuilds
   * from storage. A Cmd handler that has not returned by the limit is given up
   * on, so `reset()` returns either way, including while the run is waiting on a
   * tool nobody has answered. It stops the handle the host holds from the moment
   * `run` returned it, so it also stops a build that has not finished booting:
   * that build dispatches nothing more, and a `runtime()` still waiting on it
   * rejects with a `DispatchDiscardedError`.
   *
   * The framework `settle` test seam, owned once: a test and lifecycle seam for
   * one caller at a time, not the way to stop a run in production. Give `run`
   * a `cancellation` signal and abort it for that, and await a `reset()` before
   * the next `reset()` or `runtime()`.
   */
  reset(): Promise<void>;
  /**
   * The run's terminal State (#46), or `undefined` while in flight. A run that
   * failed (a turn or time limit, a model error) is terminal too, and its
   * `output` is `null`: read `status()` to tell `failed` from `done` before
   * reading the product (e.g. `result()?.output`). Replaces the per-consumer
   * `verdict` plumbing's source. Ensures the runtime is built first.
   */
  result(): Promise<AgentStateOf<R, D> | undefined>;
  /**
   * Get (or build) the booted runtime. Build-once-boot-once: the first call
   * builds the machine, wires SSE off the semantic event stream, awaits the boot
   * gate, dispatches `agent_boot` for a running or suspended snapshot (one
   * that was waiting on its model call, its compaction or its tools), and caches
   * the booted handle; subsequent calls return the cached handle. The single
   * assembly every consumer used to hand-roll in `getRuntime()`.
   *
   * Logged stores reissue their owed deliveries through the engine. With a
   * snapshot, the call resolves once `agent_boot` is queued, not when the work it
   * re-fired is done. That work can wait on a tool whose result a driver has not
   * posted yet, and the driver reaches the run through this call, so waiting for
   * it would deadlock. Read how far the run got from `getState()`, `subscribe` or
   * `status()`.
   */
  runtime(): Promise<BootedRunHandle<AgentStateOf<R, D>, AgentMachineMsg | M, AgentEvent<R>>>;
  /**
   * The agent's lifecycle status (#49) — the ONE typed channel a consumer reads
   * instead of re-deriving `run.phase` / `awaiting` by hand. Ensures the runtime
   * is built + boot-reconciled first. Replaces the per-consumer `isSuspended` /
   * `runPhase` test methods (read `status().kind`: `idle` / `running` /
   * `suspended` / `done` / `failed`). A hydrated DO that has not yet seen
   * `agent_start` reads `idle`, not `running` (#92).
   */
  status(): Promise<AgentStatus>;
}
```

<a id="AgentHostConfig"></a>

### `AgentHostConfig`

```ts
type AgentHostConfig<
  R,
  Frame,
  C extends Cmd = Cmd,
  U extends Sub = Sub,
  Ctx = unknown,
  M extends Tagged = AgentMachineMsg,
  D = never,
> = AgentHostWiring<R, Frame, C, U, Ctx, M, D> & StoreAndOnError<AgentStateOf<R, D>> & {
  /** The durable `Store` for the agent slice (typically `doStore(storage, parse)`). */
  readonly store: Store<AgentStateOf<R, D>>;
}
```

<a id="AgentHostWiring"></a>

### `AgentHostWiring`

```ts
interface AgentHostWiring<
  R,
  Frame,
  C extends Cmd = Cmd,
  U extends Sub = Sub,
  Ctx = unknown,
  M extends Tagged = AgentMachineMsg,
  D = never,
> {
  /**
   * Build the wired agent machine and the handlers it runs under — its
   * `interpret` table and `subscribe` runners (a machine carries none — #278,
   * #279). Called once per host build (per activation), AFTER the previous
   * runtime — if any — was torn down. `defineAgent(...).machine(input)` already
   * returns exactly this.
   *
   * The wired machine may carry `events`, the projector for its own run, and
   * `defineAgent`'s does: the host runs the machine under it, and that is how
   * a settled tool reaches `toSseFrame` as `ToolSettled`. A machine without one
   * is projected with no tool router, so it reports no `ToolSettled`.
   */
  readonly buildMachine: () => {
    readonly machine: Machine<AgentStateOf<R, D>, AgentMachineMsg | M, C, U, Ctx>;
  } & InterpretArg<AgentMachineMsg | M, C, Ctx> & SubscribeArg<AgentMachineMsg | M, U, Ctx> & {
    readonly events?: (
      msg: NoInfer<AgentMachineMsg | M>,
      state: NoInfer<AgentStateOf<R, D>>,
    ) => readonly AgentEvent<R>[];
    readonly machine: unknown;
  };
  /** The plain Ctx the machine threads to its interpret cells. */
  readonly ctx: Ctx;
  /** Clock injected for `autoBoot` (the host's only boot clock read). */
  readonly now?: () => number;
  /**
   * The engine's `run` — `run` from `@kampus/tea/promise`, or any engine's. The
   * host imports no engine; it boots the machine through this. `NoInfer` keeps
   * the generic engine from widening the messages inferred from `buildMachine`.
   */
  readonly run: EngineRun<AgentStateOf<R, D>, AgentMachineMsg | NoInfer<M>, C, U, Ctx, AgentEvent<R>>;
  /**
   * The run-terminality predicate (#46) — what makes `result()` first-class.
   * Defaults to the agent's own ending: `done`, `failed` (a run `maxTurns`,
   * `maxElapsedMs` or an exhausted brain retry stopped counts, though its
   * `run.phase` stays `running`) or `cancelled`.
   */
  readonly terminal?: (state: AgentStateOf<R, D>) => boolean;
  /**
   * Map one semantic AgentEvent to the consumer's SSE frame, or `null`
   * to skip it. This is the ONLY place the consumer touches the SSE seam — the
   * host owns the subscription wiring (`sseFromAgentEvents`) and the hub.
   */
  readonly toSseFrame: (event: AgentEvent<R>) => Frame | null;
}
```

<a id="agentIsResumable"></a>

### `agentIsResumable`

```ts
function agentIsResumable<R>(state: AgentState<R>): boolean
```

<a id="AlarmStorage"></a>

### `AlarmStorage`

```ts
interface AlarmStorage {
  setAlarm(scheduledTime: number): void | Promise<void>;
}
```

<a id="autoBoot"></a>

### `autoBoot`

```ts
function autoBoot<R, E extends { _tag: string } = never>(
  booting: RunHandle<AgentState<R>, AgentMachineMsg, E>,
  now?: () => number,
): Promise<void>
```

<a id="bootResume"></a>

### `bootResume`

```ts
function bootResume<
  S,
  M extends { _tag: string },
  E extends { _tag: string } = never,
>(
  booting: RunHandle<S, M, E>,
  port: ResumePort<S, M>,
  now?: () => number,
): Promise<void>
```

<a id="broadcast"></a>

### `broadcast`

```ts
function broadcast(clients: Set<WebSocket>, frame: unknown): void
```

<a id="broadcastHibernatable"></a>

### `broadcastHibernatable`

```ts
function broadcastHibernatable(ctx: HibernatableCtx, frame: unknown): void
```

<a id="constantTimeEqual"></a>

### `constantTimeEqual`

```ts
function constantTimeEqual(a: string, b: string): boolean
```

<a id="convertDoLog"></a>

### `convertDoLog`

```ts
function convertDoLog<
  S,
  M extends { _tag: string },
  C extends Cmd,
  U extends Sub,
  Ctx,
>(
  storage: ConvertDoLogStorage,
  machine: Machine<S, M, C, U, Ctx>,
  options: ConvertDoLogOptions<S, M, C, Ctx>,
): Promise<DoLogConversion>
```

<a id="ConvertDoLogOptions"></a>

### `ConvertDoLogOptions`

```ts
interface ConvertDoLogOptions<S, M, C, Ctx> extends EventSourcedOptions<S, M, C> {
  /** The `ctx` the machine's `init` takes. Read only for a log of bare Msgs, whose States are folded again. */
  readonly ctx: Ctx;
  /** The old log's cell keys, when `doEventSourcedStore` was given `keys`. */
  readonly oldKeys?: {
    readonly eventPrefix?: string;
    readonly meta?: string;
    /**
     * Prefix of the parts a cell over the value bound is stored in; the cell's
     * key follows it. It and `eventPrefix` must not prefix each other, or a
     * part would list as an event; a store or reader built with two that do
     * throws. A host that deletes the log's keys by prefix deletes this prefix
     * too, or the parts stay behind.
     */
    readonly parts?: string;
    readonly snapshot?: string;
  } & { readonly restoreAttempt?: string };
  /**
   * Upgrade each old record once, as it moves. The converted log keeps what a
   * rewrite returns, so a host whose stored shape changed, or that keeps large
   * values inside its States and Msgs, needs no old-shape reader after the
   * move. See DoLogRewrite.
   */
  readonly rewrite?: DoLogRewrite;
}
```

<a id="ConvertDoLogStorage"></a>

### `ConvertDoLogStorage`

```ts
type ConvertDoLogStorage = DurableObjectStorage & DoJournalStorage
```

<a id="createAgentHost"></a>

### `createAgentHost`

```ts
function createAgentHost<
  R,
  Frame,
  C extends Cmd = Cmd,
  U extends Sub = Sub,
  Ctx = unknown,
  M extends Tagged = AgentMachineMsg,
  D = never,
>(
  config: AgentHostConfig<R, Frame, C, U, Ctx, M, D>,
): AgentHost<R, Frame, M, D>
```

<a id="deferredGateway"></a>

### `deferredGateway`

```ts
function deferredGateway<R>(): DeferredGateway<R>
```

<a id="DeferredGateway"></a>

### `DeferredGateway`

```ts
interface DeferredGateway<R> {
  await(callId: string, send: () => void, deadlineMs: number): Promise<R>;
  fail(callId: string, reason: string): void;
  held(): readonly string[];
  inFlight(): readonly string[];
  settle(callId: string, result: R): void;
}
```

<a id="DeferredStepOutcome"></a>

### `DeferredStepOutcome`

```ts
type DeferredStepOutcome<I, O> =
  | {
    readonly body: DeferredStepResponse<I, O>;
    readonly status: 200;
  }
  | {
    readonly body: { readonly error: string };
    readonly status: 401 | 404;
  }
```

<a id="DeferredStepResponse"></a>

### `DeferredStepResponse`

```ts
type DeferredStepResponse<I, O> = StepResponse<I, O> | StepWorking
```

<a id="DeferResumeHook"></a>

### `DeferResumeHook`

```ts
interface DeferResumeHook<R> {
  /**
   * Optional advisory re-poll delay (ms) surfaced on the StepWorking arm
   * so the hands can back off to the host's expected step latency.
   */
  readonly retryAfterMs?: number;
  /**
   * SETTLE-AND-ENQUEUE the posted result to resume OUT of the held request:
   * durably record it and schedule the compute (e.g. `ctx.storage.setAlarm` or a
   * queue) so a returning activation runs `engine.resume`. MUST return promptly —
   * it never awaits the step compute. Called for every post whose resume has not
   * landed yet, one request of the run at a time, so a re-POST of the same step
   * calls it again: it must be idempotent per `callId`.
   */
  enqueue(runId: string, posted: StepResult<R>): void | Promise<void>;
  /**
   * Has the enqueued resume for `callId` COMPLETED and been written to the
   * durable checkpoint? `false` ⇒ the held request returns StepWorking
   * (poll again); `true` ⇒ `stepHost` reads the next step / terminal output off
   * the now-advanced checkpoint, exactly as the inline path does.
   */
  settled(runId: string, callId: string): boolean | Promise<boolean>;
}
```

<a id="DeferStepHostConfig"></a>

### `DeferStepHostConfig`

```ts
interface DeferStepHostConfig<R> extends StepHostConfig {
  readonly deferResume: DeferResumeHook<R>;
}
```

<a id="doJournal"></a>

### `doJournal`

```ts
function doJournal(
  storage: DoJournalStorage,
  options?: DoJournalOptions,
): FencedJournal
```

<a id="DoJournalOptions"></a>

### `DoJournalOptions`

```ts
type DoJournalOptions = {
  /**
   * The most bytes of one record stored in one row. Default 2,000,000: under the 2,200,000
   * workerd refuses and well under the 8 MB the limits page states. A test sets it small to
   * split every record.
   */
  readonly partBytes?: number;
}
```

<a id="DoJournalStorage"></a>

### `DoJournalStorage`

```ts
type DoJournalStorage = Pick<DurableObjectStorage, "sql" | "transactionSync">
```

<a id="DoLogConversion"></a>

### `DoLogConversion`

```ts
type DoLogConversion =
  | { readonly _tag: "none" }
  | {
    readonly _tag: "converted";
    /** Every step now in the new log, also when an earlier call moved some or all of them. */
    readonly steps: number;
  }
  | {
    readonly _tag: "refused";
    readonly reason: string;
    /** The old cell that could not be read or rewritten, when one is to blame. */
    readonly seq: number | null;
  }
```

<a id="DoLogRewrite"></a>

### `DoLogRewrite`

```ts
interface DoLogRewrite {
  /** Upgrade an old Msg of any shape, one with no `_tag` included. May be `async`. */
  readonly message?: (raw: unknown) => unknown;
  /** Upgrade an old State: the birth State, one recorded after a step, or a bare log's snapshot. May be `async`. */
  readonly state?: (raw: unknown) => unknown;
}
```

<a id="doStore"></a>

### `doStore`

```ts
function doStore<S>(
  storage: DurableObjectStorage,
  parse: (raw: unknown) => Migrated<S>,
  keyOrOptions: DoStoreOptions<S> & { readonly fenced: true },
): FencedStore<S> & DeletableStore<S>
function doStore<S>(
  storage: DurableObjectStorage,
  parse: (raw: unknown) => Migrated<S>,
  keyOrOptions?: string | DoStoreOptions<S> & { readonly fenced?: undefined },
): DeletableStore<S>
function doStore<S>(
  storage: DurableObjectStorage,
  parse: (raw: unknown) => Migrated<S>,
  keyOrOptions?: string | DoStoreOptions<S>,
): DeletableStore<S> | FencedStore<S> & DeletableStore<S>
```

<a id="DoStoreOptions"></a>

### `DoStoreOptions`

```ts
interface DoStoreOptions<S> {
  /**
   * Refuse a second live writer (#143). With `{ fenced: true }` the returned
   * store is a `FencedStore<S>`: the version lives in its own storage cell
   * (`<key>@@version`) and the compare-and-swap runs inside
   * `storage.transaction`, so the read, the compare and the two writes are one
   * atomic unit. Inside a single DO the platform already guarantees one writer;
   * fencing is what refuses a SECOND grain — a stale zombie isolate mid-migration,
   * or a second DO id pointed at the same state by a routing bug. A run on a
   * fenced store must be given an `onError` (see `StoreAndOnError`).
   */
  readonly fenced?: true;
  /** Storage key the snapshot cell lives at. Defaults to `@@state`. */
  readonly key?: string;
  /**
   * The serialize half of the boundary (#182) — the INVERSE of `doStore`'s
   * `parse`. Maps the live `S` to a JSON-safe carrier before `JSON.stringify`,
   * so a Model holding a `Map`/`Set`/`Date` (which `JSON.stringify` would
   * silently flatten) round-trips: `parse` reconstructs the rich `S` from the
   * carrier on load. Omit for a plain-JSON Model (the identity default — the
   * `Record`-not-`Map` constraint, unchanged). When present, `parse` MUST
   * accept whatever `serialize` produces.
   */
  readonly serialize?: (state: S) => unknown;
}
```

<a id="driveProjections"></a>

### `driveProjections`

```ts
function driveProjections<Model, Msg extends { _tag: string }>(
  registry: ProjectionRegistry<Model, Msg>,
  runtime: {
    observe(observer: (msg: Msg, model: Model) => void): () => void;
    onBoot(handler: (model: Model) => void): () => void;
  },
): () => void
```

<a id="durableCommandCarrier"></a>

### `durableCommandCarrier`

```ts
function durableCommandCarrier<R>(
  inner: DeferredGateway<R>,
  recorder: PendingEffectsRecorder<{ callId: string }>,
  hooks: {
    recordConfirmed(callId: string, event: EffectConfirmed): void;
    recordOwed(callId: string, event: EffectOwed<{ callId: string }>): void;
  },
): DurableCommandCarrier<R>
```

<a id="DurableCommandCarrier"></a>

### `DurableCommandCarrier`

```ts
type DurableCommandCarrier<R> = DurableDeferredGateway<R>
```

<a id="durableDeferredGateway"></a>

### `durableDeferredGateway`

```ts
function durableDeferredGateway<R>(
  inner: DeferredGateway<R>,
  recorder: PendingEffectsRecorder<{ callId: string }>,
  hooks: {
    recordConfirmed(callId: string, event: EffectConfirmed): void;
    recordOwed(callId: string, event: EffectOwed<{ callId: string }>): void;
  },
): DurableDeferredGateway<R>
```

<a id="durableTimer"></a>

### `durableTimer`

```ts
function durableTimer(config: DurableTimerConfig): DurableTimer
```

<a id="DurableTimer"></a>

### `DurableTimer`

```ts
interface DurableTimer {
  /**
   * The body the DO `alarm()` lifecycle hook delegates to: run
   * DurableTimerConfig.onFire, then DurableTimer.rearm off the
   * post-fire state. A still-active grain keeps ticking; an idle one (its
   * `nextDeadline` now `null`) stops here.
   *
   * The re-arm runs when `onFire` throws too, no earlier than
   * DurableTimerConfig.retryAfterThrowMs after the throw, and then the
   * error propagates, so a host that retries the alarm still holds the next
   * deadline. If the re-arm also throws, that error is the one thrown.
   */
  onAlarm(): Promise<void>;
  /**
   * Recompute DurableTimerConfig.nextDeadline off the live state and arm
   * the alarm at it — or, when it returns `null`, arm nothing (idle). Safe to
   * call repeatedly; arming the same absolute target twice is a harmless
   * overwrite on the DO alarm API.
   */
  rearm(): Promise<void>;
}
```

<a id="DurableTimerConfig"></a>

### `DurableTimerConfig`

```ts
interface DurableTimerConfig {
  /**
   * The DO alarm carrier. `setAlarm(atMs)` schedules the next fire at an
   * absolute epoch-ms target. A real `DurableObjectStorage` satisfies this
   * structurally; a test supplies a fake. Only `setAlarm` is read — never the
   * whole `DurableObjectStorage`.
   */
  readonly alarm: AlarmStorage;
  /** Clock, injected for determinism. Defaults to `Date.now`. */
  readonly now?: () => number;
  /**
   * The least time, in ms, between a fire that threw and the alarm the timer arms
   * next. After a throw the alarm is armed at the later of `nextDeadline()` and
   * `now() + retryAfterThrowMs`. A deadline that is already overdue stays overdue
   * for as long as the fire keeps throwing, and without this floor each failed
   * fire arms an alarm in the past, so the host runs the failing fire again at
   * once, as fast as it can run it. A deadline further out than the floor is
   * armed as it is. A fire that returns arms its deadline unchanged.
   *
   * Defaults to `defaultRetryPolicy.capMs` (30 s, from `@kampus/tea/retry-backoff`):
   * the longest wait tea's own retry ladder puts between two attempts at one
   * failing operation, and a timer whose fire throws again is that case. The timer
   * keeps no attempt count (it keeps no state at all), so it cannot walk the
   * ladder, and it takes the ladder's ceiling as one fixed wait. A host that
   * retries a failed alarm several times in a row (the Agents SDK does three)
   * still runs the fire that many times per period, no more.
   */
  readonly retryAfterThrowMs?: number;
  /**
   * Compute the next absolute deadline (epoch ms) off the live state, or `null`
   * when there is no work to schedule. Returning `null` is the idle signal:
   * DurableTimer.rearm arms nothing and the DO is free to hibernate.
   *
   * Called fresh on every `rearm` (including the post-fire re-arm and the
   * cold-wake re-arm), so it MUST read live state / the injected clock each call
   * — that freshness is what keeps the schedule a pure function of the persisted
   * state and the re-arm eviction-safe. Examples:
   *   - raft: `node.subs(state, now())[0]?.atMs ?? null` (election XOR heartbeat).
   *   - vortex: `connectionCount() > 0 ? now() + TICK_INTERVAL_MS : null`.
   */
  nextDeadline(): number | Promise<number | null> | null;
  /**
   * Run the timer's effect when the alarm fires — the consumer dispatches its
   * timer Msg here (a `Tick`, a re-derived deadline Msg) and persists/broadcasts
   * as its grain requires. DurableTimer.onAlarm awaits this BEFORE it
   * re-arms, so the re-arm sees the post-fire state. When it throws, the timer
   * still re-arms off the state as the throw left it, no earlier than
   * DurableTimerConfig.retryAfterThrowMs from the throw, then rethrows
   * the error.
   */
  onFire(): void | Promise<void>;
}
```

<a id="ExecutedStep"></a>

### `ExecutedStep`

```ts
interface ExecutedStep<R> {
  readonly result: R;
}
```

<a id="ExecutedSteps"></a>

### `ExecutedSteps`

```ts
interface ExecutedSteps<R> {
  /** The box saved for `callId`, or `undefined` if that step never ran. */
  get(
    callId: string,
  ): ExecutedStep<R> | Promise<ExecutedStep<R> | undefined> | undefined;
  /** Save the box for `callId`. Settled before the result is POSTed. */
  set(callId: string, step: ExecutedStep<R>): void | Promise<void>;
}
```

<a id="ExecuteStep"></a>

### `ExecuteStep`

```ts
type ExecuteStep<I, R> = (step: NextStep<I>, call: { readonly signal: AbortSignal }) => Promise<R> | R
```

<a id="HibernatableCtx"></a>

### `HibernatableCtx`

```ts
interface HibernatableCtx {
  acceptWebSocket(ws: WebSocket): void;
  getWebSockets(): WebSocket[];
}
```

<a id="HostOverlapError"></a>

### `HostOverlapError`

```ts
class HostOverlapError extends Error {
  constructor(call: "reset" | "runtime", during: "run" | "teardown");
  readonly _tag: "HostOverlapError";
  readonly call: "reset" | "runtime";
  readonly during: "run" | "teardown";
  readonly name: "HostOverlapError";
}
```

<a id="mintRunToken"></a>

### `mintRunToken`

```ts
function mintRunToken(randomBytes?: (n: number) => Uint8Array): string
```

<a id="NextStep"></a>

### `NextStep`

```ts
interface NextStep<I> {
  readonly callId: string;
  readonly input: I;
  readonly tool: string;
}
```

<a id="Projection"></a>

### `Projection`

```ts
interface Projection<Model, Msg extends { _tag: string }, View> {
  /** This projection's id (offset-isolation unit). */
  readonly id: ProjectionId;
  /** The seed view for a fresh or rebuilt run (the `NoOffset` start). */
  readonly initial: View;
  /**
   * The per-envelope reducer: derive the next view from the previous view and
   * one update. Pure; MUST be idempotent — re-applying an update at the same
   * offset yields the same view (upsert the derived value, never a blind
   * increment). Returning the SAME view reference (or an equal one) for an
   * update the view does not care about is the canonical "skip".
   */
  apply(view: View, update: ProjectionUpdate<Model, Msg>): View;
  /**
   * The sink — publish the derived view. SSE frame, durable cell, report row.
   * Fired by the driver after `apply` produces a new view. A throwing `emit` is
   * isolated by the driver (it must not strand sibling projections).
   */
  emit(view: View): void;
}
```

<a id="ProjectionErrorContext"></a>

### `ProjectionErrorContext`

```ts
interface ProjectionErrorContext {
  /** The id of the projection whose `apply`/`emit` threw. */
  readonly id: ProjectionId;
}
```

<a id="ProjectionId"></a>

### `ProjectionId`

```ts
interface ProjectionId {
  readonly key: string;
  readonly name: string;
}
```

<a id="projectionIdString"></a>

### `projectionIdString`

```ts
function projectionIdString(id: ProjectionId): string
```

<a id="ProjectionOnError"></a>

### `ProjectionOnError`

```ts
type ProjectionOnError = (error: unknown, context: ProjectionErrorContext) => void
```

<a id="projectionRegistry"></a>

### `projectionRegistry`

```ts
function projectionRegistry<Model, Msg extends { _tag: string }>(
  onError?: ProjectionOnError,
): ProjectionRegistry<Model, Msg>
```

<a id="ProjectionRegistry"></a>

### `ProjectionRegistry`

```ts
interface ProjectionRegistry<Model, Msg extends { _tag: string }> {
  /**
   * Present one update to EVERY registered runner. Each folds independently; an
   * `apply`/`emit` throw in one runner is caught so it cannot strand the others
   * (errors-are-data: a broken projection is dropped from THIS update, not
   * allowed to corrupt siblings) and routed to the registry's `onError` sink so
   * it surfaces rather than vanishing. Returns the offset assigned to this update.
   */
  dispatch(msg: Msg | null, model: Model): number;
  /** The current monotonic offset (the last dispatched update's position). */
  offset(): number;
  /** Register a projection; returns its live runner. */
  register<View>(
    projection: Projection<Model, Msg, View>,
    startOffset?: number,
  ): ProjectionRunner<Model, Msg, View>;
  /** The registered runners (introspection / tests). */
  runners(): readonly ProjectionRunner<Model, Msg, unknown>[];
}
```

<a id="ProjectionRunner"></a>

### `ProjectionRunner`

```ts
interface ProjectionRunner<Model, Msg extends { _tag: string }, View> {
  readonly id: ProjectionId;
  /**
   * The exclusive stored offset — the position of the LAST applied update.
   * Resume reads strictly after this; `0` is the `NoOffset` start.
   */
  offset(): number;
  /**
   * Present one update to the projection. At-least-once entry point:
   *   - if `update.offset <= storedOffset` the update was already applied →
   *     NO-OP (idempotent replay window; offset stays, view stays, no emit).
   *   - otherwise fold via `apply`, advance the offset TO `update.offset`, and
   *     `emit` the new view. Offset-and-view advance together (one unit) →
   *     exactly-once: the stored offset always matches the folded view.
   * Returns true iff the update was applied (false on the no-op replay).
   */
  present(update: ProjectionUpdate<Model, Msg>): boolean;
  /**
   * Clear the view to `initial` and the offset to 0 — the canonical rebuild
   * reset (offset-tracking.md: "resetting it to NoOffset is the view-rebuild
   * operation"). After `reset`, re-presenting the full stream rebuilds the view.
   */
  reset(): void;
  /** The current derived view (the read model). */
  view(): View;
}
```

<a id="ProjectionUpdate"></a>

### `ProjectionUpdate`

```ts
interface ProjectionUpdate<Model, Msg> {
  /** The post-transition write-model state. */
  readonly model: Model;
  /** The applied event, or `null` on the boot update (initial state). */
  readonly msg: Msg | null;
  /**
   * The exclusive position of this update in the ordered stream — monotonic,
   * 1-based; 0 is the boot update (the `NoOffset` start). The stored offset is
   * EXCLUSIVE: re-presenting an update whose offset is `<=` the stored offset
   * must be a no-op (the at-least-once replay window). Do NOT ±1 it.
   */
  readonly offset: number;
}
```

<a id="rebuildProjection"></a>

### `rebuildProjection`

```ts
function rebuildProjection<Model, Msg extends { _tag: string }, View>(
  projection: Projection<Model, Msg, View>,
  updates: readonly {
    readonly model: Model;
    readonly msg: Msg | null;
  }[],
): ProjectionRunner<Model, Msg, View>
```

<a id="reissueSurvivingEffects"></a>

### `reissueSurvivingEffects`

```ts
function reissueSurvivingEffects<R>(
  carrier: DurableCommandCarrier<R>,
  reissue: (callId: string) => void,
): readonly string[]
```

<a id="ResumePort"></a>

### `ResumePort`

```ts
interface ResumePort<S, M extends { _tag: string }> {
  readonly isResumable: (state: S) => boolean;
  readonly resumeMsg: (now: number) => M;
}
```

<a id="runProjection"></a>

### `runProjection`

```ts
function runProjection<Model, Msg extends { _tag: string }, View>(
  projection: Projection<Model, Msg, View>,
  startOffset?: number,
): ProjectionRunner<Model, Msg, View>
```

<a id="runStepLoop"></a>

### `runStepLoop`

```ts
function runStepLoop<R, I, O>(
  token: string,
  runId: string,
  transport: StepTransport<R, I, O>,
  execute: ExecuteStep<I, R>,
  config: RunStepLoopConfig<R, I, O>,
): Promise<StepLoopOutcome<O>>
```

<a id="RunStepLoopConfig"></a>

### `RunStepLoopConfig`

```ts
interface RunStepLoopConfig<R = never, I = never, O = never> {
  /**
   * Absolute wall-clock deadline (ms epoch) on `now()`. Before each POST the
   * loop checks `now() >= deadlineMs` and stops with `deadline_exceeded`. A
   * deadline that falls due while the drive waits, on a pending POST, a
   * backoff or poll sleep, or a running `execute`, ends the drive then with
   * `deadline_exceeded`: the drive stops waiting on that work and aborts the
   * `signal` the transport, `execute` and `sleep` were handed. Mirrors the
   * poller's absolute-deadline contract (a resumed loop honors the SAME
   * moment).
   *
   * That in-flight stop is a `setTimeout` the drive owns, armed at the
   * drive's first clock read for `deadlineMs - now()`. When it fires before
   * `now()` has reached the deadline, as a `now` that is not the wall clock
   * may make it, it is armed again for what is left. A wait longer than a
   * timer can hold is armed in parts. `Infinity` arms none, and a deadline
   * already passed is left to that first clock read. The timer is cleared
   * when the drive returns, so it never keeps a process alive, and it calls
   * neither `sleep` nor `now` until it fires. A `now` that throws when it
   * fires rejects the drive with that error.
   */
  readonly deadlineMs: number;
  /**
   * Where the hands remember the steps they ran. Defaults to a fresh in-memory
   * store per drive, which a restart forgets. See runStepLoop.
   */
  readonly executed?: ExecutedSteps<R>;
  /** Clock, injected for determinism. Defaults to `Date.now`. */
  readonly now?: () => number;
  /**
   * Backoff policy for FAILED `/step` POSTs. Defaults to `defaultRetryPolicy`.
   * A count bound, a duration bound (`maxElapsedMs`, measured on `now()` from
   * the first failure of the current streak) or an unbounded budget.
   */
  readonly retry?: AnyRetryPolicy;
  /**
   * Whether a FAILED `/step` POST may be retried. Defaults to `() => true`.
   * When it returns `false` the failure is terminal at once: the loop stops
   * with `gave_up` carrying the error, and the failure consumes no budget. A
   * `retryable` that throws replaces the failure it was asked about: its throw
   * is what rejects the loop.
   */
  readonly retryable?: (error: unknown) => boolean;
  /** Backoff jitter RNG, injected for determinism. Defaults to `Math.random`. */
  readonly rng?: Rng;
  /**
   * `(ms, signal) => Promise` sleep for the backoff and poll pauses, injected
   * for determinism. Defaults to a `setTimeout` sleep that `signal` clears.
   * `signal` aborts when the deadline falls due or the drive is over; the
   * drive stops waiting on a pause then even if the sleep ignores it. The
   * deadline itself never sleeps through it (see
   * RunStepLoopConfig.deadlineMs), so a virtual-time sleep that moves
   * an injected clock decides the deadline at the loop's clock reads.
   */
  readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  /**
   * Called once with the drive's runtime, before it boots, so the caller can
   * attach to it what attaches to any tea run. `recorder(runtime, {
   * captureSteps: true })` records the drive, and `replayTrace` or
   * `replayStoredTrace` with stepLoopMachine replays the recording.
   * Attach before boot to record the starting State. A throw rejects the drive.
   * Declared as a method so that a bare `RunStepLoopConfig` still fits a drive
   * of any `R`, `I` and `O`.
   */
  attach?(runtime: BootingRuntime<StepLoopState<R, I, O>, StepLoopMsg<R, I, O>>): void;
}
```

<a id="SseFrame"></a>

### `SseFrame`

```ts
interface SseFrame {
  readonly data: string;
  readonly event?: string;
  readonly id?: string;
}
```

<a id="SseFrameError"></a>

### `SseFrameError`

```ts
class SseFrameError extends Error {
  constructor(field: "event" | "id", reason: string);
  /** The field that cannot be written. */
  readonly field: "event" | "id";
}
```

<a id="sseFromAgentEvents"></a>

### `sseFromAgentEvents`

```ts
function sseFromAgentEvents<R, Frame>(
  runtime: {
    on<
      K extends "BrainFailed" | "BrainStarted" | "CompactionDisabled" | "CompactionSettled" | "RunDone" | "ToolFailed" | "ToolSettled" | "ToolStarted" | "TurnSettled",
    >(
      type: K,
      handler: (
        event: Extract<AgentEventHead & {
          readonly _tag: "BrainStarted";
          /** Which attempt of this call, from 1. */
          readonly attempt: number;
          readonly payload: unknown;
          readonly purpose: string;
          readonly turn: number;
        }, { _tag: K }> | Extract<AgentEventHead & {
          readonly _tag: "BrainFailed";
          /** Which attempt of this call failed, from 1. */
          readonly attempt: number;
          readonly error: LlmErr<string>;
          readonly purpose: string;
          /** Whether another attempt of this call follows. */
          readonly retrying: boolean;
          readonly turn: number;
        }, { _tag: K }> | Extract<AgentEventHead & {
          readonly _tag: "CompactionSettled";
          /** How many of the oldest turns the summary replaced. */
          readonly folded: number;
          /** The model that wrote the summary, as the provider named it. Absent → not reported. */
          readonly model?: string;
          readonly summary: string;
          /** The usage the provider reported for the summarize call. Absent → none reported. */
          readonly usage?: TurnUsage;
        }, { _tag: K }> | Extract<AgentEventHead & {
          /** Compaction reached its consecutive failure limit and stopped for this run. */
          readonly _tag: "CompactionDisabled";
          readonly consecutiveFailures: number;
        }, { _tag: K }> | Extract<AgentEventHead & {
          readonly _tag: "TurnSettled";
          /** Feedback issued for this empty turn, when the caller refused its finish. */
          readonly nudge?: string;
          readonly turn: AgentTurn;
          /** The usage the provider reported for this turn. Absent → none reported. */
          readonly usage?: TurnUsage;
        }, { _tag: K }> | Extract<AgentEventHead & {
          readonly _tag: "ToolStarted";
          readonly args: Readonly<Record<string, unknown>>;
          readonly callId: string;
          readonly name: string;
        }, { _tag: K }> | Extract<AgentEventHead & {
          readonly _tag: "ToolFailed";
          readonly callId: string;
          readonly failure: ToolFailure;
          readonly name: string;
        }, { _tag: K }> | Extract<AgentEventHead & {
          readonly _tag: "RunDone";
          readonly status: AgentEndedStatus;
        }, { _tag: K }> | Extract<AgentEventHead & {
          readonly _tag: "ToolSettled";
          readonly callId: string;
          readonly result: R;
        }, { _tag: K }>,
      ) => void,
    ): () => void;
  },
  hub: SseHub<Frame>,
  toFrame: (event: AgentEvent<R>) => Frame | null,
): () => void
```

<a id="sseHub"></a>

### `sseHub`

```ts
function sseHub<E>(options?: SseHubOptions<E>): SseStreamHub<E>
```

<a id="SseHub"></a>

### `SseHub`

```ts
interface SseHub<E> {
  emit(event: E): void;
  open(): Response;
  register(sink: (event: E) => void): () => void;
}
```

<a id="SseHubOptions"></a>

### `SseHubOptions`

```ts
interface SseHubOptions<E> {
  /**
   * Map an event to its SSE fields. Defaults to `{ data: JSON.stringify(event) }`.
   * A throw from it, or an SseFrameError for the fields it returns,
   * propagates out of `emit` or `open` to the host, and the event reaches no
   * stream and no registered sink.
   */
  readonly frame?: (event: E) => SseFrame;
  /**
   * Write a comment frame (`: keepalive`) to each open stream every
   * `keepaliveMs` milliseconds, so a proxy does not close an idle stream. The
   * hub owns one interval per open stream and clears it when that stream is
   * cancelled or the hub is closed. While a stream's client is not reading,
   * no further comment is queued for it. Off when left out; anything but a
   * number above 0 and at most 2147483647 (the longest timer delay) makes
   * `sseHub` throw a `RangeError`.
   */
  readonly keepaliveMs?: number;
  /**
   * The events a client that connects now receives before any live event,
   * asked for each time a stream opens (and each time `register` is called).
   * Which events it holds is the host's decision; the hub keeps no buffer of
   * its own. It is called synchronously in the same step that subscribes the
   * new stream, so every event emitted before `open` belongs in the snapshot
   * and every event emitted after reaches the stream live. An event emitted
   * while the snapshot is being taken is delivered live, after the snapshot.
   */
  readonly snapshot?: () => Iterable<E>;
}
```

<a id="sseProjection"></a>

### `sseProjection`

```ts
function sseProjection<Model, Msg extends { _tag: string }, E>(
  hub: SseHub<E>,
  toEvent: (msg: Msg | null, model: Model) => E | null,
  id?: { key?: string; name?: string },
): Projection<Model, Msg, E | null>
```

<a id="SseStreamHub"></a>

### `SseStreamHub`

```ts
interface SseStreamHub<E> extends SseHub<E> {
  /** Whether SseStreamHub.close has been called. */
  readonly closed: boolean;
  /**
   * End every open stream and drop every registered sink. After `close`,
   * `emit` reaches no one, `open` returns a stream that carries the snapshot
   * and then ends, and `register` hands the sink the snapshot and subscribes
   * nothing. Called from a registered sink while an event is being delivered,
   * it lets that event reach every stream and sink first, then ends them.
   * Calling it again does nothing.
   */
  close(): void;
}
```

<a id="StepCtx"></a>

### `StepCtx`

```ts
interface StepCtx {
  readonly storage: AlarmStorage;
}
```

<a id="StepEngine"></a>

### `StepEngine`

```ts
interface StepEngine<R, I, O> {
  /**
   * Optional admission check, run for EVERY authenticated pull — the first pull,
   * a result post, a duplicate — after the token is accepted, the run's earlier
   * requests have settled and the give-up alarm is re-armed, and BEFORE the
   * settle, the deferred readiness probe and enqueue, nextStep and
   * terminalOutput. Return `null` to
   * continue exactly as a host without the hook does. Return the terminal
   * `{ done: true, output }` response to end the pull there: `stepHost` sends
   * it and does no further work for this request.
   *
   * It decides nothing for the host. The engine reads whatever persisted state it
   * keeps for the run (a stop it recorded, say), acts on it (dispatches the run's
   * cancel Msg through its own runtime), and answers. `stepHost` owns only the
   * order and the short-circuit. A throw or a rejection propagates out of
   * `handle` before the ledger is touched, so the same result posted again is
   * still new. It bounds this pull only: a step already started, or a stop that
   * arrives after the hook returned, is outside it, and a worker that runs queued
   * work later must check again. It runs inside the run's turn, so it must not
   * call `handle` for the same run and wait for it: that request queues behind
   * the turn that is waiting for it.
   */
  beforeResume?(
    runId: string,
  ): { readonly done: true; readonly output: O } | Promise<{ readonly done: true; readonly output: O } | null> | null;
  /**
   * Read the next step the run is now waiting on — the next tool call — off the
   * resumed runtime's durable state, or `null` if the run has reached its
   * terminal State (then terminalOutput supplies the output).
   */
  nextStep(runId: string): NextStep<I> | Promise<NextStep<I> | null> | null;
  /**
   * Settle the posted tool result into the run, then RESUME from the durable
   * checkpoint: dispatch the settle and run to DISPATCH-QUIESCENCE (e.g.
   * `await runtime.dispatch(settleMsg)` — dispatch drains the follow-up chain
   * by default, #50). `stepHost` calls it once per distinct `callId` of a run
   * for as long as this host instance lives, because it runs one request of a
   * run at a time and dedupes a re-POST through its settled-`callId` ledger
   * BEFORE calling this. A resume that throws or rejects does not count: the same
   * `callId` posted again calls it again, so it must be safe to run twice. A
   * new host instance (an evicted object waking up) has an empty ledger and
   * settles a re-POST once more, which the durable checkpoint absorbs. On the
   * first request (`posted === null`) `stepHost` skips settle and calls
   * nextStep directly to hand out the first step.
   */
  resume(runId: string, posted: StepResult<R>): void | Promise<void>;
  /**
   * Read the run's terminal output (off `runtime.result()`). Only called when
   * nextStep returned `null`.
   */
  terminalOutput(runId: string): O | Promise<O>;
  /**
   * The persisted capability token for `runId`, or `null` if the run is
   * unknown. Read from DO storage. `stepHost` compares the request token
   * against this constant-time.
   */
  tokenFor(runId: string): string | Promise<string | null> | null;
}
```

<a id="stepHost"></a>

### `stepHost`

```ts
function stepHost<R, I, O>(
  ctx: StepCtx,
  engine: StepEngine<R, I, O>,
  config: DeferStepHostConfig<R>,
): {
  handle(request: StepRequest<R>, now: number): Promise<DeferredStepOutcome<I, O>>;
}
function stepHost<R, I, O>(
  ctx: StepCtx,
  engine: StepEngine<R, I, O>,
  config?: StepHostConfig,
): {
  handle(request: StepRequest<R>, now: number): Promise<StepOutcome<I, O>>;
}
```

<a id="StepHostConfig"></a>

### `StepHostConfig`

```ts
interface StepHostConfig {
  /**
   * How far ahead, in ms, to re-arm the give-up alarm on every step. A run that
   * stops POSTing for longer than this is abandoned and the alarm fires (the
   * consumer's `alarm()` handler tears the run down). Defaults to 5 minutes.
   */
  readonly giveUpAfterMs?: number;
}
```

<a id="StepLoopCmd"></a>

### `StepLoopCmd`

```ts
type StepLoopCmd<R, I> =
  | { readonly _tag: "read_clock" }
  | {
    readonly _tag: "post";
    readonly posted: StepResult<R> | null;
  }
  | {
    readonly _tag: "run_step";
    readonly step: NextStep<I>;
  }
  | { readonly _tag: "sleep"; readonly ms: number }
  | {
    readonly _tag: "back_off";
    readonly policy: AnyRetryPolicy;
    readonly retry: RetryState;
  }
```

<a id="stepLoopMachine"></a>

### `stepLoopMachine`

```ts
function stepLoopMachine<R, I, O>(): Machine<StepLoopState<R, I, O>, StepLoopMsg<R, I, O>, StepLoopCmd<R, I>, Sub<never>, unknown>
```

<a id="StepLoopMsg"></a>

### `StepLoopMsg`

```ts
type StepLoopMsg<R, I, O> =
  | {
    readonly _tag: "start";
    readonly deadlineMs: number | null;
    readonly policy: AnyRetryPolicy;
  }
  | {
    readonly _tag: "clock_read";
    readonly at: number;
  }
  | {
    readonly _tag: "responded";
    readonly response: DeferredStepResponse<I, O>;
  }
  | {
    readonly _tag: "post_failed";
    readonly error: unknown;
    /** What `config.retryable` said of `error`. */
    readonly retryable: boolean;
  }
  | { readonly _tag: "slept"; readonly ms: number }
  | {
    readonly _tag: "step_ran";
    readonly callId: string;
    readonly result: R;
  }
  | {
    readonly _tag: "store_failed";
    readonly error: unknown;
  }
  | { readonly _tag: "deadline_passed" }
```

<a id="StepLoopOutcome"></a>

### `StepLoopOutcome`

```ts
type StepLoopOutcome<O> =
  | { readonly kind: "done"; readonly output: O }
  | { readonly kind: "deadline_exceeded" }
  | {
    readonly error: unknown;
    readonly kind: "gave_up";
  }
```

<a id="StepLoopState"></a>

### `StepLoopState`

```ts
type StepLoopState<R, I, O> =
  | { readonly _tag: "idle" }
  | StepLoopRun<R> & { readonly _tag: "asking" }
  | StepLoopRun<R> & {
    readonly _tag: "posting";
    readonly failures: RetryState;
  }
  | StepLoopRun<R> & {
    readonly _tag: "failing";
    readonly error: unknown;
    readonly failures: RetryState;
  }
  | StepLoopRun<R> & {
    readonly _tag: "backing_off";
    readonly failures: TimedRetryState;
  }
  | StepLoopRun<R> & {
    readonly _tag: "polling";
    /** The host's advisory re-poll delay, or `null` for the backoff curve. */
    readonly hintMs: number | null;
  }
  | StepLoopRun<R> & { readonly _tag: "waiting" }
  | StepLoopRun<R> & {
    readonly _tag: "running";
    readonly step: NextStep<I>;
  }
  | {
    readonly _tag: "finished";
    readonly outcome: StepLoopOutcome<O>;
  }
```

<a id="StepOutcome"></a>

### `StepOutcome`

```ts
type StepOutcome<I, O> =
  | {
    readonly body: StepResponse<I, O>;
    readonly status: 200;
  }
  | {
    readonly body: { readonly error: string };
    readonly status: 401 | 404;
  }
```

<a id="StepRequest"></a>

### `StepRequest`

```ts
interface StepRequest<R> {
  readonly posted: StepResult<R> | null;
  readonly runId: string;
  readonly token: string;
}
```

<a id="StepResponse"></a>

### `StepResponse`

```ts
type StepResponse<I, O> =
  | {
    readonly done: false;
    readonly step: NextStep<I>;
  }
  | { readonly done: true; readonly output: O }
```

<a id="StepResult"></a>

### `StepResult`

```ts
interface StepResult<R> {
  readonly callId: string;
  readonly result: R;
}
```

<a id="StepTransport"></a>

### `StepTransport`

```ts
type StepTransport<R, I, O> = (
  request: StepRequest<R>,
  call: { readonly signal: AbortSignal },
) => Promise<DeferredStepResponse<I, O>>
```

<a id="StepWorking"></a>

### `StepWorking`

```ts
interface StepWorking {
  readonly done: false;
  /**
   * Advisory earliest re-poll delay as a hint to the hands (ms to wait before
   * the next pull). Purely advisory — a host may omit it and the hands fall back
   * to their own backoff curve.
   */
  readonly retryAfterMs?: number;
  readonly working: true;
}
```
