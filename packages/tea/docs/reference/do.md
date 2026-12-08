# @demlik/tea/do

> Durable Object adapter for `@demlik/tea`.

Tier: `stable`

```ts
import { … } from "@demlik/tea/do";
```

## Exports (144)

| Symbol | Kind | Tier | Summary |
| --- | --- | --- | --- |
| [`acceptCommandSocket`](#acceptCommandSocket) | Function | stable | Accept a command-runner WebSocket on the DO's `fetch`. |
| [`acceptDurableCommandSocket`](#acceptDurableCommandSocket) | Function | stable | Accept a command-runner WebSocket using the Cloudflare **Hibernation API** so the socket survives DO eviction. |
| [`acceptPresenceSocket`](#acceptPresenceSocket) | Function | stable | Accept a client WebSocket upgrade on a native DO and register it for hibernation. |
| [`AgentHost`](#AgentHost) | Interface | stable | The assembled host: the runtime handle + the SSE hub + the framework test seam, owned ONCE. |
| [`AgentHostConfig`](#AgentHostConfig) | Type | stable | What the consumer supplies to createAgentHost — the domain mappings, nothing of the wiring. |
| [`AgentHostWiring`](#AgentHostWiring) | Interface | stable | The part of AgentHostConfig that is not the store and its sink. |
| [`agentIsResumable`](#agentIsResumable) | Function | stable | True iff an agent slice loaded from storage is mid-flight: `running` or `suspended`. |
| [`AlarmStorage`](#AlarmStorage) | Interface | stable | The DO-native alarm slice `stepHost` re-arms. |
| [`appliedEffects`](#appliedEffects) | Function | stable | Build a live guard. |
| [`AppliedEffects`](#AppliedEffects) | Type | stable | The set of keys whose effect has been applied. |
| [`AppliedEffectsEvent`](#AppliedEffectsEvent) | Type | stable | The event union the applied-marker set folds over. |
| [`AppliedEffectsGuard`](#AppliedEffectsGuard) | Interface | stable | A live guard over an applied-marker set. |
| [`applyAppliedEvent`](#applyAppliedEvent) | Function | stable | Apply ONE event — the reducer at the heart of the fold. |
| [`applyEffectEvent`](#applyEffectEvent) | Function | stable | Apply ONE ledger event — the reducer at the heart of the fold. |
| [`AttachableSocket`](#AttachableSocket) | Interface | stable | The subset of `WebSocket` registerHibernatableSocket writes to — the attachment serializer. |
| [`autoBoot`](#autoBoot) | Function | stable | The AGENT specialization of bootResume: after `runtime.ready`, self-dispatch `agent_boot` iff the rehydrated slice is resumable, a no-op on a fresh DO. |
| [`bootResume`](#bootResume) | Function | stable | After `runtime.ready`, derive the single resume Msg from the rehydrated State via `port` and dispatch it exactly once — the generalized AgentBoot. |
| [`broadcast`](#broadcast) | Function | stable | Broadcast a JSON frame to every connected command-runner socket. |
| [`broadcastFrame`](#broadcastFrame) | Function | stable | Serialize `frame` ONCE and send it to every OPEN socket in `sockets`, skipping any that is closed, errors on `send`, or is the `except` socket. |
| [`broadcastHibernatable`](#broadcastHibernatable) | Function | stable | Broadcast a JSON frame to every hibernatable command-runner socket. |
| [`BroadcastOptions`](#BroadcastOptions) | Interface | stable | Optional settings for broadcastFrame. |
| [`BroadcastReport`](#BroadcastReport) | Interface | stable | What a broadcastFrame fan-out did, surfaced rather than swallowed: `sent` is the number of sockets the frame reached; `skipped` is the number passed over (not OPEN, errored on `send`, or the `except` socket). |
| [`constantTimeEqual`](#constantTimeEqual) | Function | stable | Constant-time string equality. |
| [`convertDoLog`](#convertDoLog) | Function | experimental | Move the run `doEventSourcedStore` kept in this Durable Object into the log `eventSourcedStore(doJournal(storage), options)` reads, then delete the old cells. |
| [`ConvertDoLogOptions`](#ConvertDoLogOptions) | Interface | stable | Options for `convertDoLog`: the new store's options, and where the old log lives. |
| [`ConvertDoLogStorage`](#ConvertDoLogStorage) | Type | stable | The storage `convertDoLog` reads the old log from and writes the new one to: `ctx.storage`. |
| [`createAgentHost`](#createAgentHost) | Function | stable | Build an AgentHost from the consumer's domain mappings. |
| [`deferredGateway`](#deferredGateway) | Function | stable | Build a deferred-tool gateway. |
| [`DeferredGateway`](#DeferredGateway) | Interface | stable | The deferred-tool gateway. |
| [`DeferredStepOutcome`](#DeferredStepOutcome) | Type | stable | The `/step` outcome a DEFER-RESUME host returns — like StepOutcome but its 200 body is the 3-arm DeferredStepResponse (it can carry the not-ready arm). |
| [`DeferredStepResponse`](#DeferredStepResponse) | Type | stable | The 3-arm response a DEFER-RESUME host returns — the inline StepResponse arms PLUS StepWorking. |
| [`DeferResumeHook`](#DeferResumeHook) | Interface | stable | The DEFER-RESUME hook — the opt-in seam that drives `engine.resume` OUT of the held `/step` request. |
| [`DeferStepHostConfig`](#DeferStepHostConfig) | Interface | stable | `StepHostConfig` with the defer-resume hook engaged — the presence of `deferResume` is the type-level switch that selects the 3-arm response (see the `stepHost` overloads). |
| [`DeliveryId`](#DeliveryId) | Type | stable | Positive safe-integer delivery identity, increasing monotonically with optional gaps. |
| [`doEventLogReader`](#doEventLogReader) | Function | stable | Read a durable agent's event log without waking it. |
| [`doEventSourcedStore`](#doEventSourcedStore) | Function | stable | Build an event-sourced `Store<S>` over `DurableObjectStorage`. |
| [`doJournal`](#doJournal) | Function | experimental | A fenced `Journal` over a SQLite-backed Durable Object's own storage, for `eventSourcedStore`: pass the object's `ctx.storage`. |
| [`DoJournalOptions`](#DoJournalOptions) | Type | stable | Options for `doJournal`: how many bytes of one record go in one row. |
| [`DoJournalStorage`](#DoJournalStorage) | Type | stable | The two members of `DurableObjectStorage` `doJournal` uses: pass `ctx.storage`. |
| [`DoLogConversion`](#DoLogConversion) | Type | stable | What `convertDoLog` did: there was no old log (`none`), every step of it is now in the new log and the old cells are gone (`converted`), or a step could not be read and the old log is left as it is (`refused`). |
| [`doStore`](#doStore) | Function | stable | `Store<S>` over `DurableObjectStorage`. |
| [`DoStoreOptions`](#DoStoreOptions) | Interface | stable | Options for doStore. |
| [`driveProjections`](#driveProjections) | Function | stable | Wire a ProjectionRegistry to a runtime's transition stream. |
| [`durableCommandCarrier`](#durableCommandCarrier) | Function | stable | Build a durable command carrier over a (volatile) `DeferredGateway<R>` and a `PendingEffectsRecorder`. |
| [`DurableCommandCarrier`](#DurableCommandCarrier) | Type | stable | The durable command carrier — a DurableDeferredGateway whose every tool round-trip is also a durable owed effect. |
| [`durableDeferredGateway`](#durableDeferredGateway) | Function | stable | Wrap a `DeferredGateway<R>` so every round-trip is also recorded in a durable `PendingEffectsRecorder`. |
| [`durableTimer`](#durableTimer) | Function | stable | Build a DurableTimer over an injected alarm carrier, a next-deadline computation, and a fire handler. |
| [`DurableTimer`](#DurableTimer) | Interface | stable | The activated durable timer. |
| [`DurableTimerConfig`](#DurableTimerConfig) | Interface | stable | The construction inputs for durableTimer — the impure edges the grain injects, kept out of the pure reducer exactly like raft/do's `RaftGrainCtx`/room's `ArenaPorts`. |
| [`EffectApplied`](#EffectApplied) | Interface | stable | An effect keyed `key` has been APPLIED. |
| [`EffectConfirmed`](#EffectConfirmed) | Interface | stable | An owed effect has been CONFIRMED delivered. |
| [`EffectForgotten`](#EffectForgotten) | Interface | stable | An applied-marker is no longer needed (its effect can no longer re-fire, e.g. |
| [`EffectKey`](#EffectKey) | Type | stable | The caller-supplied durable dedup identity for an effect — stable across the re-fire (e.g. |
| [`EffectLedgerEvent`](#EffectLedgerEvent) | Type | stable | The event union the ledger folds over. |
| [`EffectOwed`](#EffectOwed) | Interface | stable | An effect is now OWED: it has been decided but its delivery is not yet confirmed. |
| [`emptyApplied`](#emptyApplied) | Function | stable | The empty applied set — the fold's starting value (a fresh actor has applied nothing). |
| [`emptyLedger`](#emptyLedger) | Function | stable | The empty ledger — the fold's starting value (a fresh actor owes nothing). |
| [`EventLogHead`](#EventLogHead) | Interface | stable | What a log's head cells say: the highest committed append sequence (0 when no event was committed) and whether a snapshot cell is present. |
| [`EventLogRange`](#EventLogRange) | Interface | stable | Optional inclusive bounds for EventSourcedStore.readEvents. |
| [`EventLogReader`](#EventLogReader) | Interface | stable | A read-only view over a durable agent's event log, built by doEventLogReader. |
| [`EventLogReaderOptions`](#EventLogReaderOptions) | Interface | stable | How a log's events are decoded and where its cells live: the part of EventSourcedOptions that doEventLogReader also takes. |
| [`EventSourcedOptions`](#EventSourcedOptions) | Interface | stable | Options for doEventSourcedStore. |
| [`EventSourcedStore`](#EventSourcedStore) | Interface | stable | The handle returned by doEventSourcedStore: a `Store<S>` to hand to `run(...)`, plus the snapshot and read surface the cooperating DO drives. |
| [`EvidenceEncoding`](#EvidenceEncoding) | Type | stable | How a frame's evidence is stored. |
| [`ExecutedStep`](#ExecutedStep) | Interface | stable | What ExecutedSteps holds for a step that ran. |
| [`ExecutedSteps`](#ExecutedSteps) | Interface | stable | The hands' memory of the steps they already ran, keyed by `callId`. |
| [`ExecuteStep`](#ExecuteStep) | Type | stable | Execute one tool call and produce its result (the consumer's hands). |
| [`foldApplied`](#foldApplied) | Function | stable | THE FOLD. |
| [`foldLedger`](#foldLedger) | Function | stable | THE FOLD. |
| [`FrameEvidence`](#FrameEvidence) | Interface | stable | A frame's evidence: the State after it and the Cmds it started. |
| [`FrameReadOptions`](#FrameReadOptions) | Interface | stable | Options for EventLogReader.readFrames. |
| [`FrameRefusal`](#FrameRefusal) | Type | stable | Why a recording cell does not decode as a frame: its text is not a frame of this format (`frame`), a delta's basis is missing (`basis`), the evidence does not rebuild, or fails its checksum (`checksum`), or the frame was too large for a storage row and a refusal marker was written in its place (`oversized`). |
| [`HibernatableCtx`](#HibernatableCtx) | Interface | stable | The slice of `DurableObjectState` the durable carrier needs: the Hibernation API accept + the registry of hibernatable sockets. |
| [`HostOverlapError`](#HostOverlapError) | Class | stable | Thrown by `createAgentHost` when a call overlaps a lifecycle step that has to finish first: a `reset()` while another `reset()` is still stopping the run, a `reset()` from inside `run()`, or a `runtime()` while a `reset()` is still stopping the run. |
| [`idempotentEffect`](#idempotentEffect) | Function | stable | Pair a durable `key` with an external effect `fn` — this module's primary surface. |
| [`IdempotentEffect`](#IdempotentEffect) | Interface | stable | A keyed external effect. |
| [`IdempotentOutcome`](#IdempotentOutcome) | Type | stable | The outcome of running a keyed effect through the guard. |
| [`isApplied`](#isApplied) | Function | stable | Has this key's effect already been applied (folded into the set)? |
| [`isOwed`](#isOwed) | Function | stable | Is this id still owed (unconfirmed) in the ledger? |
| [`LogFormat`](#LogFormat) | Type | stable | Which format a log's cells are written in. |
| [`mintRunToken`](#mintRunToken) | Function | stable | Mint a fresh per-run capability token: 32 random bytes, hex-encoded. |
| [`NextStep`](#NextStep) | Interface | stable | The next tool call to execute — the "continue" arm of a `/step` response. |
| [`OwedEffect`](#OwedEffect) | Interface | stable | A single surviving entry to re-emit: its id and the effect it owes. |
| [`pendingEffectsLedger`](#pendingEffectsLedger) | Function | stable | Build a live recorder. |
| [`PendingEffectsLedger`](#PendingEffectsLedger) | Type | stable | The pending-effects ledger: owed-but-unconfirmed effects keyed by their monotonic delivery id. |
| [`PendingEffectsRecorder`](#PendingEffectsRecorder) | Interface | stable | A live, monotonic-id-issuing ledger recorder. |
| [`PersistedEvent`](#PersistedEvent) | Interface | stable | One persisted log entry handed to a EventSourcedStore.readEvents consumer: the monotonic `seq` the event was appended under, paired with the decoded `event`. |
| [`presenceCount`](#presenceCount) | Function | stable | The live connection count for a presence grain — `ctx.getWebSockets(tag) .length`, repopulated by the runtime after a wake. |
| [`PresenceCtx`](#PresenceCtx) | Interface | stable | The Hibernation slice of `DurableObjectState` a presence grain needs — the accept that hands the socket to the runtime (surviving eviction) and the getter that repopulates the live set after a wake. |
| [`PresenceSocket`](#PresenceSocket) | Interface | stable | The minimal "send a string frame" surface broadcastFrame needs. |
| [`PresenceUpgrade`](#PresenceUpgrade) | Interface | stable | What acceptPresenceSocket hands back: the live server end (to send initial frames on) and the 101 upgrade `Response` (to return from `fetch`). |
| [`Projection`](#Projection) | Interface | stable | A named CQRS projection: an independent fold of the write model's `(Msg\|Model)` stream into a private `View`, plus a sink to publish it. |
| [`ProjectionErrorContext`](#ProjectionErrorContext) | Interface | stable | Context handed to a ProjectionOnError sink alongside the throw. |
| [`ProjectionId`](#ProjectionId) | Interface | stable | A projection's identity: `name` (the view) + `key` (the instance). |
| [`projectionIdString`](#projectionIdString) | Function | stable | Render a `ProjectionId` to its canonical `name-key` string. |
| [`ProjectionOnError`](#ProjectionOnError) | Type | stable | Sink for a projection `apply`/`emit` throw the driver isolated. |
| [`projectionRegistry`](#projectionRegistry) | Function | stable | Build an empty ProjectionRegistry. |
| [`ProjectionRegistry`](#ProjectionRegistry) | Interface | stable | A driver over a set of projections sharing one write-model stream. |
| [`ProjectionRunner`](#ProjectionRunner) | Interface | stable | A live, running projection instance: the projection's current `View`, its exclusive stored `offset`, and the `present`/`reset` operations the driver (or a rebuild) calls. |
| [`ProjectionUpdate`](#ProjectionUpdate) | Interface | stable | One unit the projection driver presents to a projection's `apply`. |
| [`readTrace`](#readTrace) | Function | stable | Read a recording back as the `Trace` it was written from, for `replayTrace`. |
| [`rebuildProjection`](#rebuildProjection) | Function | stable | Rebuild a projection's view by folding an ordered event stream from the `NoOffset` start. |
| [`RecordedTrace`](#RecordedTrace) | Type | stable | What readTrace reads back: a whole `Trace`, or why the recording cannot be replayed. |
| [`RecordingBreak`](#RecordingBreak) | Interface | stable | Where a recording's evidence is broken. |
| [`RecordingUnavailableError`](#RecordingUnavailableError) | Class | stable | `load()` rejects with this when the log holds an oversized marker (`recording.maxRowBytes`): the frame at `seq` was not kept, so no State can be rebuilt past it. |
| [`registerHibernatableSocket`](#registerHibernatableSocket) | Function | stable | Register an already-created `server` socket on the DO via the Cloudflare **Hibernation API**: `ctx.acceptWebSocket(server, tags)` hands the socket to the runtime (it survives eviction and re-delivers inbound frames to the DO's `webSocketMessage` lifecycle method), and — when an `attachment` is supplied — persists it via `server.serializeAttachment` so it survives the wake. |
| [`RegisterOptions`](#RegisterOptions) | Interface | stable | Optional settings for registerHibernatableSocket / acceptPresenceSocket. |
| [`reissueSurvivingEffects`](#reissueSurvivingEffects) | Function | stable | Re-fire every round-trip a rehydrated actor still owes, on wake. |
| [`RestoreAttempt`](#RestoreAttempt) | Interface | stable | JSON restore evidence retained until a load succeeds. |
| [`RestoreInterruptedError`](#RestoreInterruptedError) | Class | stable | A previous restore did not finish and its automatic retry budget is spent. |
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
| [`StoredEvent`](#StoredEvent) | Type | stable | One stored event cell as read, decoded or refused. |
| [`StoredEventRange`](#StoredEventRange) | Interface | stable | An EventLogRange with an optional cap on how many stored cells are read. |
| [`StoredEventRefusal`](#StoredEventRefusal) | Type | stable | Why a stored event cell did not decode: its value is not text (`not-text`), its key carries no integer sequence (`key`), its text is not JSON (`json`), `parseEvent` returned `null` (`event`), it is a cell stored in parts whose parts do not reassemble (`part`), or it is a recording cell that does not decode as a frame, lacks the frame its delta needs, or fails its checksum (FrameRefusal). |
| [`StoredFrame`](#StoredFrame) | Type | stable | One stored cell read as a frame of the log. |
| [`survivingEffects`](#survivingEffects) | Function | stable | RE-EMIT ON ACTIVATION. |
| [`TraceUnavailableReason`](#TraceUnavailableReason) | Type | stable | Why readTrace has no trace to give: the log or range is empty (`empty`), it is written as bare messages (`messages`), its first frame is not an `init` frame (`anchor`), a second `init` frame opens another boot (`boot`), a seq inside the range has no cell (`gap`), the cells stop before the committed head (`tail`), or a frame is refused, with the refusal `readFrames` gives it, `oversized` among them. |
| [`WS_READY_STATE_OPEN`](#WS_READY_STATE_OPEN) | Variable | stable | The OPEN `readyState` value (`WebSocket.READY_STATE_OPEN` in the Cloudflare runtime). |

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

<a id="acceptPresenceSocket"></a>

### `acceptPresenceSocket`

```ts
function acceptPresenceSocket<A>(
  ctx: PresenceCtx,
  options?: RegisterOptions<A>,
): PresenceUpgrade
```

<a id="AgentHost"></a>

### `AgentHost`

```ts
interface AgentHost<
  Stage,
  P extends string,
  O extends Record<P, AgentTurn>,
  R,
  Frame,
  M extends Tagged = AgentMachineMsg<P, O, R>,
  D = never,
> {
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
  result(): Promise<AgentStateOf<Stage, P, O, R, D> | undefined>;
  /**
   * Get (or build) the booted runtime. Build-once-boot-once: the first call
   * builds the machine, wires SSE off the semantic event stream, awaits the boot
   * gate, dispatches `agent_boot` for a rehydrated running or suspended run (one
   * that was waiting on its model call, its compaction or its tools), and caches
   * the booted handle; subsequent calls return the cached handle. The single
   * assembly every consumer used to hand-roll in `getRuntime()`.
   *
   * The call resolves once `agent_boot` is queued, not when the work it
   * re-fired is done. That work can wait on a tool whose result a driver has not
   * posted yet, and the driver reaches the run through this call, so waiting for
   * it would deadlock. Read how far the run got from `getState()`, `subscribe` or
   * `status()`.
   */
  runtime(): Promise<BootedRunHandle<AgentStateOf<Stage, P, O, R, D>, AgentMachineMsg<P, O, R> | M, AgentEvent<R>>>;
  /**
   * The agent's lifecycle status (#49) — the ONE typed channel a consumer reads
   * instead of re-deriving `run.phase` / `awaiting` by hand. Ensures the runtime
   * is built + boot-reconciled first. Replaces the per-consumer `isSuspended` /
   * `runPhase` test methods (read `status().kind`: `idle` / `running` /
   * `suspended` / `done` / `failed`). A hydrated DO that has not yet seen
   * `agent_start` reads `idle`, not `running` (#92).
   */
  status(): Promise<AgentStatus<Stage>>;
}
```

<a id="AgentHostConfig"></a>

### `AgentHostConfig`

```ts
type AgentHostConfig<
  Stage,
  P extends string,
  O extends Record<P, AgentTurn>,
  R,
  Frame,
  C extends Cmd = Cmd,
  U extends Sub = Sub,
  Ctx = unknown,
  M extends Tagged = AgentMachineMsg<P, O, R>,
  D = never,
> = AgentHostWiring<Stage, P, O, R, Frame, C, U, Ctx, M, D> & StoreAndOnError<AgentStateOf<Stage, P, O, R, D>> & {
  /** The durable `Store` for the agent slice (typically `doStore(storage, parse)`). */
  readonly store: Store<AgentStateOf<Stage, P, O, R, D>>;
}
```

<a id="AgentHostWiring"></a>

### `AgentHostWiring`

```ts
interface AgentHostWiring<
  Stage,
  P extends string,
  O extends Record<P, AgentTurn>,
  R,
  Frame,
  C extends Cmd = Cmd,
  U extends Sub = Sub,
  Ctx = unknown,
  M extends Tagged = AgentMachineMsg<P, O, R>,
  D = never,
> {
  /**
   * Build the wired agent machine and the handlers it runs under — its
   * `interpret` table and `subscribe` runners (a machine carries none — #278,
   * #279). Called once per host build (per activation), AFTER the previous
   * runtime — if any — was torn down. The consumer wires its per-tool interpret
   * here, and `agent.toMachine({ toolInterpret })` already returns exactly this.
   */
  readonly buildMachine: () => Wired<AgentStateOf<Stage, P, O, R, D>, M | AgentMachineMsg<P, O, R>, C, U, Ctx>;
  /** The plain Ctx the machine threads to its interpret cells. */
  readonly ctx: Ctx;
  /** Clock injected for `autoBoot` (the host's only boot clock read). */
  readonly now?: () => number;
  /**
   * The engine's `run` — `run` from `@demlik/tea/promise`, or any engine's. The
   * host imports no engine; it boots the machine through this. `NoInfer` keeps
   * the generic engine from widening the messages inferred from `buildMachine`.
   */
  readonly run: EngineRun<AgentStateOf<Stage, P, O, R, D>, AgentMachineMsg<P, O, R> | NoInfer<M>, C, U, Ctx, AgentEvent<R>>;
  /**
   * The run-terminality predicate (#46) — what makes `result()` first-class.
   * Defaults to the agent's own ending: `done`, `failed` (a run `maxTurns`,
   * `maxElapsedMs` or an exhausted brain retry stopped counts, though its
   * `run.phase` stays `running`) or `cancelled`.
   */
  readonly terminal?: (state: AgentStateOf<Stage, P, O, R, D>) => boolean;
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
function agentIsResumable<
  Stage,
  P extends string,
  O extends Record<P, unknown>,
  R,
>(
  state: AgentState<Stage, P, O, R>,
): boolean
```

<a id="AlarmStorage"></a>

### `AlarmStorage`

```ts
interface AlarmStorage {
  setAlarm(scheduledTime: number): void | Promise<void>;
}
```

<a id="appliedEffects"></a>

### `appliedEffects`

```ts
function appliedEffects(
  restore?: {
    readonly events?: Iterable<AppliedEffectsEvent, any, any>;
  },
): AppliedEffectsGuard
```

<a id="AppliedEffects"></a>

### `AppliedEffects`

```ts
type AppliedEffects = ReadonlySet<EffectKey>
```

<a id="AppliedEffectsEvent"></a>

### `AppliedEffectsEvent`

```ts
type AppliedEffectsEvent = EffectApplied | EffectForgotten
```

<a id="AppliedEffectsGuard"></a>

### `AppliedEffectsGuard`

```ts
interface AppliedEffectsGuard {
  applied(): AppliedEffects;
  forget(key: string): { readonly event: EffectForgotten };
  isApplied(key: string): boolean;
  run<A>(effect: IdempotentEffect<A>): Promise<IdempotentOutcome<A>>;
}
```

<a id="applyAppliedEvent"></a>

### `applyAppliedEvent`

```ts
function applyAppliedEvent(
  applied: AppliedEffects,
  event: AppliedEffectsEvent,
): AppliedEffects
```

<a id="applyEffectEvent"></a>

### `applyEffectEvent`

```ts
function applyEffectEvent<E>(
  ledger: PendingEffectsLedger<E>,
  event: EffectLedgerEvent<E>,
): PendingEffectsLedger<E>
```

<a id="AttachableSocket"></a>

### `AttachableSocket`

```ts
interface AttachableSocket {
  serializeAttachment(value: unknown): void;
}
```

<a id="autoBoot"></a>

### `autoBoot`

```ts
function autoBoot<
  Stage,
  P extends string,
  O extends Record<P, unknown>,
  R,
  E extends { _tag: string } = never,
>(
  booting: RunHandle<AgentState<Stage, P, O, R>, AgentMachineMsg<P, O, R>, E>,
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

<a id="broadcastFrame"></a>

### `broadcastFrame`

```ts
function broadcastFrame<S extends PresenceSocket>(
  sockets: Iterable<S>,
  frame: unknown,
  options?: BroadcastOptions<S>,
): BroadcastReport
```

<a id="broadcastHibernatable"></a>

### `broadcastHibernatable`

```ts
function broadcastHibernatable(ctx: HibernatableCtx, frame: unknown): void
```

<a id="BroadcastOptions"></a>

### `BroadcastOptions`

```ts
interface BroadcastOptions<S extends PresenceSocket> {
  /**
   * A socket to exclude from the fan-out — typically the sender, so a collab /
   * chat frame is not echoed back to its originator. Compared by identity.
   */
  readonly except?: S;
  /**
   * How to turn `frame` into the wire string. Defaults to `JSON.stringify`.
   * Override for a non-JSON wire format (e.g. a pre-encoded string passthrough).
   */
  readonly serialize?: (frame: unknown) => string;
}
```

<a id="BroadcastReport"></a>

### `BroadcastReport`

```ts
interface BroadcastReport {
  readonly sent: number;
  readonly skipped: number;
}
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
  Stage,
  P extends string,
  O extends Record<P, AgentTurn>,
  R,
  Frame,
  C extends Cmd = Cmd,
  U extends Sub = Sub,
  Ctx = unknown,
  M extends Tagged = AgentMachineMsg<P, O, R>,
  D = never,
>(
  config: AgentHostConfig<Stage, P, O, R, Frame, C, U, Ctx, M, D>,
): AgentHost<Stage, P, O, R, Frame, M, D>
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
   * it never awaits the step compute. Called at most once per distinct `callId`
   * (`stepHost` dedupes re-POSTs through `idempotent-intake` first), so a re-POST
   * of the same step does not re-enqueue.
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

<a id="DeliveryId"></a>

### `DeliveryId`

```ts
type DeliveryId = number
```

<a id="doEventLogReader"></a>

### `doEventLogReader`

```ts
function doEventLogReader<M extends { _tag: string } = { _tag: string }>(
  storage: DurableObjectStorage,
  opts?: EventLogReaderOptions<M>,
): EventLogReader<M>
```

<a id="doEventSourcedStore"></a>

### `doEventSourcedStore`

```ts
function doEventSourcedStore<
  S,
  M extends { _tag: string },
  Ctx,
  C extends Cmd = Cmd,
  U extends Sub = Sub,
>(
  storage: DurableObjectStorage,
  machine: Machine<S, M, C, U, Ctx>,
  ctx: Ctx,
  opts?: EventSourcedOptions<S, M>,
): EventSourcedStore<S, M>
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
    readonly steps: number;
  }
  | {
    readonly _tag: "refused";
    readonly reason: string;
    /** The old cell that could not be read, when one is to blame. */
    readonly seq: number | null;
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
   * re-arms, so the re-arm sees the post-fire state.
   */
  onFire(): void | Promise<void>;
}
```

<a id="EffectApplied"></a>

### `EffectApplied`

```ts
interface EffectApplied extends Cmd<"effect_applied"> {
  readonly key: string;
}
```

<a id="EffectConfirmed"></a>

### `EffectConfirmed`

```ts
interface EffectConfirmed extends Cmd<"effect_confirmed"> {
  readonly id: number;
}
```

<a id="EffectForgotten"></a>

### `EffectForgotten`

```ts
interface EffectForgotten extends Cmd<"effect_forgotten"> {
  readonly key: string;
}
```

<a id="EffectKey"></a>

### `EffectKey`

```ts
type EffectKey = string
```

<a id="EffectLedgerEvent"></a>

### `EffectLedgerEvent`

```ts
type EffectLedgerEvent<E> = EffectOwed<E> | EffectConfirmed
```

<a id="EffectOwed"></a>

### `EffectOwed`

```ts
interface EffectOwed<E> extends Cmd<"effect_owed"> {
  readonly effect: E;
  readonly id: number;
}
```

<a id="emptyApplied"></a>

### `emptyApplied`

```ts
function emptyApplied(): AppliedEffects
```

<a id="emptyLedger"></a>

### `emptyLedger`

```ts
function emptyLedger<E>(): PendingEffectsLedger<E>
```

<a id="EventLogHead"></a>

### `EventLogHead`

```ts
interface EventLogHead {
  /** The format of the log's first cell, or `null` when it has none. */
  readonly format: LogFormat | null;
  readonly lastSeq: number;
  readonly snapshot: boolean;
}
```

<a id="EventLogRange"></a>

### `EventLogRange`

```ts
interface EventLogRange {
  /** Lowest `seq` to include (inclusive). Default: the first event. */
  readonly fromSeq?: number;
  /** Highest `seq` to include (inclusive). Default: the last event. */
  readonly toSeq?: number;
}
```

<a id="EventLogReader"></a>

### `EventLogReader`

```ts
interface EventLogReader<M> {
  /** Highest committed append sequence from the meta cell, or 0 when absent. */
  readCommittedSeq(): Promise<number>;
  /**
   * Decoded events in range, in `seq` order, exactly as the store's
   * EventSourcedStore.readEvents: events `parseEvent` refuses are
   * dropped, and text that is not JSON, or a cell whose parts do not
   * reassemble, throws.
   */
  readEvents(range?: EventLogRange): AsyncIterable<PersistedEvent<M>>;
  /**
   * Every stored cell in range as a StoredFrame, in `seq` order, with
   * refusals reported instead of thrown. With `evidence`, each recording
   * frame's State and Cmds are rebuilt; a delta whose basis is missing or whose
   * checksum fails is refused. Only the current basis is held, and the frames
   * before the range that a delta needs are read in one bounded page.
   */
  readFrames(
    range?: StoredEventRange,
    options?: FrameReadOptions,
  ): AsyncIterable<StoredFrame<M>>;
  /**
   * The log's head, or `null` when neither meta nor snapshot cell exists.
   * Throws when the first cell is stored in parts that do not reassemble: its
   * format cannot be told.
   */
  readHead(): Promise<EventLogHead | null>;
  /**
   * Every stored event cell in range, in `seq` order, with refusals reported
   * instead of thrown. Read in pages of at most 128 rows.
   */
  readStoredEvents(range?: StoredEventRange): AsyncIterable<StoredEvent<M>>;
}
```

<a id="EventLogReaderOptions"></a>

### `EventLogReaderOptions`

```ts
interface EventLogReaderOptions<M> {
  /** Cell-key overrides (rarely needed; for coexisting actors in one DO). */
  readonly keys?: {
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
  };
  /**
   * Boundary parse for a persisted EVENT (one logged `Msg`). Returns the `M` on
   * a recognized shape; returning `null` DROPS the event from replay (use for a
   * removed Msg variant). Must NOT throw. Default accepts any object carrying a
   * string `_tag` as `M`.
   */
  readonly parseEvent?: (raw: unknown) => M | null;
}
```

<a id="EventSourcedOptions"></a>

### `EventSourcedOptions`

```ts
interface EventSourcedOptions<S, M> extends EventLogReaderOptions<M> {
  /** Cell-key overrides (rarely needed; for coexisting actors in one DO). */
  readonly keys?: {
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
  } & {
    /** Restore-attempt cell. Default: `${meta}/restore-attempt`. */
    readonly restoreAttempt?: string;
  };
  /**
   * End-of-recovery hook (Akka's `RecoveryCompleted`). Fires EXACTLY ONCE
   * per activation, after the fold completes, carrying the recovered state —
   * even when the log was empty (fresh actor). It may fire again on a later
   * activation, so it MUST be idempotent. Side effects that belong "once after
   * recovery" go here, never in the reducer (the reducer re-runs on every
   * replay).
   */
  readonly onReady?: (state: S) => void;
  /**
   * Hears a recording whose last frames cannot be rebuilt, once per `load()`,
   * and each frame a save replaced with an oversized marker (`maxRowBytes`).
   * Evidence is not State: the Msgs and the snapshot rebuild the State exactly,
   * so restore still succeeds and the next frame is written whole, as a new
   * basis for the frames after it. This reports which frames are broken; a read
   * of them with `readFrames` still refuses them. Default: a `console.warn`.
   * A hook that throws or rejects is warned about and fails neither the restore
   * nor the save, and the frames after it are still written.
   */
  readonly onRecordingBreak?: (broken: RecordingBreak) => void;
  /**
   * Boundary parse for the persisted SNAPSHOT cell (the `S` blob). Returns `S`
   * on a recognized shape, `null` on an unrecognized one, and must NOT throw.
   * A present snapshot that returns `null` refuses restore; it never falls
   * back to replaying the full journal. Default accepts any non-null,
   * non-array object as `S`.
   */
  readonly parse?: (raw: unknown) => S | null;
  /**
   * Record each boundary's evidence. A log this store starts is written as a
   * recording: an `init` frame for every boot save, carrying `provenance`, and
   * a `step` frame for every applied Msg, each with the State after it and the
   * Cmds the engine started for it. A log already written as bare messages
   * keeps being written that way; its missing evidence is never invented.
   * A recording log is written as one whatever this option says, and gets no
   * `init` frame without it.
   *
   * An `init` boundary that carries `skipped` (a windowed trace written with
   * `writeTrace`) is a moved anchor, not a restored boot. It opens an empty log
   * at sequence `skipped + 1`, with a snapshot of its State at that sequence so
   * a restore folds only the steps after it, and each later step keeps the
   * number the live run gave it. A log written as bare messages takes the same
   * offset with no frame: its committed sequence and snapshot start at
   * `skipped`. A `skipped` that is negative or not an integer, or that is given
   * to a log which already has frames, rejects the save and writes nothing.
   */
  readonly recording?: {
    /**
     * The most bytes one frame's row may take: the UTF-8 bytes of its key plus
     * those of its encoded cell. A frame over it is not written. A small
     * refusal marker is written at the same seq instead, naming the frame and
     * the bytes measured, the next frame is written whole, and the write goes
     * on. A put of the frame's cell that storage rejects with `SQLITE_TOOBIG`
     * takes the same path, since text bytes do not prove the size the storage
     * serializes; a rejection of any other cell, and any other storage
     * failure, still rejects the save. Each marker is reported to
     * `onRecordingBreak` with `reason: "oversized"`.
     *
     * A log with a marker is kept to be read, not resumed. The marker keeps
     * neither its frame's evidence nor its Msg, and no snapshot is written
     * beside it, so no State is rebuilt past it: the meta cell names the first
     * marker's seq, and `load()` refuses with RecordingUnavailableError
     * naming it. The log still takes appends, reads and deletion, `readFrames`
     * refuses the marker as `oversized`, and `readTrace` reports the recording
     * unavailable. Markers apply to a log written as a recording only, and a
     * snapshot has no budget. Must be a positive safe integer.
     *
     * This is an opt-in cap on what a recording keeps, not a guard for the
     * storage: a frame, like any cell, over 1,000,000 bytes of UTF-8 is written
     * in parts (see doEventSourcedStore) and fits a Durable Object row
     * whatever its size. Default: no cap; every frame is written whole.
     */
    readonly maxRowBytes?: number;
    /** JSON written into every `init` frame, unread by the store. */
    readonly provenance: unknown;
  };
  /**
   * Automatic retries after an unfinished restore. Default 1: an initial
   * attempt and one retry; a second unfinished attempt refuses before reading
   * the snapshot or journal. Must be a non-negative safe integer. A thrown
   * load also leaves an unfinished attempt. Only success clears the record.
   */
  readonly restoreRetryLimit?: number;
  /**
   * Take a snapshot every N appended events (count-based retention, mirrors
   * Akka `RetentionCriteria.snapshotEvery`). A snapshot bounds how many events
   * replay on the next activation — it never changes the fold's result, only
   * its length. Must be >= 1. Default 100.
   */
  readonly snapshotEvery?: number;
}
```

<a id="EventSourcedStore"></a>

### `EventSourcedStore`

```ts
interface EventSourcedStore<S, M> {
  /**
   * The `Store<S>` to pass as `run(machine, { ctx, store })`, and the only way
   * the log grows. Its `load()` performs the fold (snapshot + log replay). Its
   * `save(state, msg)` appends the applied `msg`, advances the meta cell and,
   * when `snapshotEvery` events have accumulated, writes the snapshot, all in
   * one storage transaction that settles before the engine starts the
   * transition's Cmds. A save without a Msg (the boot save, the flush at
   * `stop()`) appends nothing, except that the boot save of a recording
   * (`recording`) appends an `init` frame; a recording's frames are not Msgs,
   * so restore skips them. A write that fails rejects the save and leaves the
   * stored bytes as they were. `migrate` forwards to `parse`.
   *
   * Its `load()` also takes the log for this isolate. A store built earlier on
   * the same storage can no longer write: a `save` or `snapshotNow()` it called
   * before the later `load()` is refused with `StoreConflictError` at its write
   * point, whenever it gets there, so a stopped run's save that lands late never
   * overwrites what the later run saved. A save with no later `load()` behind it
   * still lands, whether or not its run was given up on. Every `load()` counts,
   * this store's own included, so a store a host hands to each run it rebuilds
   * is covered too.
   *
   * Loads on the same storage object and meta key are serialized, including
   * across handles. Before snapshot or journal reads, load persists a JSON
   * RestoreAttempt. Success clears it; failure leaves it. Once
   * `restoreRetryLimit` is spent, load throws RestoreInterruptedError
   * before expensive reads. The engine preserves it as StoreRefusedError.cause.
   * A log that holds an oversized marker (`recording.maxRowBytes`) is refused
   * with RecordingUnavailableError naming the marker's seq, read from
   * the meta cell before any restore attempt is recorded, so every load of it
   * gives the same refusal and none spends the `restoreRetryLimit` budget.
   */
  readonly store: Store<S>;
  /**
   * Highest committed append sequence, or 0 for an empty log. Reads only meta
   * before load; after load/save it uses the acknowledged sequence in memory.
   * Consumers can resume readEvents at this sequence + 1 without scanning history.
   * Assumes this handle is the active writer, like save and snapshotNow.
   */
  getCommittedSeq(): Promise<number>;
  /**
   * Stream the persisted event log in `seq` order, optionally bounded by an
   * inclusive EventLogRange. This is the PUBLIC read side of the
   * event-sourced write model — the surface replay / projection / audit
   * consumers (CQRS reads, projections) read through, instead
   * of mirroring the store's private `@@es/evt/` key convention.
   *
   * The log is APPEND-ONLY and is never truncated by snapshotting (a snapshot
   * only bounds the *replay* tail, never the log), so this yields EVERY event
   * in range — including ones a snapshot already folds. Each entry carries its
   * `seq`, so a consumer can resume from a known offset (`{ fromSeq }`) or read
   * a window (`{ fromSeq, toSeq }`). An empty (or fully out-of-range) log yields
   * nothing. Events whose `parseEvent` returns `null` (a retired Msg variant)
   * are dropped, identical to the recovery fold; a cell stored in parts that
   * do not reassemble throws.
   * Bounds are applied in storage queries, in pages of at most 128 rows.
   *
   * Read-only: it never appends, snapshots, or mutates store state, so streaming
   * the log can never perturb the live actor.
   */
  readEvents(range?: EventLogRange): AsyncIterable<PersistedEvent<M>>;
  /**
   * Take a snapshot NOW, independent of the count-based `snapshotEvery` trigger
   * (a time/tick-based retention trigger, #190). The count-based trigger bounds
   * the replay tail by raw EVENT COUNT; a grain that derives many state
   * transitions per logged event (e.g. simulation ticks between sparse intents)
   * needs the tail bounded by ELAPSED TIME instead — so it calls `snapshotNow()`
   * on its own cadence (every N derived ticks, or on a wall-clock interval) to
   * checkpoint the current folded state without injecting filler events purely
   * to advance the counter.
   *
   * It checkpoints the State of the highest event the store has durably
   * written, at that event's sequence, then advances the count-based baseline
   * (`snapshotEvery` counts afresh from here, so a manual snapshot defers the
   * next automatic one).
   *
   * Returns `true` if a snapshot was written, `false` on a no-op: nothing has
   * been applied yet (fresh actor), or no new event exists since the last
   * snapshot (already current). The State and the sequence it pairs move
   * together, only once an event is durable, so a transition whose save failed
   * is never checkpointed. Resolves once the snapshot is durably written.
   */
  snapshotNow(): Promise<boolean>;
}
```

<a id="EvidenceEncoding"></a>

### `EvidenceEncoding`

```ts
type EvidenceEncoding = StoredEvidence["encoding"]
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

<a id="foldApplied"></a>

### `foldApplied`

```ts
function foldApplied(events: Iterable<AppliedEffectsEvent>): AppliedEffects
```

<a id="foldLedger"></a>

### `foldLedger`

```ts
function foldLedger<E>(
  events: Iterable<EffectLedgerEvent<E>>,
): PendingEffectsLedger<E>
```

<a id="FrameEvidence"></a>

### `FrameEvidence`

```ts
interface FrameEvidence {
  /** `null` when the engine did not report the Cmds. */
  readonly cmds: readonly unknown[] | null;
  readonly state: unknown;
}
```

<a id="FrameReadOptions"></a>

### `FrameReadOptions`

```ts
interface FrameReadOptions {
  /**
   * Rebuild each recording frame's evidence. `"verify"` rebuilds and checks
   * it, refusing a frame that does not rebuild, but yields no evidence.
   * Default `false`.
   */
  readonly evidence?: boolean | "verify";
  /** Read the range from its highest `seq` down. Evidence is not rebuilt. */
  readonly reverse?: boolean;
}
```

<a id="FrameRefusal"></a>

### `FrameRefusal`

```ts
type FrameRefusal = "basis" | "checksum" | "frame" | "oversized"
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

<a id="idempotentEffect"></a>

### `idempotentEffect`

```ts
function idempotentEffect<A>(
  key: string,
  fn: () => A | Promise<A>,
): IdempotentEffect<A>
```

<a id="IdempotentEffect"></a>

### `IdempotentEffect`

```ts
interface IdempotentEffect<A> {
  readonly fn: () => A | Promise<A>;
  readonly key: string;
}
```

<a id="IdempotentOutcome"></a>

### `IdempotentOutcome`

```ts
type IdempotentOutcome<A> =
  | {
    readonly event: EffectApplied;
    readonly key: EffectKey;
    readonly ran: true;
    readonly result: A;
  }
  | { readonly key: EffectKey; readonly ran: false }
```

<a id="isApplied"></a>

### `isApplied`

```ts
function isApplied(applied: AppliedEffects, key: string): boolean
```

<a id="isOwed"></a>

### `isOwed`

```ts
function isOwed<E>(ledger: PendingEffectsLedger<E>, id: number): boolean
```

<a id="LogFormat"></a>

### `LogFormat`

```ts
type LogFormat = "messages" | "recording"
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

<a id="OwedEffect"></a>

### `OwedEffect`

```ts
interface OwedEffect<E> {
  readonly effect: E;
  readonly id: number;
}
```

<a id="pendingEffectsLedger"></a>

### `pendingEffectsLedger`

```ts
function pendingEffectsLedger<E>(
  restore?: {
    readonly events?: Iterable<EffectLedgerEvent<E>, any, any>;
    readonly lastId?: number;
  },
): PendingEffectsRecorder<E>
```

<a id="PendingEffectsLedger"></a>

### `PendingEffectsLedger`

```ts
type PendingEffectsLedger<E> = ReadonlyMap<DeliveryId, E>
```

<a id="PendingEffectsRecorder"></a>

### `PendingEffectsRecorder`

```ts
interface PendingEffectsRecorder<E> {
  confirm(id: number): { confirmed: boolean; event: EffectConfirmed };
  lastId(): number;
  ledger(): PendingEffectsLedger<E>;
  owe(effect: E): { event: EffectOwed<E>; id: number };
  surviving(): readonly OwedEffect<E>[];
}
```

<a id="PersistedEvent"></a>

### `PersistedEvent`

```ts
interface PersistedEvent<M> {
  /** The decoded `Msg`, parsed through the store's `parseEvent` boundary. */
  readonly event: M;
  /** The append sequence number this event was logged under (1-based, gap-free). */
  readonly seq: number;
}
```

<a id="presenceCount"></a>

### `presenceCount`

```ts
function presenceCount(ctx: PresenceCtx, tag?: string): number
```

<a id="PresenceCtx"></a>

### `PresenceCtx`

```ts
interface PresenceCtx {
  acceptWebSocket(ws: WebSocket, tags?: string[]): void;
  getWebSockets(tag?: string): WebSocket[];
}
```

<a id="PresenceSocket"></a>

### `PresenceSocket`

```ts
interface PresenceSocket {
  readonly readyState?: number;
  send(message: string): void;
}
```

<a id="PresenceUpgrade"></a>

### `PresenceUpgrade`

```ts
interface PresenceUpgrade {
  /** The 101 Switching-Protocols upgrade response carrying the client end. */
  readonly response: Response;
  /** The server end of the pair — send the welcome / initial snapshot on it. */
  readonly server: WebSocket;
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

<a id="readTrace"></a>

### `readTrace`

```ts
function readTrace<S, M extends { _tag: string }>(
  reader: Pick<EventLogReader<M>, "readCommittedSeq" | "readFrames">,
  range?: EventLogRange,
): Promise<RecordedTrace<S, M>>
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

<a id="RecordedTrace"></a>

### `RecordedTrace`

```ts
type RecordedTrace<S, M> =
  | {
    readonly _tag: "trace";
    readonly trace: Trace<S, M>;
  }
  | {
    readonly _tag: "unavailable";
    readonly bytes?: number;
    readonly reason: TraceUnavailableReason;
    readonly seq: number | null;
  }
```

<a id="RecordingBreak"></a>

### `RecordingBreak`

```ts
interface RecordingBreak {
  readonly bytes?: number;
  readonly fromSeq: number;
  readonly reason: FrameRefusal;
  readonly seq?: number;
  readonly toSeq: number;
}
```

<a id="RecordingUnavailableError"></a>

### `RecordingUnavailableError`

```ts
class RecordingUnavailableError extends Error {
  constructor(seq: number);
  readonly _tag: "recording_unavailable";
  readonly name: "RecordingUnavailableError";
  readonly reason: "oversized";
  readonly seq: number;
}
```

<a id="registerHibernatableSocket"></a>

### `registerHibernatableSocket`

```ts
function registerHibernatableSocket<S extends AttachableSocket, A>(
  ctx: PresenceCtx,
  server: S,
  options?: RegisterOptions<A>,
): void
```

<a id="RegisterOptions"></a>

### `RegisterOptions`

```ts
interface RegisterOptions<A> {
  /**
   * A per-socket value to persist via `server.serializeAttachment` so it
   * survives DO eviction (e.g. the player/session id the grain re-reads in
   * `webSocketMessage`/`webSocketClose`). Omitted ⇒ no attachment written.
   */
  readonly attachment?: A;
  /**
   * Hibernation tags for the socket — the same strings `ctx.getWebSockets(tag)`
   * filters on, so a grain can fan out to a subset (e.g. a team, a channel).
   */
  readonly tags?: readonly string[];
}
```

<a id="reissueSurvivingEffects"></a>

### `reissueSurvivingEffects`

```ts
function reissueSurvivingEffects<R>(
  carrier: DurableCommandCarrier<R>,
  reissue: (callId: string) => void,
): readonly string[]
```

<a id="RestoreAttempt"></a>

### `RestoreAttempt`

```ts
interface RestoreAttempt {
  readonly attempts: number;
}
```

<a id="RestoreInterruptedError"></a>

### `RestoreInterruptedError`

```ts
class RestoreInterruptedError extends Error {
  constructor(attempts: number, retryLimit: number);
  readonly _tag: "restore_interrupted";
  readonly attempts: number;
  readonly name: "RestoreInterruptedError";
  readonly retryLimit: number;
}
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
      K extends "BrainStarted" | "RunDone" | "ToolFailed" | "ToolSettled" | "ToolStarted" | "TurnSettled",
    >(
      type: K,
      handler: (
        event: Extract<AgentEventHead & {
          readonly _tag: "BrainStarted";
          readonly model: string | null;
          readonly payload: unknown;
          readonly purpose: string;
          readonly turn: number;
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
   * `handle` before the intake is touched, so the same result posted again is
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
   * run at a time and dedupes a re-POST through `idempotent-intake` BEFORE
   * calling this. A resume that throws or rejects does not count: the same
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

<a id="StoredEvent"></a>

### `StoredEvent`

```ts
type StoredEvent<M> =
  | {
    readonly _tag: "decoded";
    readonly event: M;
    readonly key: string;
    readonly seq: number;
    readonly serializedBytes: number;
  }
  | {
    readonly _tag: "refused";
    readonly bytes?: number;
    readonly cause?: unknown;
    readonly key: string;
    readonly reason: StoredEventRefusal;
    readonly seq: number | null;
    readonly serializedBytes: number;
  }
```

<a id="StoredEventRange"></a>

### `StoredEventRange`

```ts
interface StoredEventRange extends EventLogRange {
  readonly limit?: number;
}
```

<a id="StoredEventRefusal"></a>

### `StoredEventRefusal`

```ts
type StoredEventRefusal = "not-text" | "key" | "json" | "event" | "part" | FrameRefusal
```

<a id="StoredFrame"></a>

### `StoredFrame`

```ts
type StoredFrame<M> =
  | {
    readonly _tag: "message";
    readonly event: M;
    readonly key: string;
    readonly messageBytes: number;
    readonly seq: number;
    readonly serializedBytes: number;
  }
  | {
    readonly _tag: "step";
    readonly encoding: EvidenceEncoding;
    readonly event: M;
    readonly evidence?: FrameEvidence;
    readonly key: string;
    readonly messageBytes: number;
    readonly seq: number;
    readonly serializedBytes: number;
  }
  | {
    readonly _tag: "init";
    readonly encoding: EvidenceEncoding;
    readonly evidence?: FrameEvidence;
    readonly key: string;
    readonly provenance: unknown;
    readonly restored: boolean;
    readonly seq: number;
    readonly serializedBytes: number;
    readonly skipped?: number;
  }
  | Extract<StoredEvent<M>, { _tag: "refused" }>
```

<a id="survivingEffects"></a>

### `survivingEffects`

```ts
function survivingEffects<E>(
  ledger: PendingEffectsLedger<E>,
): readonly OwedEffect<E>[]
```

<a id="TraceUnavailableReason"></a>

### `TraceUnavailableReason`

```ts
type TraceUnavailableReason = StoredEventRefusal | "empty" | "messages" | "anchor" | "boot" | "gap" | "tail"
```

<a id="WS_READY_STATE_OPEN"></a>

### `WS_READY_STATE_OPEN`

```ts
const WS_READY_STATE_OPEN: 1
```
