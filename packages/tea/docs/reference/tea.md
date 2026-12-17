# @demlik/tea

> TEA-faithful state machine substrate.

Tier: `stable`

```ts
import { … } from "@demlik/tea";
```

## Exports (215)

| Symbol | Kind | Tier | Summary |
| --- | --- | --- | --- |
| [`absurd`](#absurd) | Function | stable | Compile-time exhaustiveness assertion for default branches of switches over discriminated unions narrowed by hand (Sub handlers, message-bridge dispatchers, port fanouts) — TS narrows the operand to `never` only if every variant is covered, so adding one produces a compile error at the `absurd(x)` site. |
| [`acceptedTypes`](#acceptedTypes) | Function | stable | The Msg types this machine would accept in this state — the same set a `NoCellError` reports, asked before anything is dispatched. |
| [`acceptsOf`](#acceptsOf) | Function | stable | List the Msg types a machine accepts in the state named `stateType`. |
| [`AnyCmdDef`](#AnyCmdDef) | Type | stable | The declaration-erased view the runtime reads: which `_tag` a def builds, which two Msg types it settles with, the `ok` schema the edge parses against and the tags an `Err` may carry. |
| [`appliedEffects`](#appliedEffects) | Function | stable | Build a live guard. |
| [`AppliedEffects`](#AppliedEffects) | Type | stable | The set of keys whose effect has been applied. |
| [`AppliedEffectsEvent`](#AppliedEffectsEvent) | Type | stable | The event union the applied-marker set folds over. |
| [`AppliedEffectsGuard`](#AppliedEffectsGuard) | Interface | stable | A live guard over an applied-marker set. |
| [`applyAppliedEvent`](#applyAppliedEvent) | Function | stable | Apply ONE event — the reducer at the heart of the fold. |
| [`applyCell`](#applyCell) | Function | stable | Run the one update cell that matches `state` and `msg` and return its `[nextState, cmds]`. |
| [`applyCellChecked`](#applyCellChecked) | Function | stable | `applyCell` with the development-mode checks that catch an impure cell: the input state is frozen and the result is asserted to be plain data. |
| [`applyEffectEvent`](#applyEffectEvent) | Function | stable | Apply ONE ledger event — the reducer at the heart of the fold. |
| [`asReducer`](#asReducer) | Function | stable | Type-check a standalone reducer record and return it branded. |
| [`AsyncSchemaError`](#AsyncSchemaError) | Class | stable | A schema whose `validate` returned a Promise where the kernel needs an answer now — the `ok` check at the interpret edge, the `args` check in a reducer. |
| [`BootedRunHandle`](#BootedRunHandle) | Interface | stable | A RunHandle whose boot has completed, so its State exists. |
| [`BootingRuntime`](#BootingRuntime) | Interface | stable | What the Promise engine's `run` returns, the instant it is called, while boot is still in flight: its RunHandle, widened with Ports and `dispatchOnce`. |
| [`Branded`](#Branded) | Type | stable | A `Reducer` or `Transitions` value that went through `asReducer` or `defineMachine`. |
| [`BuiltinSub`](#BuiltinSub) | Type | stable | The built-in Subs a machine over `M` may declare without declaring them. |
| [`BuiltinSubType`](#BuiltinSubType) | Type | stable | The Sub types every engine ships a runner for. |
| [`CancelTimer`](#CancelTimer) | Type | stable | Cancels a scheduled reconnect timer (the inverse of `schedule`). |
| [`CellTable`](#CellTable) | Type | stable | What a step reads of a machine: its update table, the form stamp and, when it declares one, its `identity`. |
| [`Cmd`](#Cmd) | Type | stable | A tagged-union, one-shot effect — JSON-plain, hashable, replayable. |
| [`Cmd`](#Cmd) | Variable | stable | The helpers for building Cmds: `Cmd.define` declares a typed Cmd constructor, and `Cmd.none`, `Cmd.batch`, `Cmd.when` and `Cmd.whenDefined` build the Cmd list an update cell returns. |
| [`CmdDef`](#CmdDef) | Interface | stable | What `Cmd.define` returns: the Cmd builder itself (`fetch({ url })`), with the minted Msg builders and the declaration hung on it. |
| [`CmdInput`](#CmdInput) | Type | stable | The payload a constructor accepts: a plain record spread beside `_tag`. |
| [`CmdNameCollisionError`](#CmdNameCollisionError) | Class | stable | A list of Cmd defs names one Cmd more than once: two defs built under one name, or one def listed twice. |
| [`CmdOf`](#CmdOf) | Type | stable | The Cmd value a def (or a union of defs) builds. |
| [`CmdValue`](#CmdValue) | Type | stable | The value `Cmd.define("fetch", …)` builds: `{ _tag: "fetch", ...input }`. |
| [`CtxArg`](#CtxArg) | Type | stable | The `ctx` field of an engine's options: optional when the machine's `Ctx` is empty, required otherwise. |
| [`DeclaredErrorsOf`](#DeclaredErrorsOf) | Type | stable | The failures a `Cmd.define`d Cmd's handler may return: its declared tags. |
| [`defineListener`](#defineListener) | Function | stable | Build a listener-backed Sub factory whose cleanup is mandatory and derived. |
| [`defineMachine`](#defineMachine) | Function | stable | Define a machine: its `init`, its `update` (a reducer or a transitions table), and optionally its `subs`, `cmds` and `identity`. |
| [`defineManagedResource`](#defineManagedResource) | Function | stable | Build the battery. |
| [`DefineManagedResourceOpts`](#DefineManagedResourceOpts) | Interface | stable | Options for `defineManagedResource`: the resource's `name`, how to `acquire` it for a key, and how to `release` the handle. |
| [`definePort`](#definePort) | Function | stable | Define a typed port. |
| [`DeletableStore`](#DeletableStore) | Interface | stable | A `Store<S>` that can remove what it saved — how a host forgets a run. |
| [`DeliveryId`](#DeliveryId) | Type | stable | Positive safe-integer delivery identity, increasing monotonically with optional gaps. |
| [`deliveryIdOf`](#deliveryIdOf) | Function | stable | Read this handler invocation's durable delivery identity, when present. |
| [`DepKeyedSub`](#DepKeyedSub) | Type | stable | One entry of a machine's `subs`: a Sub `_tag` plus `deps(state)`, which returns the data the runner needs, or `null` to keep the Sub off. |
| [`describeMachine`](#describeMachine) | Function | stable | Describe a machine's update table as data: its form, its Msg types, and the per-state accept sets of a transitions machine. |
| [`detectUpdateForm`](#detectUpdateForm) | Function | stable | Work out an `update` record's `UpdateForm` from its shape. |
| [`DispatchDiscardedError`](#DispatchDiscardedError) | Class | stable | The rejection of a dispatch that arrived DURING `stop()`'s drain — an in-flight interpret handler's follow-up Msg, a detached handler's terminal Msg, or a Sub that is still live because subs are torn down only after the drain. |
| [`DispatchOptions`](#DispatchOptions) | Interface | stable | Dispatch metadata, including a stable caller identity for logged admission. |
| [`DispatchSettle`](#DispatchSettle) | Type | stable | How long a `dispatch` waits before it resolves: `quiescent`, the default, waits for every follow-up Msg to drain, and `once` waits for the single transition. |
| [`Dispose`](#Dispose) | Type | stable | The cleanup function a Sub runner returns. |
| [`DisposeTimeoutNotice`](#DisposeTimeoutNotice) | Class | stable | Reported to the `OnError` sink under `phase: "discard"` when `stop()`'s wait for async teardown work hits `disposeTimeoutMs`. |
| [`DrainTimeoutNotice`](#DrainTimeoutNotice) | Class | stable | Reported to the `OnError` sink under `phase: "discard"` when `stop()`'s wait for the queue hits `disposeTimeoutMs` (ADR 0025): a Cmd handler, a save or detached work had not returned. |
| [`DriveFailedError`](#DriveFailedError) | Class | stable | Raised by `driveToDone` when the drive ends on a State its `failed` predicate marks as a failure. |
| [`DriveStalledError`](#DriveStalledError) | Class | stable | Raised by `driveToDone` when `start`'s follow-up chain quiesces on a State that is neither terminal nor `failed` AND nothing in the runtime can still transition it — no live Sub, no in-flight Cmd. |
| [`EffectApplied`](#EffectApplied) | Interface | stable | An effect keyed `key` has been APPLIED. |
| [`EffectConfirmed`](#EffectConfirmed) | Interface | stable | An owed effect has been CONFIRMED delivered. |
| [`EffectForgotten`](#EffectForgotten) | Interface | stable | An applied-marker is no longer needed (its effect can no longer re-fire, e.g. |
| [`EffectKey`](#EffectKey) | Type | stable | The caller-supplied durable dedup identity for an effect — stable across the re-fire (e.g. |
| [`EffectLedgerEvent`](#EffectLedgerEvent) | Type | stable | The event union the ledger folds over. |
| [`EffectOwed`](#EffectOwed) | Interface | stable | An effect is now OWED: it has been decided but its delivery is not yet confirmed. |
| [`emptyApplied`](#emptyApplied) | Function | stable | The empty applied set — the fold's starting value (a fresh actor has applied nothing). |
| [`emptyLedger`](#emptyLedger) | Function | stable | The empty ledger — the fold's starting value (a fresh actor owes nothing). |
| [`EngineRun`](#EngineRun) | Type | stable | An engine's `run`, seen from a host adapter: a machine and its RunOptions in, a RunHandle out. |
| [`ErrOf`](#ErrOf) | Type | stable | The DECLARED failure union a def's handler may settle with. |
| [`ErrorsOf`](#ErrorsOf) | Type | stable | The `E` union one Cmd can settle with; `unknown` for an untyped Cmd. |
| [`EventSourcedOptions`](#EventSourcedOptions) | Interface | stable | Schemas and namespace for a durable log store. |
| [`EventSourceFactoryOpts`](#EventSourceFactoryOpts) | Interface | stable | Options for `fromEventSource`: map each server-sent event, error and open event to a Msg, or to `null` to drop it. |
| [`EventSourceLifecycleType`](#EventSourceLifecycleType) | Type | stable | The `EventSource` lifecycle event names. |
| [`EventSourceNamedEvents`](#EventSourceNamedEvents) | Interface | stable | The named server-sent event types a `fromEventSource` Sub listens to, and the one callback that maps each of them to a Msg. |
| [`EventSourceReadyState`](#EventSourceReadyState) | Type | stable | The connection state of an `EventSource` when its `error` event fired. |
| [`ExhaustiveTransitions`](#ExhaustiveTransitions) | Type | stable | `Transitions<S, M, C>` with every cell REQUIRED — the opt-in floor for a machine that wants the compiler to force a decision on every (state, message) pair. |
| [`FencedRead`](#FencedRead) | Interface | stable | What a fenced store's `loadFenced` returns: the raw saved value and the version it was written at. |
| [`FencedStore`](#FencedStore) | Interface | stable | A `Store<S>` that can refuse a second live writer. |
| [`foldApplied`](#foldApplied) | Function | stable | THE FOLD. |
| [`foldLedger`](#foldLedger) | Function | stable | THE FOLD. |
| [`foldMsgs`](#foldMsgs) | Function | stable | Fold a machine's `update` over a list of Msgs from a base state and return only the final state. |
| [`FoldRefusal`](#FoldRefusal) | Interface | stable | The refusal `tryFoldMsgs` reports: WHICH msg in the log had no handler, where. |
| [`foldUpdates`](#foldUpdates) | Function | stable | Fold a machine's `update` over a list of Msgs from a starting state, and return the final state with every Cmd the cells emitted. |
| [`formOf`](#formOf) | Function | stable | Read a machine's `UpdateForm`. |
| [`fromBroadcastChannel`](#fromBroadcastChannel) | Function | stable | Build a Sub runner that listens on the `BroadcastChannel` named by `sub.deps.channelName` and dispatches `msgFn(event, sub)` for each message. |
| [`fromEventSource`](#fromEventSource) | Function | stable | Build a Sub runner that opens an `EventSource` on `sub.deps.url` and dispatches a Msg for each server-sent event. |
| [`fromEventTarget`](#fromEventTarget) | Function | stable | Build a Sub runner that listens for `eventName` on a DOM-style event target and dispatches `msgFn(event, sub)` for each event. |
| [`fromInterval`](#fromInterval) | Function | stable | Build a Sub runner that dispatches `msgFn(sub)` every `sub.deps.intervalMs` milliseconds while the Sub is on. |
| [`fromPort`](#fromPort) | Function | stable | Build a Sub runner that listens to a `Port` on another runtime and dispatches `msgFn(value, sub)` for each value emitted. |
| [`fromReconnectingWebSocket`](#fromReconnectingWebSocket) | Function | stable | Build a Sub runner that keeps a WebSocket to `sub.deps.wsUrl` open, reconnecting with backoff when it drops. |
| [`fromTimeout`](#fromTimeout) | Function | stable | Build a Sub runner that dispatches `msgFn(sub)` once, `sub.deps.delayMs` milliseconds after the Sub turns on. |
| [`fromTransport`](#fromTransport) | Function | stable | Build the battery. |
| [`FromTransportOpts`](#FromTransportOpts) | Interface | stable | Options for `fromTransport`: the seam's `name`, how to open the transport, and how inbound values, outbound values and a dropped connection map to and from Msgs. |
| [`fromWebSocket`](#fromWebSocket) | Function | stable | Build a Sub runner that opens a WebSocket to `sub.deps.wsUrl` and dispatches a Msg for each socket event. |
| [`HandlerFamily`](#HandlerFamily) | Interface | stable | What an engine's handler tables look like, as a function of the machine's types. |
| [`HandlersFor`](#HandlersFor) | Type | stable | The handler options of family `F`, for a machine of these types. |
| [`historyTracker`](#historyTracker) | Function | stable | Create a bounded history tracker over a Runtime. |
| [`HistoryTracker`](#HistoryTracker) | Interface | stable | A bounded log of a runtime's recent `(msg, state)` transitions, returned by `historyTracker`. |
| [`idempotentEffect`](#idempotentEffect) | Function | stable | Pair a durable `key` with an external effect `fn` — this module's primary surface. |
| [`IdempotentEffect`](#IdempotentEffect) | Interface | stable | A keyed external effect. |
| [`IdempotentOutcome`](#IdempotentOutcome) | Type | stable | The outcome of running a keyed effect through the guard. |
| [`Identity`](#Identity) | Interface | stable | A machine's optional message filter: `ofState` names the identity this instance owns, and `ofMsg` the identity a Msg is addressed to. |
| [`IdentityDropNotice`](#IdentityDropNotice) | Class | stable | Reported to the `OnError` sink under `phase: "identity-drop"` when the `Identity` filter drops a message addressed to a different instance. |
| [`Interpret`](#Interpret) | Type | stable | The Cmd handler table an engine is handed: one async handler per Cmd type. |
| [`InterpretArg`](#InterpretArg) | Type | stable | The `interpret` option of an engine's `run`: optional for a machine that emits no Cmd, required — one handler per Cmd variant — for one that does. |
| [`InterpretCell`](#InterpretCell) | Type | stable | One cell of Interpret: the outcome-returning form for a `Cmd.define`d Cmd, the form returning a Msg, a list of Msgs or nothing for a hand-written one. |
| [`InterpretDetached`](#InterpretDetached) | Type | stable | A Cmd handler that reports back through a `dispatch` limited to the Msgs it is allowed to send. |
| [`isApplied`](#isApplied) | Function | stable | Has this key's effect already been applied (folded into the set)? |
| [`isFencedStore`](#isFencedStore) | Function | stable | Narrow a `Store<S>` to a FencedStore — what `run` uses to decide. |
| [`isLoggedStore`](#isLoggedStore) | Function | stable | Recognize the optional durable log capability. |
| [`isOwed`](#isOwed) | Function | stable | Is this id still owed (unconfirmed) in the ledger? |
| [`liftSlice`](#liftSlice) | Function | stable | Lift a battery verb's result into the host state that carries its slice. |
| [`ListenerTarget`](#ListenerTarget) | Interface | stable | The imperative listener target, expressed as the `add`/`remove` pair the substrate pairs into a reconciled resource. |
| [`LogAppend`](#LogAppend) | Interface | stable | The canonical admission and whether it was newly appended. |
| [`logBirth`](#logBirth) | Function | experimental | The State a log was born with, the provenance its birth recorded and the bytes its frame holds, read from the first frame alone; `null` for a log nothing has written to. |
| [`LogCommit`](#LogCommit) | Interface | stable | The decoded State and deliveries returned by a committed transition. |
| [`LogConfirmation`](#LogConfirmation) | Interface | stable | The result of acknowledging an owed delivery. |
| [`LogDisposition`](#LogDisposition) | Type | stable | The durable result of consuming a message. |
| [`LogFailure`](#LogFailure) | Interface | stable | A reducer refusal retained with its source receipt. |
| [`LoggedCmd`](#LoggedCmd) | Interface | experimental | What a durable log keeps of a Cmd while it is owed, and how a run gets the whole Cmd back (ADR 0050). |
| [`LoggedStore`](#LoggedStore) | Interface | stable | An optional store capability for engine-owned durable execution. |
| [`LoggedTimer`](#LoggedTimer) | Interface | stable | A committed timer decision. |
| [`logLedger`](#logLedger) | Function | stable | Restore the single delivery ledger, including its consumed high-water mark. |
| [`LogMessage`](#LogMessage) | Interface | stable | A canonical admitted message, saved before reduction. |
| [`logOwed`](#logOwed) | Function | experimental | The deliveries the store's log still owes: what a wake hands back to their handlers, and what `logLedger(await store.readLog()).surviving()` gives, read from the newest checkpoint and the frames after it instead of from the whole log. |
| [`LogRead`](#LogRead) | Interface | stable | A coherent validated log and its derived checkpoint. |
| [`LogRecord`](#LogRecord) | Type | stable | The atomic records retained by a durable log. |
| [`logRetainFrom`](#logRetainFrom) | Function | experimental | The first frame a restart of the store's log reads, or falls back to reading: the lowest frame the two newest checkpoints read from (a checkpoint's own frame, or the frame of the oldest commit it still answers a repeated step from); 1 for a log with no checkpoint. |
| [`logState`](#logState) | Function | stable | The State a stored run stands for now, read in one call without waking it. |
| [`LogStep`](#LogStep) | Type | stable | An atomic birth or source transition request. |
| [`logStepCount`](#logStepCount) | Function | experimental | How many steps the store's log has applied, read from its newest checkpoint on. |
| [`logSteps`](#logSteps) | Function | experimental | The steps `logUpdates` would give from `fromSeq` to `toSeq`, one at a time, read from the store's journal without reading the log. |
| [`logUpdates`](#logUpdates) | Function | stable | Every applied message in commit order, with the State after it and the Cmds that step started. |
| [`Machine`](#Machine) | Type | stable | A machine as plain data: `init`, `update`, and optionally `subs`, `cmds` and `identity`. |
| [`MachineShape`](#MachineShape) | Type | stable | What `describeMachine` returns: the Msg types a machine handles and, for a transitions machine, its states and the Msg types each one accepts. |
| [`MachineTypes`](#MachineTypes) | Type | stable | The `types` option: the slots of a machine's shape that no value in the object can imply, declared once as phantom values (`{} as Model`). |
| [`MalformedResult`](#MalformedResult) | Type | stable | The kernel-minted failure: a handler returned an `Ok` value the Cmd's `ok` schema rejects. |
| [`ManagedResourceBattery`](#ManagedResourceBattery) | Interface | stable | What the battery returns: a `.depKeyed(when)` entry for the machine's `subs`, the `.subscribe` runner for the `subscribe` table handed to `run`, and a `.get(key)` accessor so Cmd handlers can reach the live Handle while the resource is held. |
| [`ManagedResourceSub`](#ManagedResourceSub) | Type | stable | The running Sub of a managed resource named `N`: its `deps` is the lifetime key. |
| [`matchesIdentity`](#matchesIdentity) | Function | stable | Return `true` when the engine would let `msg` through the identity filter, or `false` when it would drop it. |
| [`Migrated`](#Migrated) | Type | stable | What `Store.migrate` answers: the parsed `S`, `null` when nothing was saved, or a Refusal for saved bytes it cannot read. |
| [`msgKeysOf`](#msgKeysOf) | Function | stable | List every Msg type a machine has an update cell for, across all of its states. |
| [`NoCellError`](#NoCellError) | Class | stable | Thrown when a Msg is dispatched to a state that has no update cell for it. |
| [`NoCtx`](#NoCtx) | Type | stable | The `Ctx` of a machine whose handlers read nothing from context. |
| [`noop`](#noop) | Function | stable | An update cell that ignores its Msg: it returns the state unchanged, with no Cmds. |
| [`OkOf`](#OkOf) | Type | stable | The `Ok` a def's handler must produce. |
| [`OkOfCmd`](#OkOfCmd) | Type | stable | The value a Cmd settles with; `unknown` for a hand-written Cmd. |
| [`OnError`](#OnError) | Type | stable | Sink for runtime failures that have no caller to reject at. |
| [`Outcome`](#Outcome) | Type | stable | The result a `Cmd.define`d handler returns: its value, or a declared failure. |
| [`Outcome`](#Outcome) | Variable | stable | Build an Outcome outside a handler's helpers — in a test that calls a handler directly, or in an adapter converting another result type. |
| [`OutcomeContractError`](#OutcomeContractError) | Class | stable | A `Cmd.define`d handler returned something the engine cannot settle: any Msg (the engine mints the Cmd's `<name>_ok` / `<name>_err`, never the handler — ADR 0021), or any other value that is neither an Outcome, the owed marker, nor nothing. |
| [`OutcomeHelpers`](#OutcomeHelpers) | Interface | stable | The two builders the Promise engine hands a `Cmd.define`d handler on its ctx: `ok(value)` and `err({ _tag })`, with `err` typed to the def's declared tags. |
| [`owed`](#owed) | Function | stable | End this logged invocation without a Msg or automatic delivery confirmation. |
| [`Owed`](#Owed) | Type | stable | A logged Cmd handed to an external owner without completing its delivery. |
| [`OwedEffect`](#OwedEffect) | Interface | stable | A single surviving entry to re-emit: its id and the effect it owes. |
| [`pendingEffectsLedger`](#pendingEffectsLedger) | Function | stable | Build a live recorder. |
| [`PendingEffectsLedger`](#PendingEffectsLedger) | Type | stable | The pending-effects ledger: owed-but-unconfirmed effects keyed by their monotonic delivery id. |
| [`PendingEffectsRecorder`](#PendingEffectsRecorder) | Interface | stable | A live, monotonic-id-issuing ledger recorder. |
| [`PersistedLogRecord`](#PersistedLogRecord) | Interface | stable | A protocol record with its namespace-local sequence. |
| [`Port`](#Port) | Interface | stable | A named, typed channel for values leaving the runtime. |
| [`PortEmitter`](#PortEmitter) | Interface | stable | Augmentation injected onto `ctx` inside Cmd handlers. |
| [`PortNameCollisionError`](#PortNameCollisionError) | Class | stable | Thrown by `definePort` when a name has already been registered in the current process. |
| [`PromiseHandlers`](#PromiseHandlers) | Interface | stable | The Promise engine's handler tables: what `RunHandlers` says. |
| [`QuiescenceTimeoutError`](#QuiescenceTimeoutError) | Class | stable | Raised by `idle()` when the quiescence wait hits its iteration cap without the dispatch tail stabilizing — `idle()` REJECTS rather than silently resolving, so a livelocking machine surfaces instead of masquerading as quiescent. |
| [`readInOrder`](#readInOrder) | Function | stable | Run a composed read through `order` and return the first answer any step gives, or `absent` when every one defers. |
| [`ReadStep`](#ReadStep) | Interface | stable | One step of a composed read: the slice it consults, under the name that slice goes by. |
| [`ReconnectingWebSocketFactoryOpts`](#ReconnectingWebSocketFactoryOpts) | Interface | stable | Options for `fromReconnectingWebSocket`: the event-to-Msg mappers, the backoff settings, and an injectable `connect` and `schedule` for tests. |
| [`Reducer`](#Reducer) | Type | stable | The flat form of `update`: a record with one handler per Msg type, each returning `[nextState, cmds]`. |
| [`Refusal`](#Refusal) | Class | stable | `migrate`'s answer for saved bytes it cannot read. |
| [`refuse`](#refuse) | Function | stable | Refuse saved bytes from `Store.migrate`. |
| [`replay`](#replay) | Function | stable | Run a machine's `init` and then its `update` over a list of Msgs, with no engine, store or effects. |
| [`RunHandle`](#RunHandle) | Interface | stable | A running machine's handle: queue a Msg, listen, wait for boot, stop. |
| [`RunHandlers`](#RunHandlers) | Type | stable | The handlers an engine is handed beside a machine: the InterpretArg Cmd handlers and the SubscribeArg sub runners. |
| [`RunOptions`](#RunOptions) | Type | stable | The options every engine's `run` accepts: the `ctx`, the handlers the machine runs under, an optional `store` with the `onError` a fenced one needs, and the `events` projector that feeds `on`. |
| [`Runtime`](#Runtime) | Interface | stable | The Promise engine's booted handle — what BootingRuntime's `ready` resolves to once boot completes. |
| [`RuntimeDiscardedError`](#RuntimeDiscardedError) | Class | stable | Reported to the `OnError` sink under `phase: "discard"` when `stop()` is called while `interpret` handlers are still awaiting. |
| [`RuntimeDiscardNotice`](#RuntimeDiscardNotice) | Class | stable | Base of the LOSSY-BUT-LEGAL teardown facts: work the host discarded by letting go of a runtime that still had something outstanding. |
| [`RuntimeErrorContext`](#RuntimeErrorContext) | Interface | stable | Context handed to an `OnError` sink alongside the error itself. |
| [`RuntimeErrorPhase`](#RuntimeErrorPhase) | Type | stable | Which otherwise-unattributable runtime path produced an error. |
| [`RuntimeRef`](#RuntimeRef) | Interface | stable | The dispatch-only view of a runtime. |
| [`Schema`](#Schema) | Interface | stable | The minimal validator shape `schemaMigrate` accepts: an object with `safeParse`. |
| [`schemaMigrate`](#schemaMigrate) | Function | stable | Build a `Store.migrate` from a schema (job 1) and an optional thin `upcast` (job 2). |
| [`ServerSentEvent`](#ServerSentEvent) | Interface | stable | One named server-sent event as a host receives it: the event's `type` (the SSE `event:` field), its `data` (the `data:` lines joined), and the `lastEventId` the browser holds after this event (the `id:` field, or the last one seen). |
| [`Settled`](#Settled) | Type | stable | The settled-Msg union a def (or a union of defs) mints: `<name>_ok` carrying `value`, `<name>_err` carrying `error`. |
| [`SettledErr`](#SettledErr) | Type | stable | The Msg the engine mints when a `Cmd.define`d Cmd's handler fails: `<name>_err`, carrying the Cmd and the tagged error. |
| [`SettledOk`](#SettledOk) | Type | stable | The Msg the engine mints when a `Cmd.define`d Cmd's handler succeeds: `<name>_ok`, carrying the Cmd and its value. |
| [`Store`](#Store) | Interface | stable | Where an engine loads and saves a machine's state. |
| [`StoreAndOnError`](#StoreAndOnError) | Type | stable | The `store` and `onError` options of a run: a fenced store needs an `onError`, and the mistake does not compile (ADR 0031). |
| [`StoreConflictError`](#StoreConflictError) | Class | stable | Thrown when a fenced save finds a version other than the one it expected — another live writer has this run. |
| [`StoredLogUpdate`](#StoredLogUpdate) | Type | experimental | A step with what the journal holds for it. |
| [`StoreRefusedError`](#StoreRefusedError) | Class | stable | `ready` rejects with this when the saved state could not be restored: `migrate` returned refuse, or `load` / `migrate` threw (that throw is the `cause`). |
| [`structuralHash`](#structuralHash) | Function | stable | Turn a plain-data value into a stable string that does not depend on object key order. |
| [`Sub`](#Sub) | Type | stable | A running subscription as its runner sees it: its `_tag`, the `deps` value the machine's `subs` entry returned, and an `id` derived from both. |
| [`SubFailedError`](#SubFailedError) | Class | stable | What `done()` rejects with once a Sub's failure the Sub did not map to a Msg has stopped the run, which can then never reach a terminal State. |
| [`subId`](#subId) | Function | stable | Construct a `SubId` from a string. |
| [`SubId`](#SubId) | Type | stable | The branded string that identifies a running Sub. |
| [`subIdOf`](#subIdOf) | Function | stable | The one `id` of a Sub: a structural hash of its `_tag` and its `deps` value. |
| [`Subscribe`](#Subscribe) | Type | stable | The Sub runner table an engine is handed: one runner per Sub type. |
| [`SubscribeArg`](#SubscribeArg) | Type | stable | The `subscribe` option of an engine's `run`: one runner per Sub type the machine declares, except the built-ins (`timer`) the engine already ships. |
| [`SubscribeHandler`](#SubscribeHandler) | Type | stable | A Sub runner: given the Sub, the `ctx` and a `dispatch`, it opens the resource and returns a `Dispose`. |
| [`Supervision`](#Supervision) | Type | stable | Declared supervision policy for a reducer (`update`) throw, at `run(machine, { supervision })`, as a bare string or the object form. |
| [`SupervisionStrategy`](#SupervisionStrategy) | Type | stable | The two declared reducer-throw supervision strategies. |
| [`survivingEffects`](#survivingEffects) | Function | stable | RE-EMIT ON ACTIVATION. |
| [`SyncReturn`](#SyncReturn) | Type | stable | What an update cell returns: the `[nextState, cmds]` tuple, typed so that a Promise cannot stand in for it. |
| [`Tagged`](#Tagged) | Type | stable | The shape every settled failure has (ADR 0011): a plain `_tag` record. |
| [`TaggedError`](#TaggedError) | Type | stable | One declared failure per tag. |
| [`TelemetryEvent`](#TelemetryEvent) | Interface | stable | What the `telemetry` sink passed to `run` receives, once per APPLIED transition. |
| [`TelemetrySink`](#TelemetrySink) | Type | stable | The `telemetry` option of `run`: a fire-and-forget sink. |
| [`TimerDeps`](#TimerDeps) | Type | stable | The `deps` a `timer` Sub declares: fire `msg` once, `ms` after it starts. |
| [`TimerSub`](#TimerSub) | Type | stable | The built-in `timer` Sub, as its runner sees it. |
| [`Transitions`](#Transitions) | Type | stable | The state × message table form of `update`. |
| [`Transport`](#Transport) | Interface | stable | Duplex transport. |
| [`TransportBattery`](#TransportBattery) | Interface | stable | What the battery returns: a `.depKeyed(when)` entry for the machine's `subs`, the `.subscribe` runner for the `subscribe` table handed to `run`, and a `send(key, outbound)` helper the consumer's Cmd handler calls. |
| [`TransportFactory`](#TransportFactory) | Type | stable | Factory the consumer wires to a platform-specific transport. |
| [`TransportSub`](#TransportSub) | Type | stable | The running Sub of a seam named `N`: its `deps` is the seam key. |
| [`tryApplyCell`](#tryApplyCell) | Function | stable | `applyCell`, with "no handler for this Msg" moved into the return type instead of a throw. |
| [`tryFoldMsgs`](#tryFoldMsgs) | Function | stable | `foldMsgs`, with the "no handler for this Msg" case in the return type, INCLUDING which message failed. |
| [`tryInterpret`](#tryInterpret) | Function | stable | Wrap a function that may throw into a Cmd handler that never rejects: success maps to one Msg through `onOk`, failure to another through `onErr`. |
| [`UndeclaredFailureError`](#UndeclaredFailureError) | Class | stable | A `Cmd.define`d handler failed outside its declared channel: its `Err` carried no `_tag`, or a tag the def does not declare. |
| [`UnfencedStore`](#UnfencedStore) | Type | stable | A `Store<S>` whose type says it is not fenced. |
| [`UpdateForm`](#UpdateForm) | Type | stable | Which of the two shapes a machine's `update` takes: a flat `reducer` keyed by Msg type, or a `transitions` table keyed by state type and then Msg type. |
| [`WebSocketFactoryOpts`](#WebSocketFactoryOpts) | Interface | stable | Options for `fromWebSocket`: map each message, open, error and close event to a Msg, or to `null` to drop it. |
| [`WebSocketSubData`](#WebSocketSubData) | Type | stable | The `deps` a WebSocket Sub carries: the `wsUrl` to connect to. |
| [`Wired`](#Wired) | Type | stable | A machine beside the handlers it runs under — what a wrapper, a battery's `toMachine` or an agent host hands around, and what an engine takes apart: `run(wired.machine, { ...wired, ctx })`. |
| [`wrapDetached`](#wrapDetached) | Function | stable | Adapt an `InterpretDetached` handler into an ordinary `interpret` cell. |

## Declarations

<a id="absurd"></a>

### `absurd`

```ts
function absurd(x: never): never
```

<a id="acceptedTypes"></a>

### `acceptedTypes`

```ts
function acceptedTypes<S>(
  machine: { __form?: UpdateForm; update: object },
  state: S,
): readonly string[]
```

<a id="acceptsOf"></a>

### `acceptsOf`

```ts
function acceptsOf(
  machine: { __form?: UpdateForm; update: object },
  stateType: string,
): readonly string[]
```

<a id="AnyCmdDef"></a>

### `AnyCmdDef`

```ts
type AnyCmdDef = {
  readonly cmdType: string;
  readonly errTags: ReadonlyArray<string>;
  readonly errType: string;
  readonly loggedCmd?: {
    keep(cmd: unknown): unknown;
    restore(kept: unknown, state: unknown): unknown;
  };
  readonly okType: string;
  readonly schema: { readonly ok: StandardSchemaV1 };
  settledCmd?(cmd: unknown): unknown;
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

<a id="applyCell"></a>

### `applyCell`

```ts
function applyCell<
  S,
  M extends { _tag: string },
  C extends Cmd<string, unknown, unknown>,
>(
  machine: CellTable<S, M>,
  state: S,
  msg: M,
): readonly [S, readonly C[]]
```

<a id="applyCellChecked"></a>

### `applyCellChecked`

```ts
function applyCellChecked<
  S,
  M extends { _tag: string },
  C extends Cmd<string, unknown, unknown>,
>(
  machine: CellTable<S, M>,
  state: S,
  msg: M,
): readonly [S, readonly C[]]
```

<a id="applyEffectEvent"></a>

### `applyEffectEvent`

```ts
function applyEffectEvent<E>(
  ledger: PendingEffectsLedger<E>,
  event: EffectLedgerEvent<E>,
): PendingEffectsLedger<E>
```

<a id="asReducer"></a>

### `asReducer`

```ts
function asReducer<S, M extends { _tag: string }, C extends Cmd>(
  reducer: Reducer<S, M, C>,
): Branded<Reducer<S, M, C>>
```

<a id="AsyncSchemaError"></a>

### `AsyncSchemaError`

```ts
class AsyncSchemaError extends Error {
  constructor(where: string);
  readonly _tag: "AsyncSchemaError";
  readonly name: "AsyncSchemaError";
  /** What the schema was checking, e.g. `the "fetch" Cmd's ok schema`. */
  readonly where: string;
}
```

<a id="BootedRunHandle"></a>

### `BootedRunHandle`

```ts
interface BootedRunHandle<S, M extends { _tag: string }, E extends { _tag: string } = never> extends RunHandle<S, M, E> {
  /** Resolves to the booted handle once boot completes. */
  readonly ready: Promise<BootedRunHandle<S, M, E>>;
  /** The current State. Total. */
  getState(): S;
}
```

<a id="BootingRuntime"></a>

### `BootingRuntime`

```ts
interface BootingRuntime<S, M extends { _tag: string }, E extends { _tag: string } = never> extends RuntimeRef<M>, RunHandle<S, M, E> {
  /**
   * Resolves to the booted `Runtime<S, M>` after boot completes (or rejects with
   * the boot error). This is the ONLY way to obtain a `Runtime` — and a
   * `Runtime` is the only handle whose `getState()` is total. Awaiting `ready` is
   * the single gate between "boot in flight" and "State exists":
   *
   * ```ts
   * const runtime = await run(machine, opts).ready;
   * runtime.getState(); // total — never throws-before-boot
   * ```
   *
   * Idempotent — the same settled promise, resolving to the same `Runtime`, comes
   * back on every read. Expresses canon §2.3 (boot is a named, awaitable moment).
   */
  ready: Promise<Runtime<S, M, E>>;
  /**
   * Put a Msg in the runtime's inbox and resolve once processed. Runs to
   * QUIESCENCE by default: settles only after the dispatched Msg AND every
   * transitive interpret follow-up has drained. Pass `{ settle: "once" }` (or
   * call `dispatchOnce`) for the single-step case.
   *
   * Rejection ordering: the ONE dispatched transition's own failure surfaces
   * first, here. If it succeeds but the follow-up chain never stabilizes, the
   * quiescent drain rejects with `QuiescenceTimeoutError`. Follow-up Msg
   * rejections themselves route to the `onError` sink, never here.
   */
  dispatch(msg: M, opts?: DispatchOptions): Promise<void>;
  /**
   * Dispatch `msg` and resolve after exactly ONE transition's effects settle,
   * WITHOUT draining the follow-up chain — equivalent to
   * `dispatch(msg, { settle: "once" })`. Prefer plain `dispatch` unless you will
   * `await runtime.idle()` yourself; the un-awaited follow-up chain is the
   * footgun the quiescent default removed.
   */
  dispatchOnce(msg: M, opts?: DispatchOptions): Promise<void>;
  /**
   * Emit a value on a Port from OUTSIDE an interpret handler — same synchronous
   * fanout as `ctx.emit`. The canonical use is `observe`-driven emission (one
   * runtime publishing a state-derived signal another subscribes to via
   * `subscribePort`) without spawning a "tell the outside world" Cmd per
   * transition.
   */
  emitPort<T>(port: Port<T>, value: T): void;
  /**
   * Register a `(msg, state, cmds)` trace hook, fired for every applied
   * transition with the fold's committed State and the Cmds it started. A `dispatch` issued from the observer is
   * SCHEDULED onto the serial tail behind the fold that fired it, never folded
   * re-entrantly and never discarded, so it needs no `setTimeout(fn, 0)`
   * deferral; two listeners issuing in order fold in that order.
   */
  observe(observer: (msg: M, state: S, cmds?: readonly Cmd[]) => void): () => void;
  /**
   * Subscribe to a SEMANTIC event of `_tag`. The handler receives exactly the
   * `E` member whose `_tag` matches `K`, so a consumer never touches another
   * event's shape and never references the machine's PRIVATE Msg names. Multiple
   * handlers per type; fanout is synchronous and throw-isolated. Fires only when
   * the machine's `events` projector (wired on `run`) emits that type.
   */
  on<K extends string>(
    type: K,
    handler: (event: Extract<E, { _tag: K }>) => void,
  ): () => void;
  /**
   * Subscribe to the INITIAL State — the boot transition. Fires exactly once:
   * immediately if boot already completed (so a late subscriber never misses
   * it), otherwise on the boot fanout. Returns a cleanup (a no-op once fired).
   */
  onBoot(handler: (state: S) => void): () => void;
  /** Stop the run; resolves once the engine has torn it down. */
  stop(): Promise<void>;
  /**
   * Register a zero-arg change notifier, fired once for every applied
   * transition, after its save and before its first Cmd's handler starts, so a
   * view shows the State while that State's Cmds run. `getState()` inside the
   * listener reads the new State, not the State before. A failed save fires
   * nothing. The listener does not mean the Cmds are done: `observe`, `on` and
   * `done()` hear after them. A `dispatch` issued from the listener is SCHEDULED
   * onto the serial tail behind the fold that fired it, never folded re-entrantly
   * and never discarded, so it needs no `setTimeout(fn, 0)` deferral; it folds
   * ahead of what that fold's Cmds return, and two listeners issuing in order
   * fold in that order.
   */
  subscribe(listener: () => void): () => void;
  /**
   * Subscribe to a typed Port. Multiple listeners per port; fanout is synchronous
   * and isolated. Ports are for "data leaving the runtime selectively" (see
   * `definePort`) — distinct from `observe` (every transition) and State.
   */
  subscribePort<T>(port: Port<T>, listener: (value: T) => void): () => void;
}
```

<a id="Branded"></a>

### `Branded`

```ts
type Branded<T> = T & { readonly "[ReducerBrand]": true }
```

<a id="BuiltinSub"></a>

### `BuiltinSub`

```ts
type BuiltinSub<M> = TimerSub<M>
```

<a id="BuiltinSubType"></a>

### `BuiltinSubType`

```ts
type BuiltinSubType = "timer"
```

<a id="CancelTimer"></a>

### `CancelTimer`

```ts
type CancelTimer = () => void
```

<a id="CellTable"></a>

### `CellTable`

```ts
type CellTable<S, M> = {
  readonly __form?: UpdateForm;
  readonly identity?: Identity<S, M>;
  readonly update: object;
}
```

<a id="Cmd"></a>

### `Cmd`

```ts
type Cmd<T extends string = string, Ok = unknown, E = unknown> = {
  /** Phantom — the `_tag` union this Cmd can settle with. Never assigned. */
  readonly __e?: E;
  /** Phantom — the value this Cmd settles with. Never assigned. */
  readonly __ok?: Ok;
  readonly _tag: T;
}

const Cmd: {
  /**
   * Flat concat of cmd arrays. Use when a cell composes effects from
   * multiple conditional sources:
   *
   *   return [next, Cmd.batch(
   *     Cmd.whenDefined(state.queueItemId, (id) => ({ _tag: "complete", id })),
   *     Cmd.when(state.windowId !== undefined, { _tag: "close_window", windowId }),
   *     [{ _tag: "detach_debugger", tabId: state.tabId }],
   *   )];
   *
   * `<const C>` keeps inline cmd literals' discriminants narrow (same
   * rationale as `when` / `whenDefined` above).
   */
  readonly batch: <const C extends Cmd<string, unknown, unknown>>(
    ...arrs: readonly (readonly C[])[],
  ) => readonly C[];
  /**
   * Declare a typed Cmd constructor (ADR 0014, 0021). Returns the builder —
   * `fetch({ url })` yields `{ _tag: "fetch", url }` — carrying the minted Msg
   * builders `fetch.ok(cmd, value)` / `fetch.err(cmd, error)` (for replay
   * logs and tests) and the declaration the runtime edge parses against.
   * `Settled<typeof fetch>` is the two-arm Msg union it settles with;
   * `defineMachine({ cmds: [fetch] })` folds that union into the machine's `M`.
   *
   *   const fetch = Cmd.define("fetch", {
   *     input: z.object({ url: z.string() }),
   *     ok: z.object({ status: z.number(), body: z.string() }),
   *     err: ["not_found", "timeout"],
   *   });
   *
   * `input` and `ok` take any Standard Schema whose `validate` is synchronous:
   * zod directly, Effect Schema through `Schema.toStandardSchemaV1(...)`. `err`
   * is the `_tag` list the handler may fail with; the runtime adds
   * `malformed_result` for an `Ok` value the `ok` schema rejects.
   *
   * The handler returns an outcome and the engine mints the Msg:
   *
   *   fetch: async (cmd, { ok, err }) =>
   *     res.status === 404 ? err({ _tag: "not_found" }) : ok(await res.json()),
   *
   * A throw or an undeclared tag goes to the error sink, never to `fetch_err`.
   * The handler reads its services off the plain `ctx` handed to `run` (ADR
   * 0020).
   *
   * A Cmd must not wait; see `DepKeyedSub` for anything that watches.
   */
  readonly define: <
    const Name extends string,
    Input extends CmdInput,
    Ok,
    const Tags extends readonly string[],
  >(
    name: Name,
    spec: {
      readonly err: Tags;
      readonly input: StandardSchemaV1<unknown, Input>;
      readonly loggedCmd?: LoggedCmd<CmdValue<Name, Input, Ok, TaggedError<Tags[number]>>>;
      readonly ok: StandardSchemaV1<unknown, Ok>;
      readonly settledCmd?: (
        cmd: CmdValue<Name, Input, Ok, TaggedError<Tags[number]>>,
      ) => CmdValue<Name, Input, Ok, TaggedError<Tags[number]>>;
    },
  ) => CmdDef<Name, Input, Ok, TaggedError<Tags[number]>>;
  /**
   * The empty Cmd array. Typed `readonly never[]` so it's assignable to any
   * `readonly C[]` for any `C extends Cmd`. Use in `init` returns and
   * Transitions cells that emit zero effects:
   *
   *   init: (loaded) => [loaded ?? initial, Cmd.none],
   *   tick: (state) => [state, Cmd.none],
   *
   * Elm's `Cmd.none` analogue. Cultural signal alongside the runtime help:
   * `[state, Cmd.none]` reads as intent ("this transition emits nothing"),
   * `[state, []]` reads as "empty array of what".
   *
   * Frozen at runtime so a downstream consumer can't `.push()` into the
   * shared reference.
   */
  readonly none: readonly never[];
  /**
   * Emit `cmd` wrapped in a single-element array iff `cond` is true.
   * Otherwise return the empty array. Spreads cleanly into the cmds array
   * returned by a Transitions cell.
   *
   * `const C` (TypeScript 5.0+) keeps the inferred `_tag:` discriminator
   * literal narrow when called with an object literal — so `Cmd.when(b,
   * { _tag: "x", ... })` infers as `{ _tag: "x", ... }`, not `{ _tag:
   * string, ... }`, and stays assignable to a discriminated-union arm
   * without `as const` at the call site.
   */
  readonly when: <const C extends Cmd<string, unknown, unknown>>(
    cond: boolean,
    cmd: C,
  ) => readonly C[];
  /**
   * If `value` is defined, call `build(value)` and emit the resulting cmd
   * wrapped in a single-element array. If `value` is `undefined`, return
   * the empty array. `value` is narrowed to `T` inside `build`.
   *
   * `const C` on the return type keeps the callback's object-literal
   * `_tag:` field narrow (see `when` above for the full rationale).
   */
  readonly whenDefined: <T, const C extends Cmd<string, unknown, unknown>>(
    value: T | undefined,
    build: (value: T) => C,
  ) => readonly C[];
}
```

<a id="CmdDef"></a>

### `CmdDef`

```ts
interface CmdDef<Name extends string, Input extends CmdInput, Ok, E extends Tagged> {
  (input: Input): CmdValue<Name, Input, Ok, E>;
  /** The `_tag` discriminant of every Cmd this builds. */
  readonly cmdType: Name;
  readonly err: (
    cmd: CmdValue<Name, Input, Ok, E>,
    error: E,
    at?: number,
  ) => SettledErr<Name, CmdValue<Name, Input, Ok, E>, E>;
  /** The declared `_tag` list, verbatim. */
  readonly errTags: readonly E["_tag"][];
  readonly errType: `${Name}_err`;
  /** What a durable log keeps of the Cmd while it is owed. See LoggedCmd. */
  readonly loggedCmd?: LoggedCmd<CmdValue<Name, Input, Ok, E>>;
  readonly ok: (
    cmd: CmdValue<Name, Input, Ok, E>,
    value: Ok,
    at?: number,
  ) => SettledOk<Name, CmdValue<Name, Input, Ok, E>, Ok>;
  readonly okType: `${Name}_ok`;
  readonly schema: {
    readonly input: StandardSchemaV1<unknown, Input>;
    readonly ok: StandardSchemaV1<unknown, Ok>;
  };
  /** The Cmd the settled Msgs carry in place of the one issued. See Cmd.define. */
  readonly settledCmd?: (cmd: CmdValue<Name, Input, Ok, E>) => CmdValue<Name, Input, Ok, E>;
}
```

<a id="CmdInput"></a>

### `CmdInput`

```ts
type CmdInput = { readonly _tag?: never } & Record<string, unknown>
```

<a id="CmdNameCollisionError"></a>

### `CmdNameCollisionError`

```ts
class CmdNameCollisionError extends Error {
  constructor(cmdType: string);
  readonly _tag: "CmdNameCollisionError";
  readonly cmdType: string;
  readonly name: "CmdNameCollisionError";
}
```

<a id="CmdOf"></a>

### `CmdOf`

```ts
type CmdOf<D extends AnyCmdDef> = D extends ((input: never) => infer C extends Cmd) ? C : never
```

<a id="CmdValue"></a>

### `CmdValue`

```ts
type CmdValue<Name extends string, Input extends CmdInput, Ok, E extends Tagged> = Cmd<Name, Ok, E | MalformedResult> & Readonly<Input>
```

<a id="CtxArg"></a>

### `CtxArg`

```ts
type CtxArg<Ctx> = [Record<never, never>] extends [Ctx] ? { ctx?: Ctx } : { ctx: Ctx }
```

<a id="DeclaredErrorsOf"></a>

### `DeclaredErrorsOf`

```ts
type DeclaredErrorsOf<C> = Exclude<ErrorsOf<C>, MalformedResult>
```

<a id="defineListener"></a>

### `defineListener`

```ts
function defineListener<
  Args extends readonly unknown[],
  S extends Sub = Sub,
  Ctx = unknown,
>(
  target: ListenerTarget<Args, S, Ctx>,
): <M>(msgFn: (sub: S, ...args: Args) => M | null) => SubscribeHandler<S, M, Ctx>
```

<a id="defineMachine"></a>

### `defineMachine`

```ts
function defineMachine<
  S,
  M extends { _tag: string },
  D extends AnyCmdDef,
  U extends Sub = Sub<never>,
  Ctx = unknown,
>(
  m: NoInfer<Omit<Machine<S, M | Settled<D>, CmdOf<D>, U, Ctx>, "cmds">> & {
    readonly cmds: readonly D[];
    readonly types: MachineTypes<S, M, Cmd<never>, U, Ctx>;
  },
): Machine<S, M | Settled<D>, CmdOf<D>, U, Ctx>
function defineMachine<
  S,
  M extends { _tag: string },
  C extends Cmd = Cmd<never>,
  U extends Sub = Sub<never>,
  Ctx = unknown,
>(
  m: NoInfer<Machine<S, M, C, U, Ctx>> & {
    readonly types: MachineTypes<S, M, C, U, Ctx>;
  },
): Machine<S, M, C, U, Ctx>
function defineMachine<
  S,
  M extends { _tag: string },
  D extends AnyCmdDef,
  U extends Sub,
  Ctx,
>(
  m: Omit<Machine<S, M | Settled<D>, CmdOf<D>, U, Ctx>, "cmds" | "update"> & {
    readonly cmds: readonly D[];
    update: [S] extends [{ _tag: string }] ? Transitions<S, M | Settled<D>, CmdOf<D>> : never;
  },
): Machine<S, M | Settled<D>, CmdOf<D>, U, Ctx>
function defineMachine<
  S,
  M extends { _tag: string },
  D extends AnyCmdDef,
  U extends Sub,
  Ctx,
>(
  m: Omit<Machine<S, M | Settled<D>, CmdOf<D>, U, Ctx>, "cmds" | "update"> & {
    readonly cmds: readonly D[];
    update: Reducer<S, M | Settled<D>, CmdOf<D>>;
  },
): Machine<S, M | Settled<D>, CmdOf<D>, U, Ctx>
function defineMachine<
  S,
  M extends { _tag: string },
  C extends Cmd,
  U extends Sub,
  Ctx,
>(
  m: Omit<Machine<S, M, C, U, Ctx>, "update"> & {
    update: [S] extends [{ _tag: string }] ? Transitions<S, M, C> : never;
  },
): Machine<S, M, C, U, Ctx>
function defineMachine<
  S,
  M extends { _tag: string },
  C extends Cmd,
  U extends Sub,
  Ctx,
>(
  m: Omit<Machine<S, M, C, U, Ctx>, "update"> & { update: Reducer<S, M, C> },
): Machine<S, M, C, U, Ctx>
```

<a id="defineManagedResource"></a>

### `defineManagedResource`

```ts
function defineManagedResource<N extends string, TKey, Handle, Ctx>(
  opts: DefineManagedResourceOpts<N, TKey, Handle, Ctx>,
): ManagedResourceBattery<N, TKey, Handle, Ctx>
```

<a id="DefineManagedResourceOpts"></a>

### `DefineManagedResourceOpts`

```ts
interface DefineManagedResourceOpts<N extends string, TKey, Handle, Ctx> {
  /**
   * Build the resource. Runs when the resource's `deps` turns non-null.
   * The returned Handle is the ONLY thing `release` receives — capture
   * everything teardown needs into it. If `acquire` throws, the engine does
   * NOT register the Sub and `release` is never called (no dangling
   * half-built resource).
   */
  readonly acquire: (key: TKey, ctx: Ctx) => Handle;
  /**
   * A short, stable name — and the resource's Sub `_tag`. The machine's
   * `subscribe` table holds this battery's runner under it, so it must be
   * unique among the machine's Sub types.
   */
  readonly name: N;
  /**
   * Tear the resource down. Runs when the key goes null (phase exited) or
   * changes. MANDATORY — the guaranteed teardown is the reason this battery
   * exists.
   *
   * May be sync or async, and an async one is really awaited: the promise is
   * returned to the substrate, which tracks it and drains it inside `stop()`
   * (bounded by `run({ disposeTimeoutMs })`). So `await runtime.stop()` means
   * the release finished — the reading a host evicting an isolate acts on.
   * MID-RUN teardown (a phase exit, a key change) is still fire-and-forget
   * (Rule 2): the reconcile pass is synchronous by construction, so it starts
   * the release and moves on. A rejection is never a Msg — it reaches the
   * runtime's `onError` sink under `phase: "sub-cleanup"`.
   */
  readonly release: (handle: Handle) => void | Promise<void>;
}
```

<a id="definePort"></a>

### `definePort`

```ts
function definePort<T>(name: string): Port<T>
```

<a id="DeletableStore"></a>

### `DeletableStore`

```ts
interface DeletableStore<S> extends Store<S> {
  /** Remove the saved state. Idempotent: deleting nothing resolves. */
  delete(): Promise<void>;
}
```

<a id="DeliveryId"></a>

### `DeliveryId`

```ts
type DeliveryId = number
```

<a id="deliveryIdOf"></a>

### `deliveryIdOf`

```ts
function deliveryIdOf(ctx: unknown): number | undefined
```

<a id="DepKeyedSub"></a>

### `DepKeyedSub`

```ts
type DepKeyedSub<S, U extends Sub = Sub> = U extends Sub<infer T, infer D> ? {
  readonly _tag: T;
  /**
   * The slice of state this Sub depends on. `null` or `undefined` ⇒ off in
   * this state (see `depsInactive`), so `(s) => s.optionalRunId` gates
   * correctly. Pure (invariant 2). Plain JSON-compatible data only
   * (invariant 1): the structural hash THROWS on a `Date`, `Map`, `Set`,
   * `Error` or class instance rather than collapsing them onto one id.
   */
  readonly deps: (state: S) => D | null | undefined;
} : never
```

<a id="describeMachine"></a>

### `describeMachine`

```ts
function describeMachine(
  machine: { __form?: UpdateForm; update: object },
): MachineShape
```

<a id="detectUpdateForm"></a>

### `detectUpdateForm`

```ts
function detectUpdateForm(update: object): UpdateForm
```

<a id="DispatchDiscardedError"></a>

### `DispatchDiscardedError`

```ts
class DispatchDiscardedError extends RuntimeDiscardNotice {
  constructor(msgType: string);
  readonly _tag: "DispatchDiscardedError";
  readonly msgType: string;
  readonly name: "DispatchDiscardedError";
}
```

<a id="DispatchOptions"></a>

### `DispatchOptions`

```ts
interface DispatchOptions {
  /** Answer a logged Cmd with its own builder; cannot be combined with `id`. */
  readonly answerTo?: number;
  readonly id?: string;
  readonly settle?: DispatchSettle;
}
```

<a id="DispatchSettle"></a>

### `DispatchSettle`

```ts
type DispatchSettle = "once" | "quiescent"
```

<a id="Dispose"></a>

### `Dispose`

```ts
type Dispose = () => void | Promise<void>
```

<a id="DisposeTimeoutNotice"></a>

### `DisposeTimeoutNotice`

```ts
class DisposeTimeoutNotice extends RuntimeDiscardNotice {
  constructor(pendingDisposals: number, timeoutMs: number);
  readonly _tag: "DisposeTimeoutNotice";
  readonly name: "DisposeTimeoutNotice";
  readonly pendingDisposals: number;
  readonly timeoutMs: number;
}
```

<a id="DrainTimeoutNotice"></a>

### `DrainTimeoutNotice`

```ts
class DrainTimeoutNotice extends RuntimeDiscardNotice {
  constructor(
    cmdTypes: readonly string[],
    pendingCmds: number,
    timeoutMs: number,
    droppedMsgs?: Readonly<Record<string, number>>,
  );
  readonly _tag: "DrainTimeoutNotice";
  readonly cmdTypes: readonly string[];
  readonly droppedMsgs: Readonly<Record<string, number>>;
  readonly name: "DrainTimeoutNotice";
  readonly pendingCmds: number;
  readonly timeoutMs: number;
}
```

<a id="DriveFailedError"></a>

### `DriveFailedError`

```ts
class DriveFailedError<S> extends Error {
  constructor(state: S);
  readonly _tag: "DriveFailedError";
  readonly name: "DriveFailedError";
  readonly state: S;
}
```

<a id="DriveStalledError"></a>

### `DriveStalledError`

```ts
class DriveStalledError<S> extends Error {
  constructor(state: S);
  readonly _tag: "DriveStalledError";
  readonly name: "DriveStalledError";
  readonly state: S;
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

<a id="EngineRun"></a>

### `EngineRun`

```ts
type EngineRun<
  S,
  M extends { _tag: string },
  C extends Cmd,
  U extends Sub,
  Ctx,
  E extends { _tag: string } = never,
  F extends HandlerFamily = PromiseHandlers,
> = ((
  machine: Machine<S, M, C, U, Ctx>,
  opts: RunOptions<S, M, C, U, Ctx, E, F>,
) => RunHandle<S, M, E>) & { readonly "~demlik/tea/handlers"?: F }
```

<a id="ErrOf"></a>

### `ErrOf`

```ts
type ErrOf<D extends AnyCmdDef> = D extends CmdDef<infer _Name, infer _Input, infer _Ok, infer E> ? E : never
```

<a id="ErrorsOf"></a>

### `ErrorsOf`

```ts
type ErrorsOf<C> = C extends { readonly __e?: infer E } ? E : unknown
```

<a id="EventSourcedOptions"></a>

### `EventSourcedOptions`

```ts
interface EventSourcedOptions<S, M, C> {
  readonly command: Schema<C>;
  readonly key?: string;
  readonly message: Schema<M>;
  /**
   * What this run is, such as which run, which code revision and which inputs
   * started it, as plain JSON. Written once, into the birth record, in the same
   * write as the first State, and read back on that record from `readLog`. A
   * store opened on a log that already has a birth writes nothing.
   */
  readonly provenance?: unknown;
  /**
   * Checkpoint every N applied messages (default 100). Bounds the applied tail held
   * during a run and replayed on wake, and the minimum retained caller-id repeat window.
   */
  readonly snapshotEvery?: number;
  /**
   * Checkpoint when the frames written since the last checkpoint reach N bytes (default
   * 3,000,000), if `snapshotEvery` has not already asked for one. A wake reads the
   * checkpoint and every frame after it, so a run of a few very large messages is bounded
   * by this and not by the count. The step whose message brings those frames to N carries
   * the checkpoint, so the tail is at most N plus one message. `Number.MAX_SAFE_INTEGER`
   * turns it off.
   */
  readonly snapshotEveryBytes?: number;
  readonly state: Schema<S>;
}
```

<a id="EventSourceFactoryOpts"></a>

### `EventSourceFactoryOpts`

```ts
interface EventSourceFactoryOpts<S, M, T extends string = string> {
  /**
   * The named server-sent event types to receive, and the one callback that
   * maps type, `data` and `lastEventId` to a Msg.
   */
  events?: EventSourceNamedEvents<S, M, T>;
  /**
   * The `error` event. It fires both while the browser reconnects and when it
   * gives up; `readyState` tells the two apart without holding the source:
   * `"connecting"` means a retry is under way, `"closed"` means the source is
   * done.
   */
  onError?: (event: MinimalEvent, sub: S, readyState: EventSourceReadyState) => M | null;
  /**
   * An unnamed server-sent event (no `event:` field, or `event: message`).
   * Receives the event's `data` string.
   */
  onMessage?: (data: string, sub: S) => M | null;
  /**
   * The `open` event: the connection's handshake succeeded. Treat it as
   * best-effort, since not every browser fires it again on reconnect.
   */
  onOpen?: (sub: S) => M | null;
}
```

<a id="EventSourceLifecycleType"></a>

### `EventSourceLifecycleType`

```ts
type EventSourceLifecycleType = "error" | "open"
```

<a id="EventSourceNamedEvents"></a>

### `EventSourceNamedEvents`

```ts
interface EventSourceNamedEvents<S, M, T extends string = string> {
  /** Map one named event to a Msg, or to `null` to drop it. */
  readonly onEvent: (
    event: ServerSentEvent<Exclude<T, EventSourceLifecycleType>>,
    sub: S,
  ) => M | null;
  /**
   * The SSE `event:` names to listen for. A type the host does not name here
   * never reaches `onEvent`. Naming `"message"` here as well as passing
   * `onMessage` delivers an unnamed event to both. The lifecycle names
   * `"open"` and `"error"` are refused: in the type when `T` names them, and
   * by `fromEventSource` throwing when they arrive as a plain `string`.
   */
  readonly types: readonly Exclude<T, EventSourceLifecycleType>[];
}
```

<a id="EventSourceReadyState"></a>

### `EventSourceReadyState`

```ts
type EventSourceReadyState = "closed" | "connecting" | "open"
```

<a id="ExhaustiveTransitions"></a>

### `ExhaustiveTransitions`

```ts
type ExhaustiveTransitions<S extends { _tag: string }, M extends { _tag: string }, C extends Cmd> = { [P in S["_tag"]]: { [K in M["_tag"]]: (
  state: Extract<S, { _tag: P }>,
  msg: Extract<M, { _tag: K }>,
) => SyncReturn<S, C> } }
```

<a id="FencedRead"></a>

### `FencedRead`

```ts
interface FencedRead {
  /** Raw bytes at the key, the `Store.load` contract unchanged. */
  readonly raw: unknown;
  /** The version those bytes were written at. A never-written key reads `0`. */
  readonly version: number;
}
```

<a id="FencedStore"></a>

### `FencedStore`

```ts
interface FencedStore<S> extends Store<S> {
  /** Discriminant — the one thing isFencedStore reads. */
  readonly fenced: true;
  /** `load`, plus the version those bytes carry. */
  loadFenced(): Promise<FencedRead>;
  /**
   * Compare-and-swap save. Writes `state` only if the stored version is still
   * `expectedVersion`, and resolves with the NEW version to swap on next time.
   * Throws StoreConflictError when it is not. `msg` is the same
   * optional applied Msg Store.save receives; absent at boot and at the
   * final flush.
   */
  saveFenced(state: S, expectedVersion: number, msg?: unknown): Promise<number>;
}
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

<a id="foldMsgs"></a>

### `foldMsgs`

```ts
function foldMsgs<
  S,
  M extends { _tag: string },
  C extends Cmd<string, unknown, unknown>,
  U extends Sub<string, unknown>,
  Ctx,
>(
  machine: Machine<S, M, C, U, Ctx>,
  base: S,
  msgs: readonly M[],
): S
```

<a id="FoldRefusal"></a>

### `FoldRefusal`

```ts
interface FoldRefusal<M> {
  /** The underlying cell-lookup failure: msg._tag + state name + accepted set. */
  readonly error: NoCellError;
  /** Index into the `msgs` array the fold was given. */
  readonly index: number;
  /** The offending Msg itself — so the caller can print it, not just point. */
  readonly msg: M;
}
```

<a id="foldUpdates"></a>

### `foldUpdates`

```ts
function foldUpdates<
  S,
  M extends { _tag: string },
  C extends Cmd<string, unknown, unknown>,
>(
  machine: CellTable<S, M>,
  initialState: S,
  msgs: readonly M[],
): { cmds: C[]; state: S }
```

<a id="formOf"></a>

### `formOf`

```ts
function formOf(machine: { __form?: UpdateForm; update: object }): UpdateForm
```

<a id="fromBroadcastChannel"></a>

### `fromBroadcastChannel`

```ts
function fromBroadcastChannel<S extends Sub<string, BroadcastSubData>, M>(
  msgFn: (event: MinimalMessageEvent, sub: S) => M | null,
): SubscribeHandler<S, M, unknown>
```

<a id="fromEventSource"></a>

### `fromEventSource`

```ts
function fromEventSource<
  S extends Sub<string, EventSourceSubData>,
  M,
  T extends string = string,
>(
  opts: EventSourceFactoryOpts<S, M, T>,
): SubscribeHandler<S, M, unknown>
```

<a id="fromEventTarget"></a>

### `fromEventTarget`

```ts
function fromEventTarget<S extends Sub, M>(
  getTarget: () => MinimalEventTarget,
  eventName: string,
  msgFn: (event: MinimalEvent, sub: S) => M | null,
): SubscribeHandler<S, M, unknown>
```

<a id="fromInterval"></a>

### `fromInterval`

```ts
function fromInterval<S extends Sub<string, IntervalSubData>, M>(
  msgFn: (sub: S) => M,
): SubscribeHandler<S, M, unknown>
```

<a id="fromPort"></a>

### `fromPort`

```ts
function fromPort<
  S extends Sub,
  M,
  Ctx,
  T,
  RS = unknown,
  RM extends { _tag: string } = { _tag: string },
>(
  selectRuntime: (ctx: Ctx) => Runtime<RS, RM>,
  port: Port<T>,
  msgFn: (value: T, sub: S) => M | null,
): SubscribeHandler<S, M, Ctx>
```

<a id="fromReconnectingWebSocket"></a>

### `fromReconnectingWebSocket`

```ts
function fromReconnectingWebSocket<S extends Sub<string, WebSocketSubData>, M>(
  opts: ReconnectingWebSocketFactoryOpts<S, M>,
): SubscribeHandler<S, M, unknown>
```

<a id="fromTimeout"></a>

### `fromTimeout`

```ts
function fromTimeout<S extends Sub<string, TimeoutSubData>, M>(
  msgFn: (sub: S) => M,
): SubscribeHandler<S, M, unknown>
```

<a id="fromTransport"></a>

### `fromTransport`

```ts
function fromTransport<N extends string, TKey, Inbound, Outbound, M, Ctx>(
  opts: FromTransportOpts<N, TKey, Inbound, Outbound, M, Ctx>,
): TransportBattery<N, TKey, Outbound, M, Ctx>
```

<a id="FromTransportOpts"></a>

### `FromTransportOpts`

```ts
interface FromTransportOpts<N extends string, TKey, Inbound, Outbound, M, Ctx> {
  /**
   * The Msg dispatched when the transport closes (peer gone, network
   * dropped, normal close). ONE Msg arm, not a Sub, not a heartbeat-derived
   * deadline — the transport's own close signal is the truth.
   */
  readonly lostMsg: (key: TKey) => M;
  /**
   * A short, stable name for this seam — and its Sub `_tag`. The machine's
   * `subscribe` table holds the seam's runner under it, so it must be unique
   * among the machine's Sub types.
   */
  readonly name: N;
  /**
   * Map a parsed inbound to a domain Msg. Returning `null` drops the
   * dispatch (e.g. a transport-level pong that doesn't change domain state).
   */
  readonly onInbound: (inbound: Inbound, key: TKey) => M | null;
  /**
   * Build the transport. The battery owns the lifetime; the factory is the
   * platform-specific constructor (`new WebSocket(...)` adapter on a DO,
   * `MessagePort` adapter in a worker, in-memory stub in tests).
   */
  readonly openTransport: (key: TKey, ctx: Ctx) => Transport;
  /**
   * Parse one inbound frame. The battery hands `unknown` through (boundary
   * parse is the consumer's responsibility per invariant 8). Returning
   * `null` drops the frame silently — useful for frames the seam doesn't
   * recognize at this layer (e.g. transport-level keepalive).
   */
  readonly parseInbound: (raw: string, key: TKey) => Inbound | null;
  /**
   * Serialize an outbound. Called by the Cmd handler the battery wires.
   * Pure data → string at the seam boundary.
   */
  readonly serializeOutbound: (outbound: Outbound) => string;
}
```

<a id="fromWebSocket"></a>

### `fromWebSocket`

```ts
function fromWebSocket<S extends Sub<string, WebSocketSubData>, M>(
  opts: WebSocketFactoryOpts<S, M>,
): SubscribeHandler<S, M, unknown>
```

<a id="HandlerFamily"></a>

### `HandlerFamily`

```ts
interface HandlerFamily {
  readonly C: Cmd;
  readonly Ctx: unknown;
  /** The `interpret` and `subscribe` options, for the machine `HandlersFor` names. */
  readonly handlers: unknown;
  readonly M: { _tag: string };
  readonly U: Sub;
}
```

<a id="HandlersFor"></a>

### `HandlersFor`

```ts
type HandlersFor<F extends HandlerFamily, M, C, U, Ctx> = (F & {
  readonly C: C;
  readonly Ctx: Ctx;
  readonly M: M;
  readonly U: U;
})["handlers"]
```

<a id="historyTracker"></a>

### `historyTracker`

```ts
function historyTracker<
  S,
  M extends { _tag: string },
  E extends { _tag: string } = never,
>(
  runtime: BootingRuntime<S, M, E>,
  size: number,
): HistoryTracker<S, M>
```

<a id="HistoryTracker"></a>

### `HistoryTracker`

```ts
interface HistoryTracker<S, M extends { _tag: string }> {
  /**
   * Snapshot of recorded transitions, oldest first. Each entry is
   * `{ msg, state }`: `msg` is `null` for the boot transition (recorded via
   * `onBoot`) and the applied Msg for every other (recorded via `observe`).
   *
   * Returns a shallow copy: the array is fresh on every call (callers may
   * iterate, slice, or replay without affecting the tracker's buffer).
   * Entry values are references to the originals (TEA states/msgs are
   * conventionally immutable; do not mutate them if your S/M is not).
   */
  snapshot(): readonly { readonly msg: M | null; readonly state: S }[];
  /**
   * Detach the underlying observer. After `stop()`:
   *   - No new transitions are recorded.
   *   - `snapshot()` continues to work and returns the buffer's contents
   *     at the moment of stop (useful for post-hoc inspection in tests).
   *   - The tracker holds no references that would prevent GC of the
   *     `runtime` argument other than the entries already buffered.
   *
   * Idempotent — subsequent calls are no-ops.
   */
  stop(): void;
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

<a id="Identity"></a>

### `Identity`

```ts
interface Identity<S, M> {
  /**
   * The identity a message is addressed to, or `undefined` when the message
   * carries no identity (lifecycle / pre-identity messages — never dropped).
   * Pure (invariant 2); plain value when defined.
   */
  readonly ofMsg: (msg: M) => unknown;
  /** The identity THIS instance owns. Pure (invariant 2); plain value. */
  readonly ofState: (state: S) => unknown;
}
```

<a id="IdentityDropNotice"></a>

### `IdentityDropNotice`

```ts
class IdentityDropNotice extends RuntimeDiscardNotice {
  constructor(msgType: string);
  readonly _tag: "IdentityDropNotice";
  readonly msgType: string;
  readonly name: "IdentityDropNotice";
}
```

<a id="Interpret"></a>

### `Interpret`

```ts
type Interpret<M extends { _tag: string }, C extends Cmd, Ctx> = { [K in C["_tag"]]: InterpretCell<M, Extract<C, { _tag: K }>, Ctx> }
```

<a id="InterpretArg"></a>

### `InterpretArg`

```ts
type InterpretArg<M extends { _tag: string }, C extends Cmd, Ctx> = [C] extends [Cmd<never>] ? { interpret?: Interpret<M, C, Ctx> } : { interpret: Interpret<M, C, Ctx> }
```

<a id="InterpretCell"></a>

### `InterpretCell`

```ts
type InterpretCell<M extends { _tag: string }, C extends Cmd, Ctx> = unknown extends ErrorsOf<C> ? (
  cmd: C,
  ctx: HandlerCtx<Ctx>,
  dispatch?: (msg: M, part?: number) => Promise<void> | void,
) => Promise<M | readonly M[] | void> : (
  cmd: C,
  ctx: HandlerCtx<Ctx> & OutcomeHelpers<OkOfCmd<C>, DeclaredErrorsOf<C>>,
  dispatch?: (msg: M, part?: number) => Promise<void> | void,
) => Promise<Outcome<OkOfCmd<C>, DeclaredErrorsOf<C>> | Owed | void>
```

<a id="InterpretDetached"></a>

### `InterpretDetached`

```ts
type InterpretDetached<C extends Cmd, Allowed extends { _tag: string }, Ctx> = (
  cmd: C,
  ctx: HandlerCtx<Ctx>,
  dispatch: (msg: Allowed) => void,
) => Promise<void>
```

<a id="isApplied"></a>

### `isApplied`

```ts
function isApplied(applied: AppliedEffects, key: string): boolean
```

<a id="isFencedStore"></a>

### `isFencedStore`

```ts
function isFencedStore<S>(store: Store<S>): store is FencedStore<S>
```

<a id="isLoggedStore"></a>

### `isLoggedStore`

```ts
function isLoggedStore<S, M, C>(store: Store<S>): store is LoggedStore<S, M, C>
```

<a id="isOwed"></a>

### `isOwed`

```ts
function isOwed<E>(ledger: PendingEffectsLedger<E>, id: number): boolean
```

<a id="liftSlice"></a>

### `liftSlice`

```ts
function liftSlice<S, K extends string | number | symbol, C>(
  key: K,
  state: S,
  __namedParameters: readonly [S[K], readonly C[]],
): readonly [S, readonly C[]]
```

<a id="ListenerTarget"></a>

### `ListenerTarget`

```ts
interface ListenerTarget<Args extends readonly unknown[], S extends Sub, Ctx> {
  add: (listener: (...args: Args) => void, sub: S, ctx: Ctx) => void;
  remove: (listener: (...args: Args) => void, sub: S, ctx: Ctx) => void;
}
```

<a id="LogAppend"></a>

### `LogAppend`

```ts
interface LogAppend<M> {
  readonly appended: boolean;
  readonly entry: PersistedLogRecord<LogMessage<M>>;
  readonly version: number;
}
```

<a id="logBirth"></a>

### `logBirth`

```ts
function logBirth<S, M extends { _tag: string }, C>(
  store: LoggedStore<S, M, C>,
): Promise<{
  readonly bytes: number;
  readonly provenance: unknown;
  readonly state: S;
} | null>
```

<a id="LogCommit"></a>

### `LogCommit`

```ts
interface LogCommit<S, C> {
  readonly owed: readonly OwedEffect<C>[];
  /**
   * The decoded State, present only where this commit stored one: a birth, or an
   * applied step that carried a checkpoint. A wake starts from it, so the run
   * continues from it too. Absent otherwise: the store keeps messages, not the
   * State after each (ADR 0049).
   */
  readonly state?: S;
  readonly version: number;
}
```

<a id="LogConfirmation"></a>

### `LogConfirmation`

```ts
interface LogConfirmation {
  readonly confirmed: boolean;
  readonly version: number;
}
```

<a id="LogDisposition"></a>

### `LogDisposition`

```ts
type LogDisposition = "applied" | "ignored" | "rejected"
```

<a id="LogFailure"></a>

### `LogFailure`

```ts
interface LogFailure {
  readonly kind: "no_cell" | "reduce";
  readonly message: string;
}
```

<a id="LoggedCmd"></a>

### `LoggedCmd`

```ts
interface LoggedCmd<C> {
  /**
   * The Cmd the log writes in place of the issued one: the same Cmd with what
   * `restore` can rebuild left out. Applying it twice changes nothing more.
   */
  readonly keep: (cmd: C) => C;
  /**
   * The Cmd to run, from the one the log kept and the State the run holds when
   * it hands the Cmd out: right after the step that issued it, or on a wake.
   * Returns `null` when that State no longer asks for the Cmd, and the engine
   * then confirms the delivery without running it. A Cmd that was written whole
   * comes back as it is.
   */
  readonly restore: (kept: C, state: unknown) => C | null;
}
```

<a id="LoggedStore"></a>

### `LoggedStore`

```ts
interface LoggedStore<S, M, C> extends Store<S> {
  readonly logged: true;
  appendMessage(message: LogMessage<M>): Promise<LogAppend<M>>;
  /**
   * Request a checkpoint with the next applied commit. Resolves true when the log
   * has a birth, a step has been applied since its newest checkpoint, and no
   * earlier call has requested one that is still waiting; false otherwise, so a
   * call that asks for a checkpoint with nothing new to keep answers false and
   * requests nothing.
   * Writes nothing by itself. A crash before that commit loses the request.
   * Automatic checkpoints already bound recovery by `snapshotEvery` applied messages.
   */
  checkpoint(): Promise<boolean>;
  commitStep(step: LogStep<S, M, C>): Promise<LogCommit<S, C>>;
  confirmEffect(id: number): Promise<LogConfirmation>;
  /**
   * Read and validate the full retained history from the journal on every call,
   * O(history) in time and memory. Recovery uses a checkpoint and its tail instead.
   */
  readLog(): Promise<LogRead<S, M, C>>;
}
```

<a id="LoggedTimer"></a>

### `LoggedTimer`

```ts
interface LoggedTimer<M> {
  readonly at: number;
  readonly fired: boolean;
  readonly id: string;
  readonly msg: M;
  readonly subId: string;
}
```

<a id="logLedger"></a>

### `logLedger`

```ts
function logLedger<S, M, C>(log: LogRead<S, M, C>): PendingEffectsRecorder<C>
```

<a id="LogMessage"></a>

### `LogMessage`

```ts
interface LogMessage<M> {
  readonly _tag: "message";
  /** This admitted answer also confirms the named delivery, in the same write. */
  readonly answerTo?: number;
  readonly at: number;
  readonly id: string;
  readonly msg: M;
}
```

<a id="logOwed"></a>

### `logOwed`

```ts
function logOwed<S, M extends { _tag: string }, C>(
  store: LoggedStore<S, M, C>,
): Promise<readonly OwedEffect<C>[]>
```

<a id="LogRead"></a>

### `LogRead`

```ts
interface LogRead<S, M, C> {
  /** Decoded checkpoints, ordered by the admission position they cover. */
  readonly checkpoints?: readonly { readonly state: S; readonly through: number }[];
  readonly records: readonly PersistedLogRecord<LogRecord<S, M, C>>[];
  readonly snapshot: { readonly state: S; readonly through: number } | null;
  readonly timers: readonly LoggedTimer<M>[];
  readonly version: number;
}
```

<a id="LogRecord"></a>

### `LogRecord`

```ts
type LogRecord<S, M, C> =
  | {
    readonly _tag: "birth";
    readonly at: number;
    readonly owed: readonly EffectOwed<C>[];
    /** What this run is, from EventSourcedOptions.provenance. Absent when none was given. */
    readonly provenance?: unknown;
    readonly state: S;
    readonly timers: readonly LoggedTimer<M>[];
  }
  | LogMessage<M>
  | {
    readonly _tag: "applied";
    readonly owed: readonly EffectOwed<C>[];
    readonly sourceId: string;
    readonly timers: readonly LoggedTimer<M>[];
  }
  | {
    readonly _tag: "receipt";
    readonly disposition: "ignored" | "rejected";
    readonly failure?: LogFailure;
    readonly sourceId: string;
  }
  | {
    readonly _tag: "confirmed";
    readonly event: EffectConfirmed;
  }
```

<a id="logRetainFrom"></a>

### `logRetainFrom`

```ts
function logRetainFrom<S, M extends { _tag: string }, C>(
  store: LoggedStore<S, M, C>,
): Promise<number>
```

<a id="logState"></a>

### `logState`

```ts
function logState<S, M extends { _tag: string }, C>(
  machine: CellTable<S, M>,
  store: LoggedStore<S, M, C>,
): Promise<S | null>
```

<a id="LogStep"></a>

### `LogStep`

```ts
type LogStep<S, M, C> =
  | {
    readonly _tag: "birth";
    readonly at: number;
    readonly cmds: readonly C[];
    readonly kept?: true;
    readonly state: S;
    readonly timers: readonly LoggedTimer<M>[];
  }
  | {
    readonly _tag: "applied";
    readonly cmds: readonly C[];
    /**
     * The `cmds` are in the form their defs keep, shorter than the Cmds the handlers run
     * (ADR 0050). The log then writes this and every later birth and applied frame with
     * protocol 4, which a reader from before it refuses, so no older build runs a Cmd whose
     * prompt it cannot rebuild. Absent when every Cmd is written whole.
     */
    readonly kept?: true;
    readonly sourceId: string;
    /** The State after the step. The store writes it only when the step carries a checkpoint. */
    readonly state: S;
    readonly timers: readonly LoggedTimer<M>[];
  }
  | Extract<LogRecord<S, M, C>, { _tag: "receipt" }>
```

<a id="logStepCount"></a>

### `logStepCount`

```ts
function logStepCount<S, M extends { _tag: string }, C>(
  store: LoggedStore<S, M, C>,
): Promise<number>
```

<a id="logSteps"></a>

### `logSteps`

```ts
function logSteps<S, M extends { _tag: string }, C>(
  machine: CellTable<S, M> & { readonly cmds?: readonly AnyCmdDef[] },
  store: LoggedStore<S, M, C>,
  range?: {
    readonly fromSeq?: number;
    readonly toSeq?: number;
  },
): AsyncGenerator<StoredLogUpdate<S, M, C>>
```

<a id="logUpdates"></a>

### `logUpdates`

```ts
function logUpdates<S, M extends { _tag: string }, C>(
  machine: CellTable<S, M> & { readonly cmds?: readonly AnyCmdDef[] },
  log: LogRead<S, M, C>,
  range?: {
    readonly fromSeq?: number;
    readonly toSeq?: number;
  },
): readonly {
  readonly cmds: readonly C[];
  readonly event: M;
  readonly seq: number;
  readonly state: S;
}[]
```

<a id="Machine"></a>

### `Machine`

```ts
type Machine<S, M extends { _tag: string }, C extends Cmd, U extends Sub, Ctx> = {
  /**
   * The update form ("reducer" | "transitions"), stamped non-enumerably by
   * `defineMachine` at construction (see `UpdateForm` / `formOf`). Optional in
   * the type so the structural `Machine` annotation form keeps accepting plain
   * object literals; readers go through `formOf`, which falls back to
   * `detectUpdateForm` when the tag is absent. Never written by hand.
   */
  readonly __form?: UpdateForm;
  /**
   * Phantom — never assigned, never read. `subs` reaches `U` only through a
   * conditional type, which is no inference site, so this is the slot a caller
   * like `run(machine, …)` infers the Sub union from (and so what types its
   * `subscribe` runners). Same device as `Cmd`'s `__ok`. Tuple-wrapped so an
   * empty union (`never`) is still a candidate rather than `undefined`.
   */
  readonly __sub?: readonly [U];
  /**
   * The typed Cmd constructors this machine emits (`Cmd.define`). Declared
   * through `defineMachine({ cmds })`, which derives `C` and the settled half
   * of `M` from them; the runtime reads the list to parse each handler's
   * `_ok` value against its `ok` schema and stamp `at` at the interpret edge.
   * A machine of hand-written Cmds omits it and runs exactly as before.
   */
  readonly cmds?: readonly AnyCmdDef[];
  /**
   * Instance-identity filter. Declares THIS instance's identity once; the
   * substrate drops any message addressed to a DIFFERENT identity before it
   * reaches `update`. Replaces the per-cell `if (msg.runId !== state.runId)`
   * guard entirely — the reducer never sees a foreign-instance message, so no
   * cell needs to check.
   * `applyCell`, `foldMsgs`, `replay` and `drive` drop it the same way, so a
   * test that steps the machine sees what `run` does.
   *
   * Opt-in: a machine that omits `identity` skips the filter (every message
   * reaches `update`, exactly as before). A message whose `ofMsg` returns
   * `undefined` is identity-agnostic and always reaches `update` (lifecycle /
   * pre-identity messages).
   *
   * Strengthens invariant 7 (identity is explicit — declared once, enforced by
   * the substrate) and invariant 6 (mis-addressed messages dropped at one
   * observable point, not per cell).
   */
  identity?: Identity<S, M>;
  /**
   * Boot the runtime. Called once by `run(...)` with whatever `Store.load()`
   * returned: `null` on fresh boot, the persisted state on rehydrate.
   *
   * Both fresh and restored init may return a new State and Cmds. Init is
   * pure: it describes effects; handlers perform them. The engine saves the
   * returned State, reconciles its Subs, then runs its Cmds. Under `run`'s
   * `boot: "restored"` with a loaded State the Cmds are not run (ADR 0039).
   *
   * Put state-conditional resume work here, with the in-flight phase in the
   * returned State so a fast Sub cannot start it again. A host Msg sent after
   * `ready` runs after Subs have opened and supplies no such ordering.
   * Recorded replay starts from captured post-init State without calling init.
   */
  init: (loaded: S | null, ctx: Ctx) => readonly [S, readonly C[]];
  /**
   * The machine's Subs, as data: each entry names a Sub `_tag` and the state
   * slice it depends on (`deps`). The engine derives the id
   * (`structuralHash({ _tag, deps })`) and the gate (`deps` non-null), starts
   * the runner for `_tag` when an entry turns on, leaves it alone while the id
   * holds, restarts it when the id changes, and stops it on `null` or `stop()`.
   *
   * `U` is the machine's own Sub union (`types.sub`); the built-in `timer`
   * (`{ _tag: "timer", deps: (s) => ({ ms, msg }) }`) is always available.
   *
   * Strengthens invariant 4 (lifecycle owned by the substrate) and invariant 7
   * (identity derived, not hand-authored).
   */
  readonly subs?: ReadonlyArray<DepKeyedSub<S, U | BuiltinSub<M>>>;
  update: Reducer<S, M, C> | ([S] extends [{ _tag: string }] ? Transitions<S, M, C> : never);
}
```

<a id="MachineShape"></a>

### `MachineShape`

```ts
type MachineShape =
  | {
    readonly form: "reducer";
    /** Every `Msg._tag` the flat reducer has a cell for. */
    readonly msgs: readonly string[];
  }
  | {
    /** `state._tag` → the `Msg._tag`s that state has a cell for. */
    readonly accepts: Readonly<Record<string, readonly string[]>>;
    readonly form: "transitions";
    /** The union of every row's `Msg._tag` keys (see `msgKeysOf`). */
    readonly msgs: readonly string[];
    /** Every `state._tag` the table has a row for, in table order. */
    readonly states: readonly string[];
  }
```

<a id="MachineTypes"></a>

### `MachineTypes`

```ts
type MachineTypes<S, M extends { _tag: string }, C extends Cmd, U extends Sub, Ctx> = {
  readonly cmd?: C;
  readonly ctx?: Ctx;
  readonly model: S;
  readonly msg: M;
  readonly sub?: U;
}
```

<a id="MalformedResult"></a>

### `MalformedResult`

```ts
type MalformedResult = {
  readonly _tag: "malformed_result";
  readonly issues: ReadonlyArray<{
    readonly message: string;
    readonly path: string;
  }>;
}
```

<a id="ManagedResourceBattery"></a>

### `ManagedResourceBattery`

```ts
interface ManagedResourceBattery<N extends string, TKey, Handle, Ctx> {
  /** The battery's Sub type — its `name`. */
  readonly _tag: N;
  /**
   * The `subs` entry. `when(state)` returns the resource's KEY when it should
   * be held, or `null` when it should be torn down. The key is the Sub's
   * `deps`, so the engine derives the id from it: an unchanged key leaves the
   * resource alone, a changed key releases the old one and acquires anew.
   * Plain JSON-compatible data only — the id hash throws on anything else.
   */
  readonly depKeyed: <S>(
    when: (state: S) => TKey | null,
  ) => {
    readonly _tag: N;
    /**
     * The slice of state this Sub depends on. `null` or `undefined` ⇒ off in
     * this state (see `depsInactive`), so `(s) => s.optionalRunId` gates
     * correctly. Pure (invariant 2). Plain JSON-compatible data only
     * (invariant 1): the structural hash THROWS on a `Date`, `Map`, `Set`,
     * `Error` or class instance rather than collapsing them onto one id.
     */
    readonly deps: (state: S) => TKey | null | undefined;
  };
  /**
   * Accessor for the live Handle, keyed on `key` (the author's key, never the
   * derived Sub id). Returns `undefined` when the resource is not currently
   * held — the caller decides whether that is an error. A Cmd handler wires
   * its `ctx.getX(key)` through this, so the handler reads the SAME owner the
   * reconciler holds, never a hand-built duplicate.
   */
  readonly get: (key: TKey) => Handle | undefined;
  /**
   * The runner for this battery's Sub type — hand it to `run` as
   * `subscribe: { [battery._tag]: battery.subscribe }`. Runs `acquire` on
   * start, holds the Handle in the battery's handle table, and returns a
   * cleanup that runs `release` (and forgets the Handle) on stop.
   */
  readonly subscribe: (
    sub: ManagedResourceSub<N, TKey>,
    ctx: Ctx,
    dispatch: (msg: never) => void,
  ) => Dispose;
}
```

<a id="ManagedResourceSub"></a>

### `ManagedResourceSub`

```ts
type ManagedResourceSub<N extends string, TKey> = Sub<N, TKey>
```

<a id="matchesIdentity"></a>

### `matchesIdentity`

```ts
function matchesIdentity<S, M>(
  identity: Identity<S, M> | undefined,
  state: S,
  msg: M,
): boolean
```

<a id="Migrated"></a>

### `Migrated`

```ts
type Migrated<S> = S | null | Refusal
```

<a id="msgKeysOf"></a>

### `msgKeysOf`

```ts
function msgKeysOf(
  machine: { __form?: UpdateForm; update: object },
): readonly string[]
```

<a id="NoCellError"></a>

### `NoCellError`

```ts
class NoCellError extends Error {
  constructor(msgType: string, stateName: string, acceptedTypes: readonly string[]);
  readonly _tag: "NoCellError";
  /** The Msg types the refusing state has cells for; empty when it has none. */
  readonly acceptedTypes: readonly string[];
  readonly msgType: string;
  readonly name: "NoCellError";
  readonly stateName: string;
}
```

<a id="NoCtx"></a>

### `NoCtx`

```ts
type NoCtx = Readonly<Record<never, never>>
```

<a id="noop"></a>

### `noop`

```ts
function noop<S, M, C extends Cmd>(
  state: S,
  _msg: M,
): readonly [S, readonly C[]]
```

<a id="OkOf"></a>

### `OkOf`

```ts
type OkOf<D extends AnyCmdDef> = D extends CmdDef<infer _Name, infer _Input, infer Ok, infer _E> ? Ok : never
```

<a id="OkOfCmd"></a>

### `OkOfCmd`

```ts
type OkOfCmd<C> = C extends { readonly __ok?: infer Ok } ? Ok : unknown
```

<a id="OnError"></a>

### `OnError`

```ts
type OnError = (error: unknown, context: RuntimeErrorContext) => void
```

<a id="Outcome"></a>

### `Outcome`

```ts
type Outcome<Ok, E> =
  | { readonly _tag: "Ok"; readonly value: Ok }
  | { readonly _tag: "Err"; readonly error: E }

const Outcome: {
  readonly err: <E>(error: E) => Outcome<never, E>;
  readonly ok: <Ok>(value: Ok) => Outcome<Ok, never>;
}
```

<a id="OutcomeContractError"></a>

### `OutcomeContractError`

```ts
class OutcomeContractError extends Error {
  constructor(cmdType: string, detail: string);
  readonly _tag: "OutcomeContractError";
  readonly cmdType: string;
  readonly name: "OutcomeContractError";
}
```

<a id="OutcomeHelpers"></a>

### `OutcomeHelpers`

```ts
interface OutcomeHelpers<Ok, E> {
  readonly err: (error: E) => Outcome<never, E>;
  readonly ok: (value: Ok) => Outcome<Ok, never>;
}
```

<a id="owed"></a>

### `owed`

```ts
function owed(): Owed
```

<a id="Owed"></a>

### `Owed`

```ts
type Owed = {
  readonly _tag: "Owed";
  readonly "[owedBrand]": true;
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

<a id="PersistedLogRecord"></a>

### `PersistedLogRecord`

```ts
interface PersistedLogRecord<R> {
  readonly record: R;
  readonly seq: number;
}
```

<a id="Port"></a>

### `Port`

```ts
interface Port<T> {
  readonly __brand: "port";
  readonly __t?: T;
  readonly name: string;
}
```

<a id="PortEmitter"></a>

### `PortEmitter`

```ts
interface PortEmitter {
  emit<T>(port: Port<T>, value: T): void;
}
```

<a id="PortNameCollisionError"></a>

### `PortNameCollisionError`

```ts
class PortNameCollisionError extends Error {
  constructor(portName: string);
  readonly _tag: "PortNameCollisionError";
  readonly name: "PortNameCollisionError";
}
```

<a id="PromiseHandlers"></a>

### `PromiseHandlers`

```ts
interface PromiseHandlers extends HandlerFamily {
  /** The `interpret` and `subscribe` options, for the machine `HandlersFor` names. */
  readonly handlers: RunHandlers<{ _tag: string }, Cmd, Sub, unknown>;
}
```

<a id="QuiescenceTimeoutError"></a>

### `QuiescenceTimeoutError`

```ts
class QuiescenceTimeoutError extends Error {
  constructor(iterations: number);
  readonly _tag: "QuiescenceTimeoutError";
  readonly iterations: number;
  readonly name: "QuiescenceTimeoutError";
}
```

<a id="readInOrder"></a>

### `readInOrder`

```ts
function readInOrder<In, Out>(
  input: In,
  order: readonly ReadStep<In, Out>[],
  absent: Out,
): Out
```

<a id="ReadStep"></a>

### `ReadStep`

```ts
interface ReadStep<In, Out> {
  /** The slice this step consults — `"cache"`, `"failed"`, `"inFlight"`. */
  readonly name: string;
  /** What this slice says about `input`, or `undefined` to defer. */
  readonly read: (input: In) => Out | undefined;
}
```

<a id="ReconnectingWebSocketFactoryOpts"></a>

### `ReconnectingWebSocketFactoryOpts`

```ts
interface ReconnectingWebSocketFactoryOpts<S, M> {
  /** First backoff delay in ms (doubles each failed attempt). Default 250. */
  backoffBaseMs?: number;
  /** Backoff ceiling in ms. Default 5000. */
  backoffMaxMs?: number;
  /** Inject the socket constructor (defaults to the global `WebSocket`); the test seam. */
  connect?: (url: string) => MinimalWebSocket;
  onClose?: (code: number, reason: string, sub: S) => M | null;
  onError?: (event: MinimalEvent, sub: S) => M | null;
  onMessage: (data: unknown, sub: S) => M | null;
  onOpen?: (sub: S) => M | null;
  /**
   * Fires when a reconnection (any open after the first) succeeds, carrying the
   * 1-based reconnect count — the resync hook. Omitting drops reconnect events
   * silently.
   */
  onReconnect?: (attempt: number, sub: S) => M | null;
  /** Inject the timer (defaults to `setTimeout`/`clearTimeout`); the test seam. */
  schedule?: (fn: () => void, ms: number) => CancelTimer;
}
```

<a id="Reducer"></a>

### `Reducer`

```ts
type Reducer<S, M extends { _tag: string }, C extends Cmd> = { [K in M["_tag"]]: (state: S, msg: Extract<M, { _tag: K }>) => SyncReturn<S, C> }
```

<a id="Refusal"></a>

### `Refusal`

```ts
class Refusal {
  constructor(reason: string);
  readonly _tag: "refusal";
  readonly reason: string;
}
```

<a id="refuse"></a>

### `refuse`

```ts
function refuse(reason: string): Refusal
```

<a id="replay"></a>

### `replay`

```ts
function replay<
  S,
  M extends { _tag: string },
  C extends Cmd,
  U extends Sub,
  Ctx,
>(
  machine: Machine<S, M, C, U, Ctx>,
  opts: {
    ctx: Ctx;
    loaded?: S | null;
    msgs: readonly M[];
  },
): {
  cmds: C[];
  state: S;
  subs: (U | BuiltinSub<M>)[];
}
```

<a id="RunHandle"></a>

### `RunHandle`

```ts
interface RunHandle<S, M extends { _tag: string }, E extends { _tag: string } = never> {
  /** Resolves to the booted handle once boot completes. */
  readonly ready: Promise<BootedRunHandle<S, M, E>>;
  /** Put a Msg in the inbox; resolves once the engine has processed it. */
  dispatch(msg: M): Promise<void>;
  /**
   * A `(msg, state, cmds)` hook, fired after each applied transition's Cmds,
   * with the Cmds that transition started.
   */
  observe(observer: (msg: M, state: S, cmds?: readonly Cmd[]) => void): () => void;
  /** Subscribe to the semantic event of `_tag` the run's `events` projects. */
  on<K extends string>(
    type: K,
    handler: (event: Extract<E, { _tag: K }>) => void,
  ): () => void;
  /** Fires once with the initial State — at once if boot already ran. */
  onBoot(handler: (state: S) => void): () => void;
  /** Stop the run; resolves once the engine has torn it down. */
  stop(): Promise<void>;
  /**
   * A zero-arg change notifier, fired for each applied transition after its
   * save and before its first Cmd's handler starts.
   */
  subscribe(listener: () => void): () => void;
}
```

<a id="RunHandlers"></a>

### `RunHandlers`

```ts
type RunHandlers<M extends { _tag: string }, C extends Cmd, U extends Sub, Ctx> = InterpretArg<M, C, Ctx> & SubscribeArg<M, U, Ctx>
```

<a id="RunOptions"></a>

### `RunOptions`

```ts
type RunOptions<
  S,
  M extends { _tag: string },
  C extends Cmd,
  U extends Sub,
  Ctx,
  E extends { _tag: string } = never,
  F extends HandlerFamily = PromiseHandlers,
> = CtxArg<Ctx> & HandlersFor<F, M, C, U, Ctx> & StoreAndOnError<S> & {
  readonly events?: (msg: M, state: S) => readonly E[];
}
```

<a id="Runtime"></a>

### `Runtime`

```ts
interface Runtime<S, M extends { _tag: string }, E extends { _tag: string } = never> extends BootingRuntime<S, M, E> {
  /** Resolves to this same `Runtime` once boot completes. Idempotent. */
  ready: Promise<Runtime<S, M, E>>;
  /**
   * Resolves with the terminal State only once it is saved (per the `terminal`
   * predicate). If ALREADY saved and terminal, resolves immediately; otherwise
   * on that terminal commit. Rejects with the save failure if a terminal State
   * cannot be saved, for both waiting and later callers. When a failure closes
   * the run short of a terminal State, it rejects for both waiting and later
   * callers too: with `SubFailedError` for a Sub failure the Sub did not map to
   * a Msg, and with what was thrown for a reducer throw under the `stop`
   * strategy. It answers that only after the Msgs already in line have folded,
   * because one of them can still reach a terminal State, and then the State is
   * the answer. A `stop()` with no failure leaves it pending. Without a store,
   * answers as soon as State is set. The awaitable companion to `result()`. With
   * no predicate this resolves never, and rejects only on those failures.
   * Idempotent and multi-caller safe.
   */
  done(): Promise<S>;
  /**
   * The current State. TOTAL — never throws. Obtaining a `Runtime` requires
   * awaiting `ready`, which only resolves AFTER boot has run `init` and set the
   * initial State.
   */
  getState(): S;
  /**
   * Resolves once the runtime has reached QUIESCENCE — every dispatched Msg AND
   * every transitive interpret follow-up has been processed, with no further step
   * pending on the tail. Since plain `dispatch` already runs to quiescence, this
   * is mainly for follow-ups left by a `dispatchOnce` single step, or a chain
   * kicked off by a Sub / boot `init` cmds with no `dispatch` to await.
   *
   * Idempotent and re-entrant-safe. Tail rejections are NOT surfaced here (a
   * failing dispatch surfaces on its OWN promise; follow-up rejections route to
   * `onError`). The one rejection `idle()` produces is `QuiescenceTimeoutError`
   * on hitting the iteration cap — so a livelock stays distinguishable from a
   * genuine quiesce (invariant 6). A poll is still correct when waiting on an
   * EXTERNAL event the runtime cannot enqueue itself.
   */
  idle(): Promise<void>;
  /**
   * The saved terminal State of the run, or `undefined` while in flight — "terminal"
   * per the `terminal` predicate passed to `run()` (no predicate → never
   * terminal → always `undefined`). The first-class result read: the run's
   * product off the State the machine already owns, NOT scraped off the `observe`
   * firehose by matching an internal Msg name. With a store, returns `undefined`
   * until the current State's save succeeds, including after a failed save.
   * Without a store, answers as soon as State is set. Total — never throws, so a
   * run a failure closed reads `undefined` here; `done()` says why.
   */
  result(): S | undefined;
}
```

<a id="RuntimeDiscardedError"></a>

### `RuntimeDiscardedError`

```ts
class RuntimeDiscardedError extends RuntimeDiscardNotice {
  constructor(pendingCmds: number);
  readonly _tag: "RuntimeDiscardedError";
  readonly name: "RuntimeDiscardedError";
  readonly pendingCmds: number;
}
```

<a id="RuntimeDiscardNotice"></a>

### `RuntimeDiscardNotice`

```ts
abstract class RuntimeDiscardNotice extends Error {}
```

<a id="RuntimeErrorContext"></a>

### `RuntimeErrorContext`

```ts
interface RuntimeErrorContext {
  readonly phase: RuntimeErrorPhase;
}
```

<a id="RuntimeErrorPhase"></a>

### `RuntimeErrorPhase`

```ts
type RuntimeErrorPhase =
  | "boot"
  | "discard"
  | "event"
  | "follow-up"
  | "identity-drop"
  | "interpret"
  | "listener"
  | "observer"
  | "port-emit"
  | "reduce"
  | "stop-save"
  | "sub"
  | "sub-cleanup"
```

<a id="RuntimeRef"></a>

### `RuntimeRef`

```ts
interface RuntimeRef<M extends { _tag: string }> {
  /**
   * Put a Msg in the runtime's inbox and resolve once processed. Runs to
   * QUIESCENCE by default: settles only after the dispatched Msg AND every
   * transitive interpret follow-up has drained. Pass `{ settle: "once" }` (or
   * call `dispatchOnce`) for the single-step case.
   *
   * Rejection ordering: the ONE dispatched transition's own failure surfaces
   * first, here. If it succeeds but the follow-up chain never stabilizes, the
   * quiescent drain rejects with `QuiescenceTimeoutError`. Follow-up Msg
   * rejections themselves route to the `onError` sink, never here.
   */
  dispatch(msg: M, opts?: DispatchOptions): Promise<void>;
  /**
   * Dispatch `msg` and resolve after exactly ONE transition's effects settle,
   * WITHOUT draining the follow-up chain — equivalent to
   * `dispatch(msg, { settle: "once" })`. Prefer plain `dispatch` unless you will
   * `await runtime.idle()` yourself; the un-awaited follow-up chain is the
   * footgun the quiescent default removed.
   */
  dispatchOnce(msg: M, opts?: DispatchOptions): Promise<void>;
}
```

<a id="Schema"></a>

### `Schema`

```ts
interface Schema<S> {
  safeParse(raw: unknown): { data: S; success: true } | { success: false };
}
```

<a id="schemaMigrate"></a>

### `schemaMigrate`

```ts
function schemaMigrate<S>(
  schema: Schema<S>,
  upcast?: (raw: unknown) => unknown,
): (raw: unknown) => Migrated<S>
```

<a id="ServerSentEvent"></a>

### `ServerSentEvent`

```ts
interface ServerSentEvent<T extends string = string> {
  readonly data: string;
  readonly lastEventId: string;
  readonly type: T;
}
```

<a id="Settled"></a>

### `Settled`

```ts
type Settled<D extends AnyCmdDef> = D extends CmdDef<infer Name, infer Input, infer Ok, infer E> ? SettledOk<Name, CmdValue<Name, Input, Ok, E>, Ok> | SettledErr<Name, CmdValue<Name, Input, Ok, E>, E> : never
```

<a id="SettledErr"></a>

### `SettledErr`

```ts
type SettledErr<Name extends string, C, E extends Tagged> = {
  readonly _tag: `${Name}_err`;
  /** Stamped by the runtime at the interpret edge (`run`'s `clock`). */
  readonly at: number;
  readonly cmd: C;
  readonly error: E | MalformedResult;
}
```

<a id="SettledOk"></a>

### `SettledOk`

```ts
type SettledOk<Name extends string, C, Ok> = {
  readonly _tag: `${Name}_ok`;
  /** Stamped by the runtime at the interpret edge (`run`'s `clock`). */
  readonly at: number;
  readonly cmd: C;
  readonly value: Ok;
}
```

<a id="Store"></a>

### `Store`

```ts
interface Store<S> {
  load(): Promise<unknown>;
  migrate(raw: unknown): Migrated<S>;
  save(state: S, msg?: unknown): Promise<void>;
}
```

<a id="StoreAndOnError"></a>

### `StoreAndOnError`

```ts
type StoreAndOnError<S> =
  | {
    readonly onError?: OnError;
    readonly store?: UnfencedStore<S>;
  }
  | {
    readonly onError: OnError;
    readonly store: Store<S>;
  }
```

<a id="StoreConflictError"></a>

### `StoreConflictError`

```ts
class StoreConflictError extends Error {
  constructor(expectedVersion: number, actualVersion: number);
  readonly _tag: "store_conflict";
  readonly actualVersion: number;
  readonly expectedVersion: number;
  readonly name: "StoreConflictError";
}
```

<a id="StoredLogUpdate"></a>

### `StoredLogUpdate`

```ts
type StoredLogUpdate<S, M, C> = {
  /** UTF-8 bytes the journal holds for the step: its message and the commit that applied it. */
  readonly bytes: number;
  readonly cmds: readonly C[];
  readonly event: M;
  /** UTF-8 bytes the journal holds for the step's message. */
  readonly messageBytes: number;
  readonly seq: number;
  readonly state: S;
}
```

<a id="StoreRefusedError"></a>

### `StoreRefusedError`

```ts
class StoreRefusedError extends Error {
  constructor(reason: string, options?: { readonly cause?: unknown });
  readonly _tag: "store_refused";
  readonly name: "StoreRefusedError";
  readonly reason: string;
}
```

<a id="structuralHash"></a>

### `structuralHash`

```ts
function structuralHash(deps: unknown): string
```

<a id="Sub"></a>

### `Sub`

```ts
type Sub<T extends string = string, D = unknown> = {
  readonly _tag: T;
  readonly deps: D;
  readonly id: SubId;
}
```

<a id="SubFailedError"></a>

### `SubFailedError`

```ts
class SubFailedError extends Error {
  constructor(cause: unknown);
  readonly _tag: "SubFailedError";
  readonly name: "SubFailedError";
}
```

<a id="subId"></a>

### `subId`

```ts
function subId(s: string): SubId
```

<a id="SubId"></a>

### `SubId`

```ts
type SubId = string & { readonly __brand: "SubId" }
```

<a id="subIdOf"></a>

### `subIdOf`

```ts
function subIdOf(type: string, deps: unknown): SubId
```

<a id="Subscribe"></a>

### `Subscribe`

```ts
type Subscribe<M extends { _tag: string }, U extends Sub, Ctx> = { [K in U["_tag"]]: (sub: Extract<U, { _tag: K }>, ctx: Ctx, dispatch: (msg: M) => void) => Dispose }
```

<a id="SubscribeArg"></a>

### `SubscribeArg`

```ts
type SubscribeArg<M extends { _tag: string }, U extends Sub, Ctx> = [Exclude<U["_tag"], BuiltinSubType>] extends [never] ? {
  readonly subscribe?: Partial<Subscribe<M, Exclude<U, Sub<never>> | BuiltinSub<M>, Ctx>>;
} : {
  readonly subscribe: Subscribe<M, Exclude<U, { readonly _tag: BuiltinSubType }>, Ctx> & Partial<Subscribe<M, BuiltinSub<M>, Ctx>>;
}
```

<a id="SubscribeHandler"></a>

### `SubscribeHandler`

```ts
type SubscribeHandler<S extends Sub, M, Ctx> = (sub: S, ctx: Ctx, dispatch: (msg: M) => void) => Dispose
```

<a id="Supervision"></a>

### `Supervision`

```ts
type Supervision =
  | "stop"
  | "escalate"
  | {
    /**
     * The default. A reducer throw stops the run by itself, the same stop a
     * Sub failure starts: the Msgs already in line fold, then the Subs close,
     * the final save runs and, on the Effect engine, the run's own Scope
     * closes, so a run `spawn` started leaves the host's table and its
     * `notify` runs. `done()` fails with the throw. A later `stop()` from the
     * host does nothing more.
     */
    readonly strategy: "stop";
  }
  | { readonly strategy: "escalate" }
```

<a id="SupervisionStrategy"></a>

### `SupervisionStrategy`

```ts
type SupervisionStrategy = "escalate" | "stop"
```

<a id="survivingEffects"></a>

### `survivingEffects`

```ts
function survivingEffects<E>(
  ledger: PendingEffectsLedger<E>,
): readonly OwedEffect<E>[]
```

<a id="SyncReturn"></a>

### `SyncReturn`

```ts
type SyncReturn<S, C extends Cmd> = readonly [S, readonly C[]] & { readonly then?: never }
```

<a id="Tagged"></a>

### `Tagged`

```ts
type Tagged = {
  readonly _tag: string;
}
```

<a id="TaggedError"></a>

### `TaggedError`

```ts
type TaggedError<Tag extends string> = Tag extends string ? {
  readonly [detail: string]: unknown;
  readonly _tag: Tag;
} : never
```

<a id="TelemetryEvent"></a>

### `TelemetryEvent`

```ts
interface TelemetryEvent {
  /** When the transition committed, read off `run`'s `clock` (ms since epoch). */
  readonly at: number;
  /** The `Msg._tag` that drove the transition. */
  readonly msgType: string;
  /** This run's applied transitions so far, counted from 1. Boot is not one. */
  readonly seq: number;
}
```

<a id="TelemetrySink"></a>

### `TelemetrySink`

```ts
type TelemetrySink = (event: TelemetryEvent) => void | Promise<void>
```

<a id="TimerDeps"></a>

### `TimerDeps`

```ts
type TimerDeps<M> = {
  readonly ms: number;
  readonly msg: M;
}
```

<a id="TimerSub"></a>

### `TimerSub`

```ts
type TimerSub<M> = Sub<"timer", TimerDeps<M>>
```

<a id="Transitions"></a>

### `Transitions`

```ts
type Transitions<S extends { _tag: string }, M extends { _tag: string }, C extends Cmd> = { [P in S["_tag"]]: Partial<ExhaustiveTransitions<S, M, C>[P]> }
```

<a id="Transport"></a>

### `Transport`

```ts
interface Transport {
  /** Close the underlying channel cleanly. Called by the Sub cleanup. */
  close(): void;
  /**
   * Subscribe to a one-shot close. Returns a cleanup that removes the
   * listener. The battery dispatches `lostMsg` on close.
   */
  onClose(listener: () => void): () => void;
  /**
   * Subscribe to inbound frames. Returns a cleanup that removes the listener.
   * The battery wires this in its runner; cleanup runs when the seam's key
   * goes null or changes.
   */
  onMessage(listener: (data: string) => void): () => void;
  /** Send a string frame. Best-effort; failures are logged at the boundary. */
  send(data: string): void;
}
```

<a id="TransportBattery"></a>

### `TransportBattery`

```ts
interface TransportBattery<N extends string, TKey, Outbound, M, Ctx> {
  /** The seam's Sub type — its `name`. */
  readonly _tag: N;
  /**
   * The `subs` entry. `when(state)` returns the seam's KEY when it should be
   * open, or `null` when it should be torn down. The key is the Sub's `deps`,
   * so the engine derives the id from it: an unchanged key leaves the seam
   * open, a changed key closes it and opens a fresh one. Plain
   * JSON-compatible data only — the id hash throws on anything else.
   */
  readonly depKeyed: <S>(
    when: (state: S) => TKey | null,
  ) => {
    readonly _tag: N;
    /**
     * The slice of state this Sub depends on. `null` or `undefined` ⇒ off in
     * this state (see `depsInactive`), so `(s) => s.optionalRunId` gates
     * correctly. Pure (invariant 2). Plain JSON-compatible data only
     * (invariant 1): the structural hash THROWS on a `Date`, `Map`, `Set`,
     * `Error` or class instance rather than collapsing them onto one id.
     */
    readonly deps: (state: S) => TKey | null | undefined;
  };
  /**
   * Outbound send, addressed by the seam's key (never the derived Sub id,
   * which the caller cannot know). The Cmd handler calls this; the battery's
   * handle table (built when the runner started) routes to the live
   * transport. If the seam is closed (no running Sub), the send is dropped
   * honestly (logged, not thrown — the reducer already moved past caring,
   * same shape as Rule 2 fire-and-forget Cmds).
   */
  readonly send: (key: TKey, outbound: Outbound) => void;
  /**
   * The runner for this seam's Sub type — hand it to `run` as
   * `subscribe: { [seam._tag]: seam.subscribe }`. Wires inbound + close in
   * one shot and publishes the live transport to the outbound handle table.
   */
  readonly subscribe: (sub: TransportSub<N, TKey>, ctx: Ctx, dispatch: (msg: M) => void) => Dispose;
}
```

<a id="TransportFactory"></a>

### `TransportFactory`

```ts
type TransportFactory<K> = (key: K) => Transport
```

<a id="TransportSub"></a>

### `TransportSub`

```ts
type TransportSub<N extends string, TKey> = Sub<N, TKey>
```

<a id="tryApplyCell"></a>

### `tryApplyCell`

```ts
function tryApplyCell<S, M extends { _tag: string }, C extends Cmd>(
  machine: CellTable<S, M>,
  state: S,
  msg: M,
): Outcome<readonly [S, readonly C[]], NoCellError>
```

<a id="tryFoldMsgs"></a>

### `tryFoldMsgs`

```ts
function tryFoldMsgs<S, M extends { _tag: string }, C extends Cmd>(
  machine: CellTable<S, M>,
  base: S,
  msgs: readonly M[],
): Outcome<S, FoldRefusal<M>>
```

<a id="tryInterpret"></a>

### `tryInterpret`

```ts
function tryInterpret<C extends Cmd, Ok, M, Ctx>(
  work: (cmd: C, ctx: Ctx) => Promise<Ok>,
  onOk: (value: Ok, cmd: C) => M,
  onErr: (error: unknown, cmd: C) => M,
): (cmd: C, ctx: Ctx) => Promise<M>
```

<a id="UndeclaredFailureError"></a>

### `UndeclaredFailureError`

```ts
class UndeclaredFailureError extends Error {
  constructor(cmdType: string, failure: unknown, declared: readonly string[]);
  readonly _tag: "UndeclaredFailureError";
  readonly cmdType: string;
  /** The tags the def declares. */
  readonly declared: readonly string[];
  /** The `error` the handler's `Err` carried, verbatim. */
  readonly failure: unknown;
  readonly name: "UndeclaredFailureError";
}
```

<a id="UnfencedStore"></a>

### `UnfencedStore`

```ts
type UnfencedStore<S> = Store<S> & { readonly fenced?: never }
```

<a id="UpdateForm"></a>

### `UpdateForm`

```ts
type UpdateForm = "reducer" | "transitions"
```

<a id="WebSocketFactoryOpts"></a>

### `WebSocketFactoryOpts`

```ts
interface WebSocketFactoryOpts<S, M> {
  onClose?: (code: number, reason: string, sub: S) => M | null;
  onError?: (event: MinimalEvent, sub: S) => M | null;
  onMessage: (data: unknown, sub: S) => M | null;
  onOpen?: (sub: S) => M | null;
}
```

<a id="WebSocketSubData"></a>

### `WebSocketSubData`

```ts
type WebSocketSubData = {
  readonly wsUrl: string;
}
```

<a id="Wired"></a>

### `Wired`

```ts
type Wired<S, M extends { _tag: string }, C extends Cmd, U extends Sub, Ctx> = { readonly machine: Machine<S, M, C, U, Ctx> } & RunHandlers<M, C, U, Ctx>
```

<a id="wrapDetached"></a>

### `wrapDetached`

```ts
function wrapDetached<
  C extends Cmd,
  M extends { _tag: string },
  Allowed extends { _tag: string },
  Ctx,
>(
  handler: InterpretDetached<C, Allowed, Ctx>,
): (cmd: C, ctx: HandlerCtx<Ctx>, dispatch?: (msg: M) => void) => Promise<void>
```
