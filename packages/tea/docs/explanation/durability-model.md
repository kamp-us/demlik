# What durability actually promises

With a persistent `Store`, a restarted machine can recover its saved Model.
The usual `fileStore` and `doStore` path restores a snapshot; it does not replay
all earlier messages. Pending work then resumes from that state.

## Snapshot restore

A transition produces a new Model and commands. The runtime saves the Model
before running those commands:

```text
message → update → save Model → run commands → result message
```

On restart, `load` reads the saved value, `migrate` validates it, and
`init(loaded)` receives the restored Model. Completed work survives as data.
The old process's JavaScript stack and promises do not survive.

For example, suppose A and B have saved results and C is pending. Restarting
keeps A and B completed and attempts C again. Recovery starts from the last
successful store write, so a transition whose save was interrupted may be lost.

A store backed only by memory cannot survive process termination. The new
process must open the same persistent file, storage key, or equivalent backing.

## Restoring state and resuming work

A store saves the Model, not a separate queue of command objects. The machine
must keep enough data to reconstruct pending work: its phase, request ids,
arguments, and any completed results.

`init(loaded, ctx)` may return an updated Model and the commands needed to
resume. The engine saves that Model, reconciles its subscriptions, then runs
the commands. An in-flight phase in the returned Model tells a fast Sub's
message that the work already started.

