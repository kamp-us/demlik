---
id: 0044
title: "A run has ended when its status says so: one table, read by every surface"
status: accepted
date: 2026-11-28
tags: [tea, agent, status]
---

# 0044 — A run has ended when its status says so: one table, read by every surface

**What this decides:** A run has ended when `status(state)` says `done`, `failed` by either failure channel, or `cancelled`. One internal table in `packages/tea/src/agent/status-table.ts` answers both whether a run has ended and whether it is mid-run. `agent.isSettled`, the lid's drive, `RunDone` and `host.result()` all read it.

## Context

A guard-stopped run sets `state.failure` while leaving `run.phase` at `running`.
`status()` checks that annotation first and reports `failed`, but the default
`createAgentHost` terminal predicate read only `run.phase`, so `host.result()`
returned `undefined` on that wake and after rebuilding from the Store.

The defect was found by reading the code and reproduced with four hosted agents:
one finishes, one reaches `maxTurns`, one reaches `maxElapsedMs` on an injected
clock, and one is stopped through `stopWhen`. The fixture checks `status()`,
`result()`, `RunDone`, the lid's `run`, and a later wake for both failed runs. Its
per-kind rows also cover idle, running and suspended runs. Before the change,
five of sixteen tests fail because a guard-stopped run has no host result; after
the change all sixteen pass. This is a reproduced defect, not a user report.

Four readers held their own ending lists: the reducer's `isSettled`, the lid's
`isEnded`, the event projector's `ended`, and the host's default predicate. The
lid answered correctly only with its separate `isFailed` predicate. Meanwhile,
[ADR 0040](./0040-running-agents-resume-on-wake.md) already requires one exhaustive
table for mid-run status. [ADR 0015](./0015-hide-the-wiring-never-the-state.md)
allows the kernel to absorb the lid's repeated ceremony, and
[ADR 0022](./0022-no-battery-layer-plain-functions.md) keeps reusable logic in
plain functions over state.

This amends ADR 0040 only where its mid-run rule is represented by a separate
table: that rule is now the `midRun` column of the shared status table. Its boot
semantics and binding constraints stand. The earlier record stays unchanged.

## Decision

**Every reader decides whether an agent run has ended through one exhaustive table keyed by `AgentStatus`, after reading `status(state)`.**

`agent/types.ts` continues to own `AgentStatus` and `status()`. The internal
`agent/status-table.ts` has one row per status kind and one column per question:
`midRun` and `ended`. A new question adds a column; a new kind is a compile error
until the table has its row.

`AgentEndedStatus` remains the one list of endings. The mapped type checks every
`AgentStatus` kind and requires `ended: true` exactly for the kinds in
`AgentEndedStatus`, and `false` for every other kind. `endedStatus` narrows the
status with a table-reading type guard, `isSettled` tests whether that ending is
present, and `isMidRun` reads the other column. No reader duplicates the ending
list or decides from the run phase alone.

`requireAwaiting` and `AwaitingOf` move beside `isSettled`, their dependency.
Keeping them in `internal.ts` would introduce an import cycle through
`status-table.ts`, `types.ts` and `internal.ts`'s `NO_USAGE`. The move preserves
the baseline two import cycles without moving `NO_USAGE`.

**Binding constraints.**

- No new status kind, change to `status()`'s ordering, or change to guard semantics.
- The table stays internal and adds no public export or signature.
- A host's custom `terminal` predicate keeps precedence over the default.
- The lid still rejects `failed` with `DriveFailedError` and resolves `done` or `cancelled`.

## Consequences

- A caller polling `host.result()` for a guard-stopped run now receives the failed
  Model rather than `undefined`. A defined result means ended; read `status()` to
  distinguish failure from success. The patch changeset records this behavior.
- `createAgent`, `defineAgent` and the public `agent.isSettled` knob keep their
  behavior. Ended runs are not resumed, and stale settles remain no-ops.
- The reducer's `isSettled` now allocates one small status record per call where
  it previously compared the phase and failure annotation directly. No runtime
  performance saving is claimed.
- The hosted engine handle still has no `done()`: `BootedRunHandle` carries
  neither `result()` nor `done()`, and engine-neutral `RunOptions` has no
  `terminal`. Widening those stable surfaces is out of scope. Until a separate
  decision changes that contract, `host.result()` is the hosted counterpart.

## Records

no vocabulary impact
