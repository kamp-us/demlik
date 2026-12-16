---
id: 0049
title: A log store keeps messages, and the State only at birth and at checkpoints
status: amended-in-part by [0050](0050-an-owed-cmd-is-written-once-and-a-checkpoint-is-due-by-bytes.md)
date: 2026-12-08
tags: [tea, persistence, recovery]
---

# 0049 — A log store keeps messages, and the State only at birth and at checkpoints

**What this decides:** A log store writes each applied message and the work it owes, not the State
after it. The State is written at birth and at each checkpoint. A wake reads the latest State the
log holds and runs the messages after it through `update`. The `restart` supervision, the one
thing whose State messages could not rebuild, is removed. This amends
[0038](./0038-engine-owned-durable-log.md),
[0046](./0046-a-log-store-wakes-from-its-latest-checkpoint-and-holds-only-the-tail.md) and
[0033](./0033-a-reducer-throw-stops-the-run-like-a-sub-failure.md), and returns the log to the
shape [0003](./0003-do-targets-event-sourced-virtual-actors.md) set: "append-only Msg log +
snapshot, rebuild by fold".

## Context

[#963](https://github.com/kamp-us/demlik/issues/963) asked for write-ahead order: save a message
before it is folded, and the work it owes before a handler starts, so a crash between the two
loses neither. 0038 did that, and added one more rule: "Never run a committed reducer again." To
keep it, every applied record carries the whole State after its message. 0038 gives two reasons:

1. Restored `init` may start work again ([0028](./0028-restored-init-may-resume.md)), so a wake
   that ran `init` would hand out owed work twice. That rule is about `init`. A log that starts
   from its stored birth State never calls `init`, whatever it stores per step.
2. A reducer that a `restart` supervision replaced with a host-supplied State cannot be rebuilt
   by replaying the message that threw. That is true of that one step. No program uses `restart`:
   tea declares the type and nothing sets it, and the one consumer that runs tea's Durable Object
   stores in production does not either.

Neither reason needs the State on every step. Measured on `eventSourcedStore` over `doJournal`, in
Node over SQLite (bytes exact, times rough), on 2026-12-08:

| Run | Stored | Messages alone | Highest memory during the run |
|---|---|---|---|
| An audit: 300 steps, each adds a 20 KB page, State ends at 6 MB, checkpoint every 100 | 923 MB, 3.1 MB per step | 6 MB | 381 MB |
| A 2 MB State that changes a few bytes per step, 300 steps | 608 MB, 2.0 MB per step | 0.01 MB | 160 MB |

The stored size grows with the square of a growing State's size, because every step writes the
State again and 0046 deletes no history. A step costs more the further a run gets: the last 25
steps of the audit took 1.2 s, the first 25 took 31 ms. The live store holds every applied record
since its last checkpoint, each with its own decoded State, so the audit's peak memory is three
times the 128 MB a Durable Object gets. That consumer saw exactly this: runs slowed as they went and
some broke.

Elm keeps the messages as the history and computes the State from them. So does every
event-sourced system 0003 names as prior art.

## Decision

**The log is the messages. A State is stored only at birth and at checkpoints.**

1. An applied record keeps its source message's id, the deliveries it owes and its timers. It
   does not keep the State.
2. A State is stored in exactly two places: the birth record and a checkpoint. These are the log's
   State points.
3. A wake reads the latest State point and runs every message applied after it through `update`,
   in log order, with no Cmd handler and no Sub. The Cmds that replay computes are dropped: the
   work still owed is the log's owed deliveries, as 0038 says.
4. A live run continues from the State the store decoded at each State point, so live and wake
   start from the same value. Between State points both run the same `update` over the same
   decoded messages.
5. The checkpoint cadence stays `snapshotEvery` applied messages. The tail a live store holds is
   messages and receipts, not States.
6. The `restart` supervision is removed. It replaced the State with one a host supplied after
   `update` threw, which no message can rebuild, and in Elm `update` does not throw and nothing
   outside it sets the State. A reducer throw stops the run or escalates, as 0033 says.
7. A log store does not hold the current State, so its `load()` refuses. The runtime that folds
   the log holds it.

**Binding constraints.**

- Write-ahead order is unchanged: a message is appended before `update` runs, its owed deliveries
  are committed before a handler starts, and a wake never calls `init`.
- `update` must be pure. A wake that replays an impure `update` (one that reads the clock or a
  random number) gets a different State than the live run had. Elm guarantees purity by language;
  TypeScript does not, so in development a live step runs `update` twice on the same input and
  reports a difference.
- A log written before this decision still reads, with no special case: the reader ignores the
  State an old applied record carries, because every old checkpoint already stores the State, and
  the old log wakes from its latest checkpoint like a new one.
- A shape change is read through the schemas as before
  ([`migrate-a-saved-state.md` §5](../packages/tea/docs/how-to/migrate-a-saved-state.md)): messages
  through the message schema, State points through the State schema.

## Consequences

- **A wake runs the replayed steps with the code deployed now.** After a deploy that changed what
  `update` does, the steps since the last State point follow the new rules. That is at most
  `snapshotEvery` steps, and a fix to `update` reaches a running run, which a stored State never
  let it.
- **Deleting a message's case while a run still has that message after its last State point
  refuses the wake** with the error a message with no case gives. Keep a case until no running
  run has it in its tail. The refusal is loud, never a wrong State.
- **`logUpdates` needs the machine** to compute the State after each step. Its signature changes.
- **A State the schema rejects at a checkpoint stops the run.** The step's message is already in
  the log, so the State cannot be written, and every dispatch and every wake retries the step and
  refuses with `Durable log payload rejected by schema`. Widen or upcast the `state` schema until
  it accepts that State (or fix the `update` that made it) and deploy: the next wake applies the
  waiting message and writes the checkpoint, and nothing stored is rewritten. A checkpoint already
  written whose State no longer parses does not stop a run: a wake skips it, starts from the State
  point before it and replays more messages.
- **A log written in this format does not read on a build from before it**: an applied record
  without a State is refused there. Downgrading after a write is not supported.
- **A program that used `restart`** moves to `escalate` and decides in its host what to do next.
- **`convertDoLog` waits for this format** so a Durable Object's old run moves once.
- These are acceptance criteria, tested with the audit and steady runs above:
  - an applied step that writes no State point stores its message and its owed work, and no
    more, whatever the State's size;
  - a run stores about its messages plus its checkpoints;
  - the audit's highest memory stays under 128 MB at the default cadence;
  - a wake still reads only the latest State point and the messages after it.
