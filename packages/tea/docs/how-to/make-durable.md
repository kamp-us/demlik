# Make a machine durable and crash-recoverable

Choose the storage seam your database already supports:

- **It can append a batch atomically and read records in order:** write a
  [`Journal`](../reference/persistence.md#Journal) and pass it to
  [`eventSourcedStore`](../reference/persistence.md#eventSourcedStore). This gives
  `run` a crash-safe log; owed work survives and is re-delivered on recovery.
  A plain journal requires one active writer per stream. For competing writers,
  supply a `FencedJournal` and `{ fenced: true }` to `eventSourcedStore`.
  On a Durable Object you write none: `doJournal(ctx.storage)` from
  `@demlik/tea/do` keeps the log in the object's own SQLite storage.
  An object that ran on the removed `doEventSourcedStore` has its run moved once
  with `convertDoLog`: see [step 7](#7-move-a-durable-object-off-the-old-log).
  Steps [5](#5-end-each-call-and-return-the-next-alarm) and
  [6](#6-hand-long-work-to-an-external-owner) show the logged path across calls.
- **It only keeps the latest State:** give `run` a persistent `Store`. This
  saves the Model before running commands and loads it on the next boot, with
  no event log. Keep pending work in the Model so a resume handler can
  reconstruct it. Steps 1–4 below demonstrate this snapshot path.

The machine saved here is the download from
[Build and replay your first machine](../tutorial/build-your-first-machine.md).
The blocks on this page are one file, in order, and this is its top:

```ts
import { defineMachine } from "@demlik/tea";

export type State =
  | { readonly _tag: "idle" }
  | {
      readonly _tag: "downloading";
      readonly received: number;
      readonly total: number;
    }
  | { readonly _tag: "done"; readonly total: number };

export type Msg =
  | { readonly _tag: "start"; readonly total: number }
  | { readonly _tag: "chunk"; readonly size: number };

/** A download that counts the bytes it has received until it has them all. */
export const downloader = defineMachine({
  types: { model: {} as State, msg: {} as Msg },
  init: (loaded) => [loaded ?? { _tag: "idle" }, []],
  update: {
    idle: {
      start: (_s, m) => [
        { _tag: "downloading", received: 0, total: m.total },
        [],
      ],
    },
    downloading: {
      chunk: (s, m) => {
        const received = s.received + m.size;
        return received >= s.total
          ? [{ _tag: "done", total: s.total }, []]
          : [{ ...s, received }, []];
      },
    },
    done: {},
  },
});
```

## 1. Implement the `Store` seam

A `Store<S>` loads an `unknown` value, saves the Model, and uses `migrate`
to validate loaded data. Return `null` for no saved state and `refuse(reason)`
for unreadable data. Step 4 reuses this `parse` function with a file store:

```ts
import { type Migrated, refuse, type Store } from "@demlik/tea";

/** Recognize a saved State, boot fresh on nothing, refuse anything else. */
function parse(raw: unknown): Migrated<State> {
  if (raw === null) return null;
  return typeof raw === "object" && "_tag" in raw
    ? (raw as State)
    : refuse("not a saved State");
}

function memStore(box: { snapshot: string | null }): Store<State> {
  return {
    load: () => Promise.resolve(box.snapshot),
    save: (state) => {
      box.snapshot = JSON.stringify(state);
      return Promise.resolve();
    },
    migrate: (raw) => parse(typeof raw === "string" ? JSON.parse(raw) : raw),
  };
}
```

A refusal, or a `load` or `migrate` that throws, stops the run: `ready` rejects
with a `StoreRefusedError` and nothing is written, so the saved bytes are never
overwritten by a fresh boot. To show a "couldn't restore" view instead, see
[Show a "couldn't restore" view](./restore-or-refuse.md).

The in-memory box demonstrates serialization within one process. Use
`fileStore` in step 4 or Cloudflare's `doStore` for storage that survives a
process restart; see [a logged run](../explanation/durability-model.md#a-logged-run)
for how a store with a log recovers instead.

## 2. Boot with the Store, and let it persist

```ts
import { run } from "@demlik/tea/promise";

const box = { snapshot: null as string | null };

const a = await run(downloader, { store: memStore(box) }).ready;
await a.dispatch({ _tag: "start", total: 3 });
await a.dispatch({ _tag: "chunk", size: 1 }); // _tag is now "downloading"
await a.stop(); // box.snapshot now holds the persisted Model
```

Each dispatch has saved its state through the Store. With persistent backing,
those successful writes survive the host stopping.

## 3. Resume from a fresh runtime

A brand-new `run` pointed at the same storage boots straight back to where the
old one stopped. `init(loaded)` receives the migrated Model and returns it
unchanged:

```ts
const b = await run(downloader, { store: memStore(box) }).ready;

const resumed = b.getState(); // _tag "downloading", received 1: where A stopped
```

Runtime B loads the saved count; it does not replay the earlier chunk messages.

### Resume pending commands

This downloader counts incoming messages, so it waits for the next chunk after
restore. For a machine waiting on an API call, keep the request id and arguments
in its Model and return the needed Cmds from `init(loaded, ctx)`. Return a State
that marks that work in flight too, so a fast Sub's Msg cannot request it again.
The engine saves that State, opens its Subs, then runs the init Cmds; no host
latch or resume dispatch is needed.

Use [`bootResume`](../reference/do.md#bootResume) only when the host deliberately
needs to supply a Msg after `ready`. Subscriptions are already open then, so it
cannot put resume ahead of their Msgs. `agent.run` still handles its agent boot
message automatically. Do not also dispatch that message for work init resumes.
Handlers must tolerate a repeated attempt if their previous result was not
saved; see [the repeated-effect window](../explanation/durability-model.md#effects-are-at-least-once).

### Wake without running init's Cmds

A host that sleeps and wakes on its next Msg boots on every wake, so `init`'s
Cmds run on every wake. When the host already knows this start is a wake, pass
`boot: "restored"` beside the store. A loaded State still folds through `init`,
but `init`'s Cmds are not run, and nothing is written until a transition
commits, as long as `init` returns the loaded State itself. If `init` returns a
different State, that State is saved at boot and still runs no Cmds. `stop()`
skips its save only while the State is the one the store is known to hold, and a
refused save makes that unknown, because the store may have written before it
failed. With nothing saved, `init(null)` runs
and its Cmds run, because that start is a birth.

A machine whose `init` marks work in flight and relies on its Cmds to finish it
must not use the option: the host that passes it says those Cmds already ran. A
store with a durable log needs no option, because a wake on a log never calls
`init`. The rule is recorded in
[ADR 0039](https://github.com/kamp-us/demlik/blob/main/.decisions/0039-a-request-is-run-with-an-opt-in-restored-boot.md).

## 4. Refuse a second writer, if two processes can reach the storage

A plain `Store` does not refuse anything. Two runtimes pointed at one file both
drive the run to done and every effect fires twice — a retried job, a second
pod, the CLI started twice. When that is reachable, ask the store to fence:

```ts
import type { OnError } from "@demlik/tea";
import { fileStore } from "@demlik/tea/node";

// A fenced run must be given a sink, or it does not compile.
const onError: OnError = (error, { phase }) => {
  console.error(`download run, ${phase}:`, error);
};

const file = process.env.DOWNLOAD_FILE ?? "download.json";
const first = await run(downloader, {
  store: fileStore(file, parse, { fenced: true }),
  onError,
}).ready;
```

The store now carries a version. `run` reads it at boot and compare-and-swaps on
every save. **The newer starter takes the fence, and the older live writer is
the one refused** — at its next save, not at the newer one's boot:

```ts
// Process B starts while A is still running. B reads the CURRENT version at
// boot, so B's own boot save swaps cleanly and B runs.
const second = await run(downloader, {
  store: fileStore(file, parse, { fenced: true }),
  onError,
}).ready; // resolves — B now holds the fence
```

Process A is still holding the version it read before B moved it on, so A's
next save is the one that throws `StoreConflictError`. The guard therefore
belongs around every dispatch, not only around boot: a conflict can surface at
any save, and by then this process has already fired the effects it got to.
Catch it and stop dispatching — another worker owns this run now.

```ts
import { StoreConflictError } from "@demlik/tea";

let takenOver = false;
try {
  await first.dispatch({ _tag: "start", total: 3 }); // A's next save
} catch (err) {
  if (!(err instanceof StoreConflictError)) throw err;
  takenOver = true; // another process owns this run now: stop dispatching
}
```

A conflict at boot is possible too, but only in the narrow race where both
processes read the same version before either wrote. Fencing gives you
**at most one live writer from here on**, not a guarantee that the loser never
started.

Not every conflict has a dispatch to reject. The final save in `stop()` reports
under `"stop-save"`, and a save driven by a Sub or a Cmd's Msg reports under
`"follow-up"`. Both go to `onError`, which is why a fenced store needs one: with
no sink, the default rethrows and ends the process along with every other run in
it. In your sink, treat a `StoreConflictError` as "this run moved": log it and
stop that run, and leave the others alone. A run on a fenced store with no
`onError` does not compile, and if the store's type was widened to plain
`Store<S>`, or the caller is JavaScript, the run is refused at start instead:
the Promise engine's `run` throws, the Effect engine's dies, and nothing is
loaded or saved.
[ADR 0031](https://github.com/kamp-us/demlik/blob/main/.decisions/0031-a-fenced-run-must-pass-on-error.md) records
this.

A fenced `fileStore` takes a lock file beside the state for each save, and a
writer that dies holding it leaves it behind. The next write steals it when the
holder is proven gone. A lock from another host is never stolen, because that
host may still be writing to a shared volume, so restoring a folder onto a new
machine can end the first write in a `FileLockTimeoutError` naming the file. Once
you know the old machine is gone, delete that file and run again.

`doStore` and `memoryStore` take the same `{ fenced: true }`. A `Store` you write
over storage that cannot compare-and-swap atomically, such as `chrome.storage`,
stays unfenced rather than pretending. Leave fencing off and single-writer is a
precondition you keep yourself; see
[What durability actually promises](../explanation/durability-model.md).

## 5. End each call and return the next alarm

Use the [executable per-call recipe](https://github.com/kamp-us/demlik/blob/main/packages/tea/src/docs/how-to/make-durable.test.ts)
(the `per-call` region) when the host destroys its activation between calls:

1. Keep absolute deadlines in State. Give the feature one `deadlinesFor` selector,
   and use it in both `deadline.subs(deadlinesFor)` and the host.
2. Open a fresh journal handle over the same retained storage for every call.
   Boot on `eventSourcedStore`. The recipe's `deadline.subscribeWith(() => () => {})`
   backing starts no in-isolate timer because the host owns the external alarm.
3. Select deadlines due at the host's current epoch time, and send their existing
   `deadline.exceeded(id, atMs)` messages with stable caller ids. Send the call's
   inputs and await each dispatch at its default quiescent settlement.
4. Await `stop()`, read the earliest absolute `atMs` from
   `deadlinesFor(rt.getState())`, and close the journal handle. Set the platform's
   external alarm to that returned instant, or clear it for `null`. The activation
   can now end. On a wake, repeat with a fresh handle and the current time.

The recipe runs against a real file journal: one call schedules a reminder,
a second preserves the same absolute deadline, and later calls fire it once.
The host sets its platform alarm outside tea; the next deadline comes from
State, not the log's `timers` field.

A Promise handler that has not finished can keep running after `stop()` returns;
tea drops its late result ([ADR 0025](https://github.com/kamp-us/demlik/blob/main/.decisions/0025-stop-gives-up-on-handlers.md)).

A log store keeps each message and the work it owes, not the State after it
([ADR 0049](https://github.com/kamp-us/demlik/blob/main/.decisions/0049-a-log-store-keeps-messages-and-the-state-only-where-they-cannot-rebuild-it.md)),
so a step writes about its message's size however large the State grows. The State is
stored at birth and at checkpoints. The transition that crosses `snapshotEvery` applied
messages (default 100), or that follows frames of `snapshotEveryBytes` bytes (default
3,000,000) since the last checkpoint, whichever comes first, carries a checkpoint in its
own frame, in the same append: its State, the work still owed and the admissions not yet
applied. The bytes row is for a run of few messages that are large: a wake reads the
checkpoint and every frame after it, so the bytes bound what a wake holds in memory, and
the count does not. Set `snapshotEveryBytes` to `Number.MAX_SAFE_INTEGER` to turn it off.
Every frame says where
the newest checkpoint is, so a wake reads the newest record, then the checkpoint and the
records after it, and runs the messages applied since the checkpoint through `update`,
with no Cmd and no Sub. While a run goes on, the store holds only those records plus
pending admissions. `readLog()` reads the whole journal on every call, O(history). A
log whose frames name no usable checkpoint is read whole; its next checkpoint bounds
every wake after it.

A step also writes each Cmd it owes, so a Cmd that carries what the State already holds
writes it again on every step
([ADR 0050](https://github.com/kamp-us/demlik/blob/main/.decisions/0050-an-owed-cmd-is-written-once-and-a-checkpoint-is-due-by-bytes.md)).
A `Cmd.define`d def says what the log leaves out with `loggedCmd: { keep, restore }`:
`keep(cmd)` is the Cmd the log writes, and `restore(kept, state)` is the Cmd the handler
runs, built from the State the run holds when it hands the Cmd out, right after the step and
on a wake. `restore` answers `null` when the State no longer asks for the Cmd, and a wake
then confirms the delivery without running it; right after the step that issued the Cmd a
`null` means `restore` is not the inverse of `keep`, and the run reports a failed delivery
(the dispatch rejects, the delivery stays owed) instead of dropping the work. In development
each step checks that `restore(keep(cmd), State)` is `cmd` and refuses it before it is
logged. A Cmd an older log wrote whole is handed out
as it was written. `defineAgent` uses it for the model call, whose prompt is the
conversation: the log holds the conversation as its messages, and in each checkpoint, not in
every call. Your `command` schema must accept the kept form, which for the model call has
`payload: null`. `readLog()` and `logLedger()` return Cmds as the log holds them, kept;
`logUpdates(machine, log)` restores each step's Cmds against the State after the step.

Because a wake runs `update` again, `update` must be pure: the same State and Msg give
the same State. In development each live step runs `update` twice and refuses a step
whose two States differ. A wake runs the code deployed now, so keep a Msg's case in
`update` while a running run still has that Msg after its newest checkpoint; a wake
that meets an applied Msg the deployed machine can no longer handle or now ignores is refused. A log store does not hold the
current State: `load()` refuses. To read a stored run's State without waking it, call
`logState(machine, store)`: it reads what a wake reads, the newest checkpoint and the
records after it, so it costs the same on a log of ten steps and of ten thousand, and
answers `null` for a log nothing has written to. Messages admitted and not yet applied are
not in it. `logUpdates(machine, await store.readLog())` folds the whole log into one row
per step, using the decoded State at each checkpoint and the current reducer between
checkpoints. Each row contains its Msg, the State after it, and the Cmds the log recorded for it (what
the run asked for then, not what `update` would ask for now).

`readLog()` holds the whole log, so it does not suit a log that has grown past what the
process can hold. `logSteps(machine, store, { fromSeq, toSeq })` gives the same rows one at a
time from the store's journal. It starts at the newest checkpoint at or before `fromSeq`,
reads a few frames at a time and stops after `toSeq`, so it holds the State it is folding and
a page of frames whatever the log's length. Each row also carries `messageBytes` and `bytes`,
the UTF-8 bytes the journal holds for the step's message and for the step (its message and the
commit that applied it). `logStepCount(store)` says how many steps the log has applied, from
the newest checkpoint on, and `logBirth(store)` gives the State the log was born with, the
provenance its birth recorded and the bytes its frame holds, from the first frame alone. A store
that is not `eventSourcedStore` refuses `logSteps` and `logBirth`. `logOwed(store)` gives what the
log still owes, the same deliveries `logLedger(await store.readLog()).surviving()` gives and a
wake hands back, from the newest checkpoint and the frames after it, so asking whether a run owes
anything costs what a wake costs and not the log's length.

A host whose journal can delete keeps a long-lived log small with `logRetainFrom(store)`. It says
the first frame a restart reads: the lowest frame the two newest checkpoints read from (a checkpoint's
own frame, or the frame of the oldest commit it still answers a repeated step from), and 1 while the
log has no checkpoint. A wake, `logState`, `logOwed` and the repeat check of a message id start
there, and a wake whose newest checkpoint does not decode starts from the one before it, so the host
may delete every frame below it. After that `readLog()`, `logSteps` and `logBirth` have less than the
whole log to read, and a journal that read below the floor would have to refuse.

## 6. Hand long work to an external owner

Use the [executable handler recipe](https://github.com/kamp-us/demlik/blob/main/packages/tea/src/docs/how-to/make-durable.test.ts)
(the `external-work` region) with a `Cmd.define`d job and a log store:

1. Read `deliveryIdOf(ctx)` in the handler. Send that id and the Cmd to the
   external queue, await its bounded durable acknowledgement, and return `owed()`.
2. Await dispatch and `stop()`, then read
   `logLedger(await store.readLog()).surviving()` for the still-owed Cmds and ids.
   `readLog()` reads the whole journal, O(history), so a host that calls it on every
   request pays that on every request; a bounded accessor for owed work is planned.
   Close the journal; this invocation has ended without producing a result Msg.
3. On a later activation, the handler receives each surviving Cmd with the same
   id. The external receiver uses that id to ignore an already accepted handoff.
4. In the call that receives the worker's reply, use that Cmd's `ok(cmd, value, at)`
   or `err(cmd, declaredError, at)` builder. Dispatch the built Msg with
   `{ answerTo: id }`. Do not combine `answerTo` with a caller `id`.
5. Await dispatch and `stop()`, read the surviving ledger, and close the journal.
   The answer's admission also confirms the delivery in one write. A wake after
   admission replays an unfinished answer and never re-hands that Cmd.

The same [executable recipe](https://github.com/kamp-us/demlik/blob/main/packages/tea/src/docs/how-to/make-durable.test.ts)
has an `external-answer` region. It answers on the third closed call and verifies
that the fourth call has the result without another handoff.

`owed()` requires a logged invocation; otherwise the existing interpret error
sink reports the refusal. On Effect, succeed with `owed()` after enqueueing.
For a new answer, `dispatch(msg, { answerTo: id })` clears the owed entry with
its admission atomically. Repeats of an atomic answer, including different payloads,
write nothing.
If an ordinary canonical handler reply was admitted before a crash left its delivery
owed, that first reply stands: the later call writes one confirmation record and
does not fold another reply. Unknown ids and malformed new answers are refused
before writing; corrected new answers may retry on the same activation. An ordinary
caller `id` deduplicates input for a window, not for all of history: the messages
consumed since the log's previous checkpoint, and at least the last `snapshotEvery`.
It does not confirm a delivery. A repeat older than the window is a new message, so
make the reducer settle what an id stands for, as the per-call recipe's deadline does.

Answer-bearing log frames use protocol 3 and require this reader. Ordinary frames
and checkpoints stay on protocol 2. Protocol-2 messages keep their previous meaning:
an extra field named `answerTo` is ignored. Protocol-3 message frames require a
positive safe-integer `answerTo`; older readers refuse these frames.

A log that holds a Cmd in its kept form (a def's `loggedCmd`, which `defineAgent` uses for
the model call) writes its birth and applied frames, and so its checkpoints, with protocol 4
from the first such step. An older reader refuses them: it fails to open the store with
`StoreRefusedError`, so the Run does not start, no handler is called and nothing is written.
A deployment rolled back to that older version fails at its next wake, and reads the log again
once it is rolled forward. A log whose defs keep nothing stays on protocol 2. A host that
writes through `commitStep` with Cmds in a shorter form passes `kept: true` on that step, as
the engine does.

## 7. Move a Durable Object off the old log

`doEventSourcedStore` is removed. An object whose run it kept moves that run into
the log of steps 5–6 with [`convertDoLog`](../reference/do.md#convertDoLog),
called before `run` with the schemas you open the new store with:

```ts
import type { Schema } from "@demlik/tea";
import {
  type ConvertDoLogStorage,
  convertDoLog,
  doJournal,
} from "@demlik/tea/do";
import { eventSourcedStore } from "@demlik/tea/persistence";

// Inside each stored object, once, before `run`.
async function openDownload(
  storage: ConvertDoLogStorage,
  schemas: {
    state: Schema<State>;
    message: Schema<Msg>;
    command: Schema<never>;
  },
) {
  const options = { ...schemas, fenced: true } as const;
  const moved = await convertDoLog(storage, downloader, {
    ...options,
    ctx: undefined,
  });
  if (moved._tag === "refused") {
    throw new Error(`the old log is refused at ${moved.seq}: ${moved.reason}`);
  }
  return eventSourcedStore(doJournal(storage), options);
}
```

`convertDoLog` is temporary: a later release removes it. Export each old run's
history first, then convert every stored run once, in one pass, as
[Convert every stored run once](./convert-stored-runs-once.md) lays out. The
call answers `none` where there is no old log, so it is safe to repeat. Each
step goes through the new store's own calls and passes its schemas, so a schema
that reads an old shape
(see [Read a logged run whose shape changed](./migrate-a-saved-state.md#5-read-a-logged-run-whose-shape-changed))
reads the converted run too. To upgrade each old State and Msg once, as it moves,
and keep no old-shape reader, give `convertDoLog` a `rewrite`
([Upgrade each record while it moves](./convert-stored-runs-once.md#3-upgrade-each-record-while-it-moves)).

The converted run keeps every Msg, a recording's `provenance` and the State the
run stopped at, and no State between, whatever `snapshotEvery` you pass. It
does not keep the State after each earlier step or any step's Cmds, so a run
stays about the size of its Msgs. The Cmds ran under the
old store, so no handler is handed one again; a run that stopped mid-call
resumes from its State. A log of bare Msgs is folded again with `machine`.

A conversion cut off part way leaves the old cells, and the next call carries on
from the last step written. The old cells are deleted once every step is in the
new log. A log holding a marker the old store wrote in place of an oversized
step answers `refused` and is left as it is: that step's Msg is gone.
