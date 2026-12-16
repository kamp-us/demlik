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
only when the applied count passes `snapshotEvery`. This amends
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
owed Cmd against the State it now holds and hands that to the handler and the observers. A `null`
is a delivery the State no longer waits on, and the engine confirms it without running it. A
store stays dumb: a host that calls `commitStep` itself writes whole Cmds, and a whole Cmd always
reads back as written, which is also how a log written before this change reads.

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
checkpoint when that count has reached `snapshotEveryBytes`. The default is 8,000,000, decimal
megabytes as `partBytes` counts them. A wake of the log in the issue held its tail 3.4 to 5 times
over in memory, so 8 MB of tail is 27 to 40 MB of a 128 MB object, and a checkpoint that
writes the State once per 8 MB of tail adds at most a few percent to what a log writes unless the
State is itself many megabytes. `Number.MAX_SAFE_INTEGER` turns the row off, as it turns off
`snapshotEvery`. The count is of the bytes already written, so a step that crosses the limit
carries the checkpoint on the next step: the tail is at most the limit plus one step.

The count lives in the projection, which every wake rebuilds from the frames it reads, so a live
store and a cold one agree on it, and a checkpoint frame starts it at zero.

## Consequences

- A log written by 0.42 reads and runs unchanged: its Cmds carry their prompts and are handed
  out as written. A log written after this change does not run on 0.42: its owed brain Cmds have
  no prompt, and the model would be asked with `null`. Going back is not supported, as in 0049.
- A host's `command` schema must accept the kept form. The settle Msg already carries
  `payload: null`, so a schema that accepts that Msg's Cmd accepts this one.
- `readLog()` and `logLedger()` return Cmds as the log holds them, kept. `logUpdates(machine,
  log)` restores each step's Cmds against the State after the step, so a trace still reads the
  prompt a call was given. A host that reads the surviving ledger to send a brain call somewhere
  else gets no prompt and must rebuild it from the State.
- A step that owes an agent's brain call no longer pays for the conversation in its record. For
  100 turns the log is 312,209 bytes (was 6,395,165); the checkpoints are what is left, and they grow
  with the State and are bounded by cadence and by bytes.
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