`agent.run` retains its host boot-message protocol. A custom machine can instead
own resume in init. [`bootResume`](../reference/do.md#bootResume) remains an
option for a host message after `ready`, when Subs are already open; combining
both resume paths for the same work can repeat it.
An agent's saved retry counters survive too; restarting does not reset its attempt budget.

An agent's `runId` is the identity of its run, and the saved State holds it. A
start for the `runId` the State already holds, in any phase, returns that State
and issues no command, so a request retried or sent twice does not issue the
first model call again, reset the run's usage or clear a finished run's output.
Only a State with no run, or a start for a different `runId`, begins a new run
and resets them. A host that wants a second run on the same State passes a new
`runId`.

A host that sleeps and wakes on its next Msg boots on every wake, so `init`'s
Cmds run on every wake. Passing `boot: "restored"` to `run` says this start is a
wake: with a loaded State, `init` still folds it, but none of its Cmds run, and
the run writes nothing until a transition commits, as long as `init` returns the
loaded State itself. A different State from `init` is saved at boot and still
runs no Cmds. `stop()` skips its save only while the State is the one the store
is known to hold, and a refused save makes that unknown, because the store may
have written before it failed. With nothing saved, `init(null)` runs and its
Cmds run.
A machine whose `init` marks work in
flight and relies on its Cmds to finish it must not use the option, and a log
store already never calls `init` on a wake
([ADR 0039](https://github.com/kamp-us/demlik/blob/main/.decisions/0039-a-request-is-run-with-an-opt-in-restored-boot.md)).

Stopping the host and cancelling the run have different meanings. A killed
process leaves its last saved phase in place. An agent cancellation records a
terminal outcome, so reopening that store does not continue the cancelled run.
A completed agent likewise stays completed.

## A logged run

A store with a durable log (`logged: true`,
[ADR 0038](https://github.com/kamp-us/demlik/blob/main/.decisions/0038-engine-owned-durable-log.md)),
such as `eventSourcedStore`, works differently from a snapshot store. It logs
each message before the reducer runs, then the deliveries it owes, and stores
the State only at birth and at checkpoints
([ADR 0049](https://github.com/kamp-us/demlik/blob/main/.decisions/0049-a-log-store-keeps-messages-and-the-state-only-where-they-cannot-rebuild-it.md)).
A wake reads the latest checkpoint and the records after it, and runs the
messages applied since the checkpoint through the reducer again, with no
effects. A delivery logged as owed
and not yet confirmed is handed to its handler again. Hand `run` the store and
nothing else: do not feed the log from `runtime.observe`, and do not append a
message by hand before you dispatch it.

[`replay` and `replayTrace`](../how-to/replay-in-a-test.md) fold messages
without effects. They support tests and debugging; a wake does not call them.

## Effects are at-least-once

An external action and the store write of its result are separate operations.
If a handler finishes its action and the process dies before the result is
saved, the restored Model still says the work is pending. Resume attempts it again.

That can mean a repeated API call, row write, or email. Idempotent operations
leave the same result when repeated. Other operations need a stable key that
the downstream system can deduplicate.

An agent tool's `callId` survives the restart. A `tool()` handler receives
`args`, `ctx`, and `{ ok, fail }`; the id is available as `cmd.callId` in an
interpret wrapper. See [Wrap one tool's interpret cell](../how-to/wrap-one-tool-cell.md).
TEA does not apply external-effect deduplication automatically.
[`idempotentEffect`](../reference/tea.md#idempotentEffect) and `appliedEffects`,
both from `@demlik/tea`, are the helpers; the host supplies the stable key,
keeps the keys it has applied, and checks one before it applies a call.

Saving state also does not make an arbitrary reducer idempotent. Custom
machines must recognize already-settled work if duplicate results can arrive.

## One writer per saved run

A plain `Store.save` is unconditional. Two processes sharing a store can race
and issue the same work. Atomic file replacement prevents partial writes;
it does not choose which process owns the run.

A `FencedStore` adds a version check to each save. A stale writer gets
`StoreConflictError`. A later starter can read the current version and take
over; the older process is refused at its next save. Effects already running
can still finish, so fencing does not remove the repeated-effect window.
A `boot: "restored"` run on a fenced store takes no turn at the fence for a start
that changed nothing, because `init` returned the loaded State itself and the
store is known to hold it, so it writes nothing at boot or at `stop()`.

A stopped run can be that stale writer. When `stop()` gives up at
`disposeTimeoutMs`, tea starts no store call after `stop()` has returned, but a
save already under way is not cancelled and can land later. A fenced store
refuses it. A custom plain store
that waits between being called and writing takes the late save over what a
newer run saved, and nothing reports it, so it checks at its own write point or
is fenced.
[ADR 0025](https://github.com/kamp-us/demlik/blob/main/.decisions/0025-stop-gives-up-on-handlers.md) records
the limit and
[ADR 0042](https://github.com/kamp-us/demlik/blob/main/.decisions/0042-a-save-abandoned-at-dispose-never-overwrites-a-later-run.md)
the check.

`fileStore`, `doStore`, and `memoryStore` support `{ fenced: true }`. A custom
`Store` over storage with no atomic compare-and-swap, such as `chrome.storage`,
stays unfenced rather than pretending.
A run on a fenced store must be given an `onError`, held by its type and, where
the type was thrown away, by a refusal at start, because a lost fence can
surface with no caller to reject at
([ADR 0031](https://github.com/kamp-us/demlik/blob/main/.decisions/0031-a-fenced-run-must-pass-on-error.md)).
The [durability how-to](../how-to/make-durable.md#4-refuse-a-second-writer-if-two-processes-can-reach-the-storage)
shows the setup; [ADR 0017](https://github.com/kamp-us/demlik/blob/main/.decisions/0017-fencing-is-an-optional-store-widening.md)
records the design.

`rowStore` on `@demlik/tea/persistence` is fenced by construction: the State
lives in the columns of one SQL row, the fence is the row's revision, and a
stateless request runs the machine for one Msg with `boot: "restored"`. For an
existing row, when `init` returns the loaded State itself and storage succeeds,
such a request costs one read, and one write only if a Msg is accepted. A birth
adds an insert, and a refused save can add a read and a final save attempt at
`stop()`. A port bound to the host's transaction makes the save part of it.

## Forgetting a run: `delete()`

`fileStore`, `memoryStore`, `doStore`, and `rowStore` expose `delete()`. Removing the saved
state lets the next runtime boot fresh. A custom `Store` need not expose deletion.

A live unfenced runtime can save again and recreate the state. Deleting a fenced
store also removes its version, so the old writer is refused at its next save
while the state stays gone. After `delete()` a re-created row starts again at
revision 1, so a host that re-creates a deleted id must not let writers from
before the delete continue. Deletion therefore belongs after the current
runtime has stopped.

## What a resumed agent run keeps: the prompt it started with

An agent stores `instructions` in its Model at initialization. Later model
calls read that saved prompt. Redeploying with a different prompt changes new
runs; an existing run continues with its original instructions.

Compaction changes the conversation, not the stored instructions. Using a new
prompt requires a new run. See [ADR 0004](https://github.com/kamp-us/demlik/blob/main/.decisions/0004-agent-context-compaction.md).

## What a finished agent run keeps

At `phase: "done"`, the Model retains the run slice and final `output`.
`conversation` becomes `null`, so the stored Model is not a full transcript archive.

To keep the turns, read `state.conversation` while the run is live, or listen to
`onEvent` ([Show a run's progress](../how-to/show-a-run-in-progress.md#3-keep-the-turns)).
Compaction and completion remove turns from the Model for good. For a retained review history, see
[Why the case source outlives its active context](./retained-case-history.md)
and its file-journal example.

## Further reading

- [Make a machine durable and crash-recoverable](../how-to/make-durable.md): store and resume setup.
- [Build a durable agent](../tutorial/build-a-durable-agent.md): kill and restart a running agent.
- [Deploy an agent to a Durable Object](../how-to/deploy-an-agent-to-a-durable-object.md): platform-hosted recovery.
- [Why failures are values and bugs are throws](./errors-as-data.md): serializable state and outcomes.
