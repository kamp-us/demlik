# Convert every stored run once

A Durable Object that ran on the removed `doEventSourcedStore` still holds its
run in the old cells. [`convertDoLog`](../reference/do.md#convertDoLog) moves it
into the log `eventSourcedStore(doJournal(storage), options)` reads. It is
temporary: a later release removes `convertDoLog` and every reader of the old
format. This page moves every stored run in one pass, so no run is left behind
when it goes.

## 1. Export each old run's history first

A converted run keeps every Msg and the State it stopped at. It does not keep
the State after each earlier step, or any step's Cmds. One State per step grew a
428-step agent run from 3 MB to 125 MB; the converted run is about 4 MB. That
size does not depend on the `snapshotEvery` you pass: the move writes the birth
State and the last State and no State between, and `snapshotEvery` is the
cadence your run keeps once it goes on. A host that runs at a short cadence to
bound its wake, a State every four steps, does not pay that cadence on a
conversion.

If you want the step-by-step history, write it out before you upgrade, with the
tea release you run today. It still exports `doEventLogReader` and `readTrace`,
which read each step's Msg, State and Cmds from the old cells. Keep one file per
run, somewhere that outlives the object. After a successful conversion the old
cells are deleted.

For a log that contains only Msgs, a wake rebuilds State by running them
through the machine. An agent's tool, model or summary answer written by an
earlier version carries no call id, and today's agent does not accept an
answer that names no call. So a run converted while such a call was in flight
refuses to wake, with a `StoreRefusedError` that names the record; nothing is
skipped and nothing is lost. Let in-flight runs finish before you upgrade, or
restore the id in the conversion message schema when the original call can be
identified. A recording with per-step State already has the State the
converter needs.

## 2. Convert every stored run, not each at its first wake

Call `convertDoLog` once inside each object, with the machine, schemas and
`ctx` you open the new store with
([step 7 of "Make a machine durable"](./make-durable.md#7-move-a-durable-object-off-the-old-log)
shows the call). Do it from a script that visits every object, for example
through an admin route, instead of leaving it to the first request that wakes
each one:

- That request would pay for the conversion, about 2 seconds for the 428-step
  run, and a request that fails there leaves the run unconverted.
- A run nobody wakes stays on the old format until the release that removes the
  converter, and then nothing can read it.

Keep your own list of run ids to visit. The call is safe to repeat. It answers
`none` for an object with no old log, and a call cut off part way carries on from
the last step written. If any step cannot be decoded, including a bare Msg
with a legacy `type` discriminant (unless a [rewrite](#3-upgrade-each-record-while-it-moves)
gives it a `_tag`), the converter answers `refused` and
preserves every old cell. The new log may contain a partial conversion, so
wait for a successful conversion before opening it with `run`. If the old
store wrote an oversized marker, export what you can of that run and decide
whether to drop it.

For a bare-message log that starts at a moved snapshot, the snapshot supplies
the new birth State and wake folds the retained tail. A snapshot with an empty
tail still becomes the birth State. If a later snapshot already covers some
retained messages, conversion also puts that State at the old snapshot
boundary. It keeps the earlier messages in history and wake folds only the
messages after the snapshot.

Use an empty destination. A retry can continue a conversion that wrote to the
destination itself. A destination occupied by another run causes a refusal
and leaves the source cells in place.

The old cells are deleted a few at a time, the newest first and the meta cell
last, so the cleanup needs the same small amount of memory for a 3 MB run as
for a 300 MB one, and a call cut off in the middle of it finishes on the next
call.

## 3. Upgrade each record while it moves

The converter stores the old State and Msgs as they are and reads them through
your schemas. If their shape changed since the old store wrote them, a schema
that accepts both shapes keeps an old-shape reader in your code for as long as
the object lives, and it cannot take a large value out of a State or a Msg.
Give `rewrite` instead: each old State and Msg goes through it first, the log
keeps what it returns, and your schemas see only the new shape.

```ts
import type { Machine, Schema } from "@demlik/tea";
import {
  type ConvertDoLogStorage,
  convertDoLog,
  type DoLogRewrite,
} from "@demlik/tea/do";

// Today's shapes. The old run said `total` where this says `count`, and
// `add` with an `amount` where this says `inc` with a `by`.
type State = { readonly _tag: "counting"; readonly count: number };
type Msg = { readonly _tag: "inc"; readonly by: number };

const rewrite: DoLogRewrite = {
  state: (raw) => {
    const { total, ...rest } = raw as { total: number };
    return { ...rest, count: total };
  },
  // A function may be `async`: store a large value elsewhere, and keep its key.
  message: async (raw) => {
    const { amount } = raw as { amount: number };
    return { _tag: "inc", by: amount };
  },
};

async function convertOnce(
  storage: ConvertDoLogStorage,
  machine: Machine<State, Msg, never, never, undefined>,
  schemas: {
    state: Schema<State>;
    message: Schema<Msg>;
    command: Schema<never>;
  },
) {
  return convertDoLog(storage, machine, {
    ...schemas,
    ctx: undefined,
    rewrite,
  });
}
```

What a rewrite does and does not do:

- **It sees what the old store wrote**, parsed JSON, and gives back JSON. Your
  `state` and `message` schemas then read the result, so they decide whether
  it is valid. A result that is not JSON, or that the schema refuses, makes the
  call answer `refused` at that record, with the old cells in place.
- **`state` runs for each State a recording kept**, not only for the ones the
  converted log keeps. The log keeps the birth State, a checkpoint every
  `snapshotEvery` steps and the last State, and drops the rest, so a
  `state` that stores something elsewhere also stores it for States that are
  dropped. Key what you store by its own bytes, so the same value is stored
  once. A bare log's snapshot is rewritten too. The State `machine.init` gives
  for a log that recorded none is today's, and is not rewritten.
- **`message` runs for every Msg**, including one with no `_tag`, which the
  converter refuses without a rewrite. It can give a legacy discriminant its
  `_tag`.
- **One record at a time.** The converter waits for a function before it reads
  the next record, so it holds one State at a time, plus the step it holds back
  until the next is read, whatever the functions do. The new log keeps every
  converted Msg as a row of its own, so a large value inside a Msg stays in the
  log unless `rewrite.message` takes it out.
- **An async function that does I/O lets other requests into the object.** While
  it waits for an upload or a fetch, the Durable Object can serve another
  request. Run the conversion where no other request can overlap it, for example
  inside `blockConcurrencyWhile`, or before the object serves anything, and wait
  for `converted` or `none` before `run`.
- **A function that throws, or rejects, refuses the conversion** at that
  record: `{ _tag: "refused", seq, reason }`, where `reason` carries the error
  message. The old cells are untouched and the new log holds the steps before
  it. Fix the cause, for instance a store that was down, and call again: the
  conversion carries on from the last step written.
- **A cut-off call can run a function twice for one record.** A call that
  carries on reads the old log again from its start. It does not rewrite the
  steps of a recording that an earlier call moved, but it does rewrite the
  birth State again, the steps in flight when the earlier call stopped (up to
  two: one read but not yet written, or with its Msg appended but not
  committed, and the one read after it), and every State and Msg of a log of
  bare Msgs, which is folded again from its start. A function must therefore
  give the same value for the same input, and must be safe to repeat. Pass the
  same functions on every call for one object: a step keeps the value it was
  written with.
- **It is for the move.** The converted log holds the new shape, so once every
  object answers `none` you delete `rewrite` along with the call.

## 4. Verify every run

For each object, check three things before you delete the exported history:

1. `convertDoLog` answered `converted` or `none`, never `refused`, and the
   old cells are gone.
2. The State a woken run starts from is the State the exported history ends
   with. `logState(machine, eventSourcedStore(doJournal(storage), options))`
   reads it without waking the run. For a recording, the converter stores the
   last recorded State as the newest checkpoint. For bare messages, the read
   folds from the moved snapshot when present, or from the machine's initial
   State otherwise.
3. A run that stopped in a tool call or a model call resumes with the same
   outstanding call. Wake it as your host does, and compare the call it issues
   with the one the exported history ends on. The converter writes no Cmd, so
   none is owed and no handler is handed an old one: the resume comes from the
   State.

## 5. Upgrade past the converter

Once every object answers `none`, upgrade to the release that removes
`convertDoLog`. Remove the calls to it first: they stop compiling there.
