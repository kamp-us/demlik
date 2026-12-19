# @kampus/tea

## 0.44.0

### Minor Changes

- 2b2e74c: **Breaking:** Publish TEA and code-graph under the Kampus npm organization. Replace the package scope in dependency declarations and import specifiers, retaining the same subpaths.

  The optional EngineRun handler-family type marker is renamed to `~kampus/tea/handlers`; use the new package types together when wiring host adapters.

### Patch Changes

- c54cb68: Point contributors to the type-checked order example and the published update guide. Retire links to the separate Tea pattern notes.

## 0.43.0

### Minor Changes

- a5e0775: **Additive (declaration only): `DurableTimerConfig` gains two optional fields, `retryAfterThrowMs` and `now`.** `durableTimer.onAlarm` now re-arms the alarm when `onFire` throws, then rethrows the error. Before, a throw skipped the re-arm, so a host that retries a failed alarm and then drops its schedule (the Agents SDK does after three attempts) was left with no alarm and nothing to wake it. If the re-arm itself also throws, that error is the one thrown.

  After a throw the re-arm waits at least `retryAfterThrowMs` (default `defaultRetryPolicy.capMs`, 30 s) from the throw, so a deadline that is already overdue and a fire that keeps throwing are retried once per period and not as fast as the host can run them. A fire that returns arms its deadline as before. `now` is the clock the floor reads, defaulting to `Date.now`.

- acad4bc: An agent's log writes each model call's prompt once, as the messages it is built from, and takes a checkpoint when the bytes written since the last one say so, not only when the step count does. A run of 100 turns reading 1 KB documents wrote 6,395,165 bytes of log and now writes 312,209; the log grew with the square of the turns and now grows with the turns, plus a checkpoint every `snapshotEvery` steps.

  A `Cmd.define`d def takes `loggedCmd: { keep, restore }`, beside `settledCmd`. `keep(cmd)` is the Cmd a durable log writes while it is owed. `restore(kept, state)` is the Cmd the handler runs, built from the State the run holds when it hands the Cmd out, right after the step and on a wake. It returns `null` when that State no longer asks for the Cmd, and a wake then confirms the delivery without running it. Right after the step that issued the Cmd a `null` is a pair that is not inverse, and the run reports it as a failed delivery (the dispatch rejects, the delivery stays owed) instead of dropping the work; in development each issued Cmd is also checked, and a step whose `restore(keep(cmd), State)` is not `cmd` is refused before it is logged. `defineAgent` uses it for the model call: the log keeps the Cmd with `payload: null`, and the prompt is built again from the saved conversation. A log written by 0.42, with prompts in its Cmds, reads and runs as before. The summarize call, `compact_run`, is still written whole, once per fold.

  `eventSourcedStore` takes `snapshotEveryBytes` (default 3,000,000, a positive safe integer; `Number.MAX_SAFE_INTEGER` turns it off). A step whose log since the last checkpoint, with its own message, holds that many bytes carries a checkpoint, so a run of a few very large messages no longer outgrows a Durable Object's memory before it reaches `snapshotEvery`. A woken run and a `logState` read hold about 13.6 times the tail between them on messages of many small rows, 41 MB at 3,000,000 of a 128 MB object. Every host gets the row: one that never set it now checkpoints each 3,000,000 bytes of log, which for small messages the count of 100 reaches first, and `Number.MAX_SAFE_INTEGER` restores the old behavior. `convertDoLog` opens its bare-log stores with the bytes row off, as with `snapshotEvery`.

  **Breaking:** A log that holds a kept Cmd does not open on an older version. Its frames carry protocol 4, an older reader refuses a protocol it does not know, and the Run fails to start with `StoreRefusedError` before a handler runs and with nothing written; without the guard it would start and send `payload: null` to the model. A log whose defs keep nothing stays at protocol 2 and reads on an older version. Do not roll a deployment back past this version once an agent has written a log; rolling forward again reads it as before. A host that writes through `commitStep` and keeps Cmds in a shorter form passes `kept: true` on that step.

  **Breaking:** Your store's `command` schema must accept an owed model call with `payload: null`. The settle Msg's `cmd` already has that shape, so a schema written from it is enough.

  **Breaking:** `readLog()` and `logLedger()` return an owed Cmd as the log holds it. A host that read a brain call's prompt from the surviving ledger now gets `null`. `logUpdates(machine, log)` gives each step's Cmds whole again, built from the State after the step, and the handler and `observe` are handed the whole Cmd.

  A call the State no longer waits on, because the run was cancelled, finished or started again before the wake, is confirmed on the wake and not sent to the model. It was sent before and its answer dropped.

### Patch Changes

- e2ac051: `convertDoLog` stores a converted recording's last State as its one checkpoint, whatever `snapshotEvery` the options carry. It used the options' `snapshotEvery` for the move, so a host that runs at a short cadence to bound its wake paid that cadence on every conversion. At `snapshotEvery: 4` and States of 1.6 to 2.8 MB, a run of 416 converted steps held 104 checkpoints, 129 MB of a 4.6 MB log of Msgs, and each step wrote more than the one before until the object's storage call timed out. The converted log is now the birth State, every Msg and the last State, as `convert-stored-runs-once.md` says. `snapshotEvery` is still the cadence a run keeps once it goes on.

  A converted recording also used to keep a checkpoint every `snapshotEvery` steps (100 by default); it no longer does. A wake and `logState` are unchanged: they start at the last State. `logUpdates` of a converted recording now folds every old Msg with today's `update` from the birth State, as it already did for a log of bare Msgs, where before it restarted from the State the old store recorded at each of those checkpoints.

## 0.42.0

### Minor Changes

- 46d8fc4: **Additive (declaration only): `ConvertDoLogOptions` gains an optional `rewrite`, and `@demlik/tea/do` exports its type `DoLogRewrite`.** `convertDoLog` validated an old run's States and Msgs with your schemas but wrote them as the old store had, so a host whose stored shape changed kept an old-shape reader for as long as the object lived, and could not take a large value out of a State or a Msg while it moved. Give `rewrite: { state, message }` and each old State and Msg goes through it, before the schemas read it and before it is written, so the converted log holds the values it returns. A function may be `async`. A function that throws, rejects or gives no JSON value makes the call answer `refused` at that record, with the old cells untouched. A call that carries on after a cut-off does not rewrite the steps of a recording an earlier call moved, but it can run a function twice for one record (the birth State, the steps in flight when the earlier call stopped, and every record of a log of bare Msgs, which is folded again from its start), so a function must give the same value for the same input. With `rewrite.message` set, a Msg with no `_tag` is no longer refused by the reader before the function sees it, so it can give a legacy discriminant its `_tag`. See [Convert every stored run once](https://github.com/kamp-us/tea/blob/main/packages/tea/docs/how-to/convert-stored-runs-once.md).

### Patch Changes

- 46d8fc4: `convertDoLog` deletes the old log in pages of four cells instead of 128. A listing loads the values it lists, and an old part is up to about 1 MB, so the cleanup that follows a finished conversion could load about 128 MB at once. That is a Durable Object's whole memory, and the call reached it after every step was written and again on every retry. A page now holds under 4 MB whatever the size of the old log, and the cells are read without filling the object's cache. The order is unchanged: events, then parts, then the snapshot, and the meta cell last, so a call cut off while it deletes still leaves the meta cell to find and the next call finishes.

  A call that carries on after a cut-off no longer validates again the steps of a recording that an earlier call already wrote. It reads past them, so a schema that changed between the calls is not asked about steps already in the new log. The converted log is the same.

## 0.41.0

### Minor Changes

- 580e0b2: Agent checkpoints stop saving a duplicate prompt while a model or summary call is running or waiting to retry. Retries and resumed calls rebuild the prompt from the saved conversation, including when loading older checkpoints.

  **Breaking:** A recording made before this version that captured an in-flight model or summary call diverges on replay at the first such call. The recording has a prompt in that saved State where this version stores `null`. Re-record the run to update the trace.

  **Breaking:** If you call a hand-wired `agentEvents()` projector directly with only a Msg and State, `BrainStarted.payload` is now `null` for live calls unless you pass a pure `payloadOf(state, purpose)` builder to `agentEvents`. For events projected by the runtime, including the Durable Object host fallback, the prompt comes from the outgoing command.

- f57d07f: **Breaking (declaration):** `DeferredGateway` (`@demlik/tea/do`) gains `held(): readonly string[]`, which lists the callIds whose reply is kept for a first `await`, as `inFlight()` lists the open ones. A host that only calls `deferredGateway()` or `durableDeferredGateway()` compiles unchanged. A value that implements `DeferredGateway` itself, such as a test double, must add `held()`.

  **Behaviour (`@demlik/tea/do`):** `deferredGateway` keeps a reply that arrives before its call is awaited, and the first `await` of that call takes it. A Durable Object that restarts mid-call loses its waiters. The client still holds the reply of the call that was in flight and posts it first. `settle` found no waiter and dropped it, `stepHost` marked that `callId` settled, and the replay then awaited the call again and waited for a second reply that `stepHost` took for a duplicate. The run stood still until the call's deadline.

  - `settle(callId, result)` for a call nobody has awaited keeps the result. The first `await(callId, …)` returns it at once and does not fire `send`, because the call needs no sending. A reply is taken once; a second `await` waits for a new one.
  - A `settle` for a call that was already answered (settled, failed or past its deadline) is still a no-op, so a late or duplicate reply is not kept.
  - `durableDeferredGateway` and `durableCommandCarrier` know the survivors of a restored recorder, so awaiting one after a wake does not owe it a second time, and a reply that arrives before the replay confirms the survivor. A call answered by a held reply is not owed.

  A held reply lives in the isolate, as the waiters do. If the object restarts again before the replay takes it, the reply is gone together with the `stepHost` intake that recorded it, and the client runs that call again.

- 7515712: **Breaking** `createJevAsk` on `@demlik/tea/jev` now requires a string `seed`.
  Supply a stable seed that differs across independent host instances to spread
  retry waits after shared transient failures. Reuse the original seed when
  restoring or replaying a run to reproduce its retry schedule.
- 7515712: An agent run no longer takes in answers that belong to another run, turn, attempt or an ended run. Five things were wrong, and each is fixed where it started.

  - **A late model or summary answer was applied to the turn in flight.** A model call now carries an id (the run, the turn, the call and the attempt) on its Cmd, and the answer carries it back. The agent's machine drops an answer that is not the one it waits for, before any verb sees it. A run that was restarted, or a turn that already settled, can no longer be finished by an earlier answer. A late model answer that arrives while the run awaits its tools is now reported to `onError` as `identity-drop`, where it used to be dropped without a word.
  - **A failed model call that was not the one in flight still changed the run.** A second copy of a failure ended a run that still had retries. A failure after `done` turned a finished run `failed`. A late failure of the summary call could wedge compaction. The failure verbs now ignore a failure the run is not waiting for.
  - **A run that had ended still armed timers and still called the model.** Its safety deadline and retry timers stayed armed after a cancel, `maxTurns`, `maxElapsedMs` or a spent retry, so a Durable Object kept waking for it. A retry timer that fired anyway called the model again. An ended run now arms nothing and ignores a late timer.
  - **A tool that finished after the run ended still reported `ToolSettled`.** Only a cancelled run was closed to it, not one that ended on a guard. `ToolSettled` and `TurnSettled` are now projected only when the run took the Msg in.
  - **A model error was lost when a run was replayed.** An `Error` is `{}` once it has been through the JSON log, so a replayed run read its failure as "[object Object]" and diverged. The model call now writes the error's text beside the cause, and a replay reads it back. A log written before this has no text and reads as it did.

  A run that was restarted after it spent its retries also gave the next run none of its own; a restart now clears the retry count.

  **Breaking:** `AgentLifecycleNote` has two more kinds, `turn_settled` and `tool_settled`, so a `switch` on `kind` that lists every case needs them. `AgentLlmRunCmd`, `AgentCompactRunCmd`, `AgentCompactOkMsg` and `AgentCompactErrMsg` have an optional `id`. A run recorded by an earlier version replays with a divergence, because its Cmds have no `id` and its States have no settled notes. Record such a run again.

- 7515712: **Breaking:** `createAgent`'s `compaction` is a plain optional setting, and the agent runs the summarize call itself with its own `model`.

  - You no longer write a `compact_run` cell: `toMachine`'s `toolInterpret` names only your tool Cmds, and the wired table always carries the agent's own `compact_run` cell. It sends the model the messages from the policy's `loadMessages` (omit → none) and keeps the content of the turn it answers as the summary. A throw, or an answer that is not a turn, settles `compact_err`, and the agent's retry takes it from there, as before.
  - `toMachine` takes an optional `clock` that stamps the summarize settle (omit → `Date.now`).
  - `createAgent` has one signature instead of two. The compaction type parameter is gone: `AgentCmd<TC>`, `AgentKnob<R, TC, D>` and `AgentToMachine<R, TC, D>`. `CompactInterpret` and `AgentCompactionConfig` are removed; `AgentConfig` now holds an optional `compaction`.
  - `defineAgent` is unchanged for callers. A `.with` overlay that names `compact_run` on an agent without the `compaction` knob no longer throws, because the cell is always there.

- 7515712: **Breaking:** `defineAgent` is the one agent builder. `createAgent` and the types only it used are no longer exported from `@demlik/tea/agent`.

  - Removed: `createAgent`, `AgentConfig`, `AgentConfigCore`, `AgentKnob`, `AgentToMachine`, `CompactionPolicy`, `mergeInterpret`, `liftAgent`, `ModelPort`, `ModelFactory`, `Llm`, `MessageLoader`, `plainModel` and `PLAIN_MODEL_MISROUTE_REASON`. A hand-wired agent (`toolOf`, `toolInterpret`, `payloadOf`, `loadMessages`) moves to `defineAgent({ model, tools, instructions })`: declare each tool with `tool()`, and its settles become `<name>_ok` / `<name>_err`.
  - A host that drives the machine itself, such as `createAgentHost`, takes `agent.machine(input)` as its `buildMachine`.
  - `defineAgent` runs a model that returns a promise without being declared `async`. Telling a plain model from a factory by its `async` tag was needed only because `createAgent` also took factories, so the run no longer fails with the misroute reason.

- 7515712: **Breaking:** an agent's `state.run.phase` is never `"stale"`. Nothing in the agent ever set that phase. Only the internal run code's own tests did, so no saved agent State holds it. Code that switches on `state.run.phase` can drop its `"stale"` case.
- 7515712: **Breaking:** `AgentState` loses its `refusedCalls` field. It guarded a tool's late success after its failure, which only a per-tool timeout could cause, and that timeout is gone. Code that read or built `refusedCalls` drops it.

  - `defineAgent(...).machine(input)` now returns `events` beside `machine`, `interpret` and `subscribe`: the projector for that machine's run, built over the agent's own tool router. `run(wired.machine, { ...wired, ctx })` delivers `ToolSettled` to `runtime.on(...)` with no router to pass. `defineAgent`'s own `run` uses the same projector.
  - Fixed: an agent hosted by `createAgentHost` now reports `ToolSettled` to `toSseFrame`. It had been built with an `agentEvents()` that had no tool router, so no settled tool ever reached the frame. The host runs the machine under the `events` its `buildMachine` returns, and falls back to `agentEvents()` for a machine that brings none.
  - A State saved by an earlier version loads and runs: its `refusedCalls` is dropped on the next step.

- 7515712: - **Additive (declaration only): the batch classifier gets `boot`, and a plain Store's State no longer leaks slots.** A batch in `running` has a Cmd out, and the Cmd does not survive the process. A store that logs re-issues what it owes on a wake, but a store that keeps only the State loads batches that nothing will settle, each holding a slot for good, so at `concurrency: 1` the classifier never answered again. `classify.boot(state)` returns Cmds for saved work under its original launch numbers, up to the current concurrency cap. Call it from `init` on a loaded State and run the Cmds it returns; a log store never calls `init` on a wake, so it needs nothing. A host on a plain Store that does not call it keeps the old behavior. The docstring that said the State "survives a Store rehydrate unchanged" now says what does not.
  - The batch classifier limits cache writes to keys in the matched launch. An offline fallback that returns unrequested keys rejects the batch with `malformed_body` and names the extra keys. Other batches keep their own pending, failed, or cached results.
  - **Breaking: classifier window timers match both namespace and window number.** When you supply an id to `classify.subs` or `classify.subEntries`, pass it as the third argument to `classify.onWindow`. The default namespace requires no change.
  - The classifier keeps partial windows on schedule across restarts. Boot respects a lower concurrency cap and requeues the excess work in order. Prototype-named item keys can now be classified and cached.
  - An admitted inline `stepHost` duplicate replays its first successful response within the same activation, even after the checkpoint advances. Cold and deferred requests read the durable checkpoint.
- 7515712: `createClassifyBatch` (`@demlik/tea/jev`) now tells a launch from the relaunch of the same keys, and a window's timer from the next window's. This is the same unreleased release as the batch classifier's move to plain State (see the changeset of that rewrite, which already breaks its saved State), so a State saved before that release does not resume with this change either.

  The State kept no identity for either, and two things went wrong. A batch's id is its keys, so asking again for the keys of a refused batch made a batch with the same id. A late copy of the first launch's settle was taken for the relaunch's own: it took the relaunch out of `running` (a refusal also freed its slot, so more calls were out than `concurrency`), and the relaunch's real settle was then dropped as a repeat. A good answer was lost and the host had to ask again. And `onWindow` ignored its second argument, so any timer that reached it flushed the buffer, including the timer of a window that had already flushed on size. The next window's items went out early, in an extra Jev call.

  **Breaking:** the State and the Cmd now carry an identity, and `onWindow` takes the timer's Msg.

  - Changed in `@demlik/tea/jev`: `ClassifyBatchState` has two more fields, `launches` (how many batches have been flushed) and `window.number` (the number of the open window, or of the last one while none is open). `Batch` has a `launch` number. A batch is numbered when it flushes, and a Cmd's `key` is now `<launch>:<keys>` where it was `<keys>`, so a relaunch of the same keys is a different Cmd. A settle is taken only for the running launch its Cmd names.
  - Changed in `@demlik/tea/jev`: `onWindow(state, fired)` takes the Msg the window's timer sent (anything with an `id`), not an `at` number. A window's deadline `id` is now `<id>:window:<number>` where it was `<id>`, both from `subs` and from `subEntries`, and `onWindow` flushes only the window that `id` names. Change `onWindow(s.classify, m.atMs)` to `onWindow(s.classify, m)`. A host that still passes a number does not compile.
  - A log written before this release does not replay: its settles name a batch by its keys alone and its timers name no window, so neither is taken. That release's plain-State rewrite already stops an old run from resuming.
  - No export is removed. The verbs, the settle Msgs, the eviction tick and `answerFor` are the same.

- 7515712: `createClassifyBatch` (`@demlik/tea/jev`) no longer takes in an answer for a batch that is not running. `onBatchOk` wrote the answers of any settle it was given, so three things went wrong. A second copy of an answer, from a Cmd whose handler ran twice, kept the answers for another `ttlMs`. An answer that arrived after the batch was refused turned the refusal into an answer. An answer for an old batch answered keys that a newer batch was still asking.

  A batch is running from the flush that launched its Cmd until the first settle that answers it. `onBatchOk` and `onBatchErr` now return the same State and no Cmds for a settle whose batch is not running. No type changes. If you relied on a late answer overturning a refusal, add the keys again: a refused key stays re-addable.

- 7515712: **Breaking:** removed the `@demlik/tea/flow` subpath, and with it `runToTerminal` and `TerminalTimeoutError`.

  Write fan-out, batching and monitored steps as State and Msgs in your own machine's
  `update`. To wait for a machine to finish in a script, `observe` it until its State is terminal.

- 7515712: **Breaking:** removed the `@demlik/tea/idempotency` subpath (`createIntake`, `seen`, `remember` and
  the idempotency store).

  Keep the IDs you have applied in State or in your database, and check the ID before you do the work.

- 7515712: **Breaking:** removed the `@demlik/tea/work-queue` subpath (`workQueue`).

  Keep a queue as a list in your machine's State and change each item's status in `update`.

- 7515712: `convertDoLog(storage, machine, options)` on `@demlik/tea/do` moves a run kept by `doEventSourcedStore` into the log `eventSourcedStore(doJournal(storage), options)` reads, inside the same Durable Object, then deletes the old cells. It is temporary: convert every stored run once, then upgrade past it, because a later release removes it. Export an old run's step-by-step history first if you want it: the new log does not keep it. See [Convert every stored run once](https://github.com/kamp-us/tea/blob/main/packages/tea/docs/how-to/convert-stored-runs-once.md).

  With no old log the call reads one cell and answers `none`. Each step is written through the new store's own calls and passes its schemas, so a schema that upgrades an old shape upgrades the converted run too. A converted run keeps every Msg, a recording's provenance, and the State the run stopped at, stored as the log's newest checkpoint; a wake and every read of the current State start from it, so no old Msg is run through `update` again, even where today's `update` refuses it or gives another State. It does not keep the State after each earlier step or any step's Cmds, so it stays about the size of its Msgs (a 428-step agent run that was 3 MB came to 125 MB with a State per step and converts to about 4 MB). Converted Cmds ran under the old store, so none is owed: a run that stopped in a tool call or a model call resumes from its State. A log of bare Msgs is folded again with the machine. A conversion that stops part way carries on from its last step at the next call, and a log holding an oversized marker is refused and left as it is.

- 7515712: - `convertDoLog` refuses a run when it cannot decode a stored message and keeps every old cell, including when a bare message has a legacy `type` discriminant.
  - `convertDoLog` retains a moved bare snapshot as the new birth, resumes only its own writes, and passes recorded State and messages to the destination schemas in their stored form. It reads one legacy frame at a time, including multipart recordings.
  - **Additive (declaration only): `EventLogReaderOptions` gains an optional `streamCells`.** The old-log reader can yield multipart frames one at a time instead of assembling a whole page; `convertDoLog` turns it on. It shows in `ConvertDoLogOptions` through the `oldKeys` type it borrows, and nothing that already compiles changes.
- 7515712: **Breaking:** the agent's Model keeps only the model-call and tool-batch fields it reads, and a retry's wait is the same on every replay.

  - Changed in `@demlik/tea/agent`: `AgentState`. Its `resilience` and `compaction` slices no longer carry `circuit`, `bucket`, `cache` or `clockMs`, and a call in flight no longer carries `budget`. Its `tools` ledger no longer carries `items`, `waveDoneFrom`, `waveFailedFrom` or `joined`. What stays: `resilience.calls`, `resilience.retry`, and `tools.pending`, `running`, `done` and `failed`. Code that read a removed field no longer compiles; the agent never set any of them to anything but their starting value.
  - Changed with it, because their types hold `AgentState`: `AgentHost`, `AgentHostConfig`, `AgentHostWiring`, `agentIsResumable`, `autoBoot` and `createAgentHost` in `@demlik/tea/do`. Their names and calls are the same.
  - A saved Model that still has the removed fields loads, and drops them on its next step. A logged run's Msgs are unchanged, so an event-sourced run replays as before.
  - Fixed: the brain-call and summarize-call retry jitter was drawn from `Math.random` inside the reducer, so replaying a run computed a different `retryAtMs` than the run had. The jitter now comes from the run id, the call and the attempt, so a replay waits as the run did. Different runs still wait different amounts. The wait stays inside the same bounds as before: `jitter: "none"` waits are untouched, and `"full"` and `"equal"` waits still fall inside the same range.
  - Declaration only, same shape: `AgentTimerMsg`, `LlmFailMsg`, `LlmRunCmd` and `LlmSucceedMsg` in `@demlik/tea/agent` are now written out in the agent instead of through the internal resilient-call.

- 7515712: **Breaking:** the agent no longer writes checkpoints of its own, and `@demlik/tea/persistence` no longer exports the snapshot helper.

  - `createAgent` drops the `snapshotEvery` option, and with it the `snapshot_write` cell that `toMachine` required. The store already checkpoints a logged run: set `snapshotEvery` on `eventSourcedStore`, as before. `createAgent` now has two overloads, one with a compaction policy and one without. `AgentKnob`, `AgentToMachine` and `AgentCmd` each lose their snapshot type parameter (for example, `AgentCmd<P, TC, Compact>`), and `SnapshotInterpret`, `AgentSnapshotConfig` and `MonitoredRunCmd` are removed. `snapshot_write` is no longer a reserved tool name.
  - `createSnapshot`, `snapshotWriteDef`, `snapshotLoadDef` and the types `SnapshotConfig`, `SnapshotState`, `SnapshotKnob`, `SnapshotWriteCmd`, `SnapshotLoadCmd`, `SnapshotSavedMsg`, `SnapshotFailedMsg`, `SnapshotLoadedMsg` and `SnapshotLoadFailedMsg` are removed from `@demlik/tea/persistence`. They wrote a second copy of the State to a separate store every N steps. A logged store keeps the run itself and checkpoints it.
  - An agent's State no longer has `run.snapshot`. A saved State that still carries it loads and runs; the field is never read.

- 7515712: **Breaking:** an agent runs one loop. Stages and per-purpose schemas are removed; a pipeline is agents run one after another.

  - `createAgent` drops `stages`, `turnOf` and `schemas`. Every model call parses its answer with `agentTurnSchema`. `payloadOf` is now `(conversation, instructions, input)`, without the stage. The new `input` option is the user's request; it is stored on the State as `state.input` at `init` and at every `start`, beside `instructions`.
  - The `Stage`, purpose and outputs type parameters are gone: `AgentState<R>`, `AgentStateOf<R, D>`, `AgentMachineMsg<R>`, `AgentCmd<TC, Compact>`, `AgentKnob<R, TC, Compact, D>`, `AgentToMachine<R, TC, Compact, D>`, `AgentConfig<R, TC, Msg, D>`, `AgentConfigCore<R, TC, Msg, D>`, `agentEvents<R, T>()`, `createAgent<R, TC, Msg, D>()`, `AgentHost<R, Frame, M, D>`, `AgentHostConfig` and `AgentHostWiring` (both now start at `R`), and `createAgentHost<R, …>()`. `AgentStatus`, `AgentEndedStatus`, `AgentTerminalFailure`, `RunFailure`, `EndedRun`, `AgentLlmRunCmd`, `AgentLlmOkMsg` and `AgentLlmErrMsg` take no type parameters.
  - The handle loses `currentStage`. `LidPurpose` is removed. The brain call's purpose is always `"act"`, as it already was under `defineAgent`.
  - A run fails only by its own guards or the watchdog: `RunFailure`'s `stage` reason is removed.
  - The State's `run` no longer carries a stage queue (`stepStates`). A State saved before this version loads and runs: on its next step, the running stage it kept (the input, under `defineAgent`) moves to `state.input` and the queue is dropped.

- 7515712: **Breaking:** an agent can no longer be run as a tool with `agentTool`. To hand a job to another agent, call its `run(input)` inside an ordinary `tool()` handler and return what it answers.

  - Removed from `@demlik/tea/agent`: `agentTool`, `AgentToolSpec`, `AgentToolError`, `ChildFailureReason` and `ToolThrown`. `ToolThrown` was only `agentTool`'s return type; the `thrown` failure every tool can settle with is unchanged, and is part of `ToolError`.
  - The `child_failed` and `child_cancelled` failures are gone with it. A handler that calls a sub-agent decides what its own failure looks like: declare a tag in `err` and `fail` with it, or let a rejected `run` settle as `thrown`.
  - What `agentTool` added is not replaced: the sub-agent's run is no longer keyed by the parent call's `callId` under its own Store. A resumed parent re-runs the handler, which starts the sub-agent again unless the handler gives its `run` a Store it keys itself.
  - No saved Model changes.

- 7515712: **Breaking:** `compaction` on `defineAgent` takes one predicate, `compactWhen`, in place of five separate thresholds.

  - Removed from `DefineAgentCompaction` (`@demlik/tea/agent`): `afterTurns`, `afterContextTokens`, `afterInputTokens`, `afterImageBytes` and `afterImageCount`. The type is now `{ compactWhen, keepTurns? }`. `keepTurns` is unchanged.
  - `compactWhen(facts)` answers `true` to fold. `facts` is five plain numbers the agent measures before each brain call: `turns`, `contextTokens`, `inputTokens`, `imageBytes` and `imageCount`. The two token facts are `0` when the provider reported nothing, and after a fold, so a token threshold above zero never fires on a missing reading, as before. Several thresholds that used to be OR-ed are now one `||` in your predicate.
  - How to rewrite each removed option:
    - `afterTurns: n` becomes `compactWhen: (f) => f.turns >= n`.
    - `afterContextTokens: n` becomes `compactWhen: (f) => f.contextTokens >= n`.
    - `afterInputTokens: n` becomes `compactWhen: (f) => f.inputTokens > n`.
    - `afterImageBytes: n` becomes `compactWhen: (f) => f.imageBytes > n`.
    - `afterImageCount: n` becomes `compactWhen: (f) => f.imageCount >= n`.
    - Two or more together, such as `{ afterTurns: 20, afterImageCount: 8 }`, become `compactWhen: (f) => f.turns >= 20 || f.imageCount >= 8`.
  - Keep the predicate pure: it is asked again on replay, so it must not read a clock, a counter or anything outside `facts`.
  - A fold of fewer than two turns is still skipped, and no saved Model changes: the facts are computed from the conversation each time, and nothing new is stored.

- 7515712: Cut the parts of two internal bricks that nothing uses. The `./jev` saved State and its behaviour are unchanged: a run of `createClassifyBatch` over several batches saves byte-for-byte the same State as before. Fan-out lost its `join` Cmd, its `completion` Port and its `FanOutPorts` type; its one user, `createClassifyBatch`, never set a `join`. Resilient-call lost the `resilientCall` value with its `.cmd` and `.DEFAULT_NAME`, which only its own test read; `resilientCall` stays as the name of the knob's types. The `./jev` page now names the slice a Model keeps as `JevSlice`, not a name from `@demlik/tea/resilience` that was never exported there. `FanOutState` still carries `items`, `waveDoneFrom`, `waveFailedFrom` and `joined`, because a saved `./jev` State holds them.

  **Additive (declaration only):** `resilientCall.DefaultName` is now written `typeof DEFAULT_RESILIENT_NAME`, because the `resilientCall` value it was read from is gone. It is the same string type, so `JevFailMsg` in `./jev` and the other declarations that default to it compile unchanged.

- 7515712: **Breaking:** removed the `@demlik/tea/machine-viz` and `@demlik/tea/parity` subpaths.
  Import `toMermaid` from `@demlik/tea/devtools`. To check a refactor against a recorded
  run, record it with `recorder` and replay it with `replayTrace` from `@demlik/tea/persistence`.
- 7515712: **Breaking:** removed `@demlik/tea/extension`: `chromeStorageStore`, the `bridgeRuntime` / `bridgeClient` / `bridgeTabClient` bridge, the chrome-event Subs, `useBackgroundRuntime` and `createBackgroundRuntimeContext`, and `fakeChrome`. It had no user (ADR 0048). An extension that runs a machine writes its own `Store` over `chrome.storage` against the `Store` interface, and relays State to its popup or side panel with `observe`.
- 7515712: **Breaking:** an agent's tools are always the `tool()`s you declare. The hand-wired tool path is gone, and so are the names only it used.

  - Removed from `@demlik/tea/agent`: `fanOutInterpret`, `WiredToolCmd` and `WiredToolMsg`. `toolConcurrency` still overlaps a turn's tools; the agent does it for you.
  - `AgentMachineMsg` takes no type parameter now, and `agent_tool_ok` and `agent_tool_err` are no longer Msgs of an agent's machine. A tool settles through its own `<name>_ok` / `<name>_err`, which `tool()` declares. Write `AgentMachineMsg` where you wrote `AgentMachineMsg<R>`. A host that names the whole Msg union uses `DefinedAgentMsg<typeof yourTools>`, which is `AgentMachineMsg | ToolMsg<typeof yourTools>`; an agent with no tools now includes the router's `tool_rejected_ok` / `tool_rejected_err` in it.
  - `agentEvents` no longer projects a `ToolSettled` from `agent_tool_ok`. It reads a tool's own `<name>_ok` once you pass the agent's router: `agentEvents({ tools })`.
  - `agent_tool` is no longer a reserved tool name; it was reserved only for the settle Msg that is gone.
  - A State saved by an earlier version loads and runs unchanged. A host that dispatches `agent_tool_ok` or `agent_tool_err` now gets a refusal, and so does a replay of a recorded log that holds one.

- 7515712: **Breaking:** an agent can no longer keep a window of recent tool images with `media: { retain: { ceiling, floor } }`. Every image a tool result shows the model stays in the prompt until compaction folds it away. To bound image weight, fold with `compaction: { compactWhen, keepTurns }` and read the `imageBytes` and `imageCount` facts, such as `compactWhen: (f) => f.imageBytes > 4_000_000 || f.imageCount >= 8`.

  - Removed from `@demlik/tea/agent`: the `media` option on `defineAgent`'s config (`DefineAgentConfig`), and the third `media` argument of `renderPrompt`. `renderPrompt(prompt, partsOf)` renders every projected image.
  - `compactWhen`'s `imageBytes` and `imageCount` facts now count every image in the held tool results, the same images the prompt shows.
  - `resolveMediaParts`, `MediaReference` and the other content types are unchanged: a host still resolves its blob references at its model boundary.
  - No saved Model changes. The window was computed from the conversation each time it rendered; nothing was stored.

- 7515712: **Breaking:** a model call no longer carries a model id. The `model` field is gone from the request, from the `BrainStarted` event and from the `brain_started` lifecycle note, and a trace no longer names the model. `defineAgent` never set the id, so it was always `null`.

  - Removed fields on `@demlik/tea/agent` types: `LlmCall.model`, the `model` field of the `BrainStarted` arm of `AgentEvent`, and the `model` field of the `brain_started` arm of `AgentLifecycleNote`. Read the model's name from your own config instead.
  - `@demlik/tea/otel`: `traceAgent` names each generation span `chat`, and no longer sets `gen_ai.request.model` or `langfuse.observation.model.name`, because there was never a name to set. If you filter on the old span name `chat <model>`, filter on `chat`.
  - A Model saved by an earlier version loads and runs: the `model` field is dropped from each in-flight call and each `brain_started` note on the next step. A logged run's old records carry the field too; a schema that reads them can drop it (the retained-case example's record schema does).
  - Nothing else about `defineAgent`'s `model` changes: it is still `async (messages) => turn`.

- 7515712: **Breaking:** the client-prediction helpers are removed from `@demlik/tea`: `ack`, `initAck`, `NO_ACK`, `nextSeq`, `partitionByAck`, `reconcile`, `tagSeq`, and the types `Ack`, `AckPartition`, `Seq` and `SeqTagged`. They served optimistic client loops, not a durable run, and nothing in the repository used them. `foldMsgs`, the fold they were built on, stays: a client that predicts folds its unacknowledged Msgs over the server's last State with `foldMsgs(machine, state, pending)`, and keeps its own sequence numbers.
- 7515712: **Breaking:** removed `circuitBreaker`, `rateLimit`, `ttlCache`, `tokenRefresh`, `resilientCall`,
  `authedCall`, `retryToSuccess` and `RetryExhaustedError` from `@demlik/tea/resilience`. Only
  `deadline` stays there.

  The audit found that `resilientCall` draws `Math.random` inside `update` by default, can leave its
  breaker in `half_open` for good and advances on a late answer, and that `authedCall` starts one
  token refresh per concurrent 401. Keep the state your program needs in its own Model and fold it in
  `update`, with `@demlik/tea/retry-backoff` for the backoff arithmetic.

  `@demlik/tea/jev` adds `JevSlice<Q>`, the slice a jev ask owns in your Model, in place of
  `resilientCall.State<JevRequest<Q>, JevOk<Q>>`.

- 7515712: **Breaking:** the `restart` supervision strategy is removed. `supervision` takes `"stop"` (the default) or `"escalate"`, and `Supervision` and `SupervisionStrategy` lose `restart` and its `rehydrate` callback. `Supervision` no longer takes type parameters.

  `restart` replaced the State with one the host supplied after `update` threw. No message produces that State, so a log cannot replay it ([ADR 0049](https://github.com/kamp-us/tea/blob/main/.decisions/0049-a-log-store-keeps-messages-and-the-state-only-where-they-cannot-rebuild-it.md)). In Elm, `update` does not throw and nothing outside it sets the State. In Akka, a restart rebuilds the actor from its journal, which a tea wake already does.

  To upgrade: use `"escalate"`. The dispatch rejects with the throw, the run stays live, and the host decides what to do next. To move the run to a known State, dispatch a Msg that `update` handles.

- 7515712: **Breaking:** removed `saga`, `poller`, `reconciler` and `workflow` from `@demlik/tea/flow`, and the
  whole `@demlik/tea/paginate` subpath (`createPaginator`, the paginated walk, `iteratePages`).

  None had a caller, and the audit found that `saga`, `reconciler` and the paginated walk advance on
  a duplicate or late answer, and that `workflow`'s reducer is impure. Write the steps as State and
  Msgs in your own machine's `update`.

- 7515712: **Breaking:** `Store.save` takes the State and the Msg, and no third argument. `SaveBoundary` is removed from `@demlik/tea`, and `writeTrace` is removed from `@demlik/tea/persistence`. Only the recording Durable Object store read the boundary, and it was removed earlier in this release; `writeTrace` wrote a trace into that store. A store whose `save` declares a third parameter type-checks only when that parameter is optional, and then receives nothing there; one with a required third parameter, or one that imports `SaveBoundary`, no longer compiles. To keep a trace, use `recorder` and `replayTrace`, which are unchanged.
- 7515712: **Breaking:** the agent's model no longer streams. A model is `async (messages) => turn`, and nothing else. `defineAgent` no longer reads a model's arity.

  - Removed from `@demlik/tea/agent`: `StreamingModel`, `ModelStream`, `TurnChunk`, `isStreamingModel` and `DefinedAgentModel`. Write `PlainModel<AgentMessage, AgentTurn>` where you wrote `DefinedAgentModel`.
  - Removed the `onChunk` run option of `defineAgent(...).run`. A run option that names it does not compile.
  - A model that declares a second parameter, `async (messages, { onChunk }) => turn`, is no longer handed a sink. Take the one parameter and resolve the settled turn. Read what the run is doing from `onEvent`, which fires when a turn settles.
  - Saved Models are untouched: a chunk was never state.

- 7515712: **Breaking:** removed the `@demlik/tea/timing` subpath: `debounce`, `throttle` and the throttled input.

  Nothing in tea or its own examples called them besides a demo. Debounce a bursty source at the
  host before it becomes a Msg, or keep the last-seen time in State and compare it in `update`.

- 7515712: **Breaking:** a tool no longer has a durable timeout or retry. Bound or retry a tool inside its own handler instead. The model call keeps its `retry` option on `defineAgent`.

  - Removed from `@demlik/tea/agent`: `ToolResilience`, `ToolTimedOut`, `ToolRetryExhausted`, `ToolResilienceError`, `TOOL_TIMEOUT_TAG` and `TOOL_RETRY_EXHAUSTED_TAG`.
  - `tool()` no longer takes `timeoutMs` or `retry`. A spec that names one does not compile. Move the limit into the handler, for example by passing the call it makes `AbortSignal.timeout(ms)`, and `fail` with a tag you declared when you give up.
  - `timeout` and `retry_exhausted` are no longer in `ToolError`. An `onToolError` that handled them drops those two cases. `onToolError` now fires once per failed call, at the point the handler settles.
  - `ToolDef` loses its `resilience` field and `ToolRouter` loses `resilienceOf`. `AgentState` loses `toolResilience`.
  - A State saved by an earlier version loads and runs: its `toolResilience` is dropped on the next step. A call that was waiting for one of those retries is started again by the next `boot`, like any other call still in flight.

- 7515712: **Breaking:** the transcript collector is gone. To read what a run did, look at `state.conversation` while the run is live, or listen to `onEvent` and keep what you need.

  - Removed from `@demlik/tea/agent`: `transcript`, `Transcript`, `TranscriptOutcome`, `TranscriptSeed`, `TranscriptSnapshot` and `TranscriptToolResult`.
  - A collector you wrote with `transcript()` becomes a few lines in `onEvent`: push each `TurnSettled` event's `turn`, and its `nudge` when it has one. Seed it from the saved Model's `conversation` when the run is a resume, because a resumed process emits only its own events.
  - No saved Model changes.

- 7515712: **Breaking:** `doEventSourcedStore` is removed from `@demlik/tea/do`, with what only it used: `doEventLogReader`, `readTrace`, `RecordingUnavailableError`, `RestoreInterruptedError`, and the types `EventSourcedOptions`, `EventSourcedStore`, `EventLogHead`, `EventLogRange`, `EventLogReader`, `EventLogReaderOptions`, `FrameReadOptions`, `PersistedEvent`, `RecordedTrace`, `RecordingBreak`, `RestoreAttempt`, `StoredEvent`, `StoredFrame`, `EvidenceEncoding`, `FrameEvidence`, `FrameRefusal` and `LogFormat`. A Durable Object keeps a logged run with `eventSourcedStore(doJournal(ctx.storage), options)`. One whose run the old store kept converts it once, from a script that visits every object, with `convertDoLog(ctx.storage, machine, options)` before it opens the run with the new store: it moves the old run into the new log, and answers `none` after. Do not call it on every activation: a request that wakes the object would pay for the conversion, and a run nobody wakes would stay on the old format. `ConvertDoLogOptions`, `ConvertDoLogStorage` and `DoLogConversion` are `@experimental`, like `convertDoLog`.
- 7515712: **Breaking:** React inspector imports move from `@demlik/tea/devtools` to
  `@demlik/tea/devtools/react`. The debugging tools ship as experimental subpaths:

  - `@demlik/tea/devtools`: `toMermaid` draws a machine by running its pure update cells on sample States, and `diffState` and `formatDiff` list every cell two States differ at, in `replayTrace`'s path grammar.
  - `@demlik/tea/devtools/react`: `useMsgHistory`, `MsgLog`, `StateInspector` and `StateDiff`, React views over a run. React stays an optional peer; `./devtools` never imports it.
  - `@demlik/tea/devtools/styles.css`: the views' stylesheet, at the existing import path.

  `package.json` now marks `*.css` as having side effects, so a bundler keeps the stylesheet import.

- 7515712: **Breaking:** `createJevAsk` runs on the same call code as the agent's model call, so its retry wait is the same on every replay, and its slice is smaller.

  - Changed in `@demlik/tea/jev`: `createJevAsk` no longer takes a second `rng` argument, and no export is removed. A retry's jitter was drawn from `Math.random` inside the reducer, so replaying a run computed a different `retryAtMs` than the run had. The jitter now comes from the knob's `name`, the call's key and the attempt number, so a replay waits as the run did. Different keys still wait different amounts, and the wait stays in the same range: `jitter: "none"` waits are untouched, and `"full"` and `"equal"` waits fall inside the same bounds as before. A test that pinned the wait with `() => 0` now sets `jitter: "none"` in `retry` and reads the exact ladder step (200 ms, then 400 ms).
  - Changed with it: `JevSlice`. It keeps `calls`, `retry` and `clockMs`, and no longer carries `circuit`, `bucket` or `cache`; a call that is running or waiting no longer carries `budget`, and a call is never `idle` or `circuit_open`. Jev never set a breaker, a rate limit, a cache or a deadline, so none of them did anything. Code that read one of those fields no longer compiles.
  - A saved Model that still has the removed fields loads. The fields drop on the ask's next step, and a waiting call is re-issued at its saved time. A run's logged Msgs are unchanged, so an event-sourced run replays as before.
  - Declaration only, same shape: `JevAskCmd`, `JevSucceedMsg`, `JevFailMsg`, `JevTimerMsg`, `JevAskConfig` and `JevCmd` are now written out in `./jev` instead of through the internal resilient-call.

- 7515712: **Breaking:** the saved State of `createClassifyBatch` in `@demlik/tea/jev` is smaller, and a saved classify-batch run from before this release does not resume.

  - Changed in `@demlik/tea/jev`: `ClassifyBatchState`. It is now `window`, `pending`, `running`, `answers` and `failed`, and nothing else. `fanOut` and `cache` are gone: `fanOut.pending` and `fanOut.running` are `pending` and `running`, and `cache.entries` is `answers`, a record of `{ answer, expiresAtMs }` by key. The fan-out's `done` and `failed` lists (every settled batch, with its whole answer, kept forever), its `items` ledger, `waveDoneFrom`, `waveFailedFrom` and `joined` are not kept: nothing read them, and the answers they held are already in `answers`. Code that read one of the removed fields no longer compiles.
  - A classify-batch State saved by the previous release does not resume. It has no `pending`, `running` or `answers`, so the first verb that reads one throws, and its `fanOut` and `cache` would not be read anyway. Start the run again and add its items again. A run replayed from its first Msg rebuilds the new shape; a run restored from a saved State or checkpoint does not.
  - The verbs, the Cmd (`resilient_run`), the settle Msgs, the window timer (`deadline_exceeded`), the eviction tick (`cache_evict`) and `answerFor` are the same, and so is what they do: the same batches are asked in the same order, at most `concurrency` at once, an answered or in-flight key is never asked again, a failed key stays re-addable, and answers expire after `ttlMs`.
  - No export is removed.

- 7515712: - **Additive (declaration only): the fold and the laws are exported from `./testing/effect` and `./testing/pbt`.** Effect and fast-check users can import `foldEvents`, `Fold`, `Step`, `lawTrace`, `lawInvariant`, `lawTerminates` and `LawBreak` from their own testing entry with only their respective optional peer. The Effect law guide uses the Effect entry for the whole check.
- 7515712: **Breaking:** a log store keeps messages, and the State only at birth and at checkpoints ([ADR 0049](https://github.com/kamp-us/tea/blob/main/.decisions/0049-a-log-store-keeps-messages-and-the-state-only-where-they-cannot-rebuild-it.md)). A wake starts from the newest checkpoint and runs the messages applied after it through `update`, with no Cmd and no Sub.

  Before, every applied step stored the whole State. A State that grew made each step cost more than the last, and the store held a decoded State per step since its last checkpoint. An audit whose State grows to 6 MB over 300 steps stored 923 MB and peaked at 381 MB of memory, three times what a Durable Object gets. It now stores 18 MB and peaks at 19 MB, and an ordinary step writes about its message's size (20 KB there). A 2 MB State that changes a few bytes per step wrote 2 MB per step; it now writes 390 bytes.

  What changes for a program:

  - **`update` must be pure.** A wake runs it again on the messages since the newest checkpoint. In development each live step runs `update` twice and refuses a step whose two States differ.
  - **A wake runs the code deployed now** over those messages. Keep a Msg's case in `update` while a running run still has that Msg after its newest checkpoint: a wake that meets a Msg `update` no longer handles, or one it now ignores, is refused with `StoreRefusedError`.
  - **A State the store cannot encode is refused at the next checkpoint**, not at the step that made it.
  - **`logUpdates` takes the machine:** `logUpdates(machine, log, range?)`. It runs the log's messages through `update` from birth and resumes from the decoded State at each checkpoint.
  - **A log store does not hold the current State:** `load()` and `loadFenced()` on `eventSourcedStore` refuse. Read the runtime's State, or fold the log with `logUpdates`.
  - **`LogCommit.state` is present only where the commit stored a State:** a birth, or an applied step whose frame carries the newest checkpoint. It is the decoded State a wake starts from. An applied step without a checkpoint, and a receipt, answer without one. An applied record in `readLog` carries no `state`.

  Upgrading a running log: a log written before this reads unchanged. The State an old applied record carries is not read; every old checkpoint already stores the State, so the log wakes from its newest checkpoint like a new one. A log written by this version does not read on an earlier one, so do not roll back after a write. A host that copies an applied record's `state` into a new birth to compact a log must stop: applied records no longer carry one. Start a compacted log from a checkpoint's State instead.

- 7515712: `logState(machine, store)` reads a stored run's current State in one call, without waking it. It makes the read a wake makes: the newest checkpoint, then the messages applied after it through `update`. So it costs the same on a log of ten steps and of ten thousand, and a message `update` no longer handles, from before the checkpoint, is never run (a history read with `logUpdates` can still encounter it). A log nothing has written to answers `null`; messages admitted and not yet applied are not folded. A store that is not `eventSourcedStore` reads its whole log. Until now a caller folded `readLog()` from birth or woke the run to read its State.

  The "make a machine durable" how-to and the convert-once how-to name it, and `AGENTS.md` routes to it. The error a log store's `load()` throws now names it.

- 7515712: `logUpdates(machine, log, range?)` gives each row the Cmds its step started: `{ seq, event, state, cmds }`. They are the Cmds the log recorded for that step, read as written and never run again, so a machine that has changed since still shows what the run asked for at the time; a step that asked for nothing has an empty `cmds`, and so has every step `convertDoLog` wrote. Before this, a caller who wanted them read `log.records` and matched each applied record to its Msg by id.

  **Additive (declaration only):** the rows `logUpdates` returns gain `cmds: readonly C[]`. Code that reads a row, or holds one in a type that names only `seq`, `event` and `state`, compiles unchanged.

- 7515712: - Wake starts from the newest valid checkpoint, including legacy side-stream checkpoints, and refuses when the deployed identity would discard a previously applied message it must replay. `logUpdates` uses decoded checkpoint States and replays the steps between them.
  - **Additive (declaration only):** `LogRead` gains an optional `checkpoints` field. Full reads from `eventSourcedStore` include the decoded checkpoint States for history inspection.
  - `logState` reads the current committed journal head on every call. A `logUpdates` range folds only through its requested `toSeq`.
- 7515712: - **Breaking: `nextDelayMs` takes a seed or an `Rng`, and no longer falls back to `Math.random`.** A reducer that called it with no third argument drew its jitter from `Math.random`, so replaying the same Msgs scheduled a different retry. A reducer now passes a stable seed from State or a Msg; an effect handler that wants a fresh draw passes `defaultRng`.
  - **Fixed: the resilient-fetch example ignores a reply or retry tick for an older request.** Each fetch carries its attempt, so a late answer for an earlier fetch of the same URL no longer settles or releases the newer one, and a resolved non-ok response such as a 503 is a failure, not a success with the error page as its body. The React snippet copies the fix.
  - **Fixed: `drive` keeps the same descriptor the live engine keeps** when two subscriptions share an id, so a test and production produce the same Msgs.
  - **Fixed: devtools.** A State diff names the array index `replayTrace` names when an array grows or shrinks, and two phases whose tags sanitize to the same Mermaid id get distinct nodes.
- 7515712: - **Breaking: each retry wait gets its own timer ID.** Consecutive zero-delay waits can share a due time. The shared call slice records a sequence in State and includes it in the timer ID, so an earlier fire changes neither State nor commands. Hosts and tests that fire retry timers by hand should echo both `id` and `atMs` from the armed timer. Waits saved with the previous format can still resume.
- 7515712: Faults found in review of this release's agent, Jev and Durable Object code, each fixed where it started.

  - **Breaking: retry timer messages include the scheduled due time.** `deadline.Exceeded` carries the timer's absolute target in `atMs`. The shared call slice checks it against the current wait's `retryAtMs` before reissuing a call.
  - **Breaking: an agent drops a tool's answer that names no turn.** A tool's `<name>_ok` / `<name>_err` Msg now has to carry the Cmd back with its `id`, as the engine does for every Cmd the agent issued. One without it used to answer the call of its `callId` that was in flight, so a late answer built without the id could settle the wrong turn's call; it is now reported to `onError` as `identity-drop` and changes nothing. The agent, its Durable Object host and the resume path already send the id. A Msg you build by hand needs the `id` the Cmd was issued with, and a tool's `Cmd.define` schemas have to keep `id` in their input, `ok` and `err` shapes, because a schema that strips it makes every answer a drop.

  - **Breaking: model and summary answers must carry their call id.** The agent drops brain success and failure Msgs without `cmd.id` and compaction success and failure Msgs without `id`. Live engines report the drop to `onError` as `identity-drop`. When building a settle by hand, copy the id from the Cmd it answers.
  - **A replacement agent run can finish while the previous run's tools are still in flight.** Concurrent tool answers fold in Cmd-emission order within their turn. Detached work still counts toward runtime quiescence and shutdown.
  - **Breaking: a Jev ask settles only the call it issued.** `createJevAsk`'s Cmds, and so the `cmd` on its settle Msgs, carry an `id`, and `JevSlice` has a new `asks` count per key. `succeed` and `fail` take a settle only when its Cmd is the one that is out for its key now: a second copy of an answer, the answer of an earlier ask of a key that was asked again, the failure of an attempt the call has since retried, and a settle that names no call all change nothing. Before, each of them could end a call that was only backing off, spend an attempt it was owed, or overwrite the answer that had arrived. A hand-built `JevSlice` needs `asks: {}`, and a test that builds a settle Msg has to carry the Cmd it settles, with its `id`.
  - **Breaking: a key the classifier's `fallback` skips is marked failed, not left unseen.** A `fallback` returns a map keyed by the caller's own item keys, and no type holds it to naming every one. A key it left out was neither answered nor in flight once its batch settled, so `answerFor` read it as never seen and a host polling it waited for work that was not coming. It is now in `failed` with `{ _tag: "missing_answer", id: <key> }`, as a Jev reply that leaves a question out is, and the keys the fallback did answer are kept. A host that treats an empty `failed` as "the batch answered everything" now sees the gap.
  - **Breaking: `convertDoLog` deletes the old cells newest first, keeps the `provenance` option for a recording that kept none, and answers the whole step count.** A recording's own `provenance` still wins, but one that kept none gave `null`, and `null` replaced the `provenance` option, so the birth record said nothing. The old cells were deleted oldest first, and a recording's frames are deltas, so a call that stopped while deleting left the newest frames without the ones they need: the next call read them as `refused` and never finished. And `converted.steps` was the number of old cells the call read, so a call after a stop answered a smaller number, or 0, for a log whose every step was in the new one; it is now the number of steps in the new log.

  `LoggedStore.checkpoint()` documents what it answers: `true` when the log has a birth, a step has been applied since its newest checkpoint and no earlier call is still waiting, and `false` otherwise. It never meant "newly requested" when nothing was applied. Nothing about it changed.

  `./testing/effect` no longer reaches `vitest`: the loop both `drive`s share stepped through a module that imports its `expect`, so a test of an Effect machine under another runner could not load the entry. It needs `effect` and nothing else, as `./testing/pbt` needs only `fast-check`. `driveLoop`, which is not exported, no longer takes the `ctx` it only passed along.

  Emit agent start events for model and tool deliveries reissued from the durable log, so resumed model calls create generation and attempt spans. Close each span once if output masking throws during settlement.

- 7515712: `doJournal` is exported from `@demlik/tea/do`: pass it a Durable Object's `ctx.storage` and hand it to `eventSourcedStore` from `@demlik/tea/persistence` to keep a run's log in the object's own SQLite storage. `eventSourcedStore` takes an optional `provenance`, a plain JSON value saying what the run is (which run, which code revision, which inputs). It is written once, on the birth record, in the same write as the first State, and read back on that record from `readLog`. A store opened on a log that already has a birth writes nothing.

  **Additive (declaration only):** `EventSourcedOptions` gains the optional `provenance`, and the `birth` member of `LogRecord` gains the optional `provenance` it is read back on. Code that builds or reads these types compiles unchanged.

- 7515712: **Breaking:** the testing entries are three, split by the one optional peer each needs. `@demlik/tea/pbt` and `@demlik/tea/testing/promise` are removed; nothing in them is removed.

  - `@demlik/tea/testing` needs `vitest`. It keeps its helpers and now also has `drive` for the Promise engine (with `DriveResult`, `DriveTraceEntry`, `DriveOptions`, `DriveCtxArg`, `DriveRoundsExceededError`, `DriveNoHandlerError`, `driveTraceOf` and `DEFAULT_MAX_ROUNDS`), `foldEvents` with `Fold` and `Step`, and the laws `lawTerminates`, `lawInvariant` and `lawTrace` with `LawBreak`.
  - `@demlik/tea/testing/effect` needs `effect`. It keeps `drive` for the Effect engine and `arbSchemaGuidedSequence`. It also exports `foldEvents` with `Fold` and `Step`, and the three laws with `LawBreak`.
  - `@demlik/tea/testing/pbt` needs `fast-check`. It keeps the fold and laws, along with `arbMsg`, `arbMsgSequence`, `arbConstantMsg`, `arbRecordMsg`, `arbGuidedSequence`, `stubCtxThrowingProxy`, `msgTypeKeys`, `propertyTerminates`, `propertyInvariant`, `propertyTrace`, `PropertyFailure`, and `journalConformance` with its kit types.

  Upgrade: replace `@demlik/tea/testing/promise` with `@demlik/tea/testing`; replace `@demlik/tea/pbt` with `@demlik/tea/testing/pbt`.

- 7515712: An agent run no longer applies a tool's answer to a call of another turn. A model may reuse a call id from one turn to the next, and some providers restart at `call_0` every turn. The agent matched an answer to its call by that id alone, so a copy of turn 1's answer that arrived during turn 2 settled turn 2's call of the same id. The result of the wrong turn went to the model, and `ToolSettled` was projected for it.

  Every tool Cmd the agent issues now carries an `id` (the run and the turn the call was asked in), and the `<name>_ok` / `<name>_err` Msg carries the Cmd back. The agent's machine drops an answer addressed to another run or turn before any verb sees it, the same way it already drops a late model answer. A drop is reported to `onError` as `identity-drop` and projects nothing. Within one turn the ledger still matches an answer to its call by `callId`, so a second copy of an answer in its own turn is ignored as before.

  **Breaking:** the Cmd of a tool, and so the `cmd` on `<name>_ok` and `<name>_err`, has an optional `id`. This shows in `ToolInput`, in the Cmd `ToolRejectedCmd` stands for, and in `ToolSettlement`, which `outcomeOf` returns. `ToolRouter.toolOf` takes an optional second argument, `id`, which it writes on the Cmd. An answer whose Cmd names no `id` is dropped the same way, not matched by its `callId`; build one by hand with the `id` the Cmd was issued with. A test that compares the Cmds an agent issued to `toolOf(call)` now compares to `toolOf(call, id)`, with the `id` the agent wrote. Model settles without an id are also dropped. A run written by an earlier version with a tool or model call still in flight refuses to wake when replay reaches an applied answer without a call identity. Wake and `logState` report the offending record sequence in a `StoreRefusedError`. Drain or finish in-flight runs on the earlier version before upgrading.

- 7515712: An agent trace now shows every model call, including the summarize call a compaction makes. Each attempt of a call is its own span under it, and each call carries the model that answered.

  **Before this change:**

  - A model call that failed and was retried wrote one `chat` span. That span did not show the failures.
  - A summarize call wrote no span, so its tokens were missing from the trace.
  - No span carried a model name, which Langfuse needs to price a generation.

  **The new shape follows two published conventions:**

  - **The GenAI client inference conventions** ([`client-inference.md`](https://github.com/open-telemetry/semantic-conventions-genai/blob/main/docs/gen-ai/client-inference.md), in `open-telemetry/semantic-conventions-genai`).
    - They say the inference span "SHOULD cover the logical operation as observed by the caller, including automatic retries", until the answer arrives or the call fails or is cancelled.
    - They name the span `{gen_ai.operation.name} {gen_ai.request.model}`, or just the operation when no request model is known.
    - They put the model that answered on `gen_ai.response.model`.
  - **The [HTTP client spans](https://opentelemetry.io/docs/specs/semconv/http/http-spans/) rule:** one span for each attempt over the wire.

  So each model call is one `chat` span, which Langfuse shows as a generation. It runs from the first attempt to the answer or to the last failure, with the backoff waits inside it. Each attempt is a `chat.attempt` child span under it.

  **Breaking:**

  - **`@demlik/tea/agent`: `BrainStarted` now fires once per attempt.** It used to fire once per turn.
    - It fires on the first attempt, on each retry, and when a restarted process fires the call again.
    - It now carries `attempt`, counting from 1.
    - It also fires for the summarize call, with `purpose: "$compact"`.
    - A listener that counted turns by counting `BrainStarted` should count `TurnSettled` instead, or read `turn`.
  - **`@demlik/tea/agent`: two new events.**
    - `BrainFailed` carries `turn`, `purpose`, `attempt`, the `LlmErr` and `retrying`.
    - `CompactionSettled` carries `folded`, the `summary`, and the `usage` and `model` the summarize call reported.
    - Both are added to `AgentEvent` and `AGENT_EVENT_TYPES`. A `switch` over `AgentEvent` that the compiler checks for every case fails to compile until it handles them.
    - `sseFromAgentEvents` (`@demlik/tea/do`) passes them to the host's `toFrame` too. A `toFrame` that returns `null` for them streams nothing new.
  - **`@demlik/tea/agent`: the lifecycle notes on the agent's State changed.**
    - `brain_started` gains `attempt`.
    - There are two new notes: `brain_failed` and `compaction_settled`.
    - A recording made before this release no longer replays as an exact match of each step's State. Record it again.

  **Fixed: the run's token total left out the summarize call.**

  - `state.usage` used to add up the brain turns only. A compaction's summarize call is a model call the run pays for, and its usage was never added.
  - That made too low:
    - the total
    - the `done` arm of `status(state)`
    - the `done` status on `RunDone`
    - a token budget written as a `stopWhen` over `state.usage`, which is the bound the docs recommend
  - `state.usage` is now the sum of every model call that reported usage, including the summarize call.
  - The latest context size is unchanged. `compactWhen` reads it as `contextTokens` and `inputTokens`. It is still the latest brain turn's own reading, and a fold still clears it.
  - A run that compacts now reports a higher total than before, and a budget over it stops sooner.

  **Fixed: a token budget let one more brain call out after a summary went over it.**

  - The stop conditions were read only at turn boundaries, before the summary was made.
  - A summary that took the run over a `stopWhen` budget, or over `maxElapsedMs`, was followed by one more brain call.
  - The stop conditions are now read again once the summary is folded in, so the run stops there.

  **Fixed: a summarize call that gave up left its retry counter behind.**

  - After a summarize call ran out of retries, the next compaction started at the old attempt number and retried less, or not at all.
  - The counter now resets when a summarize call gives up, as it does when one succeeds. Every compaction starts at attempt 1 with its full retry budget.

  **Additive:**

  - **`AgentTurn` takes an optional `model`:** the name the provider gave for the model that answered. `agentTurnSchema` accepts it when it is a string. The tutorial's Anthropic adapter returns `response.model`. The OpenAI-compatible adapter in "Supply the agent's model" returns `completion.model`, and it now maps `completion.usage` too.
  - **`CompactionSummary` takes optional `usage` and `model`.** The summarize cell fills them from the turn the model returned.
  - **`LlmErr` takes an optional `type`:** a low-cardinality class of the failure.
    - It is written where the failure is caught, because the thrown error does not survive the log.
    - Its value is the first that applies: `deadline_exceeded`; `malformed_result` when the answer is not a turn or a summary; the thrown error's numeric `status` (for example `429`); its string `code` (for example `ECONNRESET`); its class name, when it is a named subclass of `Error`; otherwise `_OTHER`.
    - A failure logged before this release has no `type`, and reads as `_OTHER`.
  - **`@demlik/tea/otel`: the `chat` span is one model call.**
    - It carries the usage, the final status and `gen_ai.response.model`.
    - Its name is `chat`. It is `chat <model>` when `traceAgent` and `agentSpans` are given the new `model` option, the model the agent asks for, which also goes on `gen_ai.request.model`.
    - It is never renamed to the model that answered.
    - `tea.agent.attempts` counts the attempts this process saw.
  - **`@demlik/tea/otel`: each attempt is a `chat.attempt` client span under its call.**
    - Langfuse shows it as a `span`. It carries `tea.agent.attempt` and no `gen_ai.*` attribute or usage, so nothing is counted twice.
    - A failed attempt ends in error at Langfuse level `ERROR`, with the `error.type` above, the failure's reason as its status message, and `tea.agent.retrying`.
    - A call out of attempts ends in error with its last failure's `error.type`.
  - **`@demlik/tea/otel`: the summarize call has the same shape,** with `tea.agent.purpose: "$compact"` and its own usage and model.
  - **Additive (declaration only): `recorder` (`@demlik/tea/persistence`) and `historyTracker` (`@demlik/tea`) accept a runtime that projects events.**
    - Each gains a third type parameter, `E`, which defaults to `never`, and takes a `BootingRuntime<S, M, E>`.
    - Both read only `observe`.
    - Before this change, a runtime built with `events` (every `defineAgent` runtime spread from `wired`) was rejected as their argument by the type checker, and needed a cast.

- 7515712: **Breaking:** `@demlik/tea/do` drops two groups of exports.

  - **Duplicates of the root.** The effect ledger (`applyEffectEvent`, `emptyLedger`, `foldLedger`, `isOwed`, `pendingEffectsLedger`, `survivingEffects` and their types `DeliveryId`, `EffectConfirmed`, `EffectLedgerEvent`, `EffectOwed`, `OwedEffect`, `PendingEffectsLedger`, `PendingEffectsRecorder`) and idempotent effects (`appliedEffects`, `applyAppliedEvent`, `emptyApplied`, `foldApplied`, `idempotentEffect`, `isApplied` and their types `AppliedEffects`, `AppliedEffectsEvent`, `AppliedEffectsGuard`, `EffectApplied`, `EffectForgotten`, `EffectKey`, `IdempotentEffect`, `IdempotentOutcome`) were exported from both `@demlik/tea` and `@demlik/tea/do`. Import them from `@demlik/tea`.
  - **Presence.** `acceptPresenceSocket`, `broadcastFrame`, `presenceCount`, `registerHibernatableSocket`, `WS_READY_STATE_OPEN` and the types `AttachableSocket`, `BroadcastOptions`, `BroadcastReport`, `PresenceCtx`, `PresenceSocket`, `PresenceUpgrade` and `RegisterOptions` are removed. They were a socket helper for game rooms and shared documents, not for a durable run, and nothing in the repository used them. `broadcast` and `broadcastHibernatable` are unchanged.

### Patch Changes

- 23b0dca: The default deadline runner, and a timer that carries an absolute deadline (such as the batch classifier's window, on both the Promise and Effect engines), now waits until the clock reaches the deadline instead of firing up to a millisecond early. This keeps an agent's retry events in order and prevents a call's trace span from ending before its attempts. Tests that fake the scheduler must advance both the scheduler and the clock read by `Date.now()`.
- 7515712: Bound consecutive summarize failures in an agent run with `compaction.maxConsecutiveFailures` (default 3). The run keeps its transcript and emits `CompactionDisabled` once when the saved breaker trips. Check run guards before accepting a final answer or continuing after compaction, and preserve saved brain and summary retry deadlines on boot.
- 7515712: `stepHost` in `@demlik/tea/do` settles a re-POSTed result with one small ledger, and the internal work queue and idempotency libraries it was built on are deleted. No export changes and nothing a host sees changes: a `callId` is resumed once per run, a duplicate gets the same next step, a `resume` that throws leaves its `callId` open to be posted again, and two runs may share a `callId`. The ledger lives in the heap, as before, and an evicted object still settles a re-POST once more and leans on the durable checkpoint.

  The doc comments on `stepHost` and `DeferResumeHook.enqueue` now say what the code does: `enqueue` is called for every post whose resume has not landed yet, so it must be idempotent per `callId`. The old text said it was called at most once per `callId`, which the deferred path never did.

- 7515712: The "change a saved state's shape" guide gains a section for a logged run: an `eventSourcedStore` parses every record it reads with the schemas you hand it, so a schema that upgrades an old record before it parses reads a whole run written in an older shape (at boot, in `readLog` and in `logUpdates`) without rewriting what is stored. `AGENTS.md` routes to it.

## 0.40.1

### Patch Changes

- 0f24721: A retried `appendMessage` after a won conflict runs the message's cell again, as it did before 0.40.0.

  When a fenced store's `appendMessage` lands on the journal but answers with a conflict, and the store's owner retries the call once, the retry answers `appended: false` with the same entry. 0.40.0 read every `appended: false` as a repeat and skipped the fold, so the message stayed the first pending source: its cell never ran, and the next dispatch failed with `StoreFailed ... Commit requires the first pending source`.

  The engine now asks the store whether that message is still pending, and folds it when it is. A message the log already applied is still skipped, so a true repeat runs no cell. No published type changed.

## 0.40.0

### Minor Changes

- 4a07c0d: An Effect cell in a logged run can now save an answer on the log before it returns, and read back what an earlier run kept. `Cmd.answers(ctx)` on `@demlik/tea/effect` gives the cell `save(msg, part)`, which puts `msg` on the log as this delivery's answer `part` and succeeds once the log keeps it, and `kept(part)`, which is the answer the log keeps under `part`, or `undefined`. So a cell that does outside work in steps saves each step's answer before it goes on, and after a stop its rerun skips every step it already kept. The part is the answer's own id: a whole number of 1 or more, picked by the cell, so a rerun that sends its answers in another order keeps the same ids. A part the log already holds writes nothing. A part that is not a whole number of 1 or more, and a refused or failed admission, fail the cell as a defect. Outside a logged run `Cmd.answers(ctx)` is `undefined`.

  The Promise engine's handler gets the saving half through its third argument: `dispatch(msg, part)` puts the answer on the log under `part` and returns a Promise that settles once the log keeps it, so a handler can `await` it. A refused Msg returns nothing. The `Cmd.define` contract's check passes the part and the returned Promise through. A handler that never passes a part, or ignores what `dispatch` returns, runs as before.

  **Additive (declaration only):** `InterpretCell`'s optional third argument (`@demlik/tea`), and so every handler table built on it, is now `dispatch?: (msg: M, part?: number) => Promise<void> | void`, up from `(msg: M) => void`. A handler that calls `dispatch(msg)` and ignores the result compiles as before, and a hand-written `(msg) => void` passed in its place, as a unit test does, still fits.

- 4a07c0d: The `effect` peer range is now `^4.2.0`, up from `~4.1.1`. A project on any effect 4.x from 4.2.0 up installs tea with no peer clash; before, effect 4.2 clashed. This is the rule Effect's own packages use: `^` on the `.0` of the minor tea builds with. Tea imports nothing from `effect/unstable/*`, and Effect keeps strict semver for every other module, so `^` promises only what it can keep. effect 4.1.x is no longer supported: a project still on effect 4.1 now gets a peer clash from tea and needs to move to effect 4.2.0 or later.
- 4e355f4: **Breaking:** `applyCell`, `applyCellChecked`, `tryApplyCell`, `tryFoldMsgs`, `foldUpdates`, `foldMsgs`, `replay`, `replayTrace`, `drive` and `step` drop a Msg the machine's `identity` would drop under `run`. A machine whose replies carry the request they answer used to fold a late reply offline and keep its stale answer, while `run` dropped it, so a test that passed offline could behave differently in production. Now a late reply returns `[state, []]` from `applyCell` (the State it arrived in, no Cmds), is `Ok([state, []])` from `tryApplyCell`, and leaves a fold's State and Cmds as `run` leaves them. Only a Msg whose `ofMsg` names a different identity than `ofState` is dropped, and a Msg with no cell is still refused only if it is addressed to this instance, as in `run`. A machine without `identity` is unchanged. A host that guarded `applyCell` with `matchesIdentity` keeps working, and `matchesIdentity` stays for a host that must know before it steps whether a Msg will count, for example to write only the Msgs that transitioned to a log. A test that folded a mismatched Msg on purpose to reach a cell must pass the machine without `identity`: `{ ...machine, identity: undefined }` works for every function above, and `applyCell`, `applyCellChecked`, `tryApplyCell`, `tryFoldMsgs` and `foldUpdates` also take the bare cell table `{ update: machine.update }`. Those five now type their first parameter `CellTable<S, M>`, a new type export that adds the optional `identity` to `{ update }`, so a plain `{ update }` record still fits. A recorded trace never holds a dropped Msg (the recorder hears only committed transitions), but a hand-written trace that does now makes `replayTrace` report a divergence at that Msg.
- 3d9822a: **Breaking:** `foldEvents` and the guided fold behind `arbGuidedSequence` and `arbSchemaGuidedSequence` run each cell inside the dev checks `run` applies, as `replay`, `foldMsgs`, `drive` and `step` already do. In development the State is frozen before the cell and the result is checked after it, so a cell that mutates its State, or returns a Promise, a result that is not `[State, Cmd[]]`, or a Cmd that holds a function, now throws from `foldEvents` as it does under `run`. A machine that passed a property test only because those two folds skipped the checks now fails it, at the Msg that breaks the rule. The guided fold ends its Msg list at that Msg, so the runner's own fold meets the throw. Each `steps[].prev` and its entry in `Fold.states` is frozen, so a law that edits one throws; the final State is not frozen unless a step already saw it. `tryFoldMsgs` runs the same checks through the one step instead of its own copy, and a cell that breaks a rule still throws rather than coming back as a refusal. The checks compile out of production. A Msg `tryFoldMsgs` refuses (no cell) no longer freezes the State it was refused on, since the cell is looked up before the step.
- 2c46404: **Breaking:** a non-JSON stored record now fails `load()` and `readLog()` with `Invalid durable log object` instead of a raw `SyntaxError`; callers matching `SyntaxError` must handle the durable-log error instead. Journal drivers also gain an optional capability to return a bounded page with `Journal.read(stream, after, limit?)` and advertise it with `ranged: true`; `head` remains the stream's head. `memoryJournal`, `fileJournal` and the Durable Object SQLite driver honor the limit; other drivers remain compatible and readers cut the returned tail. The conformance kit adds K9 and K10 for ranged reads and limit validation, comparing refusal tags, operations and uncertainty rather than diagnostic wording. A host that spreads `memoryJournal()`, `fileJournal()` or `doJournal()` and overrides `read` inherits `ranged: true`: forward `limit` or drop `ranged`, otherwise K9 fails the wrapper. The history reader still returns correct rows when the wrapper drops the limit, but reads more entries. This widens the declarations of `Journal`, `FencedJournal`, `memoryJournal`, `fileJournal`, `eventSourcedStore`, `journalConformance`, `KitCase`, `KitResult`, `KitOptions`, `JournalKitFactory` and `JournalKitFixture`, all marked `@experimental`. Internal history pages account for sparse stretches and admission dependencies in the contiguous position span needed to resolve each page; the 50-row cost checks bound returned entries by twice that span plus three times the row limit. A cold `fileJournal` handle still scans the file once to learn its head; later pages read only their sparse-mark spans.
- 01ec9eb: `eventSourcedStore` wakes from its latest checkpoint and holds only the records after it. A machine that has run 10,000 transitions with a 16 KB State used to hold all 25,058 of its records while it ran, and a wake read all of them: 170.1 MB, past the 128 MB of a Durable Object. Now the store holds at most about 250 records, and a wake reads the newest record, the latest checkpoint and the records after it: 108 records and 0.75 MB at the same size, on a memory or a file journal, in three journal reads. `readLog()` reads the whole journal on every call, O(history).

  A checkpoint is part of its transition's own append, never a write of its own: the frame of the applied commit that crosses `snapshotEvery` carries the work still owed and the admissions not yet applied beside the State it already held, and every frame says where the newest checkpoint is. The log is the only stream a store writes, and the only one that carries the fence, so there is no checkpoint write to fail on its own and nothing that can make a store re-learn the log's head under a live writer. A missing or unusable pointer or anchor falls back to a whole-log read; a valid stale pointer replays a longer tail. Torn log bytes are still refused. Stored bytes grow by 0.67% at that size (170,138,090 to 171,285,658) in the same number of appends. A log written by an earlier version reads unchanged, once whole, and its first automatic checkpoint bounds every wake after it; older readers can read and continue writing this version's logs only until an expired caller id is admitted again. Once that repeated admission is written, 223bd4a3-era code refuses the log loudly: `readLog()` and `load()` reject with "Duplicate log source", and engine boot rejects with `StoreRefusedError`.

  The cadence counts applied commits, so a machine that only ignores or rejects messages never checkpoints and keeps those receipts in the tail, as before this change. A checkpoint frame carries the whole owed set, so its size grows with owed work; delta encoding is a later slice.

  **Breaking:** `LoggedStore.checkpoint()` no longer writes to a sibling stream: it asks for a checkpoint with the next applied commit and resolves `true` if one is now wanted, so a manual checkpoint adds nothing to a wake that the automatic cadence does not already bound. A crash before that commit leaves no manual checkpoint. What 0.39 and earlier wrote to the sibling stream is still read by a whole-log recovery.

  A repeated caller `id` is now told apart for a window, not for all of history: the messages consumed since the previous checkpoint, and at least the last `snapshotEvery` (default 100). A retry after a crash and a wake is inside it. A `commitStep` retry inside the same window returns the original commitment, reading its record from storage if a checkpoint dropped it; outside the window it is refused with an error naming the window. An older repeated admission is a new message and folds again, so a reducer must settle what an id stands for if duplicates can arrive later. The engine no longer keeps its own set of consumed ids: it folds a message exactly when the store reports it appended. A repeated answer to a delivery that is no longer owed is a no-op wherever its admission now lies; only an id never handed out is refused.

  `fileJournal` no longer keeps every record of a stream in memory. It keeps the newest few in a head-index deque with amortized O(1) eviction and a mark every 256, and reads behind them from the file; a handle scans each stream file once when it first opens it. `LogAppend.entry` of a repeat whose record a checkpoint dropped echoes the message you sent. `snapshotEvery` now documents what it bounds. `eventSourcedStore` stays `@experimental`.

- 90838a9: **Breaking:** `@demlik/tea/resilience` exports one thing for an authed call, `authedCall`, and the eight names it carried are gone ([ADR 0047](https://github.com/kamp-us/tea/blob/main/.decisions/0047-one-concept-one-export.md)). `authedCall(config)` builds the knob and its types ride on it as a type-only namespace.

  - `createAuthedCall(config, rng?)` is `authedCall(config, rng?)`.
  - `AuthedConfig` is `authedCall.Config`, `AuthedState<I, R>` is `authedCall.State<I, R>` and `AuthedCmd<I>` is `authedCall.Cmd<I>`.
  - `AuthedCall` (the knob's type), `liftAuthed`, `Unauthorized` and `UnauthorizedError` are internal.

  Before:

  ```ts
  import { createAuthedCall, type AuthedState } from "@demlik/tea/resilience";

  const ac = createAuthedCall<string, User>({ skewMs: 30_000 });
  type Slice = AuthedState<string, User>;
  ```

  After:

  ```ts
  import { authedCall } from "@demlik/tea/resilience";

  const ac = authedCall<string, User>({ skewMs: 30_000 });
  type Slice = authedCall.State<string, User>;
  ```

- 90838a9: **Breaking:** `@demlik/tea/resilience` exports one thing for circuit breakers, `circuitBreaker`, and the eight names it carried are gone ([ADR 0047](https://github.com/kamp-us/tea/blob/main/.decisions/0047-one-concept-one-export.md)). A breaker's verbs and default policy are the members of `circuitBreaker`, and its types ride on it as a type-only namespace.

  - `initCircuit()` is `circuitBreaker.init()`.
  - `canPass`, `onFailure` and `onSuccess` are `circuitBreaker.canPass`, `circuitBreaker.onFailure` and `circuitBreaker.onSuccess`.
  - `defaultCircuitPolicy` is `circuitBreaker.defaultPolicy`.
  - `CircuitPolicy` is `circuitBreaker.Policy`, `CircuitState` is `circuitBreaker.State`, and `CircuitConfig` (the knob of a resilient call) is `circuitBreaker.Config`.

  Before:

  ```ts
  import {
    canPass,
    defaultCircuitPolicy,
    initCircuit,
    onFailure,
  } from "@demlik/tea/resilience";

  let circuit = initCircuit();
  const [next, allowed] = canPass(circuit, defaultCircuitPolicy, Date.now());
  ```

  After:

  ```ts
  import { circuitBreaker } from "@demlik/tea/resilience";

  let circuit = circuitBreaker.init();
  const [next, allowed] = circuitBreaker.canPass(
    circuit,
    circuitBreaker.defaultPolicy,
    Date.now()
  );
  ```

- 90838a9: **Breaking:** `@demlik/tea/resilience` exports one thing for deadlines, `deadline`, and the fifteen names it carried are gone ([ADR 0047](https://github.com/kamp-us/tea/blob/main/.decisions/0047-one-concept-one-export.md)). A deadline's verbs are the members of `deadline`, and its types ride on it as a type-only namespace.

  - `deadlineSub(id, atMs, opts?)` is `deadline.sub(id, atMs, opts?)`.
  - `deadlinesSub(select)` is `deadline.subs(select)`.
  - `subscribeDeadline` is `deadline.subscribe`.
  - `subscribeWith(armTimer)` is `deadline.subscribeWith(armTimer)`.
  - `setTimeoutArmTimer()` is `deadline.armTimer()`.
  - `deadlineExceeded(id, atMs, name?)` is `deadline.exceeded(id, atMs, name?)`.
  - `deadlineMsgType(name?)` is `deadline.msgType(name?)`.
  - `nextTimer(list, nowMs)` is `deadline.nextTimer(list, nowMs)`.
  - `DeadlineSub<N>` is `deadline.Sub<N>`, `DeadlinesSub<N>` is `deadline.Subs<N>`, `DeadlineOpts<N>` is `deadline.Opts<N>`, `DeadlineExceeded<N>` is `deadline.Exceeded<N>`, `DeadlineMsgType<N>` is `deadline.MsgType<N>` and `ArmTimer<M>` is `deadline.ArmTimer<M>`.
  - `ResilientCallDeadlineConfig` is `deadline.Config`, and `DeadlineExceededError` is `deadline.ExceededError`.
  - `deadlines(list)` is internal. The `deadlines(state)` verb of a resilient call, a poller or a monitored run is unchanged.
  - `@demlik/tea/timing` no longer exports the type `ThrottledInputSettled`. It was `DeadlineExceeded` under a second name: write `deadline.Exceeded` from `@demlik/tea/resilience`.
  - `@demlik/tea/agent` no longer re-exports `subscribeDeadline`, `deadlineSub`, `deadlinesSub`, `DeadlineSub` or `DeadlinesSub`: import `deadline` from `@demlik/tea/resilience`.

  Before:

  ```ts
  import {
    deadlinesSub,
    subscribeDeadline,
    type DeadlineExceeded,
  } from "@demlik/tea/resilience";

  // subs: [deadlinesSub((s: State) => poll.subs(s.poll))]
  // run(machine, { subscribe: { deadline: subscribeDeadline } })
  ```

  After:

  ```ts
  import { deadline } from "@demlik/tea/resilience";

  // subs: [deadline.subs((s: State) => poll.subs(s.poll))]
  // run(machine, { subscribe: { deadline: deadline.subscribe } })
  // a Msg of the deadline: deadline.Exceeded
  ```

- 90838a9: **Breaking:** `@demlik/tea/resilience` exports one thing for rate limits, `rateLimit`, and the nine names it carried are gone ([ADR 0047](https://github.com/kamp-us/tea/blob/main/.decisions/0047-one-concept-one-export.md)). The token bucket's and the sliding window's verbs are the members of `rateLimit`, and their types ride on it as a type-only namespace.

  - `initBucket`, `refill`, `tryConsume`, `initWindow`, `record` and `remaining` are `rateLimit.initBucket`, `rateLimit.refill`, `rateLimit.tryConsume`, `rateLimit.initWindow`, `rateLimit.record` and `rateLimit.remaining`.
  - `TokenBucket` is `rateLimit.TokenBucket`, `SlidingWindow` is `rateLimit.SlidingWindow`, and `RateLimitConfig` (the knob of a resilient call) is `rateLimit.Config`.

  Before:

  ```ts
  import { initBucket, tryConsume } from "@demlik/tea/resilience";

  let bucket = initBucket(10, 5, 0);
  const [next, allowed] = tryConsume(bucket, Date.now());
  ```

  After:

  ```ts
  import { rateLimit } from "@demlik/tea/resilience";

  let bucket = rateLimit.initBucket(10, 5, 0);
  const [next, allowed] = rateLimit.tryConsume(bucket, Date.now());
  ```

- 90838a9: **Breaking:** `@demlik/tea/resilience` exports one thing for a resilient call, `resilientCall`, and the twenty-eight names it carried are gone ([ADR 0047](https://github.com/kamp-us/tea/blob/main/.decisions/0047-one-concept-one-export.md)). `resilientCall(config)` builds the knob, `cmd` and `DEFAULT_NAME` are its members, and its types ride on it as a type-only namespace. `@demlik/tea/jev` no longer re-exports `ResilientState`.

  - `createResilientCall(config, rng?)` is `resilientCall(config, rng?)`.
  - `runCmdDef(name?)` is `resilientCall.cmd(name?)`, and `DEFAULT_RESILIENT_NAME` is `resilientCall.DEFAULT_NAME`.
  - `ResilientConfig` is `resilientCall.Config`, `ResilientState` is `resilientCall.State`, `CallPhase` is `resilientCall.Phase`, `CallBudget` is `resilientCall.Budget` and `ResilientTimerMsg` is `resilientCall.TimerMsg`.
  - `RunCmd`, `RunCmdDef`, `RunErr`, `SucceedMsg`, `FailMsg`, `SettleMsg`, `SettleOutcome` and `SettleResult` are `resilientCall.RunCmd`, `resilientCall.RunCmdDef`, `resilientCall.RunErr`, `resilientCall.SucceedMsg`, `resilientCall.FailMsg`, `resilientCall.SettleMsg`, `resilientCall.SettleOutcome` and `resilientCall.SettleResult`.
  - `DefaultResilientName`, `ResilientRunType`, `ResilientOkType`, `ResilientErrType`, `ResilientDeadlineType` and `DeadlineNameOf` are `resilientCall.DefaultName`, `resilientCall.RunType`, `resilientCall.OkType`, `resilientCall.ErrType`, `resilientCall.DeadlineType` and `resilientCall.DeadlineNameOf`.
  - `liftResilience(state, result)` is internal. `liftSlice("resilience", state, result)` from `@demlik/tea` does the same.
  - `ResilientState` on `@demlik/tea/jev` is `resilientCall.State` from `@demlik/tea/resilience`.

  Before:

  ```ts
  import {
    createResilientCall,
    type ResilientState,
  } from "@demlik/tea/resilience";

  const rc = createResilientCall<string, User>({ retry: policy });
  type Slice = ResilientState<string, User>;
  ```

  After:

  ```ts
  import { resilientCall } from "@demlik/tea/resilience";

  const rc = resilientCall<string, User>({ retry: policy });
  type Slice = resilientCall.State<string, User>;
  ```

- 90838a9: **Breaking:** `@demlik/tea/resilience` exports one thing for a credential's lifecycle, `tokenRefresh`, and the twelve names it carried are gone ([ADR 0047](https://github.com/kamp-us/tea/blob/main/.decisions/0047-one-concept-one-export.md)). `tokenRefresh(config)` builds the knob, `init`, `cmd` and `refreshToken` are its members, and its types ride on it as a type-only namespace.

  - `createTokenRefresh(config)` is `tokenRefresh(config)`.
  - `initTokenRefresh()` is `tokenRefresh.init()`, `refreshTokenCmd()` is `tokenRefresh.cmd()`, and the `refreshToken` Cmd def is `tokenRefresh.refreshToken`.
  - `TokenState` is `tokenRefresh.State`, `TokenRefreshConfig` is `tokenRefresh.Config`, `Token` is `tokenRefresh.Token`, `RefreshTokenCmd` is `tokenRefresh.Cmd` and `TokenRefreshMsg` is `tokenRefresh.Msg`.
  - `TokenRefresh` (the knob's type), `TokenRefreshedMsg` and `TokenRefreshFailedMsg` (the two halves of `tokenRefresh.Msg`) are internal.
  - `npx @demlik/tea-codemod one-export` rewrites `createTokenRefresh` and `TokenState`.

  Before:

  ```ts
  import { createTokenRefresh, type TokenState } from "@demlik/tea/resilience";

  const tr = createTokenRefresh({ skewMs: 30_000 });
  const auth: TokenState = tr.init();
  ```

  After:

  ```ts
  import { tokenRefresh } from "@demlik/tea/resilience";

  const tr = tokenRefresh({ skewMs: 30_000 });
  const auth: tokenRefresh.State = tr.init();
  ```

- 90838a9: **Breaking:** `@demlik/tea/resilience` exports one thing for TTL caches, `ttlCache`, and the fifteen names it carried are gone ([ADR 0047](https://github.com/kamp-us/tea/blob/main/.decisions/0047-one-concept-one-export.md)). A cache's verbs are the members of `ttlCache`, and its types ride on it as a type-only namespace.

  - `initCache()` is `ttlCache.init()`.
  - `get`, `has`, `set`, `remove` and `evictExpired` are `ttlCache.get`, `ttlCache.has`, `ttlCache.set`, `ttlCache.remove` and `ttlCache.evictExpired`.
  - `cacheEvictionSub(name, everyMs)` is `ttlCache.evictionSub(name, everyMs)`.
  - `TtlCache<V>` is `ttlCache.State<V>`, `CacheEntry<V>` is `ttlCache.Entry<V>`, `CacheConfig` (the knob of a resilient call) is `ttlCache.Config`, `CacheEvictionSub` is `ttlCache.EvictionSub` and `CacheEvictionDeps` is `ttlCache.EvictionDeps`.
  - `cacheEvictionSubscribe` is `ttlCache.subscribe` (the runner you hand `run` for the eviction Sub) and `CacheEvictMsg` is `ttlCache.EvictMsg`. `cacheEvictMsg` is internal: the tick builds the Msg, a machine only matches on `cache_evict`.

  Before:

  ```ts
  import { get, initCache, set, type TtlCache } from "@demlik/tea/resilience";

  let cache: TtlCache<string> = initCache();
  cache = set(cache, "k", "v", Date.now(), 60_000);
  ```

  After:

  ```ts
  import { ttlCache } from "@demlik/tea/resilience";

  let cache: ttlCache.State<string> = ttlCache.init();
  cache = ttlCache.set(cache, "k", "v", Date.now(), 60_000);
  ```

- 0f4f6ef: **Breaking:** `@demlik/tea/work-queue` exports one thing, `workQueue`, and the twelve names it carried are gone ([ADR 0047](https://github.com/kamp-us/tea/blob/main/.decisions/0047-one-concept-one-export.md)). `workQueue(store)` builds the queue, its verbs are the members of what it returns, and its types ride on it as a type-only namespace. A queue's verbs are the same ten as before: `enqueue`, `claimNext`, `markDone`, `markFailed`, `markCancelled`, `retryItem`, `resetRunningToPending`, `removeItem`, `list` and `bindOutput`.

  - `createQueue(store)` is `workQueue(store)`.
  - `QueueItem<I>` is `workQueue.Item<I>`.
  - `QueueItemStatus` is `workQueue.ItemStatus`.
  - The type of the object `createQueue` returned is now named: `workQueue.Queue<J>`.
  - `EnqueueInput<I>` is gone: it was `I`, and `enqueue` takes the payload itself.
  - `enqueueOp`, `claimNextOp`, `markDoneOp`, `patchItemOp`, `removeOp` and `resetRunningOp` are internal. Call the queue's verbs instead: `q.enqueue`, `q.claimNext`, `q.markDone`, `q.markFailed`, `q.markCancelled`, `q.retryItem`, `q.bindOutput`, `q.removeItem` and `q.resetRunningToPending`.
  - The states that hold queue items (`SagaState`, `FanOutState`, `MonitoredRunState` and `IntakeState`) hold `workQueue.Item<I>`, where they held `QueueItem<I>`. The fields are the same; their declarations, and the declarations of the types that reach them (`AgentState`, `EndedRun`, `AgentHost`, `ClassifyBatchState`, `createIntake`), show the new name.
  - `queueAdapter` and `QueueAdapter<I>` are internal. They were the verb seam tea's own compositions fold a queue slice through, and no consumer or guide used them.

  Before:

  ```ts
  import { createQueue, type QueueItem } from "@demlik/tea/work-queue";

  const queue = createQueue<Job>(store); // store: Store<QueueItem<Job>[]>
  ```

  After:

  ```ts
  import { workQueue } from "@demlik/tea/work-queue";

  const queue = workQueue<Job>(store); // store: Store<workQueue.Item<Job>[]>
  ```

### Patch Changes

- 9fad181: `createAgentHost` (`@demlik/tea/do`): `host.result()` returns the Model of a run a guard stopped. A run that `maxTurns`, `maxElapsedMs` or an exhausted brain retry ended is `failed` but keeps `run.phase` at `running`, and the default `terminal` read only the phase, so `result()` answered `undefined` on every wake while `status()` and the `RunDone` event said `failed`. The default now reads the agent's own status: `done`, `failed` by either failure channel, or `cancelled`. A host that passes its own `terminal` is unchanged. A caller that polled `result()` for such a run and read `undefined` as "still running" now gets the failed Model: read `status()` to tell `failed` from `done`. `defineAgent`, `createAgent` and `agent.isSettled` already ended these runs and behave as before.
- 7aecef9: A host that answers its owed deliveries one by one on `eventSourcedStore`, `dispatch(msg, { answerTo: id })`, pays about the same per answer at 10,000 log records and 1,000 owed as at 100 of each. A boot reads the log at most once. It used to read it twice and copy the whole log again for every answer: at 10,000 records with 4 KB of State and 1,000 owed, an answer took about 48 ms and draining 1,000 took about a minute; it now takes about 0.07 ms.

  The engine now asks the store for what it needs (the State to boot from, the admissions still to fold, the deliveries still owed, the decision for an answer) and the built-in store answers from the projection it already keeps. `readLog` stays the public full copy of history, and a custom `LoggedStore` that offers no such answers is read through `readLog` and folded by the same rules as the built-in store, so a `readLog` that returns an inconsistent log (a receipt for a delivery that was never owed, say) now makes `ready` reject with `StoreRefusedError` where it used to boot. A store that wraps `eventSourcedStore` with a spread and overrides `readLog` to change what the engine sees now has to drop the engine's capability too, or the engine never reads that override.

  A run that `stop()` gave up on while its log was being read, or whose step landed after `stop()` gave up, now installs and tells the State the log holds, as a run on a snapshot store does: its `onBoot` handlers, listeners and observers hear it. It still starts no Sub, no handler and no store call. Before, a log run was silent there.

  `foldLedger`, and so `logLedger(await store.readLog())`, no longer copies the whole ledger for every event: 22 ms to 2 ms at 1,000 owed.

- e6b7d46: A work queue claims each job once and loses no update when callers overlap. `workQueue(store)` used to read the list, change it and save it with nothing between the read and the save, so two calls in flight at once both read the same list and the second save overwrote the first: `Promise.all([q.claimNext(), q.claimNext()])` claimed one job twice, and two `q.enqueue(...)` calls lost one job. Now every operation on one queue, `list()` included, runs after the one before it, so many workers can share a queue in one process. Over a fenced store (`{ fenced: true }` on `memoryStore` and `fileStore`) the same holds across processes: a save that loses the compare-and-swap reloads the list and runs the operation again, up to 8 times, then throws the last `StoreConflictError`. A queue the store holds but cannot read still throws `StoreRefusedError` and is never saved over. An unfenced store shared by several processes stays single-writer; pass `{ fenced: true }` to share a queue across processes. No export changes.

## 0.39.0

### Minor Changes

- b2c941e: **Additive (declaration only):** the function form of `driveToDone`'s `start` (`@demlik/tea/promise`) keeps every literal of the Msg it builds, so `driveToDone(handle, (booted) => ({ _tag: "start", worker: booted._tag }), isDone)` compiles with no return annotation. It used to widen the literals it returned to their base types (`"start"` to `string`, `1` to `number`) and fail. The builder is now its own type parameter, `B extends (booted: S) => M`, declared last with a default, so a call that passes the first type arguments explicitly is unchanged. A builder that returns a wrong tag, a wrong literal or a missing field is still refused, a class Msg keeps its private members, and the plain-Msg form is unchanged.

  **Breaking (an unreleased name only):** `driveOne` (`@demlik/tea/promise`), merged after 0.38.0, is removed before any release carries it, so no published version changes. It hosted one stored request on `run`, the long-running engine; a one-request step over a fenced store is planned as its own primitive that does not boot the engine.

### Patch Changes

- bf2b01e: docs(tea): a how-to guide turns an existing lifecycle (a status field and the writers that guard it) into one transitions machine, picks the host that owns the save, and deletes the old writers.

## 0.38.0

### Minor Changes

- 9ded419: **Additive (declaration only):** `runToTerminal` (`@demlik/tea/flow`) now accepts `run`'s optional `cancellation: { signal, cancel }` in its seed. The type comes from `PromiseRunOptions`, so a host can stop the machine from outside without patching the declaration. The runtime already passed the field on to `run`. When the signal aborts, the run folds `cancel`'s Msg the same way `run` does, and `runToTerminal` resolves with the State that Msg lands. A seed without `cancellation` behaves as before.
- dc97683: **Additive (declaration only):** `createAgent` and `defineAgent` (`@demlik/tea/agent`) take an optional `domain: { init, step }` whose pure `step` folds each settled turn, tool outcome, nudge and compaction (the `AgentDomainEvent` union) into a slice the Model keeps at `domain`, so every Store persists it, `replayTrace` replays it, `stopWhen` and `continueWhen` read it as `state.domain`, and a mid-run Model saved without it throws `MissingAgentDomainError`, while `createAgentHost` (`@demlik/tea/do`) and the agent's state types gain a `D` type parameter that defaults to `never`, under which the Model and the reducer are unchanged.
- 7093240: **Breaking (declaration):** `EventSourceFactoryOpts.onMessage` is now optional, and `EventSourceFactoryOpts.onError` is called with a third argument, `readyState`. A host that only passes these options compiles and runs unchanged. Code that calls the options' own callbacks breaks: `opts.onMessage(...)` on a value typed `EventSourceFactoryOpts` no longer compiles without a check that it is present, and a call to `opts.onError(event, sub)` with two arguments no longer compiles. A wrapper that forwards to such options must check `onMessage` and pass the third argument through.

  **Additive (declaration only):** `fromEventSource` receives named server-sent events and tells a closed source from a reconnecting one.

  - `events: { types, onEvent }` lists the SSE `event:` names a host receives. One `onEvent` maps each event's `type`, `data` and `lastEventId` to a Msg, or to `null` to drop it. A type the host does not list dispatches nothing.
  - `types` refuses the lifecycle names `"open"` and `"error"` (exported as `EventSourceLifecycleType`): in the type when `T` names them, and with a `TypeError` when `fromEventSource` is called with them as a plain `string`. `onOpen` and `onError` receive those events.
  - `onError`'s `readyState` (`"connecting" | "open" | "closed"`) lets a host tell a source the browser gave up on from one that is reconnecting, without holding the `EventSource`.
  - Cleanup removes every listener the runner added and closes the source. With today's options the runner behaves exactly as before.
  - New exports: `ServerSentEvent`, `EventSourceNamedEvents`, `EventSourceReadyState`, `EventSourceLifecycleType`.

- 92f3d57: **Breaking (`@demlik/tea/do`):** `FrameRefusal` gains `"oversized"`, the refusal a reader gives the marker a store writes in place of a frame too large for its row (`recording.maxRowBytes`). `StoredEventRefusal` and `RecordingBreak["reason"]` include it through `FrameRefusal`. A `switch` that handles every member of any of them and checks it is exhaustive no longer compiles. Add an `"oversized"` case: the frame at that seq was not kept, and a `RecordingBreak` with it carries `seq` and `bytes`.
- 7c7f0f4: `@demlik/tea/paginate` adds `iteratePages`, which walks a cursor- or keyset-paged API as a pull-driven async iterator that yields each page unchanged:

  ```ts
  for await (const page of iteratePages({
    firstCursor,
    fetchPage,
    nextCursor,
  })) {
    // per-page work
  }
  ```

  It interprets the paginator ops (`start`, `recordPage`) with backpressure off. Nothing is fetched before the first pull, the next page is fetched only after the loop body for the current one finishes, and a `break` or `return` ends the walk without reading the continuation. `nextCursor` returning `null` or `undefined` ends the walk; any other value, including `0` and `""`, is fetched next. A `fetchPage` rejection reaches the `for await` unchanged. Additive: no existing export changes.

- 989e798: **Additive (declaration only):** `RecorderOptions` (`@demlik/tea/persistence`, `@demlik/tea/parity`)
  gains an optional `window`, and `Trace` gains an optional `skipped`.

  `recorder` takes a `window` option that keeps only the last N transitions, so a flight recorder on
  a long-running machine holds O(window) msgs and State refs, however long the run. When a
  transition falls out of the window, the trace's `loaded` anchor moves to the State after it, so
  `replayTrace` still reproduces `finalState` from the kept msgs, directly or after
  `toJSONL` / `parseJSONL`. The new optional `Trace.skipped` counts the transitions before the
  anchor, and the JSONL boot line carries it. A trace or JSONL without it reads as 0, and a recording
  without a `window` writes the same JSONL as before. `window` must be an integer >= 1 and cannot be
  combined with a `sampleRate` between 0 and 1; `recorder` throws a `RangeError` otherwise.

- 270fd2c: **Breaking (`@demlik/tea/do`):** `StoredEventRefusal` gains `"part"`, and a store or reader whose `keys.eventPrefix` and `keys.parts` prefix each other (for example `eventPrefix: "@@es/"`) now throws at construction, the refusal a reader gives a cell stored in parts whose parts do not reassemble. A `switch` that handles every member and checks it is exhaustive no longer compiles. Add a `"part"` case: the cell's text is not all there, and a restore over it throws.

  **Additive (`@demlik/tea/agent`):** `AgentDomain` takes an optional `retain: { toolResult?, turnProvider? }` (`AgentRetention`). `step` still folds each settled event as it settled; the transcript then keeps the projection. `toolResult` shapes what `conversation.toolRecords` and the batch's fan-out results keep for a success (a failure is kept as it settled), and `turnProvider` shapes the `provider` a settled turn keeps in `conversation.turns`, in the run's `output` and in the brain call's settled result. A settle that folds nothing, such as a late model success after a cancel or a result for an unknown or already-settled call, projects nothing. Without `retain` the agent is unchanged.

  **Behaviour (`@demlik/tea/do`):** every value `doEventSourcedStore` writes is under 1,000,000 bytes of UTF-8. A snapshot or event cell at or over that bound is written as a versioned manifest at its own key and parts under `keys.parts` (default `@@es/part/`), in the same transaction as the meta cell, which also deletes the parts an earlier, longer value of the key left behind. Every read (restore, `readStoredEvents`, `readEvents`, `readFrames`, `readTrace`) reassembles the cell before it parses it. Cells under the bound are written and read exactly as before, so an existing log reads unchanged. A host that reads the raw cells with `storage.list({ prefix: "@@es/evt/" })` now sees a manifest for a cell in parts and must read through `doEventLogReader` instead; a host that deletes the log's keys by prefix must delete the `keys.parts` rows too. `keys.eventPrefix` and `keys.parts` must not prefix each other, or a store or reader built with them throws. A value that starts `@@es/cell:` and is not a version 1 manifest reads as refused (`part`). A log that has a cell in parts does not read on a build of `@demlik/tea` from before this change. `recording.maxRowBytes` stays an opt-in cap on what a recording keeps, not a storage guard.

  **Additive:** `fromTimeout` (`@demlik/tea`) takes an optional `ref` in its Sub's deps. With `ref: false` the pending timer is unreferenced, like `timeout.unref()`, so a Node process with nothing else to do exits without waiting for it, such as a CLI whose timeout only guards a step that may never finish. It defaults to `true`, and a timer that carries no ref, such as a browser's, is left alone.

  **Additive (declaration only):** `runToTerminal` (`@demlik/tea/flow`) accepts `run`'s optional `onError` sink in its seed, beside `cancellation`. The runtime already passed the field on to `run`. A handler still in flight when the run stops is discarded, and the sink decides what that discard does; with no `onError` the default sink warns about a discard and rethrows the rest.

  **Behaviour (`@demlik/tea/do`):** a recording frame is stored as a delta only when the delta is shorter than the evidence bytes it rebuilds (`{"state":…,"cmds":…}`), and its State is deflated only when the frame is stored whole. A frame whose delta is as long as those bytes or longer is stored whole, so a small State's frame can be whole where 0.37.0 stored the delta. A frame whose delta is shorter than those bytes but longer than the deflated whole frame is now stored as the delta, where 0.37.0 stored it whole. Every frame reads back to the same State and Cmds, and a log written by 0.37.0 reads unchanged. Measured over 60 frames of a large, churning State: 2,000 nodes at 5% churn store the same bytes as before, at 30% churn 1.30x, and at 60% churn 2.13x (deltas the old rule would have replaced with a smaller deflated whole frame), so a `maxRowBytes` budget sized near an old cell can now see a marker.

- 7806db1: **Additive (declaration only):** `retryToSuccess` (`@demlik/tea/resilience`) takes an optional
  `accept: (value) => boolean` that says whether a resolved value is a success, and
  `RetryToSuccessOptions` gains a type parameter `R` that defaults to `unknown`. A value `accept`
  refuses is retried on the same backoff ladder as a retryable throw and, when the budget runs out,
  is the `RetryExhaustedError`'s `lastError`. Leaving `accept` out keeps the old behaviour.
- dbba467: **Additive (declaration only):** `sseHub` (`@demlik/tea/do`) takes optional `SseHubOptions` and returns an `SseStreamHub`, an `SseHub` that adds `close()` and `closed`, so a host serves a whole live stream with no SSE plumbing of its own. `frame` maps an event to its `event:`, `data:` and `id:` fields (`SseFrame`), so a browser `EventSource` can listen by event name, and a field the format cannot carry throws `SseFrameError`; an event whose `frame` throws reaches no stream and no registered sink. `keepaliveMs` writes a `: keepalive` comment frame to each open stream on an interval the hub clears when that stream is cancelled or the hub closes, queues no further comment while a client is not reading, and must be a number above 0 and at most 2147483647 (`sseHub` throws a `RangeError` otherwise). `snapshot` is asked for the events a client that connects now receives before any live event, so a late client gets the snapshot and then live events with none lost or sent twice. `close()` ends every open stream (called from a registered sink, after the event being delivered has reached every stream), and a stream opened after it receives the snapshot and then ends. `sseHub()` with no options writes the same bytes as before, in the same delivery order across registered sinks and streams.
- 9187db7: **Breaking (call arguments change):** `StepTransport` and `ExecuteStep` (`@demlik/tea/do`) are now called with a second argument, `{ signal }`, and `RunStepLoopConfig.sleep` with `(ms, signal)`. A function that declares fewer parameters still fits, so implementations compile unchanged. Two kinds of code break. Code that calls such a value itself, such as a wrapper that forwards to an inner `ExecuteStep` with one argument, must now pass the second argument. A test double that asserts the exact call, such as `expect(transport).toHaveBeenCalledWith(request)`, now sees two arguments. `StepLoopMsg` gains a `deadline_passed` variant, so an exhaustive `switch` over it needs one more case. The injected `now` and `sleep` are called in the same sequence as before, except when the deadline timer fires.

  `runStepLoop` ends a drive with `deadline_exceeded` when `deadlineMs` falls due, even while a `/step` POST, a backoff or poll sleep, or `execute` is still pending.

  Before, the loop read the clock only between effects, so a transport that long-polled or a step that hung overran the deadline by the length of that wait. Now the drive runs `stepLoopMachine` with `run`'s `cancellation`. A `setTimeout` owned by the drive, armed at its first clock read for `deadlineMs - now()`, aborts the cancellation's signal. The runtime then folds a new `deadline_passed` Msg to `deadline_exceeded` and stops waiting on the work in flight. That Msg is recorded, so `replayTrace` of such a drive reaches the same final State.

  The `signal` handed to the transport, `execute` and `sleep` aborts at the deadline or when the drive is over. Pass it to `fetch` so the abandoned work stops. The timer is armed again for the remainder when it fires before `now()` reaches the deadline, and in parts for a deadline more than 2^31-1 ms away. It is cleared when the drive returns, so the process can exit as soon as it does. `deadlineMs: Infinity` arms no timer.

- 92f3d57: **Additive (declaration only):** a recording store keeps a windowed trace at its live sequence numbers, and keeps the rest of a recording when one frame is too large for a row.

  - `SaveBoundary`'s `init` case takes an optional `skipped`: the transitions the run applied before a moved anchor. `writeTrace` (`@demlik/tea/persistence`) passes a windowed trace's `Trace.skipped` there. `doEventSourcedStore` (`@demlik/tea/do`) opens an empty log at `skipped + 1`, with a snapshot of the anchor's State there, so each later step keeps the number the live run gave it and a restore folds only the steps after the anchor. The anchor frame is not a restored boot. A log written as bare messages takes the same offset with no frame. The store refuses, before writing anything, a negative or fractional `skipped`, one given to a log that already has frames, and any seq past `Number.MAX_SAFE_INTEGER`; `writeTrace` refuses a trace whose last step would pass it. `readHead` and the store find the first stored frame wherever the log starts.
  - The `recording` option takes an optional `maxRowBytes`. A frame whose key and encoded cell measure more UTF-8 bytes than that, or whose put the storage rejects with `SQLITE_TOOBIG`, is replaced by a small refusal marker at the same seq, and the next frame is written whole. A rejection of any other cell, and every other storage failure, still rejects the save. `onRecordingBreak` hears each marker with its `seq` and `bytes`, two new optional fields on `RecordingBreak`, and a hook that throws stops no later frame. A log with a marker is kept to be read, not resumed: no snapshot is written beside a marker, the meta cell names the first marker's seq, and `load()` refuses with the new `RecordingUnavailableError` naming it (a run's `ready` rejects with it as `StoreRefusedError.cause`). The log still takes appends, reads and deletion. Snapshots are written exactly as before. A refused `StoredEvent` carries the measured `bytes`, and `StoredFrame`'s `init` frame carries `skipped` at a moved anchor.
  - New `readTrace(reader, range)` reads a recording back as the `Trace` it was written from, `skipped` included, for `replayTrace`. It checks every seq up to the committed head and answers `{ _tag: "unavailable", seq, reason }` for a gap, a missing tail, a marker or any frame it cannot rebuild, never a prefix. New types: `RecordedTrace` and `TraceUnavailableReason`.

  Without `skipped` and without `maxRowBytes`, the store writes the same bytes as before.

### Patch Changes

- 73d9879: A defined agent's compaction settle is stamped by the run's clock. `agent.run({ clock })` now stamps the `compact_ok` Msg with the injected clock, as `DefinedAgentRunOptions.clock` documents, where it used wall time before. `machine(input)` is unchanged: a raw kernel run of it still stamps that settle with `Date.now`.
- 5d0fd80: Dev-mode `deepFreeze` returns a value that is already frozen without walking it again, the way
  Immer's `freeze` does. A machine whose state keeps earlier frozen states no longer re-walks the
  whole state on every transition, which cost hundreds of milliseconds per run in development and
  test builds. A value frozen only at its top level by caller code is no longer frozen below it.

## 0.37.0

### Minor Changes

- d89f4a6: `driveToDone` now rejects with the Cmd handler failure that left the run stalled, the same object, in place of `DriveStalledError`, and `onError` does not also hear it. Before, a handler failure that has no caller to reject at, a throw on a later hop or any throw or contract breach of a `Cmd.define`d handler, went to `onError` and the drive found nothing left to run, so the cause was lost. While `dispatch(start)` runs, the drive now holds such a failure and decides it at its one stall check, when that dispatch quiesces. A stall rejects with the first held failure, and every other one goes to `onError`, in order. A drive that resolves, or keeps waiting on a live Sub or Cmd, sends every held failure to `onError` at once. After that check nothing is held, so each failure is heard once, under its own phase, as soon as its outcome is known. The cost of holding is that a held failure is heard when `dispatch(start)` quiesces, not when it happens: a long start chain delays it (a throw on the second hop is heard after 303 ms instead of 2 ms when another hop runs for 300 ms), and a start chain that never quiesces keeps it held until the drive ends some other way, such as the quiescence cap or an abort. A store's refused save is not a handler's failure: it still goes to `onError` and the drive still stalls. A run you dispatch to yourself, with `run` and `dispatch`, is unchanged, and no export or signature changes.

  **Breaking:** a caller that tells a stall apart with `catch (e) { if (e instanceof DriveStalledError) log(e.state) }` no longer gets a `DriveStalledError` when a Cmd handler's failure caused the stall: it gets that failure as the handler threw it. Handle the failure in the same `catch`. `DriveStalledError` still names every other stall, such as one a store's refused save left.

  **Breaking:** a run with no `onError` whose settling State's Cmd throws on the first hop used to resolve without a sound, because the drive had already settled when `dispatch(start)` rejected. It still resolves, and the throw now goes to the sink, which with no `onError` is the default sink: it rethrows on a macrotask and ends a Node process. Pass an `onError` to keep the process alive.

- ae53a6b: `@demlik/tea/do`: `readFrames(range, options)` takes options. `{ evidence: true }` rebuilds each recording frame's State and Cmds, `{ evidence: "verify" }` checks that they rebuild without returning them, and `{ reverse: true }` reads the range from its highest `seq` down. A range that starts inside a run of deltas reads one page of the frames before it to find its basis. A frame that cannot be rebuilt is reported as refused, never thrown, and a delta after it is refused too. New exported types: `FrameReadOptions`, `FrameEvidence`, `FrameRefusal`.

  **Breaking:** `StoredEventRefusal` has two new members, `"basis"` (a delta whose earlier frame is missing) and `"checksum"` (evidence that does not rebuild). Code that switches over every `StoredEventRefusal` no longer compiles until it handles them. A read that asks for no evidence never yields them.

- 1a24ec3: `@demlik/tea/do`: `doEventLogReader(...).readFrames(range)` reads a log's cells as frames, in `seq` order. A log written as a recording has an `init` frame for each boot and a `step` frame for each applied Msg, each with the State after it and the Cmds the engine started for it, in the form `@demlik/tea/do` stores them. `readStoredEvents` and `readEvents` still yield Msgs only, for either format. New exported types: `StoredFrame`, `EvidenceEncoding`, `LogFormat`.

  **Breaking:** `EventLogHead` has a new field, `format` (`"messages"`, `"recording"` or `null` when the log has no first cell), and `StoredEventRefusal` has a new member, `"frame"`. `EventLogReader<M>` has a new required method, `readFrames`. Code that builds an `EventLogHead` by hand, switches over every `StoredEventRefusal`, or implements `EventLogReader<M>` by hand (a reader of your own, or a fake in a test), no longer compiles until it handles them. A log of bare messages reads as before.

- 64d1344: `@demlik/tea/do` exports `doEventLogReader(storage, opts)`, which reads a durable agent's event log head, committed sequence and events in a range without loading the agent, writing storage or setting an alarm.

  **Additive (declaration only):** EventSourcedOptions now extends EventLogReaderOptions; its fields are unchanged.

- a7ef3d6: `@demlik/tea/do`: `doEventSourcedStore` takes `recording: { provenance }`. A log it starts is written as a recording: an `init` frame for each boot, carrying `provenance`, and a `step` frame for each applied Msg, each with the State after it and the Cmds the engine started for it, stored whole or as a delta against the frame before it. Restore folds the step frames and skips the init frames, and `snapshotEvery` counts Msgs only. A log already written as bare messages keeps being written that way, and a recording stays one without the option. A recording whose last frames cannot be rebuilt does not stop restore, since the Msgs and the snapshot rebuild the State: the next frame is written whole as a new basis, and `onRecordingBreak` (default: a `console.warn`) hears which frames are broken. Read it with `doEventLogReader(...).readFrames`. A cell is a recording cell only when its text starts with a `tea` field of `recording/<version>`, so a store without `recording` restores the bare Msgs it wrote before, even a Msg whose own first field is `tea`. The one collision left is a Msg whose first field is `tea` with a value that starts `recording/`: it is read as a recording cell and refused. Restore reads only each cell's Msg, so a step whose evidence cannot be read still restores, and `onRecordingBreak` hears the frame; a cell that is not JSON still refuses the restore.

  **Additive (declaration only):** `EventSourcedOptions` gains the optional fields `recording` and `onRecordingBreak`, and `@demlik/tea/do` exports the type `RecordingBreak`.

- 69b45d4: `replayStoredTrace(machine, trace)` (`@demlik/tea/persistence`) replays a recording read back from storage, a `Trace<unknown, { readonly _tag: string }>` whose states and Msgs are plain data and not typed as the machine's. It folds and compares them as `replayTrace` does, and the result's states and Msgs are `unknown`. It trusts the recording to be the machine's own. `replayTrace` keeps its one typed signature, so `replayTrace(machineA, traceOfMachineB)` still fails to compile.

  **Additive (declaration only):** one new name, `replayStoredTrace`; `replayTrace` is unchanged.

- 69b45d4: `retryToSuccess` (`@demlik/tea/resilience`) and `runStepLoop` (`@demlik/tea/do`) take an optional `retryable: (error) => boolean`, default `() => true`. A failure it refuses ends the retrying at once, with no backoff sleep: `retryToSuccess` rejects with that error itself, not a `RetryExhaustedError`, and `runStepLoop` returns `gave_up` carrying it. `runStepLoop`'s `retry` is now an `AnyRetryPolicy`, so it also takes a duration bound (`maxElapsedMs`), measured on its `now()` from the first failed POST of a streak, or an unbounded budget; a count-bounded policy behaves as before.

  **Additive (declaration only):** `RetryToSuccessOptions` and `RunStepLoopConfig` gain the optional field `retryable`, and `RunStepLoopConfig.retry` widens from `RetryPolicy` to `AnyRetryPolicy`.

- 9e8e5e3: **Additive (declaration only):** `Store.save` takes a third optional argument, a `SaveBoundary`, that says which boundary the save is: `{ _tag: "init", cmds }` for the State `init` produced and the Cmds the engine starts for it (`[]` when a wake starts none), `{ _tag: "step", cmds }` for an applied Msg's transition and the Cmds it starts, or `{ _tag: "stop" }` for the flush at `stop()`. Both engines pass it on every save to a plain store, and the Effect engine's store wrapper forwards it. The boundary carries the Cmds; the State is `save`'s first argument. A store that keeps a recording reads the evidence there; every other store ignores it, so a `save(state, msg)` written before this still compiles and runs. A fenced store gets no boundary: `saveFenced(state, version, msg)` is unchanged, and the engine's fencing wrapper does not pass the boundary on. A wake that leaves the State unchanged makes no save, so no `init` boundary arrives for it.
- d282dfa: **Additive (declaration only):** `Cmd.define`, `runCmdDef` and `createResilientCall` accept a pure `settledCmd` projection that minted `_ok` and `_err` Msgs carry in place of the issued Cmd, and `createLlmCall` uses it to settle model calls with `input.payload` set to `null` while handlers, retries and later-answer checks still see the full prompt.
- 06ee491: `runStepLoop` (`@demlik/tea/do`) runs its decisions as a tea machine on `run`: when to POST, what a response means, when to run a step, retry, back off, give up, stop at the deadline or finish. The clock, the transport, the hands and the sleep are its Cmds. `@demlik/tea/do` exports the machine, `stepLoopMachine<R, I, O>()`, and its `StepLoopState`, `StepLoopMsg` and `StepLoopCmd` types, and `RunStepLoopConfig` takes `attach(runtime)`, called once with the drive's runtime before it boots. `recorder(runtime, { captureSteps: true })` then records a drive, and `replayTrace(stepLoopMachine(), trace)` (or `replayStoredTrace` for a recording read back from JSONL) replays it. The recorded Msgs carry the values each decision read: every clock read, each response, each failure and whether `retryable` allowed it, the result that was posted, and each sleep. The signature, the outcomes, the order of calls and the number of clock reads are unchanged. The machine decides on exactly the numbers you pass, and the recorded `start` Msg carries them. JSON has no `NaN` or `Infinity`, so a `deadlineMs` or a `retry` number that is `NaN` or infinite replays from the dumped trace, but may not replay from the text `toJSONL` wrote, which reads it back as `null` (`maxAttempts` of `NaN` or `Infinity` does not; a `NaN` deadline and a `NaN` `maxElapsedMs` happen to); `deadlineMs: Infinity` is the exception, because the machine holds it as `null`, "no deadline". Write a retry policy with no limit as `unbounded: true`, not as an infinite `maxAttempts` or `maxElapsedMs`.

  **Additive (declaration only):** four new names, `stepLoopMachine`, `StepLoopState`, `StepLoopMsg` and `StepLoopCmd`. `RunStepLoopConfig` gains the optional `attach` and two type parameters, `I` and `O`, that default to `never`.

  **Breaking:** two behaviours change.

  - Where tea's dev checks run (`NODE_ENV` is not `production`), the machine's State is deep-frozen before each reducer step, and the State now holds what the drive was handed: the result `execute` returned, a step's `input` once its result is posted, a failure that is a plain object, and the `config.retry` object (the shared `defaultRetryPolicy` from `retry-backoff`, process-wide, when you omit it). A caller that mutates one throws a `TypeError` where the loop it replaced let it. An `execute` that returns a shared accumulator and changes it on the next call rejects the drive, and so does pushing onto a returned result after the drive. Return a fresh value from `execute`. `done`'s `output` is not frozen, and a production build freezes nothing.
  - A drive is now one `dispatch`, and tea ends a `dispatch` that has run 100,000 follow-up Msgs with `QuiescenceTimeoutError`. The count runs over the whole drive: 3 Msgs for the start and the final answer, 3 for each step, 4 for each not-ready poll, and 3 for each failed POST that is retried (the failure, its clock read and its sleep). That is a drive of about 33,000 steps, or 25,000 not-ready polls, or a mix, where the loop it replaced had no bound. A caller that drives longer starts another `runStepLoop` with the same `executed` store, which does not run the steps it already ran.

- 69f0dae: `@demlik/tea/persistence` exports `writeTrace(store, trace)`, which writes a captured `Trace` into a `Store` as the boundaries a live run would have saved: an `init` boundary for the State the run started in, then a `step` boundary, with its Cmds, for each recorded transition. Into a store that records (`doEventSourcedStore` with `recording`) it leaves the same cells a live run on that store writes, provided `init` starts no Cmds (the recorder's boot observation carries none, so the `init` frame is written with `cmds: []`); a store that does not record keeps the Msgs only. It throws before saving anything when the trace has no starting State, holds Msgs but no steps (record with `captureSteps: true`), or has a different number of steps than Msgs. Use it to keep only a failed drive's recording.

### Patch Changes

- b65530f: `@demlik/tea` now depends on `fossil-delta` 2.0.0, a small package with no dependencies of its own. `@demlik/tea/do` uses it to store an event log's recordings, which a later release adds, so the install gains one package that nothing reads yet.

## 0.36.0

### Minor Changes

- f68c8e1: Bound Durable Object event replay to storage query ranges and pages of 128 rows.
  Fold events incrementally and discard historical commands in state-only folds.

  **Additive (declaration only):** `EventSourcedOptions` adds `restoreRetryLimit`
  (default 1) and `keys.restoreAttempt`. `EventSourcedStore` adds
  `getCommittedSeq(): Promise<number>`. The `@demlik/tea/do` entry exports
  `RestoreAttempt` and `RestoreInterruptedError`.

  Loads persist a JSON attempt record before expensive reads and clear it only
  on success. An initial attempt and one unfinished retry exhaust the default
  budget; later loads refuse without reading the snapshot or journal. Loads
  sharing a storage object and meta key are serialized. The runtime preserves
  typed refusal causes and never boots fresh after a rejected restore.

  **Breaking (restore behavior):** an unrecognized persisted snapshot or invalid
  sequence now refuses restore instead of falling back to full-history replay.
  Repeated load failures also exhaust the restore budget. Inspect and repair
  retained data before explicitly clearing the attempt record to allow recovery.

## 0.35.0

### Minor Changes

- 3e01480: Image and file parts can name a host-owned blob with a `reference` source containing `key` and decoded `byteLength`. Tool results can persist that reference while the model adapter calls `resolveMediaParts` with its own blob reader. Compaction still counts the image and its decoded bytes without loading the blob. Resolution preserves part order and leaves stored content unchanged; read failures reach the model call's retry policy.

## 0.34.0

### Minor Changes

- 1c59291: **Additive (declaration only)**: Agent authors can set `defineAgent`'s `media.retain` ceiling and floor to bound image-bearing tool results in a stepwise window. Prompt rendering and compaction image thresholds share the visible selection, so hidden screenshots no longer distort fold timing. Omitting `media` keeps all projected images as before.

## 0.33.0

### Minor Changes

- 2024a29: **Additive (declaration only)**: `createAgentHost` takes the machine's own message union as an inferred type parameter. Host authors can pass a `defineAgent({ tools: [...] }).machine(input)` result to it without casts or explicit type arguments, and the runtime handle keeps the tools' settle messages. The parameter defaults to `AgentMachineMsg`, so existing host type arguments compile unchanged. Runtime behavior is unchanged.

## 0.32.0

### Minor Changes

- 773f51c: **Additive (declaration only)**: Add independent `defineAgent` compaction options
  `afterInputTokens`, `afterImageBytes`, and `afterImageCount`. Each works alone;
  configured thresholds use OR and request one fold when any fires. Input tokens
  and image bytes use strict greater-than comparisons; image count uses at-least.
  Preserve `afterContextTokens` as the last brain turn's reported input plus output,
  including its at-least comparison, and preserve turn and retained-tail behavior.

## 0.31.0

### Minor Changes

- 48aaad9: **Breaking:** `createAgentHost().runtime()` now resolves once `agent_boot` is queued, not when the work it re-fired has finished, so a run parked on a tool nobody has answered no longer holds up a `/step` engine. A caller that read a finished run right after `await host.runtime()` now waits with `subscribe` or `status()`.

  **Breaking:** A host that dispatched `agent_boot` by hand beside `createAgentHost` to cover a `running` run now boots it twice. Delete that dispatch.

  **Breaking:** A `createAgentHost().runtime()` call still waiting when `reset()` arrives now rejects with a `DispatchDiscardedError` instead of resolving a stopped handle, and the build resumes nothing into the stopped runtime. A boot failure that races `reset()` is still reported to `onError` under `"boot"`; only the engine's own teardown refusal is not.

  **Breaking:** `createAgentHost()` refuses a call that overlaps a `reset()`. A second `reset()` while one is stopping the run, a `reset()` from inside `run()`, and a `runtime()` while a `reset()` is stopping the run now throw a `HostOverlapError`. `reset()` is a test and lifecycle seam for one caller at a time: await it before the next call. To stop a run, give `run` a `cancellation` signal and abort it.

- 48aaad9: **Additive (declaration only):** Add the optional `StepEngine.beforeResume` hook on `@demlik/tea/do`. An authenticated pull can return a terminal response before inline resume or deferred enqueue. Existing engines retain their current behavior when the hook is absent.

  Resume restored agents whose status is `running` as well as `suspended`, reissuing the existing outstanding model or compaction command through agent boot. Idle and terminal agents are not resumed. Document run-start deadline arming with the existing `durableTimer.rearm()` API.

  `createAgentHost`: `reset()` stops the run through the handle the host holds from the moment `run` returned it, so it resolves while a boot is still pending. Add the `HostOverlapError` class on `@demlik/tea/do`, thrown for an overlapping `reset()`. Add the optional `cancellation` option to the Promise engine's `run`: a `{ signal, cancel }` pair that stops a run the host holds. Once the signal aborts, the runtime queues the cancel Msg, starts no further Cmd and stops waiting on the handler in flight. A signal that is already aborted, or aborts while the store loads, settles the cancel before `ready` resolves, so `createAgentHost` re-fires nothing for a stopped run. `run` throws when it is given the option with a store that keeps a log. `bootResume` and `autoBoot` still resolve when the resumed work finishes.

  Removed: the private copy of the boot rule inside `defineAgent`. That helper was not a public declaration. `defineAgent` and the exported `agentIsResumable` now read one table, so a new status kind is a compile error there. `agentIsResumable` keeps its signature and now answers true for a `running` run.

- 719a1af: **Breaking:** Remove `EventSourcedStore.append` from `@demlik/tea/do`. Pass `doEventSourcedStore(...).store` directly to `run`; remove observer-based and manual pre-dispatch append wiring. The engine supplies each applied message through `save` and awaits its event write before commands run. Removing the old wiring avoids recording messages twice.

  Existing raw message logs, metadata and snapshot envelopes remain readable without rewriting. Snapshot cadence and the public event reader retain their formats.

  Removed: an unexported internal workflow wrapper that fed this store from `runtime.observe`. No export reached it, and the published `./flow` names are unchanged.

- 719a1af: **Breaking:** `doEventSourcedStore` refuses a write that was called before a later `load()` of the same log on the same storage. A `save` or `snapshotNow()` that reaches its write point after that `load()` rejects with `StoreConflictError` and touches no cell. Before, a save that `stop()` gave up on at `disposeTimeoutMs` and that landed late wrote over what the run that replaced it had saved, and nothing reported it. Every `load()` counts, one on the same store included, so a store that a host hands to each run it rebuilds is covered. The check runs on every run of the storage transaction callback, so a write that was rolled back and retried after a later `load()` is refused too. A save with no later `load()` behind it still lands, whether or not its run was given up on. The check is one generation per log in the isolate: nothing new is written to storage, and a log written before this change reads unchanged. `doStore` and a custom store are unchanged; a custom store that waits between being called and writing checks at its own write point, or is a fenced store.
- **Additive (declaration only):** `run` on `@demlik/tea/promise` takes an optional `cancellation: { signal, cancel }`. Once `signal` aborts, the runtime queues `cancel`'s Msg, starts no further Cmd, and stops waiting on the tool handler in flight. A signal that is already aborted, or that aborts while the store is loading, settles the cancel before `ready`. It is not available with a store that keeps a log: `run` throws.

  `defineAgent`'s `run({ signal })` now passes the same pair, so an abort while a tool handler never answers resolves the run `cancelled`, as its documentation already said. Before, it waited on that handler. On a store with `logged: true` it keeps its previous path.

  The deploy guide's stop is now this signal: one `AbortController` per run, a recorded stop aborts it on wake, and `StepEngine.beforeResume` answers a stopped pull after the cancel has folded.

- 719a1af: **Additive (declaration only):** `Store.save` receives an optional applied message. `FencedStore.saveFenced` receives the same optional context after the expected version. Existing implementations can continue to ignore it. Both engines await saving before starting commands; boot and final flush have no applied message.

### Patch Changes

- 719a1af: An agent's start for the `runId` its State already holds is now a no-op, in every phase: `start` and `agent_start` return that State and no commands. A retried or concurrent start no longer fires the first model call again, resets the run's usage, or clears a finished run's output. A start for a different `runId`, or on a State with no run, begins a run as before. `@demlik/tea/agent` is experimental, so this is a behavior correction.
- bbfaa18: `journalConformance` K5 no longer fails a driver at random on sub-millisecond timing. It failed whenever one append cost more than 3x at 10,000 records than at 10; SQLite measured 0.22 ms and 0.77 ms on CI and failed, though it truly appends. K5 now also requires that extra cost to be over 1 ms (`now` is a millisecond clock). K5 is a timing check on two sizes, so it still cannot see a whole-log read whose cost stays under 3x a large fixed cost per call (10 ms per call plus 1 µs per record is 2x), and it no longer sees one that adds under 1 ms in all, such as an in-memory scan.
- 719a1af: `stepHost` now takes the requests of one run in turn, after the token check, and keeps its settle ledger per run. A result posted twice, or a pull that arrives while the first post is still resuming, waits and then reads the State that resume produced, where it used to be answered from the State in the middle of it. A `resume` that throws no longer leaves its `callId` marked as settled, so the same post is tried again. Two runs no longer share a ledger, so a `callId` they share is settled in each. A request with a bad token still returns at once. The queue is private to one `stepHost` instance and does not order two hosts over the same run.
- e76c28e: The package ships AGENTS.md (an index of jobs to docs pages for coding agents) and a CLAUDE.md that imports it; a new how-to, Ignore an answer that arrives too late.
- 196289d: The reference shows the members of the journal and kit types (Journal, FencedJournal, JournalKitFixture and ten more) instead of an alias line.

## 0.30.0

### Minor Changes

- 6a2efa5: **Additive:** `continueWhen` on `createAgent` and `defineAgent` lets a pure rule refuse a turn without tools: return feedback to keep the stage working, or `null` to finish. Feedback is durable as `Conversation.nudges` (`Nudge` is exported), rendered as user messages, retained by the transcript collector and carried on `TurnSettled.nudge`. Refused finishes share the tool-drain turn boundary, including run limits and compaction. Older Models default missing nudges to an empty list. Compaction drops and reindexes nudges with their turns. Omit the gate to keep finishing on the first turn without tools. **Additive (declaration only):** The existing DO host signatures expose the widened experimental agent state and optional event feedback.

  **Fixed:** after a compaction fold, a later tool batch's results never reached the model. Tool records were stamped with the monotonic `turnCount`, which stops matching the turn index once turns fold, and the prompt renders records by turn index. Records now carry the producing turn's index, so post-fold tool results render after their turn.

- 5e74f38: **Additive (declaration only):** `DispatchOptions.answerTo?: DeliveryId` opts a later Cmd-builder answer into atomically confirming that delivery with its admission. Repeats of an atomic answer write nothing. If an ordinary canonical reply was admitted before a crash left its delivery owed, the first reply stands and the later call writes one existing confirmation record without folding another reply. Unknown ids and malformed new answers are refused before writing; corrected new answers may retry in the same activation. `answerTo` requires a log store and cannot be combined with caller `id`.

  The optional `LogMessage.answerTo` receipt uses protocol 3 when present. Ordinary frames and checkpoints remain protocol 2. Protocol-2 messages retain their previous meaning: any extra field named `answerTo` is ignored. Protocol-3 message frames require a positive safe-integer `answerTo` and the new reader; older readers refuse them. The journal and its drivers are unchanged.

- fd7b297: **Additive (declaration only):** Defined-Cmd handlers may return the standalone `owed()` marker: Promise handlers accept `Outcome<Ok, E> | Owed | void`, and Effect handlers succeed with `Ok | Owed`. A handler you already wrote compiles unchanged, and `Outcome` is unchanged. **Breaking (types only):** code that calls a typed handler itself and annotates the result with the old return type (`Outcome<Ok, E> | void`, or `Effect<Ok, E, R>`) must add `| Owed`; nothing changes at run time. Export `Owed` and `owed` alongside `Outcome`, and expose `logLedger` at the root for reading surviving deliveries.

  Returning `owed()` opts a logged invocation into ending without a Msg or automatic confirmation; later activations re-hand the same Cmd with the same delivery id. Without a log store it reports an interpret error. The marker stays in-process.

- be8836e: **Additive (declaration only):** `run` on `@demlik/tea/promise` and `@demlik/tea/effect` takes `boot?: "restored"` (`PromiseRunOptions`, `EffectRunOptions`). Not passed, a run behaves exactly as before. Passed, and the store holds a State, boot folds it through `init` but runs none of `init`'s Cmds, writes nothing while `init` returns the loaded State itself, and `stop()` skips its save only while the State is the one the store is known to hold (the loaded State, then the last State a save accepted; a refused save clears that, so the run flushes as before); a transition still saves before its Cmds run. A host that wakes on its next Msg can say "this start is a wake" without `init`'s Cmds running on every wake, and on a fenced store a wake that changed nothing takes no turn at the fence. With nothing saved, `init(null)` runs, its Cmds run and its State is saved. An `init` that returns another State than the loaded one has it saved, and still runs no Cmds. A store with a durable log, or no store, is unchanged.
- 58c7349: Add the experimental `rowStore(port, { parse, encode, fenced: true })` on `@demlik/tea/persistence`, with the `RowPort` and `RowStoreOptions` types. It is a fenced, deletable `Store` over one SQL row. tea imports no SQL library: the host binds a four-method `RowPort` (`read`, `insert`, `update`, `remove`) to its table and row id. State lives in the row's own columns through the host's `parse`, which answers the State or `refuse(reason)` and never `null`, and `encode`; the fence is the row's revision, and `saveFenced(state, n)` writes revision `n + 1` or throws `StoreConflictError` carrying both versions, where `actualVersion` is the revision a diagnostic read saw after the refusal. A port bound to the host's transaction makes the save part of it. With `boot: "restored"`, for an existing row, when `init` returns the loaded State itself (`Object.is`), no Subs or Cmd follow-ups dispatch additional messages, and storage succeeds, a one-Msg request costs one read and zero writes for a no-cell refusal, or one read and one write for an accepted transition. Birth and a changed State from init add a boot write. A failed save can add diagnostic reads and a final save attempt at stop. On a wake, restored init's Cmds do not run; on a birth, with nothing loaded, init's Cmds run. An insert always writes revision 1, so a row re-created after `delete()` starts again at revision 1. There is no unfenced form, and no log: a machine keeps pending work in its State.
- f0a5a8d: Publish the experimental `journalConformance` runner with `JournalKitFixture`,
  `JournalKitFactory`, `KitResult`, `KitCase` and `KitOptions` from `@demlik/tea/pbt`.
  Host authors can check their own journal drivers against K1–K8 with fast-check
  alone, read each case's result, and replay generated failures. The Vitest wrapper
  remains internal and `@demlik/tea/testing` still loads without fast-check.

### Patch Changes

- 898e329: Settle completed shutdown waits without leaving their losing timer Promises pending. Document per-call hosts that retain absolute deadlines in State and return the next wake time to the host. Unfinished Promise handlers still follow the existing bounded-stop contract.

## 0.29.0

### Minor Changes

- 410ddc4: Add the experimental `eventSourcedStore(journal, options)` on `@demlik/tea/persistence`. Hand it any journal driver plus the State, message and command schemas, and pass the result to `run` as `store`. A logged run saves each message before its step, commits State, owed work, the receipt and the automatic checkpoint as one append, runs `init` once at birth, and recovers committed State and stable delivery ids on wake. A manual checkpoint goes to a sibling stream. The store reads the driver when it opens and after a failed append; a loaded store makes no read.

  Publish the experimental `Journal`, `FencedJournal`, `JournalEntry`, `JournalRead`, `JournalAppend`, `JournalRefusal`, `JournalConflict` and `EncodedRecord` types on `@demlik/tea/persistence`, and `memoryJournal` on `@demlik/tea/mem`. A driver author uses the same contract types as the factory. The conformance kit stays internal: `journalConformance` is not exported from `@demlik/tea/testing`.

  **Breaking:** `memoryEventSourcedStore` is removed from `@demlik/tea/mem`. Use `eventSourcedStore(memoryJournal(), options)`. There is no facade and no reader for the Map-cell format 0.28.0 wrote; consumers pin their version until they adopt the replacement.

  A plain journal-backed store requires one active writer per stream throughout the loaded activation; concurrent plain writers can corrupt history. Pass a `FencedJournal` and an explicit `{ fenced: true }` to refuse a stale writer through the existing store-failure protocol. A fenced run requires `onError`, as before.

## 0.28.0

### Minor Changes

- ac7869f: The package now ships its `docs/` beside `dist`, so an installed copy holds the
  tutorials, how-tos, reference, explanations and the glossary. A page's links to
  the repo's decision records, patterns, examples and source are GitHub URLs,
  since the tarball holds none of those files.

  New how-to, "Find a wrong machine with a law": it finds an order machine that
  charges the wrong amount with `arbSchemaGuidedSequence`, `foldEvents` and
  `lawTrace` from `@demlik/tea/testing/effect`. `arbSchemaGuidedSequence` and
  `lawTrace` stay `@experimental`; `foldEvents` keeps the stable promise of the
  subpath. The glossary gains `law`, and an `Avoid:` line on `subpath` (door) and
  `battery` (battery layer). No export, subpath or tier changes.

- 409a63e: **Breaking:** `Machine.make` on `@demlik/tea/effect` refuses two `msg` declarations it used to accept, so a machine that compiled before can be refused. Each refusal is a compile error on the `msg` line. A plain Msg whose tag is a settled Msg name of a listed Cmd, such as `fetch_file_ok` beside the Cmd `fetch_file`, put two different Msgs in one update cell; the error names each such tag, and the fix is to rename the Msg. A Msg whose tag is not a literal (`Schema.String`, or a `Schema.TemplateLiteral`) made the update table accept any cell name, so a misspelled cell compiled and failed only when a Msg reached it; the error says every tag must be a literal, and the fix is to give the Msg a `Schema.Literal` tag. A Msg named like its Cmd without the suffix (`fetch_file` beside `fetch_file`) is still accepted. `make` keeps its one signature.
- 1b30788: The property-test entries now refuse a machine that lists two Cmds under one name, as `defineMachine`, `run` and `drive` already do. A machine written as a plain object, or a built one spread with a new `cmds`, can still carry such a list. `arbSchemaGuidedSequence` accepted it and answered every waiting Cmd of that name from the schema of the one listed last, so a law was judged on answers the machine could never receive and nothing said so. Now `arbSchemaGuidedSequence`, `arbGuidedSequence`, `propertyTerminates`, `propertyInvariant` and `propertyTrace` throw `CmdNameCollisionError`, naming the Cmd, before they draw or fold a list. It is a thrown breach, not a failed `Result` like `NoCmdsError`. Give each Cmd its own name, and list a def once.
- f0392ad: **Breaking (experimental):** replace `fileJournal<R>(dir, parse)` with the calls below.

  The new `fileJournal(dir)` call takes opaque Unicode text from its callers instead of a record-parser argument.
  The unfenced file journal takes no lock (it used to lock every append), so one writer per stream is the caller's precondition.
  `fileJournal(dir, { fenced: true })` gives the checked append, `appendFenced(stream, [encoded], expectedHead)`, under the existing `wx` stream lock.

  Append a nonempty batch with `append(stream, [encoded])` and use its acknowledged
  stored entries. Use `read(stream, after)` in place of `list(stream)`. Refusals are
  tagged data; a lost expected head is `journal_conflict`, and an unavailable lock
  is `journal_io` for `append` with `uncertain: false` and the lock's clear step.
  The listener and caller lock methods are removed.

  Stream file names changed to lowercase UTF-8 byte escapes, keeping letter case and Unicode normalization forms distinct on every volume.

  File appends add one complete batch frame instead of rewriting history. The file
  format changes from `{ seq, record }` lines to arrays of encoded strings, one
  batch per line; existing files need migration. Reads preserve an incomplete
  tail, and the next append repairs it. The contract, memory driver, optional
  memory fencing and shared conformance kit stay internal.

- 7a0ace3: Add `LoggedStore`, the neutral log declarations and `logUpdates`, plus
  `memoryEventSourcedStore` over a caller-owned serialized Map. Logged runs save
  messages before reduction, commit State and owed work atomically, initialize
  once at birth, and recover committed State and stable delivery IDs on wake.
  The durable ledger and receiver helpers are also available from the root;
  existing `/do` imports continue to work.

  **Additive (declaration only):** dispatch and dispatchOnce accept an optional
  caller `id`, and Effect handlers accept an optional invocation context for
  `deliveryIdOf`. Stores without a log retain their existing lifecycle and
  save-failure behavior. This slice adds no fenced, file or Durable Object log
  adapter and persists no timer decisions.

  Append individual records through an incremental projection instead of rewriting
  and revalidating history, and retain detached contract failures as owed work.
  With a log store, the program sees Msg, State and Cmd values as the store
  decoded them, both live and after wake.
  An ignored or rejected message saves a receipt, without rewriting State.

- f3e786e: A machine that lists two Cmds under one name is now refused, and the error names the Cmd. Until now the one listed last silently replaced the other, so a handler that returned the right answer saw it settle as `malformed_result`, far from the cause. `defineMachine` (and `Machine.make` on `@demlik/tea/effect`, which calls it) throws the new `CmdNameCollisionError` when the machine is built. A machine written as a plain object meets the same refusal when `run` or `drive` starts it, on both engines. The same def listed twice is refused too. `CmdNameCollisionError` is exported from `@demlik/tea`, carries `_tag` and the repeated `cmdType`, and is a thrown breach like `PortNameCollisionError`; give each Cmd its own name, or list a def once.

  `toolRouter` on `@demlik/tea/agent` now throws the same `CmdNameCollisionError` for two tools with one name, in place of its own plain `Error`.

- e328d1e: **Breaking:** the key that names a variant is `_tag`, where it was `type`. Every Msg, Cmd, Sub, State and semantic event carries `_tag`, and the core constraint is `{ _tag: string }`.

  It is the key Effect uses, so a `Machine.make` whose `msg` is a `Schema.TaggedUnion` now compiles, and `Schema.TaggedStruct`, `Match.tag` and `Data.TaggedEnum` fit a tea Msg as they are.

  ```ts
  // before
  type Msg = { type: "inc" } | { type: "add"; by: number };
  if (msg.type === "add") count += msg.by;

  // after
  type Msg = { _tag: "inc" } | { _tag: "add"; by: number };
  if (msg._tag === "add") count += msg.by;
  ```

  Rename the key where you write a Msg, a Cmd, a Sub or a State and where you read one. A cell of `update` keeps its name. A content part of an agent message (`{ type: "text", text }`) and a Jev question keep `type`.

  There is no alias, and nothing reads both keys. tea also converts nothing an older release saved. Section 17 of the migrate guide says what each kind of save does and where to rename the key if you need to keep one.

- d7c89d5: `matchesIdentity` answers whether the engine would let a message through a machine's identity filter or drop it. Hosts that step a machine themselves call it before `applyCell` to enforce the same rule as `run`.

## 0.27.0

### Minor Changes

- 2749e13: **Additive (declaration only):** `Machine.make` on `@demlik/tea/effect` exposes
  readonly `model` and `msg` properties with the original Effect schema references
  and inferred decoded types. Hosts can validate saved models and incoming plain
  messages through those references. Construction, boot and dispatch still perform
  no automatic schema decoding.

## 0.26.0

### Minor Changes

- d4a3cc8: **Additive (declaration only)** `observe` hands its observer a third argument, the Cmds the transition started: `runtime.observe((msg, state, cmds) => …)`, on the Promise and Effect engines. It is optional in the type, so an observer that takes two arguments, and a hand-written handle that calls its observers with two, still fit.

  **Additive (declaration only)** `./persistence`: a recorded step keeps its Cmds. With `captureSteps: true`, each `Trace.steps` entry (the new `TraceStep` type) carries `cmds`, and `toJSONL` / `parseJSONL` round-trip them. `replayTrace` compares each step's Cmds after its State, so a change that keeps every State but starts different effects diverges, at a path such as `cmds[0].total`, with `divergence.at` naming the Msg. `ReplayResult.cmds` holds the Cmds the current code starts for each replayed Msg, beside `states`.

## 0.25.0

### Minor Changes

- 2e66893: **Additive (declaration only)** `./persistence`: `replayTrace` tells you where a saved session parts from your current code. `ReplayResult` gains `states` (the State your code computes after each Msg), `divergence.at` (the first Msg after which it differs from the recording, when the trace was recorded with `captureSteps: true`), and `refusal` (the Msg your machine no longer has a cell for, the state it arrived in, and the Msgs that state accepts). A recorded Msg with no cell used to throw; it now comes back as `refusal`.

  **Fix** `./persistence`: `parseJSONL` keeps `steps` only when every step line carries a State. A JSONL recorded without `captureSteps` used to come back with one step, misaligned with its Msgs.

## 0.24.0

### Minor Changes

- 60e46a5: Add `Machine.make` to `@demlik/tea/effect`. Required `model` and `msg` Effect schemas supply the model and plain message types. Required `cmds` supplies commands and their settled messages; use `[]` for no commands. Optional `types` holds only `sub` and `ctx`.

  The maker returns tea's existing machine and uses schemas for types only. Core `defineMachine`, initialization and engine behavior stay unchanged.

- 162aa32: **Breaking:** `Cmd.define` from `@demlik/tea/effect` is now `Cmd.make`. Replace Effect-entry calls with `Cmd.make(name, { input, ok, err })`. The old name is removed with no deprecated alias. Schema checks, inferred types and list helpers stay the same. The neutral core's `Cmd.define` and `defineCmd` are unchanged.
- 5303bc0: `useMachine` from `@demlik/tea/react` now drives the Effect engine. Pass `runIn(runtime)` from `@demlik/tea/effect`, with your `ManagedRuntime`, as its `run`: `useMachine(machine, { run: runIn(appRuntime), ctx, interpret })`, where each `interpret` cell returns an `Effect` and each `subscribe` runner a `Stream`, within the services the runtime provides. One run starts per mount under Strict Mode, the Subs pause on an `<Activity>` hide, and a real unmount closes the run's `Scope`. A Msg sent before an async Layer is built waits and folds in order, and a Layer that fails reaches `onError` once under `phase: "boot"`. `runIn(runtime)` returns the same function for the same runtime. New on `@demlik/tea/effect`: `runIn`, `BridgedRun`, `EffectHandlers`, `EffectHandlerTables`; new on `@demlik/tea`: `HandlerFamily`, `HandlersFor`, `PromiseHandlers`.

  **Additive (declaration only):** `useMachine`, `UseMachineOpts`, `EngineRun` and `RunOptions` take a final type parameter that names the engine whose handlers `run` carries, defaulting to the Promise engine's, so no existing call needs editing. The Effect engine's handle now carries the State a restored `init` installed, so a page reloaded in the middle of work shows it while `init`'s Cmd runs on that engine too (#695). Closes issue 852.

## 0.23.0

### Minor Changes

- a0197a2: **Breaking change:** React hooks now hand event handlers a sender that returns
  `undefined` immediately. `useMachine` and `useRuntime` previously returned
  `[state, dispatch]` with `(msg) => Promise<void>`; they now return `[state, send]`
  with `(msg) => void`. `useRuntime` accepts booted runs from either engine, plus
  hand-built handles with `subscribe`, `getState`, and Promise-returning `dispatch`.

  `useBackgroundRuntime` keeps `{ state, dispatch }`, but its `dispatch` changes
  from `(msg) => Promise<void>` to `(msg) => void`. The context's `useDispatch()`
  and `useRuntime().dispatch` change the same way; Provider options now accept
  `onError` for transport failures under `phase: "follow-up"`.

  Remove awaits and `.catch` calls on hook senders and render the outcome from
  state. If host code needs completion, own the run and use its engine's
  `dispatch`, `idle`, or `done` (execute the Effects on the Effect engine).
  Step failures reach the run's `onError` once. A Msg held at unmount or sent
  after stop is reported as `DispatchDiscardedError` under `phase: "discard"`.
  Pass `{ onError }` to `useRuntime` for these discards and hand-built handle
  failures (`phase: "follow-up"`); background step failures keep their host sink.

- 3196d43: **Additive (declaration only):** `useRuntime` from `@demlik/tea/react` takes an optional selector, so a reader takes only its part of the model: `useRuntime(run, (model) => model.views[id])` re-renders on a run update only when that part changes. Pass `{ onError }` as the third argument when needed. No existing call needs editing: `useRuntime(run)` and `useRuntime(run, { onError })` return the whole state and the same returnless `send` as before. Closes issue 853.

### Patch Changes

- ad63422: Report a reducer's thrown error object to `onError` once under `"reduce"`, and a Sub runner's throw as it starts once under `"sub"`, when the Msg that caused it arrives through `tell` or a Cmd reply. Before, each was reported a second time under `"follow-up"`.

## 0.22.0

### Minor Changes

- 7ef3b24: **Breaking: a run on a fenced store must now be given an `onError`, or it does not compile.** Losing a fence is routine for a host that moves runs between processes, and with no `onError` the default sink rethrew the conflict and ended the process, along with every other run in it. ADR 0031 records the owner's ruling.

  The rule is the new `StoreAndOnError<S>` type, and it holds on `run` (both engines), `RunOptions`, `useMachine`, `createAgentHost`, a defined agent's `run`, and `agentTool`. To migrate, pass a sink beside the store:

  ```ts
  run(machine, {
    store: fileStore(path, parse, { fenced: true }),
    onError: (error, { phase }) => console.error(phase, error),
  });
  ```

  `useMachine`, `createAgentHost`, a defined agent's `run` and `agentTool` now take an `onError` too, because they had no way to pass one. `useMachine` reads the latest render's, so a sink passed inline does not replace the run. `AgentHostConfig` is now a type alias rather than an interface, so nothing can `extends` it; `AgentHostWiring` is the new interface for everything but the store and its sink.

  `doStore` called with options whose `fenced` is known only at runtime, such as a value typed `DoStoreOptions` or `DoStoreOptions | undefined`, now returns a store that may be fenced, as `fileStore` and `memoryStore` already do, so a run on it needs an `onError` too. The Promise engine's `run` options now have a name, the exported `PromiseRunOptions`, where the reference prints them.

  The type reads a store's declared type, so a fenced store assigned to a variable typed plain `Store<S>` still compiles with no `onError`. Such a run is refused at start instead, on both engines.

  The default sink does not change. A failing Sub on an unfenced run with no `onError` still ends the process.

- ed88ab4: **Breaking: a run on a store that is fenced at runtime, with no `onError`, is now refused at start on both engines.** The type already refused it, but a fenced store held in a variable typed plain `Store<S>`, or passed from JavaScript, got past the type and ran on the default sink, where a lost fence ends the process and every run in it. The Promise engine's `run` now throws at once, and the Effect engine's `run` dies, before anything is loaded or saved. The error names `onError`. ADR 0031 records the owner's ruling.

  To migrate, pass an `onError` beside the store. An unfenced store, or no store, still starts with no sink.

- 88d1b8b: **Breaking: a reducer throw under the default `stop` strategy now stops the run by itself, and `done()` fails with the throw.** `done()` used to wait forever, and the run stayed half open until the host called `stop()`. ADR 0033 records the owner's ruling.

  - The run stops the way a Sub failure stops it. The Msgs already in line fold first, then the Subs close, the final save runs, and on the Effect engine the run's own Scope closes. The Scope you ran it in stays open. A worker started with `spawn` leaves your table and its `notify` runs, so its parent hears `child_stopped`.
  - A `stop()` from the host afterwards, or closing your Scope, does nothing more: no second save, no second close. A host that already called `stop()` after a failed `done()` stays correct.
  - A host that kept using a run's Subs or Scope after a reducer throw, until its own `stop()`, now finds them closed. Move that work out of the run, or catch the throw with `escalate` or `restart`.
  - `done()` fails with what was thrown, for waiting and later callers. On the Promise engine it rejects with it. On the Effect engine it ends as a defect holding it, and `done()`'s type stays `Effect<S, StoreFailed | SubFailed>`, the same way a dispatch hit by that throw ends. `Effect.catchTags` does not see a defect, so read it with `Effect.catchDefect` or from the fiber's `Exit`.
  - On the Promise engine, a `done()` with no catch now raises an unhandled rejection in this case, which ends a Node process by default. Add a catch to every `done()` you do not await.
  - If a Msg already in line reaches a terminal State, that State is the answer for every caller and for `result()`. A terminal State saved before the throw keeps its answer too. If a Sub failure closed the run first, `done()` keeps the Sub's answer.
  - `escalate` and `restart` keep the run live and leave `done()` waiting, a Msg with no cell is still a refusal, and a plain `stop()` with no failure still leaves `done()` pending.

- 4fb39ef: **Breaking: `@demlik/tea` now needs `effect` `~4.1.1`, and a Sub failure on the Effect engine no longer closes the Scope you ran the machine in.**

  - The optional `effect` peer range moves from `^4.0.0-rc.0` to `~4.1.1`. It allows 4.1.x and refuses 4.0.x, the release candidates and 4.2, so a host on an older `effect` has to move with it.
  - A Sub that fails with an error it did not map to a Msg still stops its run and still reaches `onError` under `"sub"`. The run now closes a child Scope of its own and leaves the caller's open, so whatever else lives in that Scope keeps going, sibling runs included. Before, the failure closed the caller's Scope, and a finalizer there saw it as its `Exit`. That no longer happens: code that relied on the Scope closing to end its work must now wait on `done()`. All of this needs an `onError`: with none, the default sink still rethrows the failure and ends the process, along with every other run in it.
  - A Cmd handler or Sub runner that reads `Scope.Scope` now gets the run's child Scope, not the caller's. What it acquires, and any child it spawns under that Scope, is released with the run, as it was before when a Sub failed. A handler that wants something to outlive its run has to hold a different Scope.
  - `done()` now reports the failure. It used to wait forever. On the Effect engine it fails with the new `SubFailed` (`done(): Effect<S, StoreFailed | SubFailed>`), and on the Promise engine it rejects with the new `SubFailedError`. Both carry what the Sub failed with as `cause`, for waiting and later callers. The Msgs already in line fold first, so if one of them reaches a terminal State, that State is the answer for every caller and for `result()`. Otherwise `result()` stays `undefined`. On a fenced store that another run has taken over, a terminal State the store refuses keeps `StoreFailed` as its answer. Any other State answers with the Sub failure, and the refused final save still reaches `onError` under `"stop-save"`.
  - On the Promise engine, a `done()` with no catch now raises an unhandled rejection when a Sub fails, which ends a Node process by default. Add a catch to every `done()` you do not await.
  - A worker started with `spawn` behaves as it did: its Sub failure closes its own child scope, so `remove` and `notify` run. The parent's scope and the other workers stay up.
  - A parent's own Sub failure no longer stops its workers. Its scope stays open, they keep running, and `remove` and `notify` do not run until the host closes that scope. To stop the tree with the parent, wait on the parent's `done()` and then close its scope.

  Closing the caller's Scope still stops the run.

- 74b2db9: Property tests on the Effect engine no longer need their answers written by hand. The first two items below are experimental.

  - `@demlik/tea/testing/effect` gains `arbSchemaGuidedSequence`. It draws Msg lists for Effect's `Arbitrary.checkEffect`, and each answer comes from its Cmd's own Effect schema: an `ok` answer from `schema.ok`, an `err` answer with one of its `errTags`. Every answer answers a Cmd that was sent and not yet answered. A machine it cannot draw for gets a failed `Result`: `NoCmdsError`, `NotEffectSchemaError` naming the Cmd, or `NothingToDrawError`. It imports no fast-check.
  - The laws are plain check functions: `lawTerminates`, `lawInvariant` and `lawTrace`, with `LawBreak`. Each reads one `foldEvents` result and answers `null` or what broke. `propertyTerminates`, `propertyInvariant` and `propertyTrace` call them, with the same messages as before. `@demlik/tea/pbt` and `@demlik/tea/testing/effect` both export them.

  Stable, on the promise of the subpath that exports them:

  - `@demlik/tea/testing/effect` also exports `foldEvents`, `Fold` and `Step`, so an Effect test imports nothing from `@demlik/tea/pbt`. `Fold` is new on `@demlik/tea/pbt` too, as the named return type of `foldEvents`.

  **Additive (declaration only):** `foldEvents` on `@demlik/tea/pbt` now declares its return type as `Fold<S, M, C>`, the same four fields it returned before under no name. No existing call needs editing.

- bde3d30: A leftover file lock no longer hangs a write forever. The fenced `fileStore` and
  `fileJournal` now steal a lock whose holder is proven gone: an empty one older
  than a short grace period, one from an earlier boot of this machine, or one whose
  process is dead. Any other lock is waited on for up to 10 seconds, and then the
  write rejects with a new `FileLockTimeoutError` from `@demlik/tea/node`, which
  names the lock file.

  A lock from another host is never stolen, because that host may be live on a
  shared volume. Restoring a folder onto a new machine can therefore end the first
  write in that error; once the old machine is known to be gone, delete the file.

  Lock files now record the writer's host and boot as well as its process id. The
  old format, a bare process id, is still read.

- e608bdd: `agentSpans` and `traceAgent` (`@demlik/tea/otel`) take an optional `parent` context. Give it a span the host already has open, as `trace.setSpan(context.active(), span)`, and every run starts under that span, in the host's trace, with its brain and tool spans below it. A host that traces its own work no longer has to wrap the `Tracer` to get an agent run into its trace.

  `parent` wins over `traceIdOf`: when both are given, `traceIdOf` is never called. With a `parent`, keeping one trace across a kill is the host's job. Without one, nothing changes: same trace ids, same detached parent, same spans.

- c77558e: `propertyInvariant` and `propertyTrace` (`@demlik/tea/pbt`) take a check returning `boolean | string | null`, so a check holding several laws can say which one broke. `true` and `null` hold. `false` and any string fail, and an empty string fails. A string lands in the thrown error's message beside the shrunk list, on both fast-check majors. A check returning a plain boolean, or one that throws, behaves as before. `propertyTerminates` does not change.

  **Additive (declaration only):** the check's return type is wider. No existing call needs editing and no existing seed draws anything new.

- a71d425: `@demlik/tea/pbt` now holds across the whole fast-check peer range, and tea's tests and typecheck run on 3.0.0, 3.23.2, 4.0.0 and 4.10.2. On the oldest 3s, a failing runner no longer carries a `cause` `fc.assert` would not give, and a check's reason appears once in the message.

  **Additive (declaration only):** `PropertyOpts` does not take fast-check's `plugins` on any version. Only the newest 4s, such as 4.10.2, have that setting, so it could not work across the range. The published `PropertyOpts`, in tea 0.21.0, does not take it either, so no existing call needs editing and no existing seed draws anything new.

- 076c8db: **Breaking (stable tier, `@demlik/tea/pbt`):** the cells of `arbGuidedSequence` change shape, and a cell no longer takes the state. `outside` holds an arbitrary per Msg type, and `answers` holds `{ draw, make }` per Cmd type, where `make` gets the Cmd really sent. A cell that reads the state can't shrink its value. The old shape could only ever throw, so no working call breaks.

  `arbGuidedSequence` now works, where it used to throw "not implemented". It draws Msg lists in which every answer answers a Cmd that was sent and not yet answered, so a law that something must happen can be checked on random lists with `propertyTrace` or `propertyTerminates`.

  It draws blind picks and values first, then folds them through the machine to give each pick its meaning, so a shrink can delete any event and the rest still make a valid list. An event whose Msg the state at that point refuses is dropped, in either update form, and a Cmd whose answer was refused keeps waiting. It needs no `machine.cmds`: what waits is read from what the reducer sent. `AnswerCell` and `GuidedCells` are new type exports.

- c77558e: A property run (`@demlik/tea/pbt`) can say what its lists reached, so a cut path can't stay green.

  - **`failOnNeverActed`, a new option on `propertyTerminates`, `propertyInvariant` and `propertyTrace`.** It fails a run whose laws all held when a Msg type never acted, with a `PropertyFailure` naming each such type. A type never drawn fails it too. Off by default. A deep path needs a `maxLength` well past its depth as well as `size: "max"`. Lists too short to reach a healthy machine's deep state name that healthy path as never acted, in the same report a cut path gives: at the default `maxLength` of 30, a state 20 steps deep on 6 Msg types drawn evenly fails this way. Allow about the depth times the number of Msg types, here `maxLength: 120`. The option stays out of any run given a non-empty `path`, so drop `path` to have it check again. A path with a colon, such as `"0:0"`, replays one shrunk failure. A path with no colon, such as `"3"`, is what a failure with no shrinks reports, and once that failure is gone it draws a full `numRuns` of lists from there, where a cut path reads green. A state `structuralHash` refuses (a `Date`, a `Map`, a class instance) fails the option, saying so, because what acted can't be read there.
  - **`PropertyRun.msgCounts`, with a new `MsgCount` type.** A `ReadonlyMap` from Msg type to `{ drawn, acted }`, on a pass and on a failure, with the option on or off. A step acted when its `next` differs from its `prev` by `structuralHash`, or it sent a Cmd. Counts stop at the failing list, so shrinking adds nothing, and a list whose reducer threw adds nothing, though `numRuns` includes it.

  **Additive (declaration only):** the option is optional, so an ordinary call needs no editing and no existing seed draws anything new. A variable passed as the options that already holds a `failOnNeverActed` of another type stops compiling.

- c77558e: `propertyTerminates`, `propertyInvariant` and `propertyTrace` (`@demlik/tea/pbt`) gain four things:

  - **Drawn saved states.** `loaded` takes an `fc.Arbitrary<S | null>` as well as a value. The state is drawn per run, a drawn `null` boots the machine fresh, and a failure's counterexample shows the drawn value beside the shrunk list. A fixed `loaded`, `null` or none draws what it drew before.
  - **fast-check's settings.** The runners forward fast-check's `Parameters`, such as `path` to replay a failure, `endOnFailure`, and `interruptAfterTimeLimit` with `markInterruptAsFailure`. `numRuns` still defaults to 200. `reporter` and `asyncReporter` (they stop a failure from throwing), `examples` (its shape depends on what is drawn) and `timeout` (it applies only to async properties) are left out, and passing one is a compile error. A reporter set through `fc.configureGlobal` works as it did: it takes the details on a pass and on a failure, and nothing throws.
  - **`PropertyRun` and `PropertyFailure`, two new exports.** Each runner returns a `PropertyRun` with `numRuns`, `numShrinks`, `seed` and the failing `path`. A failing run throws a `PropertyFailure`, an `Error` whose message is fast-check's report and whose `run` field holds that same `PropertyRun`. What the check threw sits where `fc.assert` puts it on your fast-check: in the error's `cause` on 4 unless `includeErrorInReport` is on, in the message on 3 unless `errorWithCause` is on.
  - **`PropertyOpts`, a new type export.** It holds what the runners take, and the reference page shows the docs of each option.

  **Additive (declaration only):** the runners now return a value where they returned `void`, and the options are wider. An ordinary call needs no editing and no existing seed draws anything new. A variable passed as the options that already holds one of the new names at another type stops compiling.

- c77558e: A property run (`@demlik/tea/pbt`) looks at the Cmds a machine sends, so a reducer or `init` sending junk can't stay green.

  - **A value with no string `type` fails the run.** It fails on every machine and every runner, with a `PropertyFailure` naming the value, whether `init` or a step sent it. This is the one change to a call using no new option: such a value was never a Cmd, and it used to pass unseen.
  - **`failOnUndeclaredCmd`, a new option on `propertyTerminates`, `propertyInvariant` and `propertyTrace`.** It fails a run when `init` or a step sends a Cmd whose `type` isn't in `machine.cmds`, naming that Cmd. Off by default, because a machine can keep a hand-written Cmd beside its defined ones. It adds nothing on a machine with no `cmds` field. `cmds: []` is a list with nothing on it, so every Cmd fails.
  - **`initCmds`, a new field on what `foldEvents` returns, and a new last argument on each runner's check.** They hold the Cmds `init` sent, on a fresh start and on a loaded state. No `Step` holds them. `propertyInvariant`'s check runs once per step, so an empty list never shows them to it.

  **Breaking (declaration only):** the published signatures of `stable` names changed, so the API ratchet asks for this callout. The checks take one more argument and `foldEvents` returns one more field. No existing check needs editing unless it has its own optional parameter in that position: a check like `(s, verbose = "default")` now gets `initCmds` there instead of its default. No existing seed draws anything new.

- c77558e: `arbMsgSequence` (`@demlik/tea/pbt`) takes a `size` option and forwards it to `fc.array`. fast-check's default size caps a list at `2 * minLength + 10`, so `maxLength: 60` came out about 10 long and a machine's deep states were never reached. Pass `size: "max"` to draw up to `maxLength`. With no `size`, a seed draws the same lists as before.

  **Additive (declaration only):** the option is optional, so an ordinary call needs no editing and no existing seed draws anything new. A variable passed as the options that already holds a `size` of another type stops compiling.

- c2ed401: Allow restored `init(loaded, ctx)` to return a new State and resume Cmds.
  `replay` now collects those Cmds alongside update Cmds instead of throwing.

  **Breaking:** recorded `replayTrace` and `goldenReplay` fold from
  the captured post-init State without calling init again. An unanchored trace
  is refused rather than reconstructed with fresh init. Existing-State `step`
  and `bindMachine(...).step` call update directly, and event-store snapshot
  recovery no longer initializes the snapshot before the runtime's live init.

  Resume machine-owned work in init and reflect it in the returned State.
  `bootResume` and `driveToDone` remain tools for a deliberate host Msg after
  boot, when subscriptions are already open.

- 6415a01: Add an optional `executed` store to `runStepLoop`, so hands that restart mid-run
  do not run a step they already ran; they re-POST its saved result instead. Pass
  an `ExecutedSteps<R>` that outlives the process. It saves and returns
  `ExecutedStep<R>`, a `{ result }` box, so a step whose result is `undefined` still
  reads as "ran". A `get` or `set` that fails ends the drive with `gave_up` carrying
  the store's error. The window between `execute` finishing and `set` landing stays
  open, so a step that must never repeat still has to be safe to repeat.

  **Breaking (`./do`, stable tier):** `RunStepLoopConfig` is now
  `RunStepLoopConfig<R = never>`, and `runStepLoop` takes `RunStepLoopConfig<R>`.
  References with no type argument still compile. A config that carries a store
  needs the argument. One behavior also changes with no store passed: a step whose
  result is `undefined`, handed out again in the same drive, now runs once where it
  used to run again.

- 78f4557: `DrainTimeoutNotice` has a new field, `droppedMsgs`. When `stop()` gives up on a stuck Cmd handler, it counts the Msgs that were queued behind that handler, per Msg type, for example `{ item: 10, ping: 7, done: 3 }`. It covers Msgs handed to `dispatch` or `tell` and those a handler or a Sub sent, on both engines. It holds types and counts only, never a payload. Before, a Msg behind a handler that never returned was dropped and nothing named it.

  **Breaking: a Msg with no caller that the notice counted no longer reaches `onError` on its own.** That is a Msg from `tell`, a handler or a Sub. When the handler returns late, it used to arrive as its own `DispatchDiscardedError`. A host that counted those errors now reads `droppedMsgs` instead, since the count already reported each one. A caller holding a dispatch promise still gets `DispatchDiscardedError`, or `Stopped` on the Effect engine.

- 04a66f7: A `subscribe` listener now hears a new State right after its save and before that State's first Cmd handler starts, on both engines. Before, it heard only after every Cmd had answered, so a screen showed the old State for the whole of a slow Cmd. This is a changed timing on a stable export, and `useMachine` and `useRuntime` read it, so a machine that moves to `loading` and emits a slow read now shows `loading` during the read. A page reloaded in the middle of work does the same: with a `store` holding a State and an `init` that emits a Cmd for it, `useMachine` shows that State during the Cmd, not what `init` gives with nothing saved.

  What to check in your code:

  - A listener that assumed "the Cmds are done when I hear this" no longer can. Move it to `observe`, `on` or `done()`, which keep their timing and hear after the Cmds.
  - A `dispatch` issued from a listener now folds ahead of the Msgs that transition's Cmds return, not behind them.

  A listener still hears once per transition, a failed save still tells it nothing, and a listener that throws is still reported under `"listener"` while the step's Cmds run.

- 13fe045: **Breaking: `tell` on `@demlik/tea/effect` no longer waits, and its promise is now queued, not handled.** It puts the Msg on the receiver's line and answers at once, so a parent and a child that tell each other from Cmd handlers keep moving instead of both stopping with no error.

  - `tell` now succeeds with a `TellAnswer`: `"queued"`, `"stopped"` (the receiver is stopping or has stopped) or `"no_cell"` (its current State has no cell for the Msg).
  - `StoreFailed` leaves `tell`'s type. A failed save of the receiver reaches the receiver's `onError`, and no longer comes back to the sender. Drop any `Effect.catch` around a `tell`, as `spawn`'s `notify` no longer needs one.
  - A State read right after a `tell` no longer shows the Msg folded. Wait for the result as its own Msg, or use `idle()` on the receiver outside its Cmd handlers.
  - A Msg whose cell is gone by its turn is dropped without a word. It never ends the process, with or without an `onError`.
  - `tell` now needs the handle `ready` gives, or a spread of one: an `EffectRun`, or a `Run` on the Promise engine. A plain object built by hand worked before and no longer compiles, and neither does the handle straight from `run`.

  Added: `tell` and `TellAnswer` on `@demlik/tea/promise`, and `TellAnswer` on `@demlik/tea/effect`. On the Promise engine `tell` returns its answer directly. `spawn` and `stop` keep their signatures. Two hand-written waiting `dispatch` calls into each other can still stop both machines.

- 26facbc: **Breaking: `tell` is now a compile error on anything but the handle `ready` gives.** A hand-built handle compiled and worked on the Effect `tell` until now. This release puts each Msg on a run's line, and such a handle has none, so the type now refuses it.

  - `ready` now gives a type that carries the line: `Run` on `@demlik/tea/promise`, `EffectRun` on `@demlik/tea/effect`. Each extends the type it replaces, so it fits anywhere that type is asked for. A spread of one keeps its line.
  - `run` now gives `BootingRun` on `@demlik/tea/promise` and `EffectBootingRun` on `@demlik/tea/effect`. Each extends the type it replaces, and its `ready` gives the type above.
  - `tell` asks for `Run` or `EffectRun`. A `Runtime`, `EffectRuntime`, `BootingRuntime` or `EffectBootingRuntime` that is not one does not compile as its argument, and neither does `noopRuntime()`. Change a host's own annotation from `EffectRuntime` to `EffectRun`, or from `Runtime` to `Run`, on any handle it passes to `tell`.
  - `Runtime` and `EffectRuntime` are unchanged, so host fakes and `noopRuntime` stay valid as those types.
  - This narrows `run`'s handle: it does not compile as `tell`'s argument, with a store or without one, so what compiles does not depend on whether a run has a store. A storeless host that told before `ready` must now wait for it. On a store-backed run that call could lose the Msg.
  - A hand-built object cast past the type still has no line: `tell` throws on the Promise engine and dies with a defect on the Effect engine.

- 854e0dc: Wait for the terminal State to be saved before `done()` succeeds or `result()`
  returns it on both engines. While that save is pending or has failed, `result()`
  returns `undefined`; a failed terminal save rejects waiting and later `done()`
  calls. Runs without a store still answer as soon as State is set.

  **Breaking:** Effect's `done()` now returns `Effect<S, StoreFailed>` instead of
  `Effect<S>`. Handle `StoreFailed` with `operation: "save"`, the same failure
  channel used by `dispatch`. Promise's `done()` rejects with the store's own error.

### Patch Changes

- c5cbf0f: **You now get exact versions of these dependencies instead of a range.** Each is pinned at the version this repo already tested against. A fresh install now gets the version listed here, which can be older than the one the range would have picked: `zod`'s old range could reach a newer 4.x, and `@demlik/backlog-sweep` now holds it at 4.5.4.

  - `@demlik/tea`: `@standard-schema/spec` 1.1.0
  - `@demlik/code-graph`: `chalk` 5.6.2, `commander` 11.1.0, `jsonc-parser` 3.3.1, `smol-toml` 1.9.0
  - `@demlik/structure-sweep`: `smol-toml` 1.9.0, `tinyglobby` 0.2.17, `yaml` 2.9.0
  - `@demlik/backlog-sweep`: `zod` 4.5.4

  If your project uses a different version of one of these, your install now holds a second copy instead of sharing one. `@demlik/tea`'s peer ranges have not changed.

- b1911cc: The `@demlik/tea/pbt` runners no longer hash both states of every changed step to fill `msgCounts`. A step's states are now compared by a walk that stops at the first difference and doesn't look inside an object both states share, so a property on a large state costs about what its fold costs, with `failOnNeverActed` on or off. On plain data the counts are what comparing `structuralHash` gives, and `structuralHash` itself is unchanged.

  **`failOnNeverActed` refuses less.** A `Date`, `Map` or class instance now fails the run only when a step's comparison reaches it. One in an object `prev` and `next` share, or past a difference in the same step, stays unread, and the run gets a real answer instead of "can't tell what acted". A step with a refused value in a shared object now counts by what else changed, where it used to count as acted.

- b9fb247: `useMachine` works under React's Strict Mode and across an `<Activity>` hide and
  show. Before, Strict Mode stopped the run before the first click, and a hide left
  a stopped run behind, so every `dispatch` rejected with `runtime stopped`.

  The hook now starts its run in an effect, never during render, so a repeated or
  abandoned render leaves no run behind. Strict Mode's extra effect run does
  nothing. A hide stops the machine's Subs, and a show starts them again. It stays
  one run from mount to unmount: the value survives, `init` runs once, a Cmd in
  flight at a hide lands and its answer folds, and `dispatch` stays the same
  function. After a real unmount it rejects, on every React in the peer range, a
  tree deleted while a Suspense fallback hides it included.

## 0.21.0

### Minor Changes

- f4d0c71: `@demlik/tea/effect` exports its own `Cmd`. Its `Cmd.define` takes plain Effect schemas, so an Effect Schema user no longer wraps `input` and `ok` in `Schema.toStandardSchemaV1`:

  ```ts
  import { Cmd } from "@demlik/tea/effect";
  import { Schema } from "effect";

  const fetchUser = Cmd.define("fetch_user", {
    input: Schema.Struct({ id: Schema.String }),
    ok: Schema.Struct({ name: Schema.String }),
    err: ["not_found"],
  });
  ```

  It returns the same Cmd the core `Cmd.define` returns, and `Cmd.none`, `Cmd.batch`, `Cmd.when` and `Cmd.whenDefined` are the core's. A schema whose two sides differ (a transformation such as `Schema.FiniteFromString`, or a brand) is a compile error. Pass `Schema.toType(schema)` to keep its checks. A schema that needs a service is a compile error too, and `Schema.toType` is no way through for it: its check lives in the decode step, which `Schema.toType` drops, so run that check in the handler. The entry also exports the `Cmd` type and `CheckingSchema`, the schema type `Cmd.define` accepts. The core `Cmd.define` does not change.

- 4a13a10: `stop()` no longer waits without limit for a Cmd handler that has not returned. It waits for the queue up to `disposeTimeoutMs` (5 seconds unless you set it), then reports a `DrainTimeoutNotice` to `onError` under `phase: "discard"`, stops the Subs, runs the final save and returns. Before this, one handler that never returned meant `stop()` never returned, and the Sub cleanup and the final save never ran.

  **Behaviour change.** A handler `stop()` gave up on is still running after `stop()` has returned. What it returns later is dropped, and so are the next Cmd of its step and the Msgs queued behind it. Each dropped Msg is a `DispatchDiscardedError`. A handler that needs longer than five seconds to finish during a stop needs a larger `disposeTimeoutMs`.

  tea starts no store call after `stop()` has returned. A store call already under way when `stop()` gave up is not cancelled and can finish after `stop()` has returned. On a plain store a save that lands late can overwrite what a newer run saved; a fenced store (`{ fenced: true }`) refuses it with `StoreConflictError`. A host that starts a new run on the same store after a `stop()` that gave up needs a fenced store.

  `DrainTimeoutNotice` is a new export. It carries `cmdTypes` (the Cmd of each handler still running), `pendingCmds` and `timeoutMs`, and it is warn-only like every `RuntimeDiscardNotice`.

  `runToTerminal` with `timeoutMs` now rejects with `TerminalTimeoutError` at its window when a Cmd handler is still running. It used to wait for that handler first, so it rejected late or never. It starts the teardown and does not wait for it.

  The same limit applies on the Effect engine, where `stop()` already interrupts every handler, so only a handler that cannot be interrupted reaches it. See ADR 0025.

- 5d04176: The word "door" is gone from `@demlik/tea`: a published import path is a subpath, and the root is `@demlik/tea`. The docs, the generated reference, the TSDoc and the repo's own maintenance notes say subpath where they said door, and the three test files that pin the export map are now `public-subpaths.test.ts`, `battery-subpaths.test.ts` and `closed-subpath-specifiers.test.ts`. Other uses of the word take the plain word that fits. No export, subpath or runtime behavior changes.

### Patch Changes

- 626dc6f: A run stopped while its store was still loading no longer saves after `stop()` has returned. Before this, when `stop()` gave up at `disposeTimeoutMs` with `store.load()` still pending, the load's late return started one `store.save()`, which could write over what a newer run on the same store had saved. Now that run saves nothing: `ready` resolves with the loaded State installed and unsaved, and no Sub and no Cmd handler starts. Both engines.

  A second `stop()` on the same run now returns the first one's result. It used to run the final save again, which on the Effect engine also happened when the run's Scope closed after the handle's own `stop()`.

## 0.20.0

### Minor Changes

- a564264: `@demlik/tea/effect` now exports `spawn` and `tell`, two helpers for a host
  that runs child machines under a parent. `spawn(parentScope, steps)` forks a
  child scope, starts the child and enrols it in the host's table as one
  uninterruptible step, and sends the stop notice from a fiber the closing scope
  never waits for. `tell(machine, runtime, msg)` dispatches a Msg only when the
  run's State has a cell for it, and drops it when the State changed or the run
  stopped; a failed save still fails with `StoreFailed`. The host keeps its own
  table, ids and Msg names: tea adds no supervisor and no registry.
  `SpawnSteps` is the type of the four host steps `spawn` takes.

  `docs/how-to/run-many-machines.md` is rewritten on the helpers, and
  `examples/process-tree-effect.ts` shows a host that builds a service set per
  child between the fork and the run.

- 36654cb: `@demlik/tea/effect` now exports `stop`, the helper a host stops one child
  with. `stop(scope)` takes the scope `spawn` handed the child's `start` and
  closes it: the child's run stops, `remove` takes its entry out of the host's
  table and `notify` tells the parent. It does not wait for `notify`, so a parent
  Cmd handler can call it, and stopping a child twice sends one notice. tea still
  keeps no table: the lookup by id stays the host's.

  The `spawn` docs no longer say the table never holds a child that is not
  running. They say it never holds a child whose scope has closed, and that
  `child.run.stop()` stops the run without removing the entry or telling the
  parent. The `stop()` doc on the Effect handle says the same.

  `docs/how-to/run-many-machines.md` and its two examples stop a child through
  the helper. `examples/parent-and-workers-effect.ts` now exports `stopWorker`
  where it exported `stop`.

- ccaa4f2: `createJevAsk` from `@demlik/tea/jev` takes an optional `name`. A named knob
  gets its own run Cmd (`<name>_run`), its own settle Msgs (`<name>_run_ok`,
  `<name>_run_err`) and its own timer Msg (`<name>_deadline`), so a machine can
  hold several Jev knobs with different question maps. Each handler and each
  settle cell is then typed to one knob's answers, with no cast.

  `createJevAsk({ questions, name: "judge" })` infers both type parameters.
  `JevAskConfig`, `jevAskCmdDef`, `JevAskCmd`, `JevSucceedMsg`, `JevFailMsg`,
  `JevTimerMsg` and `JevCmd` take the name as a type parameter that defaults to
  `resilient`.

  An unnamed knob is unchanged: it still speaks `resilient_run`,
  `resilient_run_ok`, `resilient_run_err` and `deadline_exceeded`, and existing
  code compiles as it is.

  `docs/how-to/ask-jev-a-typed-question.md` has a new section on two knobs in one
  machine.

- df980b9: `SpawnSteps.notify` can no longer fail. It is typed `Effect.Effect<unknown>`
  where it was `Effect.Effect<unknown, unknown>`.

  `spawn` runs `notify` on a fiber nothing reads, so a failure of it was seen by
  nobody. The usual `notify` is `tell(parent, parentRun, msg)`, which fails with
  `StoreFailed` when the parent's save fails, and that failure was lost. A bare
  `notify: tell(...)` is now a compile error. Handle the failure inside the
  step:

  ```ts
  notify: tell(parent, parentRun, { type: "child_stopped", id }).pipe(
    Effect.catch((failure) => Effect.logError("notice failed", failure)),
  ),
  ```

  `spawn` itself runs as before. The `notify` and `spawn` docs now say what
  happens to a failure, and that a defect in `notify` ends its fiber unseen.
  `docs/how-to/run-many-machines.md` and its two examples handle the failure in
  the open.

### Patch Changes

- e674787: The agent docs now match the source: the agent layer is named as running on the
  Promise engine, a `tool()` handler is shown taking only `args`, `ctx` and
  `{ ok, fail }`, the six undeclared tool failures are in one table, and a `.with`
  wrapper returns an outcome, not a Msg. No code changed.
- e674787: `DefineAgentConfig`'s TSDoc now says, per guard, what `maxTurns`, `deadlineMs`,
  `maxElapsedMs` and `stopWhen` count and where each one's failure lands, and
  what `compaction`'s triggers do. The generated reference pages print each
  member's TSDoc above it. `docs/how-to/bound-a-run.md` is now numbered steps, and
  the reasoning it carried moved to `docs/explanation/what-bounds-a-run.md`.
- e674787: The README quickstart no longer passes a `ctx` a pure machine does not need, and
  its optional-peer list now names `@opentelemetry/api`. No code changed.
- e674787: The README links each term it uses (machine, `update`, `Msg`, `run`,
  `interpret`, `dispatch`, Model, engine, `Cmd.define`) to a new glossary page,
  `packages/tea/docs/glossary.md`, which defines every word the docs rely on.
- d5663f0: Step 3 of the run-many-machines how-to now shows its own imports, so it compiles
  when added beside steps 1 and 2. The page names the file each step is saved as.
  No code changed.
- 7daede0: The README's links into the docs work again. Eight of them pointed at a `docs/`
  folder at the repo root, which has not existed since the docs moved to
  `packages/tea/docs/`, so every docs entry point on the npm page was a 404.
- e674787: Every public export now carries a description. 102 of them had none, including
  `defineMachine`, `replay`, `Store`, `Machine`, `Sub`, the `Cmd` helpers and the
  Promise engine's `run`, so their editor hovers and their rows in the generated
  reference were blank.
- e674787: `fileJournal`'s TSDoc now carries `@experimental`, so an editor hover says what
  `MAINTAINING.md` already did: it has no stability promise, even though `./node`
  is `stable`. The generated reference pages now print each export's declaration
  and tier, and `./machine-viz` and `./parity` have pages.

## 0.19.0

### Minor Changes

- 8907b3c: `./agent`: a run's usage total survives `done`, and a checkpoint holds the
  pending prompt once (#354).

  - **The total outlives the run.** `state.usage` is the one field that holds the
    run's total, and the retire to `done` keeps it. `status(state)`'s `done` arm
    carries it as `usage`, so `RunDone`'s `done` status does too.
  - **The outbox no longer copies the brain request.** The `brain_started`
    lifecycle note drops its `payload`. The request is already held on the brain
    call's resilient slice, so a Model saved mid-brain-call carries the prompt,
    images included, once instead of twice. `BrainStarted` events keep the same
    `purpose`, `model` and `payload`.
  - **Older Models still load.** A 0.17.x Model starts its total from zero.

- c9bee15: `@demlik/tea/effect` and `@demlik/tea/testing/effect` graduate from `experimental` to `stable`. The Effect engine now runs Tuval fully, so it carries the stable semver promise: a breaking change needs a major bump and a migration note. No code changes.

### Patch Changes

- 52f93cc: `./agent`: `agentEvents` projects each transition's notes once for a host that
  embeds the agent's verbs (#355).

  - **No repeat events from a host's own Msgs.** A host that wires the verbs by
    hand and folds a Msg of its own left the previous agent transition's outbox
    standing, and `agentEvents` projected it again, so `traceAgent` opened
    duplicate spans. Each projector now projects an outbox once. The host's
    wiring does not change, and `toMachine` runs project exactly as before.
  - **`agentTool` hands on only its tool fields.** The tool it builds never
    carries `content`, even from a spec object that has one at runtime.

- 495705d: `@demlik/tea/otel`: a detached span now ends on the run's own clock. `agentSpans().end()` (and the cleanup `traceAgent` returns) used to close every still-open span with a bare `Span#end()`, so OpenTelemetry stamped it with wall-clock now while its start came from the event's `at` — a meaningless duration under a logical, test or replayed clock. Each run's open spans now end at the `at` of the last event that run folded, still marked `tea.run.detached: true`. `agentSpans().end` also takes an optional `at` (`end(at?: number)`); given one, every open span ends at exactly that instant.
- 72bdfa5: `@demlik/tea/otel` now hands OpenTelemetry every span start and end as an exact `HrTime` built from the event's `at`, read as epoch milliseconds. It used to pass `at` as a bare number, and the OTel SDK reads a number no bigger than `performance.now()` as time since process start. So a host whose `clock` returns small values (a logical or test clock) got its span times silently moved to process start plus `at`.

## 0.18.0

### Minor Changes

- 039b3de: Trace an agent run as OpenTelemetry spans (#331).

  The new `@demlik/tea/otel` subpath (experimental) has `traceAgent(runtime, { tracer, mask? })`.
  It writes one span tree per run from the agent's events: a run span, a
  generation per brain call and a tool span per tool call. The spans carry the
  OpenTelemetry GenAI attributes (`gen_ai.*`), including a turn's reported token
  usage, and Langfuse's observation attributes, so Langfuse renders them
  natively. The trace id is derived from the
  `runId`, so a run resumed from its `Store` stays one trace. `agentSpans` is the
  same writer as an `onEvent` listener, for `defineAgent`. `@opentelemetry/api` is
  a new optional peer that only `@demlik/tea/otel` imports. No Langfuse package is
  a dependency.

  The agent's event stream (`./agent`, experimental) changes shape:

  - **New events.** `BrainStarted` (turn, purpose, model, payload) and
    `ToolStarted` (callId, name, args) fire when the call is issued. `ToolFailed`
    (callId, name, failure) fires when a call ends on a failure the model reads.
  - **`runId` and `at` on every event.** The `runId` is the durable one, so it is
    the same before and after a resume.
  - **`RunDone` fires on every ending, once.** It carries `status`, which is `done`
    with `output`, `failed` with `failure`, or `cancelled`. `RunDone.output` is
    gone: read `status.output` when `status.kind === "done"`. A failed or
    cancelled run now reports `RunDone` too. Before this change it reported
    nothing.
  - **`transcript().read().outcome`** is now `running`, or the ending `RunDone`
    carried.
  - **`AGENT_EVENT_TYPES`** lists every event type. `sseFromAgentEvents` and
    `defineAgent`'s `onEvent` subscribe to all of them.
  - **`AgentState` gains `lifecycle`.** This is the per-transition outbox the
    projector reads. A Model persisted before this change reads it as empty.

- a5dc8c2: `@demlik/tea/agent` exports `agentTool`, which wraps a child `defineAgent` as a
  tool a parent `defineAgent` calls and awaits. The child runs under its own Store
  and `runId`, both keyed `<namespace>/<callId>` from the parent's call, so a
  parent resumed after an eviction resumes its child rather than restarting it,
  and a child that had already ended gives back the outcome it recorded. A child
  that ends `failed` or `cancelled` settles the parent call as `child_failed` or
  `child_cancelled`, which the parent model reads as the call's reason (#333).
- 7049252: `./agent` carries provider-reported token usage (#332). A model turn may return
  `usage: TurnUsage` (`inputTokens`, `outputTokens`, and optionally
  `reasoningTokens` and `cachedInputTokens`). `agentTurnSchema` rejects a malformed
  report. The run keeps a running total in `state.usage`, which survives
  compaction folds, stage advances, a kill/resume and the end of the run. The
  conversation keeps the last turn's size in `conversation.contextTokens`.
  `defineAgent`'s `compaction` gains `afterContextTokens`, which folds on that
  size. It works alone or beside `afterTurns`, so `afterTurns` is now optional,
  but a budget must name at least one of the two. A token budget is a `stopWhen`
  over the total: `stopWhen: ({ usage }) => …`. `TurnSettled` carries the turn's
  `usage`. A Model persisted by 0.17.x resumes with its total starting from zero.
- 002f5b7: Add `DeletableStore<S>`, an optional widening of `Store<S>` with `delete()`.
  `fileStore`, `memoryStore` and `doStore` now return one, fenced and unfenced, so
  a host can forget a run without knowing how each store lays out its bytes.
  `delete()` is idempotent, and afterwards `load()` answers what a never-saved
  store answers. `fileStore` also removes the `.fence` stamp, and `doStore` the
  version cell. A fenced run still live on the store is refused with a
  `StoreConflictError` at its next save. `Store<S>` itself is unchanged (#314).
- b11a5fa: `drive` now has one entry point per engine, and the Effect engine gets one
  (#321).

  - `@demlik/tea/testing/promise` (stable) is the Promise `drive`, moved off
    `@demlik/tea/testing` with its types and errors (`DriveResult`,
    `DriveTraceEntry`, `DriveOptions`, `DriveCtxArg`, `DriveRoundsExceededError`,
    `DriveNoHandlerError`, `driveTraceOf`, `DEFAULT_MAX_ROUNDS`). Same signature,
    same rounds.
  - `@demlik/tea/testing/effect` (experimental) is a new `drive` for the Effect
    engine: `drive(machine, initial, msg, interpret, opts?)` takes the same
    `interpret` map as the Effect engine's `run`, runs the Subs the machine wants
    (through `opts.subscribe` or the built-in runner), and returns
    `Effect<{ state, trace }, DriveRoundsExceededError | DriveNoHandlerError |
<a hand-written cell's failure>, R>`. Provide `R` with `Effect.provide(layer)`.
    A hand-written cell may return a Msg, a list of Msgs or nothing (#324). It
    runs the same loop as the Promise `drive`, so the rounds and the trace match.
    Next to `@demlik/tea/effect`, it is the only entry point that imports `effect`.
  - `@demlik/tea/testing` keeps only the helpers that work with either engine:
    `expectFinalState`, `expectCmdEmitted`, `expectCmdSequence`,
    `expectActiveSubs`, `step`, `expectReplayDeterministic`, `bindMachine`,
    `noopRuntime` and `stateFactory`.
  - The Promise `drive` now refuses a `Cmd.define`d handler that dispatches its
    own `_ok` / `_err`, as `run` does (#304). It throws `OutcomeContractError`
    with the trace attached (`driveTraceOf`). A settle minted through
    `cmdEdgeOf(ctx)`, a defined handler's other Msgs, and anything a hand-written
    Cmd's handler dispatches still pass.

  **Breaking:** `drive` and its types are no longer exported from
  `@demlik/tea/testing`. Change the import to `@demlik/tea/testing/promise`:

  ```ts
  // before
  import { drive } from "@demlik/tea/testing";
  // after
  import { drive } from "@demlik/tea/testing/promise";
  ```

  A test whose defined handler dispatched its own `_ok` / `_err` now fails under
  `drive`, as that program already failed under `run`.

- 9864280: The Effect engine's `run` now yields an Effect handle instead of the Promise
  engine's (#308). The members keep the Promise engine's names; where that handle
  returns a Promise, this one returns an Effect with a typed error channel, so a
  host sorts failures with `Effect.catchTags` instead of wrapping every call in
  `Effect.tryPromise`.

  - `dispatch` and `dispatchOnce` return `Effect<void, Err | Stopped | StoreFailed>`,
    where `Err` is the declared failure of the run's hand-written `interpret`
    cells. `ready` returns `Effect<EffectRuntime, Err | StoreFailed>`. `idle`,
    `done` and `stop` return Effects that never fail. `getState`, `result` and the
    listeners (`subscribe`, `observe`, `onBoot`, `on`, the Port members) are
    unchanged.
  - New `Stopped` (`msgType`, and `when`: `"stopping"` or `"stopped"`): a dispatch
    into a run that is stopping or has stopped.
  - New `StoreFailed` (`operation`: `"load"` or `"save"`, `cause`): a save that
    threw, a fenced store's `StoreConflictError` included, or saved state `ready`
    could not restore (the `cause` is then the `StoreRefusedError`). This covers
    #319.
  - A hand-written cell's failure now fails the dispatch with that value, typed,
    instead of rejecting with it untyped. A reducer throw, a Msg with no cell and
    a livelock are still bugs, so they end the Effect as a defect.
  - New types `EffectBootingRuntime`, `EffectRuntime` and `CellErrors`.
  - `run` still needs a `Scope`, and closing it still stops the run and its Subs.
    The `onError` sink is handed the same values as before.

  **Breaking:** the Effect handle is no longer a `BootingRuntime` / `RunHandle`.
  Replace `yield* Effect.promise(() => handle.ready)` with `yield* handle.ready`,
  and `Effect.promise(() => runtime.dispatch(msg))` with
  `runtime.dispatch(msg)`. Hosts typed on the Promise handle, like `useRuntime`
  from `@demlik/tea/react`, no longer take it.

- 12d0080: A hand-written (non-`Cmd.define`d) Cmd handler may now return a list of Msgs,
  on both engines: `Promise<M | readonly M[] | void>` on the Promise engine and
  `Effect<M | readonly M[] | void>` on the Effect engine. The engine dispatches
  the list in order as follow-ups, before the next Cmd's handler runs, the way
  Elm's `Cmd.batch` answers with several Msgs. `drive` from
  `@demlik/tea/testing` folds a returned list the same way. A `Cmd.define`d
  handler still returns an outcome (ADR 0021); returning a list from one is an
  `OutcomeContractError`, as any non-outcome return already was (#324).
- 127a1aa: `run` now refuses saved state it cannot read instead of booting fresh over it
  (#316). Before, a `migrate` that returned `null` for bytes it did not recognize
  booted a fresh run, and the first save overwrote those bytes for good, so a
  buggy migration wiped the user's saved state.

  - **`Store.migrate` return type changed:** it now returns `Migrated<S>`, which is
    `S | null | Refusal`. `null` still means "nothing was saved, boot fresh". Return
    the new `refuse(reason)` for saved bytes you cannot read.
  - On a refusal, `ready` rejects with the new `StoreRefusedError` (`_tag:
"store_refused"`, `reason`) and nothing is written. A `load` or `migrate` that
    throws is refused the same way, with the throw as `cause` — so a corrupt
    `fileStore` / `doStore` file now rejects `ready` with a `StoreRefusedError`
    instead of the raw `SyntaxError`. Both engines behave the same.
  - `schemaMigrate` now refuses saved bytes the schema rejects, or that make
    `upcast` throw. It still returns `null` for `null` / `undefined` (nothing
    saved).
  - The `parse` argument of `fileStore`, `memoryStore`, `doStore` and
    `chromeStorageStore` may return a refusal too.
  - `createQueue` (`@demlik/tea/work-queue`) throws `StoreRefusedError` on a queue
    it cannot read, rather than treating it as empty and saving over it.

  There is no placeholder or "saving is off" mode. A host that wants a "couldn't
  restore" view catches `StoreRefusedError` and starts its own run with no store —
  see the new how-to "Show a 'couldn't restore' view".

  **Breaking:** code that reads `store.migrate(...)` directly now gets
  `S | null | Refusal`; narrow with `instanceof Refusal`. A custom `migrate` that
  returned `null` for unreadable bytes still boots fresh — switch it to
  `refuse(reason)` to get the protection.

- b6a282f: A Sub that fails with an error it did not handle now stops the run instead of
  being logged and left counted as running (#309). This is the Elm way: a Sub
  maps the errors it expects into Msgs itself, and anything else is fatal.

  - **Effect engine:** a Sub's `Stream` that fails (anything but an interrupt)
    reaches `onError` under the new `"sub"` phase, and the engine closes the run's
    Scope with that failure, which stops the run. Before, it was reported under
    `"follow-up"` and the dead Sub stayed registered, so the run looked healthy.
  - **Promise engine:** a runner that throws while it starts still rejects the
    dispatch (or `ready`) that started it, and now also reaches `onError` under
    `"sub"` and stops the run.

  There is no `subFailure` hook on the machine or on `run`. To keep a run going
  through an error you expect, turn it into a Msg in the Sub, e.g. with
  `Stream.catchTag` on the Effect engine. See "Turn a Sub's errors into Msgs" in
  the Effect engine how-to.

  **Breaking:** a Promise-engine runner that throws while starting used to leave
  the run alive; it now stops it. `RuntimeErrorPhase` gains `"sub"`, so an
  exhaustive `switch` over it needs a new case.

### Patch Changes

- 5b7f722: When a hand-written Cmd handler throws, the transition it ran in is no longer
  hidden from the run's listeners. `subscribe`, `observe`, `on`, the telemetry
  sink and `done()` now hear the State that was already installed and saved, and
  the dispatch still rejects with the handler's error. Both the Promise and the
  Effect engine are fixed (#311).
- 2e071c0: A Msg with no cell for the current state no longer halts the run under the
  default supervision. The reducer's `NoCellError` is reported to `onError` and
  that one Msg is dropped; the run keeps going, on both engines (#310).

## 0.17.0

### Minor Changes

- caced3c: **Breaking (stable tier, `@demlik/tea/testing`):** `assertWrapperFaithful` is
  removed, with its types `AssertWrapperFaithfulOpts`, `InterceptingOpt` and
  `WrapperModel`. It checked `withX` machine wrappers, and ADR 0022 removed every
  one of them, so nothing is left for it to check.

  Its clock/RNG half lives on as `expectReplayDeterministic`, the successor for
  any machine, wrapped or not. It replays a Msg list under two different global
  wall-clocks and RNG seeds and fails if the final state or the emitted Cmds
  differ, which is what happens when `init` or `update` reads `Date.now()` or
  `Math.random()`.

  ```ts
  // before
  assertWrapperFaithful(wired.machine, () => withX(wired, cfg).machine, {
    msgs,
    ctx,
  });

  // after
  import { expectReplayDeterministic } from "@demlik/tea/testing";
  expectReplayDeterministic(machine, { msgs, ctx });
  ```

  The other wrapper checks (base behaviour unchanged, wrapper decisions in the
  log, `$`-slice JSON round-trip) have no successor: there is no wrapper tier
  left to hold to them.

### Patch Changes

- 19a21fd: On the Promise engine, a `Cmd.define`d handler that `dispatch`es its own
  `<name>_ok` or `<name>_err` Msg now has that Msg dropped, and an
  `OutcomeContractError` goes to `onError`, as ADR 0021 requires: only the engine
  mints a defined Cmd's outcome Msg. Any other Msg the handler dispatches is still
  delivered, and hand-written Cmds are unaffected (#298).
- 19a21fd: A `Cmd.define`d handler on a machine whose ctx is `undefined` no longer gets a
  ctx typed `never`. `ok`, `err` and `emit` are callable again without a cast, on
  plain and detached handlers and on agent tool handlers alike (#296).
- 05b206a: The optional `vitest` peer now accepts `^4` and `^5` beside `^2` and `^3`
  (#293). npm 11 enforces optional peer ranges, so a project on vitest 4 or 5
  got `ERESOLVE` when installing `@demlik/tea` next to it. tea's own suite,
  including `@demlik/tea/testing`, now runs under vitest 5.

## 0.16.0

### Minor Changes

- cc5d9bb: **Breaking:** a `Cmd.define`d handler returns an outcome, and the engine mints
  the Msg (ADR 0021). `Cmd.define` takes any Standard Schema.

  A handler gets `ok` / `err` builders on its ctx and returns what they build.
  The engine turns it into `<name>_ok` or `<name>_err`:

  ```ts
  // before
  fetch: settle(fetch, async (cmd, ctx) =>
    Result.ok(await ctx.http.get(cmd.url))
  );
  // after
  fetch: async (cmd, { http, ok, err }) =>
    res.status === 404
      ? err({ _tag: "not_found" })
      : ok(await http.get(cmd.url));
  ```

  - New in `@demlik/tea`: `Outcome` (the `{ _tag: "Ok", value } | { _tag: "Err", error }`
    record, with `Outcome.ok` / `Outcome.err`), `OutcomeHelpers`, `InterpretCell`,
    `OkOfCmd`, `DeclaredErrorsOf`, and three thrown errors: `UndeclaredFailureError`,
    `OutcomeContractError` and `AsyncSchemaError`.
  - A throw, an `err` whose tag the def does not declare, or a handler returning
    any Msg goes to `onError` under the new `"interpret"` phase. No `_err` Msg is
    dispatched, and the dispatch still resolves. A defined handler returns an
    outcome or nothing: it can no longer answer with a follow-up Msg.
  - `Cmd.define`'s `input` / `ok` take any Standard Schema whose `validate` is
    synchronous: zod as it is, Effect Schema through `Schema.toStandardSchemaV1`.
    `MalformedResult` issues now come from the schema's Standard Schema issues.
  - Removed: `settle`. `tryApplyCell` and `tryFoldMsgs` return an `Outcome`
    instead of a `better-result` `Result` — read `r._tag === "Ok"` and
    `r.value` / `r.error`.
  - Dependencies: `better-result` and `zod` are gone. The one runtime dependency
    is `@standard-schema/spec` (types only). Install zod yourself if you use it.
  - `@demlik/tea/agent`: a `tool()` handler's `ok` / `fail` build an `Outcome`,
    a tool's `input` / `ok` take a Standard Schema, and `ToolDef.interpret`
    returns the outcome rather than the settled Msg.
  - Plain Cmds are unchanged: their handler still returns a Msg or nothing.

- cc5d9bb: The Effect engine lands at `@demlik/tea/effect` (#283, `experimental` tier,
  against Effect v4 RC). It runs the same machine file the Promise engine runs,
  with the same Msg / State trace.

  ```ts
  import { run } from "@demlik/tea/effect";

  const program = Effect.gen(function* () {
    const rt = yield* run(machine, {
      interpret: {
        fetch_user: (cmd) =>
          Effect.gen(function* () {
            const users = yield* Users;
            return yield* users.find(cmd.id);
          }),
      },
    });
    yield* Effect.promise(() => rt.dispatch({ type: "look", id: "u1" }));
  });

  Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(UsersLive)));
  ```

  - `run(machine, { interpret, subscribe?, … })` returns an Effect that needs a
    `Scope` and the services its handlers and runners read, and yields the same
    run handle the Promise engine returns.
  - An `interpret` cell returns `Effect<Ok, E, R>`. A success settles
    `<cmd>_ok`, a declared failure settles `<cmd>_err`, and a defect or an
    undeclared failure goes to the error sink.
  - A `subscribe` runner returns a `Stream<Msg>`, drained on its own fiber and
    interrupted when the Sub stops. The built-in `timer` uses `Effect.sleep`; a
    `timer` entry in `subscribe` replaces it.
  - Closing the scope, or calling `stop()`, interrupts every handler still in
    flight (its finalizers run) and dispatches no Msg afterwards.
  - A fenced store is fenced exactly as on the Promise engine.
  - The other options (`store`, `onError`, `clock`, `events`, `supervision`,
    `terminal`, `telemetry`, `disposeTimeoutMs`) mean what they mean on the
    Promise engine: both engines run one shared core loop with the same
    built-ins in the same order.

- cc5d9bb: **Breaking:** a machine carries no Cmd handlers. `interpret` leaves `Machine`
  and moves to where the machine runs (#251 R1.1), so one machine file runs
  under whatever handlers the host hands it.

  ```ts
  // before
  const machine = defineMachine({ types, init, update, interpret });
  run(machine, { ctx });

  // after
  const machine = defineMachine({ types, init, update });
  run(machine, { ctx, interpret });
  ```

  - `Machine` has no `interpret` field. Passing one to `defineMachine` is a type
    error, and `run` ignores one left on a machine object.
  - `run` (`@demlik/tea/promise`) takes `interpret` in its options. It is
    required once the machine emits a Cmd, optional for a cmdless one, and each
    handler is checked against the machine's own Msg and Cmd unions.
  - `run` also takes optional `subscribe` runners. An entry replaces the
    machine's own runner of the same Sub type, so a test can swap one runner
    without redefining the machine. `subscribe` and `subscriptions` stay on
    `Machine` for now.
  - New in `@demlik/tea`: `InterpretArg<M, C, Ctx>` (the conditionally required
    `interpret` option) and `RunHandlers<M, C, U, Ctx>` (`interpret` plus
    `subscribe`).
  - `@demlik/tea/react`: `useMachine(machine, { ctx, interpret, subscribe?,
store? })`. The hook reads the latest render's handlers per call, so an
    inline handler table never reboots the runtime. `UseMachineOpts` is now
    `UseMachineOpts<S, M, C, U, Ctx>`.
  - `@demlik/tea/do`: `createAgentHost`'s `buildMachine` returns
    `{ machine, interpret }`.
  - `@demlik/tea/flow`: `runToTerminal`'s seed takes `interpret` beside `ctx`
    and `msgs`.
  - `@demlik/tea/resilience` (battery): `withResilience`, `withDeadline` and
    `withTelemetry` take `{ machine, interpret }` and return
    `{ machine, interpret }`. Run the result as
    `run(wrapped.machine, { interpret: wrapped.interpret, ctx })`.
  - `@demlik/tea/agent` (experimental): `createAgent(...).toMachine(opts)` and
    `defineAgent(...).machine(input)` return `{ machine, interpret }`
    (`DefinedAgentWired<T>` names the latter).

- 4f60603: **Breaking (`@demlik/tea/resilience`, `battery` tier):** resilient-call's
  `succeed` and `fail` verbs are replaced by one `settle(slice, msg)`.

  `createResilientCall(...)` no longer returns `succeed` or `fail`. Its new
  `settle` takes the knob's `_ok` or `_err` Msg, reads the key off `msg.key`, and
  returns `{ call, cmds, outcome }`:

  - `call` — the settled slice.
  - `cmds` — the Cmds the settle emitted.
  - `outcome` — `{ kind: "done", value }`, `{ kind: "failed", error }` or
    `{ kind: "retrying" }`.

  The port's value is only reachable through `outcome`, so a hand-wired settle
  cell can no longer fold the result into its Model before the slice has settled —
  the order that left a call stuck at `running`.

  Migrate each settle cell:

  ```ts
  // before
  resilient_ok: (s, m) => {
    const [call, cmds] = rc.succeed(s.call, m.key, m);
    return [{ ...s, call, user: m.result }, cmds];
  },
  resilient_err: (s, m) => {
    const [call, cmds] = rc.fail(s.call, m.key, m);
    return [{ ...s, call }, cmds];
  },

  // after — both cells route through one helper you write
  resilient_ok: (s, m) => onSettle(s, rc.settle(s.call, m)),
  resilient_err: (s, m) => onSettle(s, rc.settle(s.call, m)),
  ```

  `SettleOutcome` and `SettleResult` are exported for typing that helper. The new
  how-to, `docs/how-to/hand-wire-a-resilient-call.md`, shows the whole machine.

  Unchanged: `settleFailed`, and the `succeed` / `fail` verbs of the knobs built on
  resilient-call (`createJevAsk`, `createLlmCall`, `createAuthedCall`), which now
  settle through `settle` inside. `mountResilientCall` still takes a knob with
  `succeed` / `fail`, so mounting a bare resilient-call knob now means binding both
  to `settle` yourself.

- cc5d9bb: **Breaking (battery tier):** the battery layer is gone (ADR 0022). There are no
  `mount*` helpers and no `withResilience` / `withDeadline` wrappers. Reusable
  logic is plain functions plus `Cmd.define`d Cmds you call from your own
  `update`. The L2 helpers lose `handlers(ports)`: each ships its run Cmd, and you
  write that Cmd's handler in your engine's style. It returns an outcome, and the
  engine mints the settle Msg (ADR 0021). Their retry timers use the built-in
  `timer` Sub, so `run` needs no `subscribe` for them.

  ```ts
  // before
  const mounted = mountResilientCall(rc, {
    slice: "call",
    attempt,
    onOk,
    onErr,
  });
  run(machine, {
    interpret: rc.handlers({ run: fetchUser }),
    subscribe: { deadline: subscribeDeadline },
  });

  // after
  defineMachine({
    types,
    cmds: [rc.run],
    init,
    update: {
      load: (s, m) => {
        const [call, cmds] = rc.attempt(s.call, m.id, m.id, m.at);
        return [{ ...s, call }, cmds];
      },
      resilient_run_ok: (s, m) => onSettle(s, rc.settle(s.call, m)),
      resilient_run_err: (s, m) => onSettle(s, rc.settle(s.call, m)),
      deadline_exceeded: (s, m) => {
        const [call, cmds] = rc.onTimer(s.call, m);
        return [{ ...s, call }, cmds];
      },
    },
    subs: [{ type: "timer", deps: (s) => rc.timer(s.call) }],
  });
  run(machine, {
    interpret: {
      resilient_run: async (cmd, { ok, err }) => {
        try {
          return ok(await fetchUser(cmd.input));
        } catch (cause) {
          return err({ _tag: "port_rejected", cause });
        }
      },
    },
  });
  ```

  `docs/how-to/hand-wire-a-resilient-call.md` walks the whole machine.

  `./resilience`:

  - Removed: `withResilience` (with `resilienceRunCmdDef`, `ResilienceConfig`,
    `ResilienceModel`, `ResilienceCmd`, `ResilienceMsg`, `ResilienceOkMsg`,
    `ResilienceErrMsg`, `ResilienceRunCmd`, `ResilienceTimerMsg`,
    `ResilienceTimerSub`), `withDeadline` (with `deadlineDecision`,
    `deadlineExceededMsg`, its `DeadlineConfig`, `DeadlineExceededMsg`,
    `DeadlineModel`, `DeadlineSlice`, `DeadlineDecisionCmd`,
    `ProgressPredicate`), `mountResilientCall` (with `MountableKnob`,
    `MountConfig`, `MountedCell`, `MountedResilientCall`, `DeadlineSettled`,
    `Settle`, `SettleFold`), `ResilientHandlers` and `ResilientPorts`.
    `ResilientCallDeadlineConfig` keeps its name.
  - `createResilientCall`: `handlers` is gone; `run` is the `Cmd.define`d run
    Cmd (`<name>_run`). Its settle Msgs are the engine-minted `<name>_run_ok`
    (`{ cmd, value, at }`) and `<name>_run_err` (`{ cmd, error, at }`), so a
    named knob's `jev_ok` is now `jev_run_ok`. A handler fails with
    `err({ _tag: "port_rejected", … })` (or `"deadline_exceeded"`); a throw goes
    to the error sink and is not retried. New: `RunErr`, `SettleMsg`.
  - `subs(slice)` is renamed `deadlines(slice)`. New `timer(slice)` returns the
    built-in `timer` Sub's deps for the soonest deadline. The slice gains
    `clockMs`, the instant of its latest clocked transition, which `timer`
    counts down from. `settleFailed` takes `at`.
  - `SucceedMsg` / `FailMsg` are the minted shapes above; `FailMsg` takes an
    optional error type. `RunCmd` takes an optional result type.
  - New in `deadline`: `nextTimer(deadlines, nowMs)`, the built-in `timer` deps
    for the soonest of a deadline list.
  - `token-refresh`: `handlers` / `TokenRefreshPorts` and the
    `tokenRefreshedMsg` / `tokenRefreshFailedMsg` constructors are gone. `run`
    is the `refresh_token` def; `TokenRefreshedMsg` / `TokenRefreshFailedMsg`
    are its minted `refresh_token_ok` / `refresh_token_err`.
  - `authed-call`: `refresh` leaves the config, `handlers` and `AuthedPorts`
    are gone, `succeed(s, msg)` / `fail(s, msg)` read the key off `msg.cmd`,
    and the knob exposes `run`, `refresh`, `deadlines` and `timer`.

  `./paginate` / `./flow`:

  - `paginated-walk`: `handlers` and `PaginatedWalkPorts` are gone;
    `pageOk(s, msg)` / `pageErr(s, msg)` take the minted Msg; `fetch` is the
    page-fetch def; `subs` → `deadlines`, plus `timer`. The deadline
    re-exports are gone (import them from `./resilience`).
  - `reconciler`: the same — `ReconcilerPorts` and `handlers` gone,
    `pageOk(s, msg)` / `pageErr(s, msg)`, `scanPage` def, `deadlines` / `timer`.
  - `monitored-run`: `handlers` / `MonitoredRunPorts` gone; `checkpoint` is the
    `snapshot_write` def; `subs` → `deadlines`, plus `timer`.
  - `batch-window`: the knob's `handlers()` is gone; new `timer` / `timerFor`
    arm the window on the built-in `timer`. `subs` and `subscribeBatchWindow`
    stay for the absolute-deadline form.
  - `fan-out`: `handlers(ports)` is renamed `completion(ports)`.

  `./persistence`:

  - `snapshot`: `handlers`, `SnapshotStore`, `SnapshotPorts` and the
    `snapshotSaved` / `snapshotFailed` / `snapshotLoaded` / `snapshotLoadFailed`
    constructors are gone. `write` / `load` are the Cmd defs
    (`snapshotWriteDef<V>()`, new `snapshotLoadDef<V>()` replacing the
    `snapshotLoad` constant); their Msgs are the minted `snapshot_write_ok` /
    `_err` and `snapshot_load_ok` / `_err`. `confirm` reads `msg.cmd.seq`.

  `./jev`:

  - `JevPort`, the `port` config, `handlers`, `ask()`, `JevAskFailure`,
    `JevSub` and the deadline / mount re-exports are gone. The HTTP call is
    your `resilient_run` handler: it returns `ask.decode(request, reply)` (new
    pure `decodeJevReply`), `ask.rejected(cause)` (`jevCallThrew`) or
    `ask.offline(request)` (`offlineJevAnswer`). New: `JevHttpReply`,
    `JevRejected`, `jevAskErrOf`. `succeed(s, msg)` / `fail(s, msg)` take the
    minted Msg; `fail` stores the typed `JevAskErr`.
  - `classify-batch`: `port` and `handlers` gone; `ask` is the Cmd def and
    `decode` / `rejected` / `offline` build the handler's outcome. `subEntries`
    arms the window on the built-in `timer`; `subscribers()` returns only the
    cache eviction runner.

  `./agent` (experimental):

  - `unsafeDetachedHandlers`, `AgentPorts` and `AgentDetachedHandlers` are gone.
    New: `brainInterpret()` (the brain call's handler) and `brain` (its
    `Cmd.define`d def). `toMachine()` lists the brain def in `cmds`.
  - `succeed(s, msg, at)` / `fail(s, msg, at)` take no key. The brain settle
    Msgs are the minted `resilient_run_ok` / `resilient_run_err`; an `llm`
    failure's `error` is the `LlmErr` read off the Msg.

  `./testing`: `drive` now mints a `Cmd.define`d Cmd's outcome into its settle
  Msg through the machine's `cmds`, as `run` does, and takes an optional `clock`.

- cc5d9bb: **Breaking:** tea no longer does dependency injection (ADR 0020). The provider
  graph and the `R` (requirements) channel on Cmds are removed.

  Removed from `@demlik/tea`:

  - The provider graph: `provide`, `layer`, `value`, `dep`, `isProvided`,
    `Provided`, `ProvidedCtx`, `Provider`, `Scope`, `OnReleaseError`, `DepToken`,
    `DepsOf`, `ProvideFailedError`, `UnknownProviderError` and
    `ProviderCycleError`.
  - The `"provide"` runtime error phase and `RuntimeErrorContext.provider`.
  - `Cmd.requirements`, `Requirements`, `RequirementsOf` and `RequiredCtx`, and
    `Cmd.define`'s `requirements` field.
  - `ScopedCtxArg`. `run`'s `ctx` is a plain object only.

  A Cmd type is now `Cmd<Type, Ok, E>`: the tag, the value it settles with, and
  the `_tag` union it can fail with. `CmdValue` and `CmdDef` lose their `R`
  parameter too; `CmdValue` gains `Ok` in its place.

  Migrate:

  ```ts
  // before
  const fetch = Cmd.define("fetch", {
    input, ok, err: ["not_found"],
    requirements: Cmd.requirements<{ http: Http }>(),
  });
  defineMachine({ types: { model, msg }, cmds: [fetch], … });
  run(machine, { ctx: provide({ http: layer(openHttp, closeHttp) }) });

  // after — name the ctx on the machine and hand `run` the object
  const fetch = Cmd.define("fetch", { input, ok, err: ["not_found"] });
  defineMachine({ types: { model, msg, ctx: {} as { http: Http } }, cmds: [fetch], … });
  const http = await openHttp();
  try {
    const rt = await run(machine, { ctx: { http } }).ready;
    // …
  } finally {
    await closeHttp(http);
  }
  ```

  `@demlik/tea/agent` (experimental): `tool()` no longer takes `requirements`.
  Annotate the handler's `ctx` parameter instead — `async (args, ctx: { kb: Kb },
{ ok, fail }) => …` — and `defineAgent` / `toMachine({ tools })` still demand
  that ctx at `run`. `ToolsCtx<T>` names the ctx a tool set reads.

  The how-to "Scope a resource across a run" is removed with the API it taught.

- cc5d9bb: One run-handle type that every engine's `run` returns (#281, map finding #250).
  `@demlik/tea/react` and `@demlik/tea/do` are typed against it and import no
  engine.

  **Breaking (`./react`, `./do`, stable tier):** `useMachine` and
  `createAgentHost` take the engine's `run` as an input.

  ```ts
  // before
  useMachine(machine, { ctx, interpret });
  createAgentHost({ buildMachine, store, ctx, toSseFrame });

  // after
  import { run } from "@demlik/tea/promise";
  useMachine(machine, { run, ctx, interpret });
  createAgentHost({ run, buildMachine, store, ctx, toSseFrame });
  ```

  - New in `@demlik/tea`: `RunHandle<S, M, E>` (`dispatch`, `subscribe`,
    `observe`, `onBoot`, `on`, `ready`, `stop`), `BootedRunHandle<S, M, E>` (the
    handle `ready` resolves to, adding `getState`), `RunOptions` (the options
    every engine's `run` accepts: `ctx`, `interpret`, `subscribe`, `store`,
    `events`) and `EngineRun` (an engine's `run`, as a host adapter sees it).
    The Promise engine's `BootingRuntime` extends `RunHandle`, and its `Runtime`
    is a `BootedRunHandle`, so `run` from `@demlik/tea/promise` fits `EngineRun`
    as it is.
  - `useMachine` rebuilds the runtime when `run`'s identity changes, like
    `ctx` and `store`. Pass the engine's own function, not an inline wrapper.
  - `useRuntime` takes any `BootedRunHandle`. `bootResume` and `autoBoot` take
    any `RunHandle`. `driveProjections` and `sseFromAgentEvents` were already
    typed on the members they read, and accept any handle.
  - `AgentHost.runtime()` resolves to a `BootedRunHandle`, not the Promise
    engine's `Runtime`, so it has no `result()` / `done()` / `idle()`. Read the
    terminal State from `host.result()`, which now applies the host's `terminal`
    predicate itself.

- cc5d9bb: The Promise engine's loop is a small core now (#280, spike #264). It keeps one
  serial tail, saves before effects, reconciles Subs and runs Cmds, and it has
  no special case for any built-in. Each built-in (identity filter, supervision,
  dev checks, the `Cmd.define` edge, fenced stores, ports, `subscribe` /
  `observe` / `onBoot`, `on` events, `result` / `done`) is an internal extension
  of it, in a fixed order. `run` behaves as before.

  **Breaking (`./resilience`, battery tier):** `withTelemetry` is removed. It
  moved inside tea as the `telemetry` option of `run` (#268).

  ```ts
  // before
  const observed = withTelemetry(wired);
  run(observed.machine, { ...observed, ctx: { telemetrySink: (e) => log(e) } });

  // after
  run(wired.machine, { ...wired, telemetry: (e) => log(e) });
  ```

  - `run(machine, { telemetry })` hands the sink `{ seq, msgType, at }` after
    every applied transition. `seq` counts this run's transitions from 1, and
    `at` comes from `run`'s `clock`. The run never waits on the sink. A sink that
    throws or rejects reaches `onError` under `"observer"`.
  - The Model is no longer wrapped: state stays the machine's own, with no
    `{ base, $telemetry }` layer. The count is per run and is not persisted.
  - Removed from `./resilience`, with what replaces each: `withTelemetry` → the
    `telemetry` option; `TelemetryEvent` → `TelemetryEvent` from `@demlik/tea`
    (`at` is always set now); `TelemetryPorts` → nothing, the sink is the option
    itself; `TelemetryConfig` → nothing, the event shape is fixed;
    `TelemetryModel`, `TelemetrySlice`, `telemetryEmit`, `TelemetryEmitCmd` →
    nothing, there is no wrapper Model or Cmd.
  - New in `@demlik/tea`: `TelemetryEvent` and `TelemetrySink`.

- cc5d9bb: Split the package into three entry points: the core, the Promise engine and the Effect engine

  **Breaking:** `run`, `driveToDone` and `DriveToDoneOptions` moved from `@demlik/tea`
  to `@demlik/tea/promise`. The root no longer exports them. Change the import:

  ```ts
  // before
  import { defineMachine, run } from "@demlik/tea";
  // after
  import { defineMachine } from "@demlik/tea";
  import { run } from "@demlik/tea/promise";
  ```

  - `@demlik/tea` is the neutral core (`defineMachine`, `Cmd`, `replay`, the pure
    types). It imports no engine.
  - `@demlik/tea/promise` (stable) is today's engine, unchanged apart from where
    it lives.
  - `@demlik/tea/effect` (experimental) is published empty for now. The Effect
    engine lands there later. `effect` is a new **optional** peer dependency, so a
    Promise user installs nothing new.

  An import-graph test keeps the three apart: the core reaches neither engine,
  `./promise` and `./effect` never import each other, and only `./effect` may
  import `effect`.

- cc5d9bb: **Breaking:** a machine's Subs are data. The two Sub forms merge into one
  (#251 R1.4, spike #252), and the code that opens a resource moves to `run`.

  ```ts
  // before
  const machine = defineMachine({
    types,
    init,
    update,
    subscriptions: (s) =>
      s.waiting ? [{ id: subId("retry"), type: "retry", delayMs: 500 }] : [],
    subscribe: { retry: fromTimeout(() => ({ type: "retry_due" })) },
  });
  run(machine, { interpret });

  // after
  const machine = defineMachine({
    types,
    init,
    update,
    subs: [
      {
        type: "timer",
        deps: (s) =>
          s.waiting ? { ms: 500, msg: { type: "retry_due" } } : null,
      },
    ],
  });
  run(machine, { interpret });
  ```

  - `Machine.subs` is `[{ type, deps(state) }]`. `deps` returning `null` or
    `undefined` means off. The id is a hash of `{ type, deps }` (`subIdOf`), so a
    Sub starts when `deps` turns non-null, is left alone while it is unchanged,
    restarts when it changes, and stops on `null` or `stop()`. `deps` must be
    plain data.
  - `Machine` has no `subscriptions` or `subscribe`, and `DepKeyedSub` has no
    `source`. `DepKeyedSub<S, U>` is now the entry type, typed per Sub variant.
  - `Sub<T, D>` is `{ id, type, deps }` — the running Sub a runner receives. A
    runner reads its data off `sub.deps`. Declare a machine's Subs in
    `types.sub` as `Sub<"type", Deps>` variants.
  - Runners arrive at `run(machine, { subscribe })` (and `useMachine`). A
    runner is `(sub, ctx, dispatch) => Dispose`. `subscribe` is required when
    the machine declares a Sub type the engine does not ship, one runner per
    type. A declared type with no runner makes the dispatch reject instead of
    silently never starting.
  - Built-in `timer` on the Promise engine: `{ type: "timer", deps: (s) => ({
ms, msg }) }` dispatches `msg` after `ms` with no runner. A `subscribe.timer`
    entry replaces it, so a test can drive time with its own clock (#270).
  - A runner's `dispatch` never runs a transition on the runner's own stack; the
    Msg is queued behind the current step (spike #260).
  - `replay(...).subs` is the list of running Subs at the final state
    (`{ id, type, deps }`). `replay(...).depSubs` is gone.
  - Removed: `SubIdCollisionError` (the type is part of the id, so two Sub types
    can no longer collide).
  - New in `@demlik/tea`: `subIdOf`, `TimerSub`, `TimerDeps`, `BuiltinSub`,
    `BuiltinSubType`, `SubscribeArg`, and `Wired` (a machine beside its
    `interpret` and `subscribe`).
  - `structuralHash` treats a key holding `undefined` as absent, as JSON does,
    so `{ name: undefined }` and `{}` are one id.

  Every in-tree Sub is ported. By subpath:

  - `.` Sub factories: runners read `sub.deps` (`S extends Sub<string, XData>`),
    and `SubscribeHandler` returns `Dispose`. A changed deps value (url, period,
    channel) is a new id, so the runner restarts; it used to be ignored.
    `defineManagedResource` and `fromTransport` take the Sub type as their first
    type parameter (`name`) and return `{ type, depKeyed(when), subscribe, … }`.
    `ManagedResourceSub` / `TransportSub` are `Sub<N, TKey>`. Removed, each
    with what replaces it: - `.sub(key)` → `.depKeyed(when)`. Put the entry in `subs` and move the
    `if` that picked the key into `when(state)`, returning `null` for off. - `.subIdFor(key)` → `subIdOf(battery.type, key)`. The id is derived from
    the type and the key now. - `defineManagedResource`'s `.gated(when)` and `GatedManagedResource` →
    `.depKeyed(when)`. It takes the same `when` and gives a `subs` entry. - `combineManagedResources` and `CombinedManagedResources` → nothing to
    combine. Each battery's `name` is its own Sub type, so list each
    battery's `.depKeyed(when)` in `subs` and put each `.subscribe` in the
    `subscribe` table under its `type`: `subscribe: { [a.type]: a.subscribe,
[b.type]: b.subscribe }`.
  - `./node`: `NodeWsSub` / `NodeTimerSub` / `NodeSignalSub` carry plain deps
    (`NodeWsDeps { key, url }`, `NodeTimerDeps`, `NodeSignalDeps`). The ws
    callbacks move to `nodeSubscribe({ ws: { onMessage, onOpen?, onClose?,
onError? } })`. The ws registry and `sendToWebSocket(ctx, key, data)` key on
    your `key`, not a `SubId`. Removed: `AssertNodeSubIsSub`, with no
    replacement needed. It was a compile-time check that `NodeSub` fits `Sub`;
    each node Sub is now declared as a `Sub<"type", Deps>`, so the fit holds by
    construction. Delete any reference to it.
  - `./resilience` (battery): `DeadlineSub` is one deadline entry. A machine arms
    a battery's deadlines as ONE `deadline` Sub: `subs: [deadlinesSub((s) =>
rc.subs(s.slice))]` and `run(machine, { subscribe: { deadline:
subscribeDeadline } })`. New: `DeadlinesSub`, `deadlines`, `deadlinesSub`. A
    change to the list re-arms every deadline for its remaining time.
    `mountResilientCall` returns `subs` entries in place of `subscriptions`.
    `withDeadline` / `withResilience` / `withTelemetry` take and return a
    `Wired`. `withDeadline` counts down on the built-in `timer`; removed:
    `DeadlineTimeoutSub`. `ResilienceTimerSub` is `Sub<"$resilience:timer",
readonly DeadlineSub[]>`. `cacheEvictionSub(name, everyMs)` returns a `subs`
    entry; `CacheEvictionSub` is `Sub<"cache", CacheEvictionDeps>`.
  - `./flow`, `./timing`, `./paginate`, `./jev` (battery): the same deadline
    shape; `deadlinesSub` / `DeadlinesSub` are re-exported. `JevSub` is
    `DeadlinesSub`. classify-batch's `subs(state, id?)` returns only the window
    deadlines, and the new `subEntries(select, id?)` gives the machine's `subs`
    entries (window plus cache eviction).
  - `./agent` (experimental): `toMachine()` and `defineAgent(...).machine(input)`
    return a `Wired` that carries `subscribe`; the machine's Sub type is
    `DeadlinesSub`.
  - `./do`: `createAgentHost`'s `buildMachine` returns a `Wired`.

## 0.15.0

### Minor Changes

- `liftSlice` and `readInOrder` on the root door — compose battery slices without
  re-deriving the lens.

  A composition that owns several pure battery slices (a batch window, a fan-out,
  a cache) used to hand-write the lift for every verb (`{ ...s, slice }`) and
  re-derive the precedence of every derived read; the jev `classify-batch`
  composition shipped a stale-read bug from exactly that. `liftSlice(key)` turns a
  `(slice) => [slice, cmds]` verb into a `(s) => [s, cmds]` one, and
  `readInOrder(steps)` states a derived read's precedence as data instead of as
  the order of `if`s. `liftResilience` and `liftJevAsk` keep their names,
  signatures and subpaths and now delegate to `liftSlice`; `classify-batch` reads
  through `readInOrder`. No new dependency.

- f7e4e6d: `mountResilientCall` — mount a resilient-call knob with a spread instead of
  eight hand-spliced wiring points.

  Splicing `createJevAsk` or `createLlmCall` into a machine meant writing `init`,
  the attempt cell, `succeed`, `fail`, `onTimer`, `subs`, `subscribe` and
  `interpret` by hand, and three of those failed only at runtime: folding the
  result before the inherited verb wedged the slice at `running`, a dispatching
  interpret handler settled one invoke and stalled the loop, and an omitted
  `subscribe: { deadline: subscribeDeadline }` meant a backed-off retry never
  fired.

  `mountResilientCall(knob, { slice, attempt, onOk, onErr, onDeadline })` returns
  `{ init, update, subscriptions, subscribe, interpret }` fragments a consumer
  spreads into `defineMachine`. The settle cells run the inherited verb and hand
  the already-settled model to the fold, so the ordering bug is not expressible;
  `subscribe` and `interpret` ride on the fragments, so neither can be forgotten.

  There are three folds rather than two because there are three settle paths. A
  call that exhausts its deadline settles `failed` inside the slice and emits no
  settle Msg, so it reaches no `onErr`; `onDeadline` is that failure class's fold,
  handed the key and the slice's own error. Omit it and only the slice advances,
  exactly as omitting `onOk` / `onErr` does.

  The two settle cells are keyed off the knob's own Msg names, so a knob built
  `createResilientCall<I, R, "jev">({ name: "jev" })` mounts into `jev_ok` /
  `jev_err` and two named knobs spread into four distinct cells. An unnamed knob
  is `resilient`, so the keys read `resilient_ok` / `resilient_err` as before. The
  knob itself now carries that `name` as a readable field.

  Per ADR 0015 it hides assembly and nothing else: the resilience slice stays a
  plain readable Model field, and every verb the mount calls is still exported and
  callable by hand.

  New on `@demlik/tea/resilience` (and re-exported from `@demlik/tea/jev`):
  `mountResilientCall`, plus the types `DeadlineSettled`, `MountableKnob`,
  `MountConfig`, `MountedCell`, `MountedResilientCall`, `Settle` and
  `SettleFold`.

- 38cf090: `createResilientCall` accepts an optional `name`, so a knob owns its settle Msgs

  A resilient-call knob built with `{ name: "jev" }` emits `jev_run` and settles
  through `jev_ok` / `jev_err`, and the settle Msg types are generic in that name.
  A machine mounting two knobs of the family under distinct names therefore gets
  one `update` cell per knob, each already narrowed to that knob's payload —
  replacing the hand-written `key` switch that a single shared cell forced, which
  the type checker could not grade. The name leads the retry and deadline Sub ids
  as well (`jev:retry:<key>`), so two knobs cannot share one timer on one key.

  The deadline Msg follows the name too: a knob built with `{ name: "jev" }`
  receives `jev_deadline`, not `deadline_exceeded`, and `mountResilientCall` keys
  its deadline cell off the knob's name, so two mounted knobs no longer collide on
  one cell. An unnamed knob still receives `deadline_exceeded`, byte for byte.

  **`resilient_ok` / `resilient_err` — and `resilient_run`, and the
  `resilient:retry:<key>` / `resilient:deadline:<key>` Sub ids — remain the
  default for every knob that passes no name.** Nothing changes for an existing
  machine, example or doc unless it opts in.

  `N` is not inferable from the knob's input and result types, so an opted-in knob
  spells all three type arguments:
  `createResilientCall<In, Out, "jev">({ name: "jev", ... })`. The `name` field is
  typed at `N`, so the value and the type cannot drift apart.

- f5cea99: `@demlik/tea/testing` publishes `drive` — the runtime's Cmd→handler→settle-Msg
  loop as one call, for a test.

  `bindMachine` returns the Cmds a fold emitted and stops; performing them was
  the caller's, so every consumer test exercising a Cmd-emitting machine
  hand-wrote the same guarded loop (including the one the jev how-to shipped as
  a thing to copy).

  ```ts
  import { drive } from "@demlik/tea/testing";

  const { state, trace } = await drive(
    machine,
    initial,
    { type: "classify", key, memo, at: 0 },
    ask.handlers()
  );
  ```

  `drive` composes `bindMachine`'s synchronous `step` and adds no second reducer
  path — no `Runtime`, no observation, no clock. It returns the **history** as
  well as the endpoint: `trace` is every Cmd dispatched and every Msg folded, in
  order, so a test asserts on the sequence too, and replaying the trace's Msgs
  through `replay` from the same initial state reproduces the returned `state`.

  Exceeding `maxRounds` (default 100) throws `DriveRoundsExceededError` carrying
  the round count and the partial trace, rather than returning a half-driven
  state a test would assert green on. A rejecting handler's own error propagates
  unchanged, with the partial trace recoverable via `driveTraceOf`.

  Also exported: `DriveResult`, `DriveTraceEntry`, `DriveOptions`,
  `DriveCtxArg`, `DriveNoHandlerError`, `DEFAULT_MAX_ROUNDS`.

### Patch Changes

- `parseAnswers` in `@demlik/tea/jev` validates through a zod schema derived from
  the questions map instead of hand-written guards followed by a cast; the accept
  set is unchanged. One observable difference: a body with several faults at once
  now reports the arm zod's strict object shape reaches first (membership and
  totality are one check), where the old walk reported whichever guard ran first.
  Single-fault bodies map to the same `JevErr` arm as before; the multi-fault
  precedence is pinned by tests and stated in the module docblock.

## 0.14.0

### Minor Changes

- af74406: A run can be stopped from outside. `agent.run(input, { signal })` and
  `driveToDone(handle, start, isTerminal, { signal, cancel })` take an
  `AbortSignal`, and an abort is a TRANSITION rather than a throw: the run settles
  on a new `cancelled` terminal outcome and the call RESOLVES with it. Nothing
  rejects, and a cancellation is never a `DriveFailedError` — a stop button is not
  a failure.

  The outcome is in the Model, which is the point. A process killed after an abort
  resumes reading a run that ENDED, instead of restarting the run its user
  stopped. `status(state)` answers `{ kind: "cancelled", at }`, a member of the
  status union in its own right — a consumer handling `done` and `failed` has not
  covered every way a run can end, and now the compiler says so.

  A signal already aborted when `run` is called ends the run before the first
  model call is made.

  What cancellation does NOT do is recall work already in flight: a promise cannot
  be cancelled, so a tool handler mid-call runs to its own end. Its result reaches
  no `onEvent` listener and never folds into the Model, and it does not hold the
  runtime's teardown. Propagating the signal INTO handlers is a separate seam this
  does not open.

  Omit the signal and every existing run path behaves exactly as before.

  `DriveToDoneOptions` is now a type alias rather than an interface, because
  `signal` and `cancel` are a PAIR — the kernel has no built-in cancel Msg, so a
  signal with nothing to dispatch is a stop button wired to nothing, and the union
  makes that unrepresentable. Every existing use as a type is unaffected; a
  consumer that `extends` it must switch to an intersection.

- a18b660: The bare flow knobs move inside the package (ADR 0015, ADR 0016). Eight battery subpaths
  leave `exports`; every primitive they published still exists, under
  `src/internal/flow/`, and is no longer importable from outside the package. `saga` and
  `workflow` stay two separate modules (ADR 0010: the boundary is compensation); only their
  doors close.

  | Removed door                 | Internal home                      |
  | ---------------------------- | ---------------------------------- |
  | `@demlik/tea/fan-out`        | `src/internal/flow/fan-out`        |
  | `@demlik/tea/monitored-run`  | `src/internal/flow/monitored-run`  |
  | `@demlik/tea/poller`         | `src/internal/flow/poller`         |
  | `@demlik/tea/reconciler`     | `src/internal/flow/reconciler`     |
  | `@demlik/tea/saga`           | `src/internal/flow/saga`           |
  | `@demlik/tea/workflow`       | `src/internal/flow/workflow`       |
  | `@demlik/tea/await-terminal` | `src/internal/flow/await-terminal` |
  | `@demlik/tea/batch-window`   | `src/internal/flow/batch-window`   |

  `workflow`'s two Cmds — `workflow_activity`, `workflow_compensation` — are now built by
  `Cmd.define` constructors (`workflowActivityDef<A>()`, `workflowCompensationDef<A>()`), so
  each carries its input shape as a type. The emitted records are unchanged; a ledger written
  before this release folds identically. The other moved modules emit no Cmds of their own.

  `docs/reference/saga.md` and `docs/reference/workflow.md` go with their doors.

- 897a0de: The grouped battery doors are open. Seven new subpaths, all `battery` tier:

  | Door                      | What is behind it                                                                                                                                                                |
  | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `@demlik/tea/idempotency` | `idempotency`, `idempotent-intake`                                                                                                                                               |
  | `@demlik/tea/flow`        | `await-terminal`, `batch-window`, `fan-out`, `monitored-run`, `poller`, `reconciler`, `saga`, `workflow`                                                                         |
  | `@demlik/tea/resilience`  | `authed-call`, `cache`, `circuit-breaker`, `deadline`, `rate-limit`, `resilient-call`, `retry-to-success`, `token-refresh`, `with-deadline`, `with-resilience`, `with-telemetry` |
  | `@demlik/tea/timing`      | `debounce`, `throttle`, `throttled-input`                                                                                                                                        |
  | `@demlik/tea/persistence` | `recorder`, `snapshot`, `trace-replay`                                                                                                                                           |
  | `@demlik/tea/paginate`    | `paginator`, `paginated-walk`                                                                                                                                                    |
  | `@demlik/tea/work-queue`  | `work-queue`, its pure `ops`, and the `adapter` verb seam                                                                                                                        |

  A consumer who needed exactly-once payouts or a compensating workflow had to
  copy the source: the modules were finished and tested and simply unreachable.
  Each door is a re-export file over `src/internal/`, so nothing moved, nothing
  was renamed, and no module's own file path changed.

  `battery` means these may break in a minor, before and after 1.0, provided the
  changelog for that minor says so — a weaker promise than `stable`, and the
  reason a battery break never forces a major on someone who never imported one.
  The doors are grouped rather than one-per-module because a door is a permanent
  promise and a maintenance cost; `MAINTAINING.md` carries the tier row for each.

  One name needed a decision. `resilient-call` and `with-deadline` each declare a
  different `DeadlineConfig` — a per-call in-process budget, and an inactivity
  window with a progress predicate. On `@demlik/tea/resilience`, `DeadlineConfig`
  is `with-deadline`'s, the consumer-facing wrapper's knob; `resilient-call`'s is
  carried through as `ResilientCallDeadlineConfig`. Both are reachable.

  `@demlik/tea/idempotency` and `@demlik/tea/work-queue` were published before and
  closed by the v0.13.0 sweep. They are open again at `battery`, re-exporting the
  same modules from their in-tree home.

  Reference pages are generated for all seven. The generator now follows a
  re-export to the declaration it names, so a symbol one door carries from another
  module's declaration renders its real kind and summary instead of an empty
  `Reference` row.

- 5ca5dbe: The composed-flow families move inside the package (ADR 0015, ADR 0016). Eleven battery
  subpaths leave `exports`; every primitive they published still exists, under
  `src/internal/{timing,paginate,idempotency,work-queue}/`, and is no longer importable from
  outside the package. `debounce`, `throttle` and `throttled-input` stay three separate
  modules (ADR 0010's no-collapse verdict); only their doors close.

  | Removed door                      | Internal home                                  |
  | --------------------------------- | ---------------------------------------------- |
  | `@demlik/tea/debounce`            | `src/internal/timing/debounce`                 |
  | `@demlik/tea/throttle`            | `src/internal/timing/throttle`                 |
  | `@demlik/tea/throttled-input`     | `src/internal/timing/throttled-input`          |
  | `@demlik/tea/paginator`           | `src/internal/paginate/paginator`              |
  | `@demlik/tea/paginated-walk`      | `src/internal/paginate/paginated-walk`         |
  | `@demlik/tea/idempotency`         | `src/internal/idempotency/idempotency`         |
  | `@demlik/tea/idempotency/adapter` | `src/internal/idempotency/idempotency/adapter` |
  | `@demlik/tea/idempotent-intake`   | `src/internal/idempotency/idempotent-intake`   |
  | `@demlik/tea/work-queue`          | `src/internal/work-queue`                      |
  | `@demlik/tea/work-queue/ops`      | `src/internal/work-queue/ops`                  |
  | `@demlik/tea/work-queue/adapter`  | `src/internal/work-queue/adapter`              |

  `idempotent-intake`'s two Cmds — `intake:process`, `intake:replay` — are now built by
  `Cmd.define` constructors (`intakeProcessDef<P>()`, `intakeReplayDef<R>()`), so each carries
  its input shape as a type. The emitted records are unchanged; a replay log written before
  this release folds identically. The other moved modules emit no Cmds of their own.

  `docs/reference/work-queue.md` goes with its door.

- 447c3f9: `defineAgent(cfg)` grows `.with({ interpret })`, so one unusual requirement costs one
  interpret cell instead of a rebuild under `createAgent`.

  The gap it closes is the ramp: three intents on one side, fourteen fields on the other, and
  nothing in between. `.with` wraps a NAMED cell of the machine the lid already built and
  returns another defined agent — `run`, `machine`, `with` again — so the agent it was called
  on is unchanged and every cell the overlay does not name is carried over by reference.

  ```ts
  const queued = defineAgent({ model, tools: [fetchRate], instructions }).with({
    interpret: {
      fetch_rate: (next) => async (cmd, ctx, dispatch) =>
        inTurn(() => next(cmd, ctx, dispatch)),
    },
  });
  ```

  The wrapped cell settles through the SAME typed Cmd→Msg edge as the cell it wraps: `next`
  resolves the `Cmd.define`d `<tool>_ok` / `<tool>_err` Msg carrying the call's own `callId`,
  and returning it unchanged is what keeps the fold — and a replay of the wrapped run —
  identical to the unwrapped run's. That is the door's whole contract: it is one over the
  effect boundary, never over the fold. A cell that must settle differently is a different
  machine, and `createAgent` is still where you build one.

  `with` composes, later call outermost (`a.with(x).with(y)` enters `y` first). Naming a cell
  the machine has none of throws at `machine(input)` — where the table to check the name
  against exists — listing the cells it does have.

  Additive: an agent that never calls `with` builds the same machine, from the same cells, as
  before. New types beside it: `DefinedAgentMsg`, `DefinedAgentCmd`, `DefinedAgentInterpret`,
  `InterpretOverlay`, `DefinedAgentOverlay`.

- 45f5d5d: `defineAgent({ model, tools, instructions })` on `@demlik/tea/agent` (experimental tier) —
  the lid over `createAgent`. Three intents in, `{ run(input), machine(input) }` out: the
  single-stage wiring (`stages`, `turnOf`, `schemas`) is defaulted, the tool cells derive from
  `toolRouter`, the prompt renders off the Model, and the drive loop is `driveToDone`. It hides
  wiring, never state (ADR 0015): the Model has the same slice keys as a hand-wired
  `createAgent` machine, and `machine(input)` feeds the raw `run`.

  `instructions` is durable. `AgentState` gains an `instructions: string | null` slot on both
  paths, set at `init` from the new `createAgent` config field of the same name and never
  touched by a compaction fold, so a replay reproduces the exact prompt that ran and a
  rehydrated run keeps the prompt it started with (ADR 0004). `payloadOf` receives it as a
  third argument. A Model persisted before the slot existed rehydrates with `null`.

- f91388e: `defineMachine` names Model and Msg once, as values, under a new `types` option — no type
  arguments, no hand-spelled `Settled<typeof cmd>` union, no separate `Reducer<…>` annotation.

  ```ts
  const machine = defineMachine({
    types: { model: {} as Model, msg: {} as Msg },
    cmds: [lookup, audit],
    init: (loaded) => [loaded ?? initial, []],
    update: {
      go: (m, msg) => …,
      lookup_ok: (m, msg) => …, // settled cells inferred from `cmds`
      …
    },
    interpret: { lookup: settle(lookup, async (cmd, ctx) => …) },
  });
  ```

  `S` and `M` come from `types`; `C` and the settled half of `M` from `cmds`; each interpret
  handler's `ctx` from its own Cmd's `requirements`. `run(machine, { ctx })` demands exactly what
  it demanded before.

  **Migration.** The five-slot explicit-generic form still compiles and is not deprecated in this
  release, so nothing breaks. To move a call site:

  ```diff
  -defineMachine<Model, Msg, typeof lookup, never, NoCtx>({
  +defineMachine({
  +  types: { model: {} as Model, msg: {} as Msg, ctx: {} as NoCtx },
     cmds: [lookup],
  ```

  `cmd` and `sub` under `types` carry a hand-written Cmd / Sub union — the slots `cmds` and
  `subscriptions` cannot imply. Drop the slot entirely where the old call passed `never`.

  One shape needs a nudge: a **zero-parameter** function returning a fresh discriminated literal
  (`init: () => [{ type: "idle" }, []]`, `interpret: { x: async () => ({ type: "done" }) }`) is
  checked before the type parameters are fixed, so `"idle"` widens to `string`. Name the parameter
  you are ignoring — `init: (_loaded) => …` — and it narrows again.

  `Settled`, `Reducer`, `Transitions` and `NoCtx` stay exported for a reducer split into its own
  file.

- 32a296b: `driveToDone(handle, start, isTerminal, { failed? })` runs a machine from its
  start Msg to its terminal State in one call and stops the runtime on every exit.

  It replaces the six-step loop every "run this machine to done" caller
  hand-wired — `await ready`, `observe`, park a promise, `dispatch(start)`,
  `getState()`, `stop()` — whose two quiet failure modes were an observer left
  attached and a `stop` never awaited. The observer is detached and `stop()`
  awaited whether the drive resolves or rejects.

  Rejections are typed. A final State the caller's `failed` predicate marks
  rejects with the new `DriveFailedError<S>`, the State riding on `error.state`.
  A machine that never settles rejects with the existing `QuiescenceTimeoutError`
  from the cap `dispatch` already enforces — no second clock.

- f2fceb0: **Breaking:** two dead `@deprecated` aliases are removed outright (ADR 0016).

  - `diff` under `./parity` — use `parityEqual`. Same function, the
    non-inverted name: it returns `true` when the two values are equal.
  - `ContextFree` under `./pure` and the root — use `NoCtx`. Same type, the
    one name for the context-free-ctx marker.

  Neither had an in-tree use; both existed only to wait out a minor.

- e9e4111: A `Store` can now refuse a second live writer. Two runtimes pointed at one
  `agent.json` both drove the same run to done — `save` was unconditional, so the
  last writer won and neither could learn it had raced.

  New on the root subpath: `FencedStore<S>`, an optional widening of `Store<S>`
  that adds `fenced: true`, `loadFenced()` (bytes plus the version they were
  written at) and `saveFenced(state, expectedVersion)` (compare-and-swap);
  `isFencedStore`; and `StoreConflictError` (`_tag: "store_conflict"`), thrown when
  a swap finds a version other than the one it expected. `run` and
  `defineAgent().run` fence automatically when handed a fenced store: they read the
  version at boot and swap on every save. A run started after another has moved the
  version reads the current one, so the newer starter takes the fence and the older
  live writer is refused at its next save — having already fired the effects it
  reached by then. Only the boot race, where both processes read one version before
  either wrote, is refused before a single effect fires. Fencing buys at most one
  live writer from here on, not a guarantee that the loser never ran.

  `Store<S>` itself is unchanged and no implementor breaks. Fencing is opt-in per
  store for all of 0.x — `fileStore(path, parse, { fenced: true })` (version stamp
  guarded by a `wx` lock), `doStore(storage, parse, { fenced: true })` (inside
  `storage.transaction`), `memoryStore(initial, parse, { fenced: true })`. The
  unfenced call is byte-for-byte the old behaviour. `chromeStorageStore` stays
  unfenced deliberately: `chrome.storage` has no atomic compare-and-swap.

  See [ADR 0017](../../.decisions/0017-fencing-is-an-optional-store-widening.md).

- 7159a87: A resource can have a lifetime that spans a run. `provide({ … })` builds the
  `ctx` object `run` already takes, from a graph of providers with `acquire` and
  `release`, and `run` accepts it in place of the object:

  ```ts
  const scoped = provide({
    config: value({ url: process.env.DATABASE_URL ?? "" }),
    db: layer(
      ["config"],
      ({ config }: { config: { url: string } }) => connect(config.url),
      (db) => db.close()
    ),
  });

  await driveToDone(run(machine, { ctx: scoped, store }), start, isDone);
  ```

  The contract is Effect's `Layer` + `Scope`, copied point for point rather than
  invented: acquired once per run in dependency order and memoized, so a provider
  two others depend on is acquired exactly once; released in reverse acquisition
  order, exactly once, on every terminal — done, failed and cancelled all funnel
  through `stop()`. A `release` that throws does not stop its siblings and is
  reported to `onError` under `phase: "provide"` with the provider's key on
  `context.provider`.

  An `acquire` that fails releases what it had already acquired, in reverse, and
  surfaces as a typed `ProvideFailedError` naming the provider — it rejects
  `ready`, never escaping `run` as an uncaught throw.

  This is what a Cmd's `R` channel always meant. A `Cmd` is journaled data and a
  provider is a closure, so the Cmd can only ever carry the requirement — the
  graph that satisfies it lives in the host. The journal is unchanged: a run on a
  `provide` graph writes byte-identical bytes to the same run on a hand-built
  `ctx`, and replay, being a fold over Msgs, never calls an `acquire`.

  Works the same under `/node`, `/do` and `/mem` — those are `Store` adapters and
  this is the `ctx` seam all three share. `defineAgent`'s run options take the
  same widening, so an agent's tools get scoped resources too.

- 8609e71: `@demlik/tea/jev` is open — one new subpath at `battery` tier, over three
  modules:

  | Module           | What it is                                                                                                                           |
  | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
  | `protocol`       | TypeSafe Jev's wire contract as types plus two pure functions, `parseAnswers` and `classifyStatus`. No I/O.                          |
  | `ask`            | One Cmd over `resilient-call` that issues the call, with the HTTP caller injected as a `JevPort` and a pure `JevFallback` behind it. |
  | `classify-batch` | A stream of items turned into Jev calls by wiring `batch-window`, `fan-out` and the TTL `cache` around `ask`.                        |

  A Jev call is a map of questions you name, and an answer comes back under each
  name. The point of typing it is that a `choice` question's `criteria` keys ARE
  its answer's `choice` domain — write the rubric once and the narrowing is free
  at the call site:

  ```ts
  import { createJevAsk, jevQuestions } from "@demlik/tea/jev";

  const questions = jevQuestions({
    category: {
      type: "choice",
      instructions: "Which budget line is this?",
      criteria: { groceries: "Supermarkets", dining: "Restaurants" },
    },
  });
  // answers.category.choice : "groceries" | "dining"
  ```

  The door owns no API key: whoever builds the `JevPort` adapter owns the
  `Authorization` header, and a scripted test fake satisfies the same type — which
  is what makes a Jev-backed machine replayable.

  `battery` means this may break in a minor, before and after 1.0, provided the
  changelog for that minor says so. It is the honest tier here for a second
  reason: the door speaks a third-party wire contract, and a break upstream is a
  break here.

  The door is a re-export file over `src/internal/jev/`; nothing moved and nothing
  was renamed to open it. `docs/reference/jev.md` is generated with the rest, and
  [Ask Jev a typed question](https://github.com/kamp-us/tea/blob/main/packages/tea/docs/how-to/ask-jev-a-typed-question.md)
  wires a small machine end to end.

- e1d1d1a: Refusals name the accepted set, and `acceptedTypes(machine, state)` lets a caller ask first.

  A refusal used to carry `msgType` and `stateName` — what was refused and where — but not what the
  state would have taken, so learning that a state accepts nothing at all cost one dispatch per Msg
  type. `NoCellError` now also carries `acceptedTypes: readonly string[]`, read at the moment
  `lookupCell` makes the selection and the row is in hand, and the message states it: the accepted
  types when there are any, and "this state accepts no Msg at all" when there are none. The empty
  case is the one a caller acting on a possibly-final state most needs, so it is words rather than an
  empty pair of brackets.

  `acceptedTypes(machine, state)` answers the same question before anything is dispatched — the
  transitions form from the state's own row, the reducer form from the flat table's keys, an empty
  array for a state with no cells. `lookupCell`'s miss arm calls that same function, so asking first
  and dispatching-and-catching cannot be told different things about one `(machine, state)` pair; a
  property test asserts it over ragged tables in both forms. It sits beside `acceptsOf`, which
  answers about a `state.type` a tool already named rather than the state value a caller is holding.

  **Breaking for direct constructors only:** `new NoCellError(msgType, stateName)` now takes a third
  argument, `acceptedTypes`. Every in-package construction site passes it; a caller that only catches
  and reads the error is unaffected.

- c596afd: A transitions cell is optional: a missing cell declares that the state does not accept that message.

  `Transitions<S, M, C>` required every (state.type × msg.type) cell, so a machine could not say "in
  this state, only these messages are valid". A 6-state, 9-message machine was 54 cells, most of them
  `(s) => [s, []]`, and `acceptedTypes(machine, state)` had to report every message type for every
  state — truthfully, and uselessly for a panel deciding which buttons to light, a test asserting a
  phase's surface, or an agent driver deciding what to dispatch. The phase check moved into the cell
  as an `if (m.phase !== "paying") return [m, []]`, where a considered refusal and an unfinished case
  read identically.

  Cells are now optional, the way a statechart's `on` block lists the events a state handles and
  XState treats an unlisted event as no transition. What tea does differently is stay loud
  (ADR 0011): the runtime half already existed, so dispatching a message with no cell raises
  `NoCellError` naming the accepted set, and `tryApplyCell` returns that refusal as data. Nothing is
  silently ignored.

  The **row** stays required. Adding a member to your State union is still a compile-time obligation
  to say what that phase does; a phase that accepts nothing writes the empty row `{}` and means it.

  `ExhaustiveTransitions<S, M, C>` is the old floor, opt-in per machine — the same table with every
  cell required. Annotate your table with it and hand it to `defineMachine` unchanged; it is an
  annotation, not a third update form.

  The new explanation page [Which update form, and what a missing cell
  means](https://github.com/kamp-us/tea/blob/main/packages/tea/docs/explanation/pick-an-update-form.md) covers
  the choice and what the absence promises.

  **Migration: none.** An existing full table typechecks unchanged — optional cells only widen what
  is accepted. The reducer form is untouched; it remains the form for machines with no state
  discriminant.

- e3a8aa8: `tool()` grows `timeoutMs` and `retry`, so a `defineAgent` user can bound or retry one
  flaky tool without reaching down to `createAgent`.

  Both run in the reducer, through the same `resilient-call` family the brain call already
  uses, so the ladder is DATA on the durable Model rather than control flow inside the
  handler: a waiting retry is a `waiting_retry` phase with its timer armed as a
  subscription, and a process killed between two attempts resumes on the attempt it was on
  instead of refilling the budget. That is the property the only previously reachable
  recourse — a `Promise.race` or a `for` loop inside the handler — cannot have, because it
  lives inside the effect boundary.

  ```ts
  const fetchRate = tool(
    "fetch_rate",
    {
      description: "Fetch today's exchange rate",
      input: z.object({ pair: z.string() }),
      ok: z.object({ rate: z.number() }),
      err: ["upstream"],
      timeoutMs: 5_000,
      retry: {
        baseMs: 100,
        factor: 2,
        capMs: 5_000,
        jitter: "full",
        maxAttempts: 3,
      },
    },
    handler
  );
  ```

  A spent budget settles as `{ kind: "error", reason: 'retry_exhausted {"attempts":3,"last":"upstream"}' }`
  and an elapsed one as `{ kind: "error", reason: "timeout" }` — the same `ToolOutcome`
  shape every other tool failure already has, so an adapter that renders one renders these.
  Absorbed attempts never reach the conversation.

  Additive on every surface. A tool that declares neither field mints no slice entry, arms
  no timer, and behaves exactly as before. Two things are new beside the spec fields: the
  `AgentState.toolResilience` slice (`{}` for an agent that uses no knob) and the
  `AgentConfigCore.toolResilienceOf` seam a hand-wired `createAgent` fills, which
  `toolRouter` now serves as `resilienceOf`.

  `timeoutMs` is the whole call's budget, not one attempt's — measured from the first
  attempt, and a retry does not restart it. It does not cancel the handler either: a promise
  cannot be cancelled in JavaScript, so the call is over at the budget and the loop moves on
  while the attempt runs to its own end, folding nothing when it settles late.

- 78bf096: The persistence / observability modules and the agent-side leaves move inside the package
  (ADR 0015, ADR 0016). Six subpaths leave `exports`; every primitive they published still
  exists under `src/internal/`, and none of them is importable from outside the package.

  | Removed door               | New home                                |
  | -------------------------- | --------------------------------------- |
  | `@demlik/tea/recorder`     | `src/internal/persistence/recorder`     |
  | `@demlik/tea/snapshot`     | `src/internal/persistence/snapshot`     |
  | `@demlik/tea/trace-replay` | `src/internal/persistence/trace-replay` |
  | `@demlik/tea/journal`      | `src/internal/journal`                  |
  | `@demlik/tea/prediction`   | `src/internal/prediction`               |
  | `@demlik/tea/llm-call`     | `src/internal/llm-call`                 |

  **`@demlik/tea/machine-viz` stays where it is.** It is a `stable` subpath with real external
  callsites, and ADR 0016 (as amended by #83) keeps such a part on its own bare door rather than
  folding it into a grouped one — the same shape `@demlik/tea/retry-backoff` takes. `toMermaid`,
  `MachineVizOptions`, `safeId` and `safeLabel` are unchanged, and nothing about that door moves.

  `fileJournal` stays on `@demlik/tea/node` and the prediction ack primitive (`ack`, `initAck`,
  `NO_ACK`, `nextSeq`, `partitionByAck`, `reconcile`, `tagSeq`, and their types) stays on
  `@demlik/tea/pure`; those were always the public route, and only the mechanism-named doors
  behind them close. `@demlik/tea/agent` keeps re-exporting the `llm-call` types it did.

  `snapshot`'s two Cmds — `snapshot_write`, `snapshot_load` — are now built by `Cmd.define`
  constructors (`snapshotWriteDef<V>()`, `snapshotLoad`), so each carries its input shape as a
  type. The emitted records are unchanged; a checkpoint log written before this release folds
  identically. The other moved modules emit no Cmds of their own.

  `docs/reference/llm-call.md` goes with its door.

- 2353649: `createAgent` and `createLlmCall` take a plain function as the model.

  `model: async (messages) => turn` is now the common path where the
  `(modelId) => Llm` factory was required. The returned turn is validated
  through the purpose's schema (`agentTurnSchema` for the plain agent case),
  so a malformed answer surfaces as the run's `llm` failure exactly as a
  structured-output mismatch does — data on the settle Msg, never a throw
  out of the handler. The factory, and `withStructuredOutput(schema)` on it,
  stays the advanced form for a model that binds the schema itself.

  A bare `async` function is read as the plain port by its `AsyncFunction`
  tag; a sync function that returns a promise (`(m) => client.chat(m)`) goes
  through the exported `plainModel(fn)` to lift it into the factory shape.
  Passed bare, such a function is refused on its first call with an `LlmErr`
  whose `reason` is `PLAIN_MODEL_MISROUTE_REASON` — it names `plainModel(fn)`
  as the fix, and never reaches `withStructuredOutput`. `ModelPort` names the
  union, `PlainModel` the plain member. All under `./agent` and `./llm-call`,
  experimental tier.

- 311f8d7: **Thirteen doors.** The export map is the contract, and it had grown to sixty-odd subpaths — most
  of them a convenience for one caller that became a permanent semver promise the moment it
  published. It now carries exactly the public doors: `@demlik/tea`, `/do`, `/node`, `/mem`,
  `/react`, `/extension`, `/testing`, `/pbt`, `/agent`, `/retry-backoff`, `/devtools`,
  `/machine-viz` and `/parity`, plus `/package.json` and `/devtools/styles.css` (the asset stays
  with its door). A test pins the list, so a fourteenth door is now a decision made in the diff
  that adds it rather than a thing that happens.

  Nothing was dropped — the sub-doors folded into their parents as named exports, and every symbol
  they published is still exported, from one specifier up:

  - `@demlik/tea/pure` → `@demlik/tea`. The runtime-free surface (`Machine`, `Cmd`, `foldMsgs`,
    `applyCellChecked`, the prediction/ack helpers, …) is on the root door. The runtime-free
    _guarantee_ is unchanged and still enforced in-tree: nothing under `src/pure/` may import the
    runtime.
  - `@demlik/tea/subs` → `@demlik/tea`. `fromInterval`, `fromTimeout`, `fromEventTarget`,
    `fromEventSource`, `fromBroadcastChannel`, `fromPort`, `fromWebSocket`,
    `fromReconnectingWebSocket`, `defineListener`, `managedResource` and the transport types.
  - `@demlik/tea/extension/react` → `@demlik/tea/extension`. `useBackgroundRuntime`,
    `createBackgroundRuntimeContext` and their option/result types. The background service worker
    stays React-free: the re-export is side-effect-free, so a bundle that names no hook shakes React
    out.
  - `@demlik/tea/extension/subs` → `@demlik/tea/extension`. `fromChromeAlarm` and the other
    chrome-event Sub factories.
  - `@demlik/tea/extension/test-utils` → `@demlik/tea/extension`. `fakeChrome` / `FakeChrome`.
  - `@demlik/tea/pbt/arbitraries` → `@demlik/tea/pbt`. `arbMsg`, `arbMsgSequence`,
    `arbConstantMsg`, `arbGuidedSequence`, `arbRecordMsg`, `stubCtxThrowingProxy`,
    `MsgArbitraryTable`.
  - `@demlik/tea/pbt/runners` → `@demlik/tea/pbt`. `propertyInvariant`, `propertyTerminates`,
    `propertyTrace`, `foldEvents`, `Step`.

  Migration is one edit per import: drop the sub-path, keep the names.

- dd24db6: **BREAKING (experimental tier): the `chart` family is removed.** Nine subpaths are gone from the
  export map:

  - `@demlik/tea/chart`
  - `@demlik/tea/chart/inspect`
  - `@demlik/tea/chart/inspect/react`
  - `@demlik/tea/chart/inspect/styles.css`
  - `@demlik/tea/chart/report`
  - `@demlik/tea/chart/lane`
  - `@demlik/tea/chart/lane/react`
  - `@demlik/tea/chart/lane/styles.css`
  - `@demlik/tea/chart/lane/server`

  All nine carried the `experimental` tier in `MAINTAINING.md`, which is why this is a `minor` and
  not a `major`.

  **There is no replacement and no migration path.** Chart authored a machine as config and drew a
  fabrika lane; neither belongs in a state-machine substrate. The kernel (`defineMachine`, `run`,
  `replay`) and `@demlik/tea/machine-viz` are unaffected — nothing outside `src/chart/` imported it.

  **Last version that ships it: `0.13.0`.** The last commit carrying `src/chart/` is
  `78bf0966` (`git show 78bf0966` restores any of it). Git history is the archive; the code was not
  extracted to another package.

  **Known affected consumer:** `kamp-us/phoenix` imports `@demlik/tea/chart/lane/server` and will
  break on the next release. Pin `@demlik/tea@0.13.0` or vendor the module from the commit above.
  Migrating phoenix is tracked separately.

- 933f624: `Cmd.define`'s `R` channel is declared with `requirements`, not `needs` — one word per concept,
  and it is Effect's ("Requirements"). `deps` keeps its own meaning on `layer`: the edges between
  providers in the host-side graph. No alias — the field never shipped (ADR 0014 amendment #189).

  Migration: rename `needs` → `requirements`, `Cmd.needs<R>()` → `Cmd.requirements<R>()`, and
  `NeedsOf<C>` → `RequirementsOf<C>`. `RequiredCtx<C>` is unchanged.

- c289944: The resilience family moves inside the package (ADR 0015, ADR 0016). Eleven battery
  subpaths leave `exports`; every primitive they published still exists, under
  `src/internal/resilience/`, and is no longer importable from outside the package. Only
  `@demlik/tea/retry-backoff` remains public in this family — Binclusive imports it — and it is
  unchanged.

  | Removed door                   | Internal home                              |
  | ------------------------------ | ------------------------------------------ |
  | `@demlik/tea/resilient-call`   | `src/internal/resilience/resilient-call`   |
  | `@demlik/tea/with-resilience`  | `src/internal/resilience/with-resilience`  |
  | `@demlik/tea/authed-call`      | `src/internal/resilience/authed-call`      |
  | `@demlik/tea/cache`            | `src/internal/resilience/cache`            |
  | `@demlik/tea/circuit-breaker`  | `src/internal/resilience/circuit-breaker`  |
  | `@demlik/tea/deadline`         | `src/internal/resilience/deadline`         |
  | `@demlik/tea/rate-limit`       | `src/internal/resilience/rate-limit`       |
  | `@demlik/tea/retry-to-success` | `src/internal/resilience/retry-to-success` |
  | `@demlik/tea/token-refresh`    | `src/internal/resilience/token-refresh`    |
  | `@demlik/tea/with-deadline`    | `src/internal/resilience/with-deadline`    |
  | `@demlik/tea/with-telemetry`   | `src/internal/resilience/with-telemetry`   |

  The `@deprecated` stamp on `resilient-call` goes with its door: the module is
  `with-resilience`'s implementation and stays, internal.

  Every Cmd these modules emit is now built by a `Cmd.define` constructor — `resilient_run`,
  `$resilience:run`, `$deadline:decision`, `$telemetry:emit`, `refresh_token` — so each carries
  its input schema, result schema and failure tags as types. The emitted records are unchanged;
  a replay log written before this release folds identically.

- 0271b0d: `AgentStatus` on `@demlik/tea/agent` (experimental tier) gains an `idle` member, and `status(s)`
  returns `{ kind: "idle" }` for a Model whose `run.phase === "idle"` — the slice straight out of
  `init`, before any `agent_start`. Previously such a Model fell through to `running`, so a caller
  deciding "start or resume" off `status` booted a run that had not begun, and a DO host reading a
  hydrated-but-unstarted Model reported it live. A `stale` run still reads `running`; `failed`,
  `done` and `suspended` are unchanged. An exhaustive `switch` over `status(s).kind` now needs an
  `idle` arm.
- 8f36bcc: A second, optional model port shape on `@demlik/tea/agent` —
  `async (messages, { onChunk }) => turn`. `defineAgent` takes one `model` field for
  both shapes and tells them apart by arity (`isStreamingModel`), so a plain
  `async (messages) => turn` brain is still invoked with exactly one argument and
  nothing about an existing agent moves. New vocabulary: `TurnChunk`,
  `ModelStream`, `StreamingModel`, `DefinedAgentModel`, `isStreamingModel`.

  The deltas leave through a new `onChunk` run option, contained the way `onEvent`
  is — a throwing listener is warned about, never allowed to reject the model call
  it fired from.

  Streaming is a side channel, never state. A chunk is not journaled, not written
  to the `Store` and never folded into the Model, so the turn a streamed run
  settles is identical to the one a plain model would have settled, a replay
  reproduces that Model with no chunk in the journal, and a resume re-emits no
  delta of a turn that already settled.

- 5aa1c6a: A tool failure on `@demlik/tea/agent` (experimental tier) keeps its tag. `ToolOutcome`'s error
  arm now carries the `{ _tag, …payload }` the tool failed with, spread beside the `reason` string
  it always carried, so the failure the model reads as prose is the same failure host code can
  branch on. `toolErrorReason` and the `reason` it renders are unchanged — this is additive (#115).

  - `ToolFailure` — the stored error arm, `{ kind: "error", reason, _tag? }`. `_tag` is optional
    for one reason: a run persisted by 0.12.x was written before the tag was kept, so a `Store` can
    hand back a failure that has none. Every failure this version mints carries one.
  - `ToolError<T>` / `ToolFailureOf<T>` / `TaggedFailure<E>` — the failure union a router over `T`
    can settle with, and that union distributed over `{ kind, reason }`. Declared tags, `thrown`,
    the kernel's `malformed_result`, the router's `unknown_tool` / `malformed_args`, and the
    ladder's `timeout` / `retry_exhausted` (`ToolResilienceError`, new here: `ToolTimedOut` and
    `ToolRetryExhausted`).
  - `DefineAgentConfig.onToolError(outcome, ctx)` — optional, with `outcome` typed against this
    agent's own tools: a `switch` on `_tag` narrows the payload and an unhandled failure mode is a
    compile error. It fires once per failed CALL, and the two seams it fires from split on whether
    the tool declared `timeoutMs` / `retry`: a tool that declared neither is announced at the
    interpret boundary, before the fold and awaited there; a tool that declared either is announced
    off the fold, because its ending is minted by the reducer rather than by a handler and its
    absorbed attempts are failures the run did not produce. It is not re-fired on resume for an
    outcome already folded, and a throw is contained and warned like `onEvent`'s. `ToolErrorContext`
    is its second argument — the `callId` and the tool `name` the model asked for.

  `AgentVerbs.toolErr` now takes `string | ToolFailure`: a bare `reason` still settles an untagged
  failure exactly as it did, and a whole `ToolFailure` keeps the tag through the fold.

  Router-minted and ladder-minted failures carry their tag the same way, and `kind` / `reason` are
  written last, so a payload field of either name can never shadow the discriminant or the model's
  channel. Code that
  reads `outcome.reason` or discriminates on `outcome.kind` is unaffected.

- e04944e: `tool()` takes a required `description` — the model-facing sentence a provider adapter declares
  to the model beside the schema (Anthropic `description`, OpenAI `function.description`) — and
  surfaces it as `description: string` on `ToolDef` / `AnyToolDef` (experimental tier, #91). An
  adapter reads `t.description`, never a `.describe()` off the `input` schema: that one describes
  the arguments object and lands inside the emitted JSON schema, a different field on every wire
  format.
- d76da43: `tool()` on `@demlik/tea/agent` (experimental tier) hands its handler both settle constructors.
  The third argument is now `{ ok, fail }` instead of the bare `fail`, so a handler writes
  `ok(value)` for the success arm and never imports `better-result` itself — under pnpm's strict
  `node_modules` that transitive import did not resolve, and the tutorial's install line had grown a
  fourth package (#94).

  - `ToolOk<Ok, E>` — `ok(value)`, with `Ok` fixed to what the `ok` schema parses.
  - `ToolConstructors<Ok, E>` — the `{ ok, fail }` pair, the handler's third parameter.
  - `ToolHandler` is `(args, ctx, { ok, fail }) => Promise<Result<Ok, E>>`. A handler written
    against the positional `fail` reads `fail` as the pair now and does not compile; destructure
    it: `async (args, ctx, { ok, fail }) => …`.

- 0b14c96: `tool()` + `toolRouter()` on `@demlik/tea/agent` (experimental tier). Declare a tool once and
  derive what a consumer used to hand-write twice — the `toolOf` mapping and the interpret cell.

  - `tool(name, { input, ok, err, requirements }, handler)` — one colocated value built on `Cmd.define`
    (#44). The Cmd's input is the model's call `{ callId, args }` with `args` parsed against
    `input`; the handler returns `Result<Ok, E>` over the declared `_tag` union (an undeclared tag
    is a compile error) and reads the `requirements` slice off its ctx, demanded at `run`. The cell
    settles through the minted `<name>_ok` / `<name>_err`: a thrown handler becomes `_err`
    (`{ _tag: "thrown", message }`, or the thrown `_tag` when it is a declared one), never a
    rejection; an `_ok` value the `ok` schema rejects becomes the kernel's `malformed_result`.
  - `toolRouter([...tools])` — `toolOf` (total: an unknown name or args failing the schema ride a
    `tool_rejected` Cmd that settles as an error the model sees), the `interpret` table, the `defs`
    for `Machine.cmds`, and `outcomeOf` for reading a settled tool off its Msg.
  - `createAgent(...).toMachine({ tools })` — merges the router's cells, folds its `<name>_ok` /
    `<name>_err` into the conversation, and takes the tool Cmds off the `toolInterpret`
    obligation. `agentEvents({ tools })` projects those settles to `ToolSettled`. Both are
    additive: with no router every existing config and `toolInterpret` compiles unchanged.

- 989e607: Typed effect channels on Cmd constructors (ADR 0014). Additive kernel types — every existing
  `Cmd<A>`, battery Cmd union and machine compiles unchanged.

  - `Cmd<T, E, R>` — `E` (the `_tag` union a Cmd can settle with) and `R` (the `Ctx` slice its
    handler needs) ride as phantom type parameters; the runtime value stays `{ type }`.
  - `Cmd.define(name, { input, ok, err, requirements })` — the typed constructor. Returns the Cmd builder
    (`fetch({ url })` → `{ type: "fetch", url }`) carrying `ok(cmd, value)` / `err(cmd, error)`
    Msg builders and the declaration; `Settled<typeof fetch>` is its `fetch_ok` / `fetch_err`
    Msg union. `Cmd.requirements<R>()` names the `R` slice. `input` / `ok` are zod schemas — `zod` is
    now a runtime dependency.
  - `defineMachine({ cmds: [fetch], … })` derives the machine's Cmd union and the settled half of
    its `M` from the constructors; the reducer must carry the `_ok` / `_err` cells without the
    user naming them in `Msg`.
  - `run` types `ctx` as `Ctx & RequiredCtx<C>` — a ctx missing a key any Cmd's `R` names is a
    compile error. `useMachine` and `agentHost` thread the same demand. An
    `Interpret` cell's `ctx` carries its own Cmd's `R`.
  - Boundary enforcement: a handler's `_ok` value is parsed against the `ok` schema at the
    interpret edge; a value that fails becomes the minted `_err` carrying
    `{ _tag: "malformed_result", issues }` and never reaches Model. The parsed (stripped) value
    is what lands. `run({ clock })` stamps `at` on every settled Msg (default `Date.now`).
  - `settle(def, work)` — `tryInterpret`'s successor for a typed Cmd: `work` returns
    `Result<Ok, E>` with both channels inferred from the def; the helper maps the arms onto the
    minted Msgs. `Interpret` keeps returning `Promise<M | void>`.

- 131a416: `provide`: a misspelled dependency is now a compile error, not a boot-time throw.

  `Provider` gains a third type parameter — the dependency NAME set — and `provide` binds it to
  `keyof M`. Following Effect's `Layer<ROut, E, RIn>`, where requirements are a type parameter and a
  graph that does not satisfy them is refused by the compiler:

  ```ts
  provide({
    config: value({ url: "postgres://x" }),
    // Was: compiled, then threw `UnknownProviderError` at `open()`.
    // Now:  does not compile — "confg" is not a key of this map.
    db: layer(["confg"], (deps: { config: Config }) =>
      connect(deps.config.url)
    ),
  });
  ```

  `UnknownProviderError` stays, for the untyped path only — a cast map, one assembled at runtime,
  one read back through an erased `Provider<unknown, …>` — where there is no key set to check
  against.

  Minor rather than patch because the tightening rejects code that used to compile. `layer`, `value`
  and the acquisition order they produce are unchanged, and a graph built through them needs no edit.

  **What breaks: an explicit `Provider` ANNOTATION.** `K` defaults to `string`, so `readonly
string[]` no longer fits the `readonly (keyof M)[]` the map wants — including a leaf provider whose
  `deps` is `[]`, because the annotation's default is what is compared, not the value:

  ```ts
  // Was: compiled. Now: TS2322 — `string` is not assignable to `"config" | "db"`.
  const config: Provider<Config> = { deps: [], acquire: () => ({ url: "postgres://x" }) };
  const db: Provider<string, { config: Config }> = { deps: ["config"], acquire: (d) => connect(d.config.url) };

  // Fix, either: name the key set…
  const db: Provider<string, { config: Config }, "config" | "db"> = { … };
  // …or drop the annotation and let the constructors infer it (preferred).
  const db = layer(["config"], (d: { config: Config }) => connect(d.config.url));
  ```

### Patch Changes

- 0991b24: `acceptedTypes` keeps its "never throws" promise, and reports only cells a dispatch would accept.

  Two ways the helper disagreed with the refusal path it is supposed to be one reading with. Under
  the transitions form it dereferenced `state.type` unguarded, so a caller trusting the documented
  "never throws" and asking about a pre-boot `undefined` or `null` state crashed. And it returned
  every key of the state's row, while `lookupCell` admits a cell only on
  `typeof cell === "function"` — so a non-function row value, reachable through a cast or from wire
  data, was reported as accepted and then refused on dispatch.

  A nullish state now answers `[]` in both forms: untagged is a state carrying no discriminant,
  nullish is no state at all, and nothing is dispatchable against it. The accept-set reading now
  applies `lookupCell`'s own function admission, so the set a caller is handed and the set a
  `NoCellError` reports name the same cells. The existing agreement property test is extended with
  ragged tables carrying cast-in non-function row values.

- e4add87: ADR 0014 gains an amendment recording the #115 ruling: a tool's declared failure tags now
  reach user code as `{ _tag, …payload }` on `ToolOutcome` and through `defineAgent`'s
  `onToolError`, not only the model as a rendered `reason`.
- 92afb6b: `applyCell` refuses a nullish state with `NoCellError`, in both update forms.

  The refusal side of the asymmetry `acceptedTypes` had fixed. Under the transitions form
  `lookupCell` dereferenced `state.type` before checking the state existed, so
  `applyCell(machine, null, msg)` threw a bare `TypeError` where every other refusal on that path
  raises the typed error callers already handle. Under the reducer form it was worse than a crash:
  dispatch never consults the state, so a cell RAN against a machine that had not booted, while
  `acceptedTypes` answered `[]` for the same pair.

  A nullish state now refuses before the form branch, with `acceptedTypes: []` and the state name
  `(no state)` — untagged is a state carrying no discriminant, nullish is the absence of one. The
  agreement property is extended over the nullish state, so "the helper omits it" and "dispatch
  refuses it" stay one reading there too.

- 7128b06: `driveToDone` no longer hangs when a caller-supplied `cancel` throws
  synchronously on a mid-run abort.

  The abort listener already routed a rejected cancel dispatch — a reducer or
  `interpret` that throws after the Msg is produced — into the drive's rejection.
  A `cancel` function that threw before returning a Msg escaped the listener
  instead: nothing was dispatched, so the terminal promise had nothing to resolve
  it and the drive parked forever. Both throws now take the one route out, so the
  returned promise rejects with the thrown error and the runtime is stopped.

  Unreachable through `defineAgent`, which supplies its own `cancel`; this bites a
  direct kernel consumer passing `{ signal, cancel }` to `driveToDone`.

- 8323465: The hand-authored Diátaxis quadrants catch up with the doors the internalization epic closed
  (ADR 0015, ADR 0016). No behaviour changes; every page under `docs/tutorial/`, `docs/how-to/`
  and `docs/explanation/` now names only a subpath `package.json` `exports` still carries.

  Six how-tos are retired, each because its _subject_ module is now `src/internal/` and the guide
  cannot be followed at all:

  | Retired page                               | Subject door, now internal     | Where the capability is                    |
  | ------------------------------------------ | ------------------------------ | ------------------------------------------ |
  | `docs/how-to/call-an-authenticated-api.md` | `@demlik/tea/authed-call`      | `src/internal/resilience/authed-call`      |
  | `docs/how-to/retry-until-it-succeeds.md`   | `@demlik/tea/retry-to-success` | `src/internal/resilience/retry-to-success` |
  | `docs/how-to/await-a-terminal-state.md`    | `@demlik/tea/await-terminal`   | `src/internal/flow/await-terminal`         |
  | `docs/how-to/batch-work-into-windows.md`   | `@demlik/tea/batch-window`     | `src/internal/flow/batch-window`           |
  | `docs/how-to/debounce-input-durably.md`    | `@demlik/tea/throttled-input`  | `src/internal/timing/throttled-input`      |
  | `docs/how-to/reconcile-desired-state.md`   | `@demlik/tea/reconciler`       | `src/internal/flow/reconciler`             |

  Their `docs/how-to/index.md` rows go with them. For a retry ladder from outside the package the
  public route is `@demlik/tea/retry-backoff` — [Add retry and backoff to a
  call](./docs/how-to/add-resilience.md) — and the L2 intent layer is where these jobs come back.

  Pages that only mentioned a closed door keep their subject and lose the specifier:
  `gate-a-refactor-on-parity.md` now keeps its golden as plain JSON through `@demlik/tea/parity`
  rather than re-hydrating JSONL with the internal `parseJSONL`; `replay-in-a-test.md` points at
  `parity` for the record-then-replay loop; `add-resilience.md` drops the wrapper section, whose
  `createPoller` / `withResilience` are both internal now; and the deadline Sub is named as a
  behaviour where no public specifier exists for it.

  `src/docs/doc-specifiers.test.ts` is the guard so it does not recur: it fails when any
  hand-authored `.md` under `docs/` names a `@demlik/tea/*` specifier the export map does not
  carry.

- 7ce98fb: `driveToDone` no longer hangs when `start`'s follow-up chain quiesces on a
  State that is neither terminal nor `failed`. When the runtime has no live Sub
  (manual or dep-keyed) and no Cmd in flight at that point, nothing inside it can
  deliver another transition, so the drive now rejects with the new
  `DriveStalledError<S>` — the stalled State riding on `error.state`, sibling to
  `DriveFailedError` — and `stop()` is awaited before it settles, as the docstring
  already promised for every exit.

  A Sub-driven machine is unchanged: a Sub that delivers the terminal Msg after
  the dispatch quiesces keeps the drive waiting, and it resolves on that State.

- 6cee530: `@demlik/tea/node` now imports with no `ws` installed. The built door carried a static top-level
  `import WebSocket from "ws"` while `ws` is declared an OPTIONAL peer, so a consumer who installed
  only the tutorial's three packages hit `ERR_MODULE_NOT_FOUND` on their first import of `fileStore`.
  `ws` is loaded on first use inside the `node_ws` Sub instead — `fileStore` and `fileJournal` no
  longer pay for a dependency they never touch, and a `node_ws` Sub opened without `ws` installed
  throws a message naming the package to install.
- fffab4d: `subscribe` and `observe` now say what a dispatch from inside a listener does.
  It is scheduled, never applied: the message is enqueued onto the serial tail
  behind the fold that fired the listener, so it is never folded re-entrantly and
  never discarded, and two listeners issuing in order fold in that order.
  `getState()` inside a `subscribe` listener reads the State the fold just
  committed — the same State `observe` receives for that fold.

  That is the rule the runtime already ran by, and the rule nobody could read. A
  caller who could not tell scheduled from dropped reached for a
  `setTimeout(fn, 0)` deferral to make the dispatch land; none is needed, and the
  guarantee is now pinned by tests as well as written down.

- ec87946: The `/agent` surface now names `Cmd<T, E, R>`, so a reader told the kernel has typed effect
  channels (ADR 0014) can find them where they are actually spelled. No behaviour changes.

  `tool()`'s docblock says it returns a `Cmd<T, E, R>` definition whose `T` is what `ok` parses and
  whose `E` is the `err` tag union — in its first sentence, which is the part `docs/reference` is
  generated from, so the reference row carries it too. The tutorial's "Declare a tool" section makes
  the same read on the tool it just declared, including what the empty `err: []` means, and
  `docs/explanation/errors-as-data.md` links back to it while naming the effect type once.

- da24ca7: `@demlik/tea/parity` now re-exports `Trace` and `RecorderOptions` as types.

  Both already appeared in the door's published signatures — `Recording.trace()` returns a
  `Trace<S, M>`, `goldenReplay` accepts one bare, `recordRun` takes `RecorderOptions` — but
  neither had a name a consumer could import once `@demlik/tea/recorder` went internal. So
  annotating a fixture, typing an options constant, or giving a wrapper an explicit return type
  meant `ReturnType<typeof rec.trace>`.

  ```ts
  import {
    goldenReplay,
    type RecorderOptions,
    type Trace,
  } from "@demlik/tea/parity";

  const opts: RecorderOptions = { captureSteps: true };
  const golden: Trace<AuditState, AuditMsg> = JSON.parse(fixture);
  ```

  No runtime change and no `exports` change: this widens the type surface inside an existing
  door. `docs/how-to/gate-a-refactor-on-parity.md` names `Trace` directly now.

- e3407bd: A boot failure after the provider graph opened now releases it. `run` acquires a
  `provide({ … })` graph as boot's first step; if a later boot step threw —
  `store.load()`, `store.migrate()`, the boot save, or the initial interpret —
  `ready` rejected with every provider still acquired, and only a `stop()` the
  host had no reason to call would close them. The remaining boot steps now run
  inside the graph's lifetime, so a throw releases every acquired provider in
  reverse before the rejection surfaces, symmetric with the unwind `open()`
  already does for a failed `acquire`.

  `Scope.release` is idempotent, so the `stop()` a careful host still calls after
  such a rejection stays a no-op and never double-releases.

- 268163d: `tool()` on `@demlik/tea/agent` (experimental tier) refuses a reserved name. A tool's name is the
  prefix of its `<name>_ok` / `<name>_err` settle Msgs and its own interpret key, so a tool named
  `agent_tool`, `resilient`, `compact`, `compact_run`, `tool_rejected` or `snapshot_write` used to
  overwrite the agent's own reducer or interpret cell through `toMachine`'s last-wins spread — with
  no error at construction, `run` or dispatch (#72).

  - `ReservedToolName` — every protocol discriminant in `MsgType` and every prefix a `_ok` / `_err`
    / `_run` entry was minted from, plus the router's `tool_rejected` and the checkpoint cell
    `snapshot_write`. Derived from `MsgType`, so a new entry there reserves its name and its prefix
    with no second edit.
  - `tool("compact", …)` is a compile error; a reserved name that reaches `tool()` as a widened
    `string` throws `tool: "compact" is reserved — it is an agent-owned Msg prefix`, the same
    declaration-bug refusal `toolRouter` gives a name declared twice.
  - `isReservedToolName(name)` — the runtime guard, exported beside the type.

- fe07a88: `agent.run(...)` now resolves at the type it always produced. Its promise
  resolves only on an ENDED run — `done`, or `cancelled` — and rejects on a
  failure, but it was typed as the whole durable Model, which includes the
  never-started `idle` arm. `idle` deliberately carries no `runId` (identity is
  minted at `start`), so `(await agent.run(input)).run.runId` — a field every
  resolved run has at runtime — did not typecheck, and the reader's only moves
  were a cast or a `phase` guard that can never fail.

  `run` now resolves `DefinedAgentResolvedState<T>`: the same Model with its `run`
  slice narrowed to `EndedRun`, the `done` / `cancelled` subset. `final.run.runId`
  reads bare. Its type is `string | null`, not `string`, because a run cancelled
  through an already-aborted signal ends before `start` mints an identity — that
  is a real outcome of this call and stays a distinguishable value.

  Nothing widens: the `idle` arm is untouched and still carries no `runId`, and
  `DefinedAgentState` — the DURABLE Model, which a `Store` must be able to hold at
  `init` — is unchanged. `@demlik/tea/agent` is an experimental door, and this is
  a narrowing of what a promise resolves: code reading a field off the resolved
  value keeps compiling, while code assigning it to a variable annotated with the
  whole `MonitoredRunState` union does not.

- 19eef4e: `withDeadline`, `withTelemetry` and `withResilience` no longer drop `machine.cmds`, so `run`'s
  interpret edge parses a `Cmd.define`d handler's `_ok` value and stamps `at` on the wrapped machine
  exactly as on the bare one (#66). A malformed result behind a wrap now becomes the minted `_err`
  carrying `malformed_result` instead of reaching the reducer raw. `withResilience`'s
  `$resilience:run` carrier settles the target's result through the same edge `run` uses, handed
  over on ctx, so the parsed and stamped Msg is what lands as the call's `result`.

## 0.13.0

Published on 2026-09-06 by the per-merge publish job, whose version-bump commit was then
rejected by branch rules and never landed on main. The tag on npm carries none of the work
merged after it. Its changesets were never consumed; they roll into the next version, the
first release from the version-PR model.

## 0.12.0

### Minor Changes

- 7c9a962: The lane viewer is an operator console rather than a document.

  The page was two screens — a fleet list, and a lane you reached by leaving the
  list — capped at a column in the middle of the window. Opening a lane hid the
  fleet, which defeats the point: the reason to look up from one lane is another
  lane going amber.

  It is now one full-width screen. A strip carries the verdict as a sentence
  (`1 lane tripped`) with the counts and a live indicator; a rail holds every
  lane permanently, sorted by which needs a person; the stage takes the rest.
  The page itself no longer scrolls — rail and stage scroll independently, so
  reading a twelve-task epic cannot push an amber lane off screen. It opens on
  the rail's first row, which is already the answer to "what should I look at".

  A lane whose `workflow.json` will not parse no longer takes the screen with
  it. Charts were compiled inside render, so one malformed file threw during
  commit and blanked every healthy lane beside it. The parse now happens once
  per lane and its failure is a value: the lane keeps its row, carrying the
  parser's own complaint, and its page says which file broke and how to look at
  it. A render error boundary catches whatever the parse does not.

  Diagrams are bounded and hold their place while they redraw, so stepping
  through an event log no longer collapses the page under the reader.

## 0.11.0

### Minor Changes

- 1bffd8a: **Point at a folder.** `serveLaneViewer({ root, transition })` is now the whole integration — a lane is a directory holding `workflow.json` and `events.jsonl`, that convention is ours, so reading it is ours too. Three hosts had written the same loop before it moved here, each with its own idea of the edges: whether a directory with no `workflow.json` is a lane (it is not — a scratch dir under the root is not something to draw) and whether one with no `events.jsonl` is broken (it is not — it was emitted and never run, and every task sits where it booted).

  `lanesFromDisk(root, { origins })` is exported for callers who want the reader without the server. `lanes: () => …` still takes precedence, for lanes that do not live in a folder. `origins` moves to the top level, so the cast is stated once rather than copied onto every lane.

  A lane that cannot be read is skipped rather than thrown — one bad directory should not take down a fleet view — while a root that cannot be listed still throws, because a short list presented as "your lanes" is worse than an error.

## 0.10.0

### Minor Changes

- 2b6aede: **`serveLaneViewer` — start the lane dashboard, rather than assemble it.** `laneViewer` returns a `(Request) => Response` for a host that already has a server. But everything _between_ that handler and a running page — creating the server, turning node's request into a `Request`, reading a POST body, streaming the response back so the event stream stays open — is identical in every host, and asking each one to write it is asking each one to get it subtly wrong. The streaming especially: buffer the response and `/api/stream` never delivers a frame, which presents as "the page does not update" and is nobody's obvious bug.

  So the three callbacks are now the whole integration. `serveLaneViewer(opts)` listens and hands back `{ url, close }`; `port: 0` takes a free one and reports it. It binds `127.0.0.1` by default, because this reads a machine's own disk and should stay on it. `laneViewer` is unchanged for anyone mounting it themselves.

## 0.9.0

### Minor Changes

- 8f21ad1: **`chart/lane/server` — the lane dashboard as something a host can serve.** `chart/lane/react` gives you the components and assumes you have a bundler. A CLI does not, and the consumer this was written for is one: it already knows where its lanes are, how to fold one and how to record an event, and what it lacks is a page. So this ships the page **prebuilt** and asks the host for the three facts only the host can know — where the lanes are, how an event is recorded, and (optionally) who holds a lane. `laneViewer(opts)` returns a `(Request) => Promise<Response>`, so it mounts under Node's `http`, Bun.serve, Hono or a Worker with no per-framework adapter.

  The contract the page speaks is four endpoints: `GET /api/lanes`, `GET /api/stream` (SSE, liveness is the library's problem — it re-asks `lanes()` and pushes on change, so no host writes a watcher), `GET /api/drivers` and `POST /api/transition`.

  **The host stays the only writer.** `transition` is the host's own verb; the page proposes and the host disposes, and a refusal is an answer displayed in the host's own words rather than an error the page invents. Omit `transition` entirely and the dashboard is read-only, which is a real mode and not a degraded one. `drivers` is optional because ownership is not in the lane files at all — absent means UNKNOWN and renders nothing, never "free", because a lane shown free while someone holds it is what starts a second driver on one piece of work.

  `examples/lane-dashboard/serve.ts` is a complete host in ~120 lines, most of it reading two files.

## 0.8.0

### Minor Changes

- 3066c6e: Add `./chart/inspect` and `./chart/inspect/react` (**experimental**): a live debugger for any machine authored with `./chart`, that builds itself out of the chart.

  A hand-built debugger page for a machine types four things out by hand — the list of messages, the state names, which control is disabled when, and what each payload looks like. A chart already carries all four as data, so `<ChartInspector chart={lane} parts={{ assign, guards }} boot={…} samples={…} />` is the whole page: a control per message, a live state panel, a state diagram with the current node lit, and a time-travel scrubber over every transition. There is no prop that restates something the chart already says.

  **Refusals are first-class**, which is the capability the totality property buys and no other inspector can offer. A chart is total over (state × event): a pair is declared, or refused — by the event's `scope`, by the state's `ignore`, or by `end: true` — and there is no third case. So a refused event renders as _visibly refused with the mechanism that refused it_ (`"PASS" is not addressed to phase "working" (scope: edges)`), not as a missing button. The refusal reasons are derived by the same predicate `compile` uses to choose between a self-loop and a `NoCellError`, so the picture and the machine cannot disagree about what is refused.

  **Guard preview.** Given a live state and a sample message the named guard is executed — it is pure, the same thing `replay` may call — and the branch it takes is reported with that arm's target and cmds. Edit a payload and watch the branch flip. Where it cannot be evaluated (no sample, no bag, a throwing body) it degrades to `unknown` carrying the reason, never to a guess. Cell edges show their whole declared `to` fan-out, plus the target the cell actually picks when it can be run purely with samples, clamped to that edge's `to`.

  **What would fire, and what did.** The control row shows the cmds an edge _declares_ — the before question, which a `{ to, cell }` edge answers with an empty list _by declaration_, because the cell builds its cmds inside its body. `captureCmds(machine, { msgs, ctx })` answers the after question: what a recorded run actually emitted, per step, tagged with the message that caused it, cell-built cmds included. It installs no observer — `replay` already returns the cmds a fold emitted, so a step's emissions are the tail past the previous prefix, read off the same pure fold the scrubber uses. A fold that throws truncates the capture and says so (`stoppedAt`) rather than reporting a short list as complete. The React page renders both, as separate panels, with the fired row highlighted at the scrubber's cursor.

  **Reducer-form charts are inspectable, as the thinner thing they are.** `describeReducerChart` + `inspectReducerState` + `<ReducerChartInspector>` describe a `defineReducerChart` chart with the facts it actually has: the flat state list, the entry state, the event alphabet with `foreign`/`from`/payload-ness, per-event routing including a cell edge's whole declared fan-out, and totality over events — which this form enforces _more_ strictly than the grid form, since `on` is a required mapped type rather than a `scope` convention. What it cannot say it refuses to say: `phases`, `refusals` and `scope` each hold an `Unanswerable` carrying the reason ("this chart form has no state dimension — a refusal is a `(state, event)` fact"), never an empty list that would read as _nothing is refused_. The component names all three on screen instead of leaving unexplained gaps, and each describer accepts only its own chart form (a compile error otherwise, probes `e56`/`e57`).

  **Time travel is pure.** The runtime is recorded with `./recorder` and scrubbing re-folds a prefix of the recorded messages through `replay` — `init` + `update` only, never `interpret`, never a Store, never a live subscription — so dragging backwards re-derives history instead of re-performing it.

  `./chart/inspect` is the headless half: `describeChart(C)` returns the phases, states, entry, end/parking flags, the event alphabet with `scope`/`foreign`/`hasPayload`, the cmd/guard/cell alphabets, every edge and every refusal; `inspectState(desc, state, opts)` returns one verdict per event against a live state. It is framework-free and pure, so a script, a test or an Ink TUI gets the useful half. `./chart/inspect/react` is the thin binding, styled the way `./devtools` is (one prefixed stylesheet, consumer design tokens, no new dependency).

  The one thing the author still supplies is `Samples<C>`: `ty<T>()` is `{}` at runtime, so a payload's shape is erased before any runtime code could read it. The bag is typed by the chart all the same — keyed by exactly the events that declare a payload, each value that event's declared type, an event with no payload has no key to write, and a typo'd name is an excess property.

  Additively, `chartMermaid` now takes an optional options bag — `highlight` (light the active node), `phases` (draw phases as Mermaid composite states, which the flat drawing threw away), `polarity` (draw an `end: true` final and an `end: "error"` one apart), `walked` (mark the edges a run actually took, keyed by the exported `edgeKey`), `direction` and `title`. Every default reproduces the drawing it emitted before options existed, so no existing caller and no committed diagram moves. `safeId` / `safeLabel` are now exported from `./machine-viz` and shared by both drawings, so a chart whose state name is not identifier-safe (`human:cp-approval`) draws correctly instead of emitting broken Mermaid.

  It is also the package's ONE chart renderer. `./chart/report`'s `drawTask` was a second implementation of the same drawing, written in parallel against the same Mermaid grammar while this options bag was being added, and the two had diverged before they were folded together: a guarded edge's then-arm was drawn bare here (reading as unconditional beside its `[!guard]` sibling) and labelled there, the highlight had two spellings, and only one side sanitized its ids. `drawTask` is now a translation of `{ current, walked }` onto these options and nothing else, so a report's diagram and a chart's diagram cannot drift again. A guarded then-arm now carries its guard in **both** drawings, and the report's classes are the renderer's own — `teaActive` / `teaTripped` / `teaShipped`.

- 3066c6e: **`from` on an event — where its Msg comes from.** A chart says `WIP: "build"`, an edge from an event to a target; it never said where the event comes from. In TEA a Msg has exactly three origins — a Cmd's result, a Sub firing, the outside world — so `from: "cmd" | "sub" | { world: <role> }` declares which, once, on the event that owns the fact. The taxonomy is closed and the **cast is open**: the world origin carries a role name you choose, so an operator, a shopper, an on-call rota and a webhook are all expressible and none is enumerated by the library. `OriginAt`, `CmdEvent`, `SubEvent`, `WorldEvent` and `WorldRole` derive off it; `describeChart` returns it per event and `EventPreview` carries it to the button row (a refused event has a sender too). Optional throughout — a chart that declares no `from` derives `never` everywhere and behaves exactly as it did — and it composes with `scope`, `data` and `foreign` without touching any of them. A second field inside `{ world }` is a compile error naming the offender (probe 50).
- 3066c6e: **`@demlik/tea/chart/lane` + `/chart/report`** — the nets under a typed lane, and
  the one thing a run and a report of that run must never do.

  The module's stated contract is that a run and a report of that run cannot
  drift. Three ways they could are closed here, plus the type-layer gate the lane
  had been missing and the diagnostics that named the wrong thing.

  **A run and a fold now refuse the same pairs.** tea's runtime has always had
  three answers to `(state, event)` — routed, refused, unreplayable — and the
  lowered chart could carry two. So an event a state accepts and drops (its
  `ignore` names it, or it is broadcast to another phase) made `runLane` self-loop
  and `foldLane` throw `UnreplayableLogError`: a report calling a run unreplayable
  when the run had replayed it, on the shape of our own shipped lane fixture. The
  refusal set is now computed once at lowering and carried as
  `ImportedChart.refusals` — on the chart rather than on the node, because
  `ImportedNode` is a mirror of what fabrika's own compiler emits and the golden
  test compares the two. **It is a no-op at the imported door by construction**: a
  `workflow.json`'s events are `scope: "edges"` and its states carry no `ignore`,
  so nothing there can produce a refusal, lowering an imported chart is still the
  identity, and an imported log naming an unrouted event is refused exactly as
  before.

  **A guarded edge a lane cannot fold is refused at the door.** The fold walks
  every guarded edge with one inline predicate, `retries < maxRetries`, because
  that is the only guard a `workflow.json` can mean — the two-arm array IS the
  retry guard. Applied unstated to a `defineChart` literal it invents an answer: a
  chart guarded on `amount < 100`, driven with `amount: 5000`, RAN to `declined`
  and FOLDED to `captured`, so the report called a tripped run complete and
  printed a `retries: 1/2` on a chart with no retry concept. Carrying the real
  predicate is not available — a guard's BODY lives in `Parts`, which `defineLane`
  never sees — so a region whose `ctx` does not carry the budget the fold reads is
  now refused by `__laneRegionGuardsOnSomethingOtherThanTheRetryBudget`.

  **A numeric task id is a task id.** fabrika's task ids are GitHub issue numbers,
  so `defineLane({ phases: [{ tasks: { 5729: coder } }] })` is the obvious
  spelling, and `Extract<keyof …, string>` annihilated it: `LaneTaskId`, `LaneMsg`
  and `LaneHands` all read back `never`, zero hands were demanded and the CORRECT
  hand was rejected. Every alphabet now normalises a key the way the log, the
  `${task}.${event}` wire key and `Object.entries` already spell one.

  **The lane has its own literal-alphabet gate**, mirroring `graph.ts`'s. A
  computed phase or task key, or a `terminals` object hoisted without `as const`,
  degraded the lane's alphabets to `string` — no hand required, any invented task
  id accepted, `__laneHandNamesAnUnknownTask` dead — and with two phases it
  accused the author of `__taskDeclaredInTwoPhases` for a task declared exactly
  once. The gate is ordered ahead of the duplicate check so the accusation is
  true, and its markers name the fix (`…MustBeLiteralsAddAsConst`).

  **Also refused at the `defineLane` door**, each with a probe: a region marking
  two states `initial: true` (zero was caught and two was not — and two SPLIT, the
  shape reading the last and the fold the first); a region that never went through
  `defineChart`, so `Strict`/`Total` never ran and a typo'd target parked the task
  in a state that does not exist; and a dot in a task id or an event name, which
  re-partitions the `${task}.${event}` key space so one task's event becomes
  unreachable and a message addressed to `a` moves `a.b`.

  **Diagnostics.** The no-cell defect names the task (useless on a twelve-task
  lane otherwise). Every unknown task in a log is collected, not just the first,
  as `parseEventsJsonl` already did. `laneShape` reads the FIRST `initial: true`,
  which is the one `initialOf` and the fold take.

  **Export surface.** `chart/lane`'s `PhaseStanding` is renamed **`PhaseAtRest`**
  and is now `Exclude<PhaseStanding, "active">` over `chart/report`'s — the two
  entry points exported different types under one name, so which one a reader got
  depended on which module they imported. `ImportedChart` gains optional
  `refusals`; `WorkflowImportOptions` gains optional `strictFrom`, which refuses a
  `from` key naming no event the document routes (opt-in, because a consumer's
  cast legitimately spans several templates) — the cross-check `eventAlphabet` was
  written for and nothing was calling.

- 3066c6e: **`@demlik/tea/chart/lane` (experimental)** — a lane, as a describable
  structure: N chart instances running in parallel, grouped into phases that
  sequence.

  `./chart` describes one machine. A lane is not one machine — it has phases that
  run in order, each holding N task regions running concurrently, a phase
  completes when every region in it reaches a final, and the whole thing ends
  `complete` or `tripped` (tripped when any region landed on an `end: "error"`
  final). Its state is compound: `{ phase1: { issue_5729: "build" }, phase2:
"waiting" }`.

  - `defineLane` — the authoring door. The nesting is the structure; the phase
    order, each phase's task set, and which finals are success vs error are all
    derived. Four authoring mistakes are compile errors that name the offender.
  - `laneShape` — read the same facts off any lane, authored or imported.
  - `inspectLane` — the headless view a UI needs: the active phase, each task's
    state, what it is waiting on, what is stuck, and — per task — the existing
    per-chart legal-events / refusals inspection.

  **`@demlik/tea/chart/report`** grows the multi-phase half: `phaseStandings` and
  `trippedTasks` are exported, and `laneReport` draws a multi-phase lane honestly
  — diagrams for the active phase, one line each for phases already finished and
  phases not yet started, with tripped regions marked distinctly from complete
  ones.

  **`@demlik/tea/chart/inspect`** — bug fix. `describeChart` read `node.end ===
true`, so a state declared `end: "error"` was described as a non-final: it
  re-acquired the totality obligation, and a live event over it came back
  `undeclared` rather than refused. Both polarities now read as final, and
  `ChartStateInfo` carries `endPolarity` (`false | true | "error"`) beside `end`.

- 3066c6e: **`@demlik/tea/chart/lane` — `runLane`'s doors are checked, and its cmd tag
  moved.** The runtime drove one lane correctly; what it did with the inputs a
  host actually hands it — a persisted state from an older build, a boot that
  disagrees with the lane, a task id with a dot in it — was undefined.

  **Breaking, one shape.** A region's cmd leaves the lane tagged
  `{ lane: { task } }` instead of a flat `task`, so a chart whose cmd payload
  declares its own `task` field keeps its value:

  ```diff
  - interpret: { "issue_5729.spawn_shell": async (cmd) => spawn(cmd.task) }
  + interpret: { "issue_5729.spawn_shell": async (cmd) => spawn(cmd.lane.task) }
  ```

  The flat tag was spread OVER the payload, and `task` is an entirely ordinary
  field for a cmd in a work lane to carry: the author's value was replaced by the
  lane's task id, and the tag narrowed the author's field to that literal, so
  there was no type error either. `lane` is now the one key a region's cmd may not
  declare, and a chart that declares it is a compile error naming the task
  (`__laneRegionCmdDeclaresTheReservedLaneField`). `cmd.type` is unchanged.

  - **One retry budget, not two.** `defineLane({ retries })` lands in
    `lane.context[task].maxRetries` and that is the number `foldLane` replays
    with. `runLane`'s budget used to come only from `boot()`, and nothing
    cross-checked them: booting `maxRetries: 0` under a lane that declares the
    default 2 froze the run where the report of that same log said it retried.
    A `boot()` — or a rehydrated leaf — carrying a budget the lane does not
    declare is now refused, naming the task and both numbers.
  - **Rehydration is validated.** `init(loaded)` is the branch every production
    restart walks; it used to return its argument unread. A persisted state is now
    checked against the lane on the way in — every task present, no task the lane
    does not run, each leaf's `type` a state of that task's chart, and its `was` a
    state too — instead of failing later as a reducer throw inside the host's
    dispatch loop. The leaves are still returned verbatim; the lane's own standing
    is re-derived, since it is a fact derived from those leaves.
  - **`was` is checked at boot, and no longer rewritten on a resume.** The typed
    door refuses a bad `was` in `StateOf`; the imported door had no net at all.
    And a resume now carries `was` through unchanged, which is `stepTask`'s rule —
    the compiled cell re-injects `was` for any landing in a parking state, so with
    two mutually reachable parking states the run and the fold walked the next
    resume to two different STATES. fabrika has one parking state; `runLane` is a
    library.
  - **Dots are refused.** Task `a` + event `b.GO` and task `a.b` + event `GO` both
    register the dispatch key `a.b.GO` — last writer wins and one task's event is
    unreachable for the life of the process — and a dotted task id writes a log
    the replayer re-partitions into a task that does not exist. `runLane` throws,
    naming both. (`Total<C>` already banned the dot in a state name and in a
    foreign event name, for the same reason.)
  - **A task in `phases` with no chart is a defect, not a skip.** It used to get
    no dispatch keys and no boot check — the one input where `runLane`'s closing
    cast asserted something untrue.

  `phases` do not gate dispatch and the module header now says so: a message
  addressed to a phase-2 task moves that region while phase 1 is active, exactly
  as `foldLane` folds the whole log. Phases sequence the lane's STANDING; they are
  not admission control.

- 3066c6e: Add `./chart/lane/react` and `./chart/lane/styles.css` (**experimental**): a real fabrika lane, looked at in a browser rather than only as markdown.

  `<ChartInspector>` takes a live machine — a chart plus the code bodies — and runs it. A fabrika lane is the opposite shape: already-run history, no code bodies anywhere, imported at runtime from a `workflow.json`. So the one thing a real consumer most wants to look at could reach only one of this module's surfaces. Now it reaches both.

  **Two sources, one presentation.** `<LaneView lane log>` is the replay case — the two files a fabrika lane IS, and its scrubber folds a prefix of the real log, which is not an approximation of the state at step k but the definition of it. `<LiveLaneView lane hands>` is a lane running under `runLane`, whose leaves come off the runtime rather than off a fold (a lane boots each region where its sub-issue actually is, so a fold from every chart's `initial: true` would draw a different lane than the one running). Same component underneath, same panels, and neither branches on which source it has.

  **What the source decides is what is OFFERED, and an unavailable control is visibly unavailable with the reason** — never silently absent, which is the rule the refusal rendering has always followed. In replay every control carries an `Unanswerable<"dispatch">` reading _the code bodies that would run an edge do not exist here_; live, they dispatch `${task}.${event}`, the addressed form `compile(chart, parts, taskId)` already keys the table by. The same discipline covers the questions one source cannot answer at all: a recorded tape carries the ORDER of its msgs and no wall-clock, so the timeline's `at` column is an `Unanswerable<"clock">` with the reason rather than a column of invented times, and a region whose state keeps no `retries` gets an `Unanswerable<"retries">` rather than a confident `0/2`.

  **The lane's own structure is the page.** Phases in order with their standings, N task chips per phase, the lane terminal — and _which of twelve things is stuck_ FIRST, because for a real epic that is the first question and a page that answers it fourth answers it too late. Three kinds of stuck, and the third is the one worth having: a task whose retry budget is spent can still move, and the next `FAIL` is the error final rather than a retry.

  **`report.ts`'s editorial rules are applied, not relearned.** A real emitted phase holds eight tasks and six sit untouched at their entry state; a wall of near-identical diagrams is exactly as useless in a browser as in a PR comment. So the active phase expands only the tasks that MOVED (a tripped phase expands the tasks that tripped it), and the rest collapse. The one concession the medium earns is that a collapsed task keeps its whole panel — waiting-on, controls, picture — behind a disclosure instead of losing it, so on a live lane a collapsed region is still dispatchable one click away.

  **The headless half ships too**, on the existing `./chart/lane` subpath: `replayFeed` / `liveFeed` build a `LaneFeed`, and `laneView(feed, cursor)` is the whole lane at one moment as a value a script or a TUI can read with no DOM. `inspectLaneStates` is `inspectLane` from the leaves rather than from a log — the door a running lane comes through — and `walkedEdgeKey` is now one declaration site for "which edge did this step draw", so a folded timeline and a live tape thicken the same edges.

  Tested against the real fabrika artifacts (`workflow.json`, `events.jsonl`, and `lane status`/`lane history` stdout for three lanes driven by the actual binary, including a four-phase epic), with a real `react-dom/client` root under happy-dom. The strongest assertion folds the epic's log and compares all eight of its phase-2 leaves against `fabrika lane status`'s own stdout, which the page never saw.

  No new dependency: the diagram is emitted as `<pre class="mermaid">` for a host renderer, exactly as the chart inspector does, and the stylesheet is standalone (this page renders no devtools component) with the same prefixed-class, consumer-token contract.

- 3066c6e: Add `./chart/report` (**experimental**): import a `kamp-us/phoenix` fabrika
  `workflow.json` into charts, and render a running lane as one markdown block.

  `chartFromWorkflow(document)` mirrors fabrika's own lane compiler structurally
  rather than by name — an `on` string becomes `{ target }`, a two-arm array
  becomes `{ target, when, otherwise }`, a transition targeting a `type: "history"`
  node becomes `{ resume: { fallback } }`, the `hist` node itself is dropped
  (history is an edge property in a chart, not a state), a `type: "final"` becomes
  `end: true`, and a final reached as a guarded array's fallthrough becomes
  `end: "error"`. It refuses a document that does not fit with every defect named,
  never a half-import. The imported charts are runtime-typed (`string` states and
  events); the compile-time guarantees still come from a chart written as a
  literal, and the two are held together by a golden test that asserts the
  importer's edge set against what fabrika's own compiler produces for the two
  committed templates.

  `laneReport({ workflow, entries, status })` returns markdown that works
  unchanged in a terminal, a PR comment and an issue comment: one mermaid block
  per task **in the active phase only** with the current node lit and the walked
  edges marked, one line per future phase, a "where it is" line off `stateValue`,
  a "waiting on" line in fabrika's own vocabulary (the operator's `WIP`, the
  spawned shell, a human's `UNBLOCKED` — and no guess at all for a state nothing
  routes), a retry line when the budget has been spent, and a timeline table whose
  `from → to` is recomputed by prefix-folding, because `lane history` deliberately
  does not store it.

  Two input paths, both supported and asserted to produce identical output:
  `laneFromFiles(workflowJson, eventsJsonl)` off disk, and
  `laneFromCli(workflowJson, statusStdout, historyStdout)` off `fabrika lane
status` / `fabrika lane history`. The second means a standalone inspector can
  shell out to `fabrika` and needs **zero** phoenix changes.

  **`./chart`: `end` widens from `true` to `true | "error"`.** `true` still means
  a success final, so every existing chart is unchanged and this is additive.
  `"error"` declares the failure terminal — the state a guarded edge falls through
  to when its guard is spent — which is the distinction a driver trips a whole run
  off and which a chart previously could not express. Finality itself is blind to
  the polarity: an error final owes no pairs and may declare no edges, exactly as
  a success final does. Three new derivations read it: `EndPolarity<C, S>`,
  `SuccessFinal<C>` and `ErrorFinal<C>`.

  **"Waiting on" is derived, and the importer takes provenance at the boundary.** `waitingOn` used to decide what a lane was waiting on by matching hard-coded state names — `queued`, `build`, `review`, `ship`, `blocked`, `human:*` — copied out of fabrika's `wire/lane-brief.ts`. Those names are fabrika's, so an upstream rename turned the report into a confident liar with nothing failing anywhere. The answer is now the events the state routes, grouped by the `from` each declares, and `./chart/report` holds no state name, no event name and no job title.

  `workflow.json` records topology and has never recorded who sends what, so `chartFromWorkflow(document, { from })` — mirrored on `chartFromWorkflowText`, `laneFromFiles` and `laneFromCli` — takes that map **once, at the import boundary**, and everything downstream derives from it. Omit it and every reader degrades honestly: it names the events a state accepts and refuses to say who sends them, the same refusal an unrouted state used to get. A partial map is not rounded up to a whole one.

  **Breaking:** `SHELL_STATES` and `ShellState` are gone. They were a copy of another repo's vocabulary and there is nothing to replace them with — the fact they encoded now lives on the event. New: `WorkflowImportOptions` and `originOf`.

  **The importer is driven by the document's grammar, not its vocabulary.** `chartFromWorkflow` used to enumerate one consumer's six event names (`WIP`, `DONE`, `BLOCKED`, `PASS`, `FAIL`, `UNBLOCKED`) and refuse any document that used a seventh — so a consumer adding an event took the importer offline for every document, not just theirs. An event name a document declares is now, by definition, an event of that document. Every genuinely structural refusal is unchanged: a guarded arm that is not a two-arm array, a transition targeting an unknown state, a machine-level state that is neither a `parallel` phase nor a `final`, a final no `onDone` pair targets, a non-string `trigger`, text that is not JSON — all still refused, still with **every** defect named. Two grammatical rules about names replace the vocabulary check: a spelling that strips to nothing once its namespace is removed (`"ISSUE."`), and one state spelling one event twice (`"ISSUE.WIP"` and `"WIP"` in the same `on`), which used to be a silent overwrite.

  **Breaking:** `OPERATOR_EVENTS`, `OperatorEvent` and `isOperatorEvent` are gone — one more copy of another repo's vocabulary. New: `eventAlphabet(lane)`, which answers the same question by deriving it from the document.

  A guarded arm the document leaves unlabelled now carries `when: "retries remain"` — a description of what the two-arm array already means — rather than defaulting to one consumer's guard name (`retriesRemaining`). A labelled arm still carries the author's own word, verbatim and undereferenced.

- 3066c6e: **`@demlik/tea/chart/lane`** — a lane can now be **run**. `runLane(lane, hands)`
  returns the `init` and `update` a `Machine` is made of, and `defineMachine`
  takes them with no cast.

  ```ts
  const machine = defineMachine<
    LaneRunState<typeof epic>,
    LaneRunMsg<typeof epic>,
    LaneCmd<typeof epic>,
    Sub<never>,
    Record<never, never>
  >({
    ...runLane(epic, {
      issue_5729: {
        parts,
        boot: () => ({ type: "queued", retries: 0, maxRetries: 2 }),
      },
      // already merged on GitHub — this instance boots where it IS.
      issue_5730: {
        parts,
        boot: () => ({ type: "shipped", retries: 0, maxRetries: 2 }),
      },
    }),
    interpret: {
      "issue_5729.spawn_shell": async (cmd) => spawn(cmd.task) /* … */,
    },
  });
  ```

  - **Routing** reuses the namespacing that was already there. `compile(chart,
parts, ns)` keys a table `${ns}.${event}`; the lane's `ns` is the task id, so
    `{ task, event }` is `${task}.${event}` on the wire and a message reaches that
    task's region and no other. The event stays narrowed to the events **that
    task's** chart declares.
  - **Per-instance boot.** `boot()` says where THIS instance starts, typed to that
    task's own `StateOf<chart>` — an emitted epic boots each child `queued`,
    `landed` or `frozen` depending on its sub-issue, and `initial: true` becomes
    the default rather than the law. The lane's own standing is derived at boot
    too, so a lane whose children all landed before the run started boots straight
    into `complete` or `tripped`.
  - **Phase advancement is the fold's, not a copy of it.** The runtime calls
    `phaseStandings` and the newly-named `laneTerminalReached` — `foldLane`'s own
    functions — so a run and a report of that run cannot drift. `equiv-lane-run
.test.ts` drives one lane through the runtime and through the fold over the
    equivalent event log and diffs every region's state plus the whole derived
    `deriveLaneStatus` output at every step, over two walks that between them
    cover every declared arm of the region chart.
  - **Cmds** leave the lane tagged with the task that emitted them, under the same
    namespace the replies come back in: `issue_5729.spawn_shell`, carrying
    `task: "issue_5729"`.

  New exports: `runLane`, `LaneRuntime`, `LaneRunState`, `LaneRegions`,
  `LaneRunMsg`, `LaneCmd`, `LaneHand`, `LaneHands`, `LaneHandsOf`,
  `LaneRunChecks`; and from `@demlik/tea/chart/report`, `laneTerminalReached` plus
  the `LeafStates` the phase walk now takes (`TaskState` still satisfies it — the
  widening is what lets the runtime call the same function over its own region
  states).

  Three more authoring mistakes are compile errors naming the offender: a hand for
  a task the lane does not declare, an instance booted into a state its own chart
  never declares, and a region whose chart declares a **foreign** event —
  `keyOf` leaves a foreign name bare under a namespace on purpose, and a bare
  event addresses no single region.

- 3066c6e: **`@demlik/tea/chart/lane`** — `defineLane` is now generic over its region
  charts, so a lane built from `defineChart` literals keeps their types.

  `phases` took an `ImportedChart` — `Chart<unknown>` by construction, because the
  imported door reads a `workflow.json` this repo has never compiled — so a lane
  assembled from typed charts erased every literal type the chart module exists to
  preserve, and authoring a typed lane needed a cast. It no longer does:

  ```ts
  const lane = defineLane({
    phases: { phase1: { issue_5729: coderChart, issue_5730: coderChart } },
    terminals: { complete: "complete", tripped: "tripped" },
  });

  const state: LaneState<typeof lane> = {
    phases: {
      phase1: { issue_5729: { type: "build", retries: 0, maxRetries: 2 } },
    },
    lane: "running",
  };
  const msg: LaneMsg<typeof lane> = { task: "issue_5729", event: "PASS" };
  ```

  - `LaneState<L>` — the compound state, per phase, per task, each leaf that
    task's **own** `StateOf<chart>`, narrowed; plus the phase standing and the
    lane's terminal.
  - `LaneMsg<L>` — `{ task, event }` with both narrowed, and the event narrowed to
    the events **that task's** chart declares, not to a union across the lane's
    charts.
  - `LanePhaseName`, `LaneTaskId`, `LaneTasksIn`, `LaneTaskChart`, `LanePhaseOf`,
    `LaneSiblings`, `LaneInitial`, `LaneSuccessFinals`, `LaneErrorFinals`,
    `LaneTerminal`, `PhaseStanding`, `LaneRegion`, `Lane` are exported alongside.

  Three new authoring mistakes are compile errors naming the offending task: a
  region that marks no `initial: true`, a region that declares no final in either
  polarity, and a region that hands a transition to a `{ to, cell }` (nothing in
  this subpath runs a cell). All three stand down at the imported door, where an
  imported chart's states are `string` and the question cannot be asked —
  `defineLane` still refuses those at runtime with `LaneShapeError`.

  **Two doors, one representation** is unchanged and now literal: `defineLane`
  lowers whichever chart it was handed to the single `ImportedChart`
  representation, so `foldLane`, `laneReport` and `inspectLane` take an authored
  lane and an imported one through the same code path. `chartFromWorkflow` is
  untouched and still reads back as `Chart<unknown>` — the same derivations, at a
  weaker instantiation.

### Patch Changes

- 3066c6e: **`@demlik/tea/chart/lane/react` (experimental)** — the lane page, read again by a person and fixed where it lied.

  Every item below was found by rendering a real lane in a browser and reading it, not by an assertion. Each now has one that fails without its fix.

  **A live lane no longer dispatches into the present while you are looking at the past.** The scrubber moves the view; the runtime stays where it is. So while the cursor was behind the tape, every control was still enabled, computed its outcome (`→ build`) from the state ON SCREEN, and dispatched into the state that was actually there — a click both mis-stated what it would do and gave no sign it had done it (the only feedback anywhere was `step 3 of 6` becoming `step 3 of 7`). Scrubbing now turns the controls off and says why, through the same "unavailable, with the reason" machinery a replay source has always used.

  **A lane that finished successfully draws its diagrams again.** Only an `active` or `tripped` phase expanded anything, so a lane that ended the way lanes are meant to end rendered zero diagrams — under its own paragraph promising one under every task. The phase a lane ENDED in now expands, by the same rule the active one uses.

  **Why nothing can be dispatched is a fact of the source, and is stated as one.** The sentence used to be scraped back off the first non-refused control; on a finished lane the chart refuses every control, so the page dropped its one explanation exactly where six dead buttons needed it. `LaneViewModel` now carries `noDispatch` and the feed declares it.

  **A refused message is drawn as a step, not as a walk.** A total chart answers everything, so a message nothing routes still lands and still gets a row — rendered `issue_1 DONE review → review` it was indistinguishable from a self-loop the chart declares. `LaneStepView.refused` marks it and the row says "refused, nothing moved".

  **The picture carries polarity.** An error final and a success final were both lit the same blue at the moment one of them was where a task died, while every other surface (chip, badge, stuck panel) said so in red. `stateDiagram-v2` has no per-edge styling, so the lit node wears a class of its own.

  **`"DONE" is not addressed to phase "working" (scope: edges)` is gone.** `scope: "edges"` means the event is live exactly where an edge declares it — it is not a phase name, so the phase test could never pass and the refusal named a phase that had nothing to do with it. `RefusalReason` gains a `no-edge` kind and the sentence is now `"queued" declares no "DONE" edge`. Since `edges` is the default scope, this was most refusals on most charts, and it was the densest jargon on a page that otherwise works hard to teach.

  **Sentences that were wrong when they were said.** A tripped lane is no longer badged `DONE` (that was `deriveLaneStatus`'s internal `done | active` printed raw, one span from the word `tripped`); "N tasks running together" is now the standing's own count, and never says "1 task running together"; a single-phase lane no longer opens "A lane is 1 phase that run in order"; a collapsed task reads "still at `review`" rather than "not started" beside a chip saying `= review`; and a task on an error final speaks of the trip in the tense it happened in.

  **The page reads with no stylesheet at all.** Separators between adjacent inline spans are in the markup, so a bare host gets `5674 · replay · tripped · stopped here` rather than `5674replaytrippeddone`. The stylesheet only makes them quiet.

  **A collapsed diagram is not rendered until it is opened.** All twelve `<pre class="mermaid">` of a twelve-task lane were in the DOM and every mermaid host rendered all twelve; keyed by their own text, one step of the scrubber remounted and re-rendered the lot. The fold now costs what it looks like it costs.

  **`chart/lane/styles.css` is one stylesheet again.** It had been written in two passes, the second re-declaring `.tea-lv`, `.tea-lv-head`, `.tea-lv-panel`, `.tea-lv-stuck`, `.tea-lv-mermaid` and `.tea-lv-steps` wholesale with `.tea-lv-btn` appearing five times — half the first pass was dead by cascade. One authoritative declaration per selector, theme-token fallbacks intact. The cascade had also inverted the page's affordances: the two clickable events rendered as plain text while the four disabled ones kept a dotted box. A button now looks like a button while it can be pressed.

## 0.7.0

### Minor Changes

- 1c71a68: Add `./chart` (**experimental**): author a machine as data — one `defineChart` value holding `ctx`, the event alphabet, the Cmd alphabet and the states grouped by phase — and `compile` it into a real `Transitions` table that drops into `defineMachine` with no cast. The State/Msg/Cmd unions, the entry state, the `was` field on parking states and the mermaid drawing are all derived from that one value, so the types, the runtime table and the diagram cannot drift apart.

  The point is that the config form keeps full narrowing, which is what config-authored machines normally give up. Guards, Cmd builders and cells are typed by scanning the graph for the edges that reference them: a guard used only at `review.FAIL` receives exactly the `review` state and the `FAIL` message, and one used at two sites receives a third `at` argument carrying the site tag, so a single `switch (at)` narrows the state and the message together. Totality is enforced — every (state, event) pair is declared or explicitly refused, with the event's `scope` quantifying the refusal instead of enumerating it — and the diagnostic names the open pair and every way to close it.

  For transitions a declarative edge cannot express, `{ to: [...], cell: "name" }` lets code pick the next state from a set the chart still declares and draws, which is what lets a retry ladder, circuit breaker, cache or rate limiter compose inside a chart. `foreign: true` keeps a library-minted Msg's name bare under namespacing, so N instances of one chart can share a dispatch surface. `defineReducerChart` / `compileReducer` are the flat, msg-keyed form for machines with no phase dimension; they trade away the per-state refusal in the drawing.

  `./chart` itself is a new subpath — experimental tier, no stability promise yet.

  **`./poller` has a TYPE-LEVEL BREAKING CHANGE.** The runtime JS is byte-identical; nothing you can observe at run time changed. But making the poller chart draw 16 edges instead of 30 meant narrowing three verbs' declared return types, and a narrowed `.d.ts` is a break for anyone reading them. On 0.x a `minor` is the correct bump for that, but it is not additive, so here is exactly what breaks and what to do:

  1. **You implement or mock the `Poller` interface.** `start`, `tickResult` and `tickErr` now declare the phases they actually reach (`PollerPolling`, `PollerPolling | PollerDone`, `PollerPolling | PollerGaveUp`) instead of the whole `PollerState` union, so a stub returning the full union no longer satisfies them. _Fix:_ return the narrow arm — every real implementation already did — or import the new `PollerPolling` / `PollerDone` / `PollerGaveUp` types and annotate with those. (`tick` is deliberately NOT narrowed: a generic `tick<S extends PollerState<R>>(state: S) => [S, …]` states an identity no non-generic body can satisfy, and would have made the whole interface unimplementable.)

  2. **You `switch` exhaustively on a `tickResult` / `tickErr` result's `phase`.** The arm that can no longer occur — `gave_up` after `tickResult`, `done` after `tickErr` — is now a hard `TS2678` ("type is not comparable"), not a dead-code hint. _Fix:_ delete the impossible arm. It was already unreachable; the signature just says so now.

  3. **You spell a type as `ReturnType<Poller<R>["tickErr"]>` (or `["start"]` / `["tickResult"]`) and use it as a target type.** That alias is now narrower, so assigning a full-union value into it fails. _Fix:_ widen the annotation to `PollerState<R>` where you genuinely hold the union, or narrow the producer.

  If none of those three describe your code — you call the poller verbs and read `phase` — this release is additive for you.

- 1c71a68: Three kernel primitives for callers that drive a machine themselves instead of through `run`.

  **Fix: `msgKeysOf` under-reported the Msg union for a ragged Transitions table.**
  It read `Object.keys(update)[0]` and returned that one row's inner keys, justified by
  `Transitions<S, M, C>`'s mapped type making the Msg key set uniform across phases. That
  holds for a hand-written TOTAL table, and not for a table built dynamically with the
  state/msg discriminants widened to plain `string` — where the mapped type enforces
  nothing and the rows are genuinely ragged. It now unions the inner keys across every
  row, first-seen order, deduped.

  Not cosmetic: all three `withX` wrappers (`withResilience`, `withDeadline`,
  `withTelemetry`) build their merged flat Reducer by iterating `msgKeysOf(base)`, so a
  Msg that appeared only in a later row got **no cell** in the wrapped machine and threw
  `NoCellError` at dispatch for a Msg the base handles fine. `withDeadline`'s
  reserved-namespace scan missed a `$deadline:`-prefixed base Msg for the same reason.
  The change is a pure widening — for any total table the result is identical (same keys,
  same order) — and the O(states × msgs) walk runs once per wrapper construction, never in
  the dispatch loop.

  **New: `describeMachine(machine)` / `acceptsOf(machine, stateType)`** (`@demlik/tea` and
  `@demlik/tea/pure`) — the per-state accept-sets as a public reading, replacing the
  `machine.update as Record<string, Record<string, unknown>>` cast a consumer had to write
  to recover "which Msgs does each state accept". A derived function over the table, not a
  property on the machine: every `withX` wrapper returns a fresh object literal, so a
  property would not survive the first wrap. The returned `MachineShape` is discriminated
  on `form` — the `transitions` variant carries `states` + `accepts`, the `reducer` variant
  carries neither, because a flat reducer has no per-state accept-sets to report.

  **New: `tryApplyCell` / `tryFoldMsgs`** (`@demlik/tea`) — `applyCell` and `foldMsgs` with
  the missing-cell refusal in the return type instead of thrown, using `better-result` the
  same way `tryInterpret` already does. `tryFoldMsgs` reports **which** message failed
  (`{ index, msg, error }`), the fact a log-replay validator needs and a bare error cannot
  carry. `applyCell` and `tryApplyCell` are both thin skins over one new shared
  `lookupCell` selection, so the throwing and `Result` paths can never disagree about which
  cell a `(machine, state, msg)` triple picks. A cell that throws from its own body is
  still a bug and still propagates — only the absence of a cell is data.

## 0.6.0

### Minor Changes

- 1f5ee80: Export `applyCellChecked` and `foldUpdates` from the root, and `routeWorkflowMsg` from `./workflow`.

  All three already existed internally and were reachable only by re-implementing them. `applyCellChecked` is the DEV-checked twin of `applyCell`, for a consumer driving its own fold rather than `run`. `foldUpdates` is the fold beneath `foldMsgs` and returns `{ state, cmds }` rather than state alone, which is what a caller folding a log needs when it must also act on the emitted Cmds. `routeWorkflowMsg` is the single `WorkflowMsg` → verb routing table, so a consumer driving a workflow from its own host no longer re-derives the mapping by hand — where a fifth Msg variant would have broken it silently instead of at compile time.

  Additive only; no existing behaviour changes.

## 0.5.1

### Patch Changes

- 7a947bc: Republish from the package's new home, `kamp-us/tea`.

  `@demlik/tea` was extracted out of a private monorepo into its own public repo.
  No runtime behavior changes. What does change in the published artifact:

  - `repository` now points at `kamp-us/tea`, so the npm page links to the code.
  - `bugs` gains an issue-tracker URL.
  - Doc comments that referenced private consumer codebases, incident numbers and
    issue numbers are genericized. Those comments ship in the `.d.ts` files and the
    sourcemaps, so this is a visible change to the tarball even though no code moved.

## 0.5.0

### Minor Changes

- e469edb: Close eight silent-failure paths in the kernel: `structuralHash` collisions, the
  teardown dispatch, and the identity drop

  An adversarial review of 0.3.0/0.4.0 reproduced eight defects with runnable
  tests. All eight are fixed, each with the reproduction ported into the suite.

  **`structuralHash` collapsed every non-plain object onto one id (F1).** The
  `typeof value === "object"` branch walked `Object.keys`, which reports no own
  enumerable property on a `Date`, `Map`, `Set`, `Error`, or class instance — so
  all of them, and `{}`, hashed to `"{}"`. Three call sites already documented
  this as impossible ("non-JSON keys throw loudly"); the code never reached the
  throw. Three proven consequences fall out of the one bug: the `Identity` filter
  compared a foreign run's identity as EQUAL and applied its message (corruption
  with the guard switched on), a dep-keyed Sub keyed on a slice containing a
  `Date` never re-armed (it presented as the no-churn success case), and
  `defineManagedResource`'s handle table returned the previous key's handle.

  The walk now rejects any object whose prototype is neither `Object.prototype`
  nor `null`, naming the constructor. **This is a behaviour change:** a `deps`
  slice, an `Identity` projection, or a battery key that previously hashed
  silently now THROWS. That is the point — the previous behaviour was a collision,
  not a wrong-looking key — and with no known adopters of these primitives it is
  the right moment to make it loud. Project such a value to plain data first
  (`startedAt.toISOString()`). The guard is on the prototype rather than a list of
  known classes, so a user-defined key class is caught by the same rule. Rendering
  `Date`/`Map`/`Set` structurally was considered and rejected: `Map`/`Set`
  iteration is insertion-ordered, so any faithful rendering re-introduces the
  churn the hash exists to prevent.

  **A Sub dispatching during teardown produced an unhandled rejection (F2).**
  Dep-keyed sources and `subscribe[type]` handlers were handed the raw
  `enqueueDispatch`, whose promise rejects while the stop gate is shut — so a
  Sub firing during `stop()`'s drain bypassed `onError` entirely and surfaced as
  an `unhandledRejection` on the host. Both now receive the same wrapped
  `(msg) => void` interpret handlers get, so the rejection lands on the sink with
  its phase derived from the error class (`DispatchDiscardedError` → `"discard"`).

  **`fromTransport` leaked a socket per failed wiring (F3).** `live.set` ran
  BEFORE `onMessage`/`onClose` were wired, so an adapter over an already-CLOSING
  socket left the transport in the handle table with no sub registered: no cleanup
  ever ran, `send` wrote into a half-wired seam, and every reconcile opened
  another one. Wiring now happens first and the table is written last; a throw
  detaches what it wired, closes the transport, and rethrows — the
  acquire-as-success-value discipline `defineManagedResource` already followed.

  **The identity drop is now observable (F4).** A message addressed to another
  instance was dropped by a bare `return`: the dispatch RESOLVED, so the caller
  could not tell applied from discarded, and a reusable Durable Object serving run
  A then run B lost run B while reporting success. The drop now reports a new
  `IdentityDropNotice` (a `RuntimeDiscardNotice` — warn by default, never fatal)
  under the new `RuntimeErrorPhase` member `"identity-drop"`.

  **`stop()` waits for async teardown (F5).** `defineManagedResource` fired an
  async `release` and only attached `.catch`, and `stop()` returned without
  awaiting it — so a host doing `await runtime.stop(); env.evict()` dropped the
  isolate mid-release, which is the leak the battery exists to prevent, relocated
  to shutdown. The cleanup now RETURNS the release promise, the runtime tracks
  every async disposal (from `stop()` and from mid-run reconciles alike), and
  `stop()` drains them before resolving. Bounded by the new
  `run({ disposeTimeoutMs })` (default 5000ms) so a release that never settles
  cannot hang the host; on expiry `stop()` reports a `DisposeTimeoutNotice` and
  resolves anyway. A rejected teardown now reaches `onError` under
  `phase: "sub-cleanup"` instead of a `console.warn` at the battery.

  **The identity projection is supervised like the reducer (F6).** It ran ABOVE
  the `try` around the reducer, so a throwing `ofMsg` / `ofState` was neither
  reported nor supervised while an identical throw one line later was both — and
  since `structuralHash` throws on a bigint, a snowflake-style run id put EVERY
  dispatch on that unprotected path. Both halves of the transition's synchronous
  user code are now inside one `try`.

  **A throwing `deps` no longer strands its siblings (F7).** `reconcileDepSubs`
  guarded `entry.source` but not `entry.deps`, so one bad projection stranded
  every later dep-keyed entry and the manual `subscriptions` aggregate, which is
  only reached after the loop. `deps` and the hash are now collected into the same
  `firstError` the source path uses.

  **A nullish `deps` gates the Sub off (F8).** The gate was `deps === null`, so
  `(s) => s.optionalRunId` — the natural projection over an optional field —
  returned `undefined`, hashed to `"undefined"`, and ARMED the Sub, acquiring a
  resource under one shared key in a state that meant inactive. The gate is now
  `depsInactive` (nullish), single-sourced between the runtime's reconcile and
  `replay`'s desired-set projection.

  `Dispose` and the `Subscribe` cleanup are now typed `() => void | Promise<void>`
  (source-compatible: every existing `() => void` cleanup still fits).

## 0.4.0

### Minor Changes

- a82bec2: Loud on discard: `stop()` now reports a runtime torn down with Cmds in flight

  A runtime stopped while `interpret` handlers were still awaiting used to go
  quiet — `stop()` drains the tail, but every consumer of the resulting
  transitions is being torn down with it, so those Cmds' results reached nobody
  and nothing said so. The shape that bites is `@demlik/tea/react`'s `useMachine`,
  memoized on `[machine, ctx, store]`: a `ctx` re-derived mid-flight replaces the
  runtime, the in-flight mutation's response arrives for a runtime the UI no
  longer renders, and the visible state silently rewinds.

  `stop()` now samples the in-flight Cmd count before draining and, when it is
  non-zero, reports `new RuntimeDiscardedError(pendingCmds)` through the existing
  `OnError` sink under the new `RuntimeErrorPhase` member `"discard"`.

  The teardown is loud end to end, not just at its first instant. A Msg that
  arrives while `stop()` is draining — an in-flight Cmd's follow-up, a detached
  handler's terminal Msg, a Sub that is still live — is refused (the stop barrier
  is absolute, and refusing is what makes the drain terminate) and reported as
  `DispatchDiscardedError` under the same `"discard"` phase. The same refusal
  AFTER `stop()` has returned stays a loud error: that is a consumer dispatching
  into a runtime it already retired. The distinction is the runtime's own state at
  refusal time, so it never depends on reading an error message.

  Additive and non-fatal. A discard is a lifecycle report, not a contract failure
  — tearing a runtime down mid-flight is legal — so the default sink
  `console.warn`s the new `RuntimeDiscardNotice` errors instead of rethrowing on a
  macrotask the way it does for everything else; a consumer who never configured
  `onError` gains a warning, never a crash, for the whole teardown. A configured
  sink sees `"discard"` like any other phase and may route or ignore it. The
  default sink decides fatality from the ERROR CLASS rather than the phase, so a
  consumer sink that itself throws while handling a discard report still surfaces
  to the host instead of being demoted to a warning.

## 0.3.0

### Minor Changes

- f7c2635: Kernel: dep-keyed Subs, the instance-identity filter, `structuralHash`,
  `schemaMigrate`, and the typed detached Cmd→Msg edge — plus a host-pluggable
  timer backing for `@demlik/tea/deadline`.

  Five kernel primitives, all additive and opt-in; every existing machine keeps
  compiling and behaving identically.

  - **`structuralHash(deps)`** — the one deterministic, order-independent id for a
    plain JSON-compatible value. Object keys are sorted, so `{ runId, phase }` and
    `{ phase, runId }` are ONE key; a function / symbol / bigint throws rather than
    producing an unstable id. It replaces the scoped `subKeyString` stand-in the
    `@demlik/tea/subs` batteries carried, so a battery's handle-table key and the
    kernel's Sub identity are one definition instead of two.

  - **`DepKeyedSub` + `Machine.subs`** — a Sub that declares the state slice it
    depends on (`deps`, `null` meaning inactive) and how to open its resource
    (`source`, returning a `Dispose`). The kernel derives BOTH the id
    (`structuralHash(deps)`) and the active-set gate, so the author never writes a
    `subId(...)` and never edits a central `subscriptions(state)` list — a per-Sub
    gate travels with the Sub. Same reconcile pass as the manual path: dispose on
    null, dispose-then-re-arm on change, leave running when unchanged.
    `subscriptions` / `subscribe` stay as the documented escape hatch, and both
    paths feed ONE reconcile. `replay(...)` now also reports `depSubs` (the active
    entries' index + derived id) without starting any source.

  - **`Machine.identity`** — declare `{ ofState, ofMsg }` once and the kernel drops
    a message addressed to a different identity BEFORE `update` runs, at one
    observable point, retiring the per-cell `if (msg.runId !== state.runId)` guard.
    A machine that declares no `identity` skips the filter entirely.

  - **`schemaMigrate(schema, upcast?)`** — build `Store.migrate` from a
    Standard-Schema-shaped `Schema<S>` (structural validation, derived) plus a thin
    explicit `upcast` (version migration, genuine logic). Never throws: an
    unrecognized shape — or a throwing `upcast` — returns `null`, the fresh-boot
    path.

  - **`wrapDetached` + `InterpretDetached`** — the typed Cmd→Msg edge for a handler
    that detaches its work and cannot return its terminal Msg inline. `interpret`
    cells now receive an optional third argument, the kernel-injected `dispatch`;
    `wrapDetached` narrows it to the Cmd's declared result-Msg set, so a wrong
    terminal Msg fails to compile. Leaf handlers that return `Promise<M | void>`
    are unaffected.

  - **`@demlik/tea/deadline`** gains the host-pluggable `ArmTimer` seam —
    `subscribeWith(armTimer)` plus the default `setTimeoutArmTimer()`. A hibernating
    host (a Durable Object backing its deadline with `do_alarm`) can now supply its
    own timer without a second deadline surface: `subscribeDeadline` is exactly
    `subscribeWith(setTimeoutArmTimer())`, unchanged for callers. The Sub still
    carries the ABSOLUTE `atMs`, so every backing arms to the same anchor and a
    deadline re-derived after a rehydrate targets the original instant.

  - The `@demlik/tea/subs` `fromTransport` and `defineManagedResource` batteries
    regain `.depKeyed(when)`, expressing a seam or a managed resource as ONE `subs`
    entry — no `subscriptions` line, no `subscribe` cell, and for managed resources
    no `combineManagedResources` router (each resource owns its own reconcile slot).

- f7c2635: **`retry-backoff`: bound retrying by wall-clock outage duration, not only by attempt count.**

  A retry policy may now declare `maxElapsedMs` — how long the far side may stay
  unreachable before you give up — instead of, or in addition to, `maxAttempts`:

  ```ts
  const policy: DurationRetryPolicy = {
    baseMs: 250,
    factor: 2,
    capMs: 4_000,
    maxElapsedMs: PEER_GIVE_UP_MS, // derived from the peer's own patience
    jitter: "full",
  };

  const retry = recordFailure(state.retry, err, msg.at); // `at` starts the streak clock
  if (!shouldRetry(retry, policy, msg.at))
    return giveUp(retryElapsedMs(retry, msg.at));
  ```

  Why: an attempt count is the wrong bound whenever your ladder nests inside
  somebody else's. Four retries up a 250ms→4s ladder is ~3.75s of patience —
  against a peer that waits minutes before it gives up on you, that is a deploy
  blip finalizing runs that would have resumed. What a count of attempts costs in
  seconds depends on how long each attempt takes, which is the carrier's business,
  not the policy's; "how long do we tolerate an outage" has an answer in seconds,
  so the bound should be denominated in seconds.

  New exports: `DurationRetryPolicy`, `UnboundedRetryPolicy`, `AnyRetryPolicy`,
  `RetryBudget`, `BackoffCurve`, `CountBound`, `DurationBound`, `Unbounded`,
  `TimedRetryState`, `retryElapsedMs`.

  Two shapes are now impossible to write by accident:

  - **A policy with no bound at all.** Forever-retry must be spelled
    `unbounded: true`; a policy declaring neither bound does not type-check.
  - **An outage budget with no clock.** A policy carrying `maxElapsedMs` only
    matches the `shouldRetry` overload that demands both a `TimedRetryState` (minted
    by passing the observation instant to `recordFailure`) and a `nowMs`, so a
    declared bound can never be one that silently never fires.

  When both bounds are declared, retry continues only while **every** declared
  bound still permits it.

  Fully backwards compatible: `RetryPolicy` still means the count-bounded shape,
  `policy.maxAttempts` is still a `number`, and `shouldRetry(state, policy)` still
  takes no clock. Existing call sites compile and behave identically. The module
  still reads no clock and no RNG of its own — time is injected exactly as
  randomness always was.

- f7c2635: **`poller`, `resilient-call` and `with-resilience` now accept a duration-bounded
  retry policy — the outage budget reaches the batteries.**

  `retry-backoff` grew a wall-clock bound (`maxElapsedMs`), but the three wrappers
  most consumers actually import still took the count-bounded `RetryPolicy` and
  called `shouldRetry` with no clock. So the primitive was real, tested, and
  reachable only by a consumer folding the ops by hand. Now the policy flows end
  to end:

  ```ts
  const policy: DurationRetryPolicy = {
    baseMs: 250,
    factor: 2,
    capMs: 4_000,
    maxElapsedMs: PEER_GIVE_UP_MS, // derived from the peer's own patience
    jitter: "full",
  };

  createPoller({ everyMs: 5_000, until, onTick, retry: policy });
  withResilience(base, { target: "do_fetch", retry: policy });
  createResilientCall({ retry: policy });
  ```

  `PollerConfig.retry` and `ResilientConfig.retry` (which `ResilienceConfig`
  extends) widened from `RetryPolicy` to `AnyRetryPolicy` — a count, a wall-clock
  outage budget, or an explicit `unbounded: true`.

  **No new argument, and no clock read.** Every path that records a failure
  already held the instant it was observed as DATA — `poller.tickErr(state,
error, at)`, `resilient-call`'s `fail(…, msg.at)` and the retry timer's `atMs`,
  and `withResilience`'s own `$resilience:err.at` / `$resilience:timer.atMs`,
  stamped at the interpret boundary. That instant is now fed to `recordFailure`
  (minting the streak's `firstFailureAtMs`) and to `shouldRetry`. The reducers
  stay pure; time remains an argument, exactly as randomness always was.

  Consequently `withResilience`'s `config.at` rule is unchanged: a duration-bounded
  retry does NOT make it required, because the cold attempt is not a failure
  observation.

  **Purely additive.** Every existing consumer passing a count-bounded
  `RetryPolicy` compiles untouched and behaves identically — the widened field is
  a parameter position, and `shouldRetry` ignores a streak origin a count bound
  never consults. A success still resets the streak, so an operation that fails
  intermittently never accumulates outage and pays nothing for a wide
  `maxElapsedMs`.

  **The wrong path still fails to compile**, inherited from the overload
  `shouldRetry` already declares: a wrapper holding an `AnyRetryPolicy` cannot
  call it without a `nowMs`, so "declared an outage budget, never fed it a clock"
  is a type error inside the wrappers, not a bound that silently never fires.

- f7c2635: Add three open-ended Sub batteries to `@demlik/tea/subs`. Where the existing
  `from*` factories each bind one concrete platform API, these take the platform
  as a parameter — one call covers a whole topology.

  - **`defineListener`** — listener-as-resource. Give it the imperative
    `add`/`remove` pair and it returns a `SubscribeHandler` whose disposer is
    _derived_, not authored. The listener the substrate builds is the identical
    reference handed to both halves, so the two silent leaks you can hand-roll —
    a no-op cleanup, and a `remove` called with a different function than `add`
    saw — become unrepresentable. Carries the platform's native argument tuple,
    so the listener registers directly with no wrapper.

  - **`fromTransport`** — the duplex seam battery. One call wires the inbound
    frame stream, the transport-close → `*_lost` Msg, and an outbound handle
    table a Cmd handler can `send()` through without a hand-written socket
    registry. Transport-agnostic: pass a workerd `WebSocket` adapter, a
    `MessagePort` adapter, or an in-process stub behind the same `Transport`
    port. Complements `fromWebSocket`, which owns a concrete socket and is
    inbound-only.

  - **`defineManagedResource`** + **`combineManagedResources`** — a Model-gated
    resource with a mandatory `release`. Write `{ name, acquire, release }` and
    the resource's lifetime rides the reconcile pass: acquired when its Sub
    enters `subscriptions(state)`, released when the phase is left or the key
    changes. `release` receives only what `acquire` returned, so an `acquire`
    that throws can never hand teardown a half-built resource. `.get(key)` reads
    the live handle the reconciler holds, and `combineManagedResources` folds N
    gated resources into one `subscribe` cell plus a derived active-sub list, so
    the list and the routing cannot drift apart.

  All three are additive — no existing export changes.

## 0.2.0

### Minor Changes

- a703b7b: feat(tea/do): stepHost gains a working/pending arm + an opt-in defer-resume hook

  `stepHost` was a 2-arm `/step` contract (`{done:false, step}` / `{done:true, output}`)
  that resumed the engine INLINE inside the held request. A non-blocking host cannot
  adopt that — it must answer a pull with an explicit "computing, poll again" instead of
  holding the request across a multi-second step.

  Additive, backward-compatible:

  - New `StepWorking` not-ready arm (`{done:false, working:true, retryAfterMs?}`) — a
    first-class discriminated member, not a hollow `done:false`. Reachable only through
    the opt-in `DeferResumeHook`, so inline adopters keep the byte-identical 2-arm
    `StepResponse`.
  - New `DeferResumeHook<R>` (`enqueue` + `settled`) drives `engine.resume` OUT of the
    held request: the pull settles-and-enqueues and returns `working` promptly; a
    returning activation lands the compute in the durable checkpoint; a later pull reads
    the next step. Selected by an overload — passing `deferResume` widens the response to
    the 3-arm `DeferredStepResponse`; omitting it leaves the inline path unchanged.
  - `runStepLoop` re-polls the working arm (honoring `retryAfterMs`) until a real step
    arrives; an inline host never returns the arm, so its drive is unchanged.

### Patch Changes

- f3d1278: Deprecate `@demlik/tea/resilient-call` in favor of `@demlik/tea/with-resilience`
  (export-consolidation verdict: the two collapse, survivor `with-resilience`). The
  subpath still ships and its API is unchanged, but the module doc and its primary
  entries (`createResilientCall`, `liftResilience`) now carry `@deprecated` JSDoc
  with a migration map — the APIs are not drop-in, so there is no re-export shim.
  Per the "deprecate, don't delete" window, the `./resilient-call` export survives
  one minor release after this deprecation and is then removed.

## 0.1.1

### Patch Changes

- c470364: Ship the `./parity` subpath export to the registry. The export map already declares
  `@demlik/tea/parity` (built to `dist/parity`), but the published `0.1.0` predates it —
  so a cross-repo consumer installing the tarball hard-fails on `import "@demlik/tea/parity"`.
  This changeset bumps the package so trusted publishing republishes a version that actually
  carries the export.
