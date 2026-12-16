---
id: 0050
title: An owed Cmd is written once, and a checkpoint is also due by bytes
status: accepted
date: 2026-12-15
tags: [tea, persistence, agent, recovery]
---

# 0050 — An owed Cmd is written once, and a checkpoint is also due by bytes

**What this decides:** A log store writes an owed Cmd without what the run's State already
holds, and the run builds that part again from the State when it hands the Cmd out. A Cmd def
says how with `loggedCmd: { keep, restore }`, beside `settledCmd`. An agent's model call uses it,
so the conversation is on the log once, as its messages, and not again on every call. A log store
also takes a checkpoint when the bytes written since the last one pass `snapshotEveryBytes`, not
only when the applied count passes `snapshotEvery`. A log that holds a Cmd in this shorter form
says so in its frames, so a build from before refuses it. This amends
[0049](./0049-a-log-store-keeps-messages-and-the-state-only-where-they-cannot-rebuild-it.md) and
[0046](./0046-a-log-store-wakes-from-its-latest-checkpoint-and-holds-only-the-tail.md) in part,
and uses [0021](./0021-handler-outcome-becomes-the-msg.md)'s `settledCmd` the same way for the other half of the
settled pair.

## Context

[0049](./0049-a-log-store-keeps-messages-and-the-state-only-where-they-cannot-rebuild-it.md)
made a step write about its message's size, "however large the State grows". That holds for
the State. It did not hold for the work a step owes: the `applied` record carries each owed Cmd
whole, and the Cmd of an agent's model call carries the whole prompt, which is the whole
conversation. A step that asks the model again writes the conversation again, and a run of `n`
turns writes it `n` times. [#1142](https://github.com/kamp-us/demlik/pull/1142) took the copy out
of the State. The Cmd's copy stayed, and so did its cost
([#1149](https://github.com/kamp-us/demlik/issues/1149)).

Measured on `eventSourcedStore` over `memoryJournal`, an agent that reads one document of 1,000
characters per turn, a checkpoint every 100 steps, bytes exact, on 2026-12-15, before this change:

| Turns | Log bytes | Last prompt |
|---|---|---|
| 25 | 418,888 | 28,599 |
| 50 | 1,646,258 | 58,324 |
| 100 | 6,395,165 | 117,774 |

Twice the turns, 3.9 times the bytes. After this change the same runs write 58,486, 122,921 and
312,209 bytes; with checkpoints off, the 50-turn run writes 118,011 and the 100-turn run 237,461,
twice the turns for 2.0 times the bytes. A Durable Object holds 128 MB, and a wake reads the tail
since the last checkpoint: with documents of a few hundred kilobytes the tail passes the memory
of the object long before the applied count passes 100. Two things were missing: a Cmd that
holds no second copy, and a checkpoint that is due when the bytes say so.

## Decision

### An owed Cmd is written once

A `Cmd.define` def may carry `loggedCmd`, a pair:

- `keep(cmd)` returns the Cmd the log writes: the same Cmd with what `restore` can rebuild left
  out. It is applied once more to any Cmd it already produced and changes nothing.
- `restore(kept, state)` returns the Cmd to run, from the kept one and the State the run holds
  when it hands the Cmd out: right after the step that issued it, and on a wake. It returns
  `null` when that State no longer asks for the Cmd.

The pair sits in the def so a def cannot have half of it. The engine owns the use of it, in one
place: the same code runs on the Promise engine and the Effect engine. A step writes
`keep(cmd)` for each Cmd it owes. Right after the step, and on a wake, the engine restores each
owed Cmd against the State it now holds and hands that to the handler and the observers. A store
stays dumb: a host that calls `commitStep` itself writes whole Cmds, and a whole Cmd always reads
back as written, which is also how a log written before this change reads. An answer to a Cmd is
checked against the log's copy with both sides in the kept form, so a Cmd the log holds whole
accepts an answer built from the whole Cmd or from the kept one, and another question's answer
is still refused.

What a `null` means depends on when it comes. On a wake it is a delivery the State no longer
waits on, and the engine confirms it without running it. Right after the step that issued the
Cmd it cannot mean that, because the State was made by that step: it is a pair whose `restore`
is not the inverse of its `keep`, and confirming it would drop the work with nothing said while
the run waited for an answer no one was asked for. The engine then reports it as a failed
delivery, the way a handler's failure is: the dispatch that caused it rejects, nothing is
confirmed, and the delivery stays owed. In development the check comes earlier. Each live step,
and the birth, asserts for every Cmd it issues that `restore(keep(cmd), State)` deep-equals `cmd`
and that `keep` applied to a kept Cmd changes nothing, and refuses the step before anything is
logged, as it refuses an `update` that is not pure.

An agent's brain call is the one def that uses it. It keeps the Cmd as `settledCmd` already
shaped the settle Msg's copy, with `input.payload` null. `restore` rebuilds the payload when
`payload` is null and the State's `awaitedId`, the identity the machine drops stale answers by,
is the id the Cmd carries. A whole Cmd, with a payload, is handed out as written.

**Is the payload derivable from State for every agent Cmd?** For the brain call, yes while the
State awaits it: `fireBrainCall` writes the call's identity into `resilience` and nothing in the
conversation, so the State after the step builds the same prompt the step built, and retries are
issued again from State by the timer, through the same `fireBrainCall`. A wake can find a State
that has moved on: an answer folded but not yet confirmed, the run cancelled, finished or
started again. Then `awaitedId` no longer names the call, the answer would be dropped by the
identity filter, and `restore` answers `null`. Before this change a wake asked the model that
call again and threw its answer away. The compaction call, `compact_run`, is not a `Cmd.define`d
Cmd: it is a plain Cmd whose settle Msgs, `compact_ok` and `compact_err`, carry no Cmd, and
defining it would rename them in every log. It is written whole, once per summarize attempt, and
attempts are capped by `maxConsecutiveFailures`, so it adds one transcript per fold and not one
per turn. Moving it onto a def is a log break for a separate decision.

### A checkpoint is also due by bytes

`checkpointDue` is a table of reasons, `cadence` and `manual`. It gains `bytes`: the projection
counts the bytes of the frames appended since the latest checkpoint's frame, and a step carries a
checkpoint when that count has reached `snapshotEveryBytes`. The count is of the frames already
written: the step's own message is in it, its applied frame, the one carrying the checkpoint, is
not. So the tail a wake reads is at most the limit and the one message that crossed it.
`Number.MAX_SAFE_INTEGER` turns the row off, as it turns off `snapshotEvery`. The count lives in
the projection, which every wake rebuilds from the frames it reads, so a live store and a cold
one agree on it, and a checkpoint frame starts it at zero.

**The default is 3,000,000 bytes**, decimal megabytes as `partBytes` counts them. Memory sets it.
A Durable Object has 128 MB, and the log is in memory more than once. A woken run holds the
window it replayed, and `logState` opens a second recover (`recoverCurrent`) while the live
store still holds the first, so two windows are held together. A window costs a multiple of the
bytes it was read from. The issue's log measured 3.4 to 5 times, and that is a read's window.
Measured on 2026-12-15 (`log-window.acceptance.test.ts`) on messages of many small rows, the shape
that costs most memory per byte, a tail of 2,944,147 bytes held:

| Window | Bytes in memory | Times the tail |
|---|---|---|
| a woken run's | 26,952,544 | 9.2 |
| a read's, the second recover | 13,075,984 | 4.4 |
| both | 40,028,528 | 13.6 |

A woken run holds about twice what a read does, so two windows are 13.6 times the tail, not
2 x 5 = 10. For a limit `L` that is `13.6 x L`. At 3 MB it is 41 MB, under the 48 MB the two
windows may have, a little over a third of the object, which leaves the rest for the State and its
copies, the code and the run's own work. At 4 MB it is 54 MB and at 8 MB 109 MB,
which with a State copy is the whole object. On the issue's 5 times per window, 2 x 5 x L stays
under 48 MB for any L up to 4.8 MB, so 3 MB holds under both figures. The test writes a log up to
the limit without a checkpoint, wakes a run, opens a read and asserts the woken window under 10
times the tail, the read under 5 times, both under 48 MB, and that the next step carries the
checkpoint.

**Existing hosts get this row without asking.** A host that never set `snapshotEveryBytes` now
takes a checkpoint whenever 3 MB of frames have been written since the last, where before only
the count of 100 decided. A host whose messages are small sees no change, as the count comes
first. A host with messages of a few hundred kilobytes now checkpoints about every ten of them
and writes its State each time, so a State of many megabytes costs one State per 3 MB of tail.
`snapshotEveryBytes: Number.MAX_SAFE_INTEGER` restores the old behavior.

### A log that holds a kept Cmd says so in its frames

A frame carries a `protocol` number, and a reader refuses a number it does not list. 3 was added
this way, for a message that answers an owed delivery. A build from before this change reads a
kept brain call wrongly: it cannot rebuild the prompt, and it would start the run and ask the
model with `payload: null`. So the step that writes a kept Cmd says so. The engine passes
`kept: true` to `commitStep` when a def's `keep` changed a Cmd, and the store writes that frame
with protocol 4, and every birth and applied frame after it in the log. A checkpoint rides on an
applied frame and holds the Cmds still owed in their stored form, and a wake from it never reads
the frame that wrote them, so the frames after the first kept one are all 4, whether their own
step kept anything or not. A message holds no Cmd and a receipt neither: they stay 2 and 3. A log
whose defs keep nothing stays at 2 and reads on an older build as it did.

The store learns that a log is marked from the frames it reads, the newest checkpoint and those
after it, so a store that wakes cold goes on writing 4.

What an older build does with such a Run, checked on `e2ac051e`, the build before this change:
opening the store fails with `StoreRefusedError: store refused — durable log could not be read.
The saved state was not restored and nothing was written.` The Run does not start, no handler is
called and nothing is written. A deployment rolled back after an agent wrote a kept Cmd fails at
its next wake, loudly, instead of asking the model with `null`, and rolling forward again reads the
log as before. The same build on the same log without the protocol bump starts and hands the
handler `{"id":"a","prompt":null,"_tag":"ask"}`.

## Consequences

- A log written by 0.42 reads and runs unchanged: its Cmds carry their prompts and are handed
  out as written. A log written after this change refuses to open on 0.42 once a def has kept a
  Cmd in it, by protocol 4. Going back is not supported, as in 0049, and now it fails by refusing,
  not by asking the model with `null`.
- A host's `command` schema must accept the kept form. The settle Msg already carries
  `payload: null`, so a schema that accepts that Msg's Cmd accepts this one.
- `readLog()` and `logLedger()` return Cmds as the log holds them, kept. `logUpdates(machine,
  log)` restores each step's Cmds against the State after the step, so a trace still reads the
  prompt a call was given. A host that reads the surviving ledger to send a brain call somewhere
  else gets no prompt and must rebuild it from the State.
- A step that owes an agent's brain call no longer pays for the conversation in its record. For
  100 turns the log is 312,209 bytes (was 6,395,165); the checkpoints are what is left, and they grow
  with the State and are bounded by cadence and by bytes.
- Every host now has a bytes checkpoint at 3,000,000 unless it turns it off. `LogStep` has an
  optional `kept: true` on its birth and applied steps for a host that writes through
  `commitStep` and keeps Cmds in a shorter form: without it its log stays protocol 2.
- A stale owed call is confirmed and not re-run: one model call fewer on a wake after a cancel,
  a finish or a restart.
- The settled pair now has two def-level hooks that look alike. `settledCmd` shapes the Cmd a
  settle Msg carries, `loggedCmd` the Cmd the log carries while it is owed. They differ in one
  thing: only the second has a way back.
- `convertDoLog` opens the stores it writes with both rows off for a bare log, as it did with
  `snapshotEvery`: a checkpoint would store reducer output as a schema's input.

## Records

- [#1149](https://github.com/kamp-us/demlik/issues/1149)
- [#1142](https://github.com/kamp-us/demlik/pull/1142)
