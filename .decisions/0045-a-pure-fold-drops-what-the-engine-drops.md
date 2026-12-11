---
id: 0045
title: A pure fold drops the Msg the engine would drop, in the cell selection, as the State it arrived in
status: accepted
date: 2026-11-28
tags: [tea, identity, replay, fold]
---

# 0045 — A pure fold drops the Msg the engine would drop, in the cell selection, as the State it arrived in

**What this decides:** `applyCell` and everything built on it (`tryApplyCell`, `foldUpdates`, `foldMsgs`, `replay`, `replayTrace`, `drive`, `step`, the property-test folds) ask the machine's `identity` the way `run` does. A Msg addressed to a different identity runs no cell and answers `[state, []]`.

## Context

`run` drops a Msg addressed to a different instance before `update` runs: the
`identityFilter` extension in `src/internal/engine/builtins.ts` is the only reader
of `machine.identity`, and it reports an `IdentityDropNotice` and skips the commit.
Every offline fold stepped the cell without it. The `matchesIdentity` TSDoc said so:
"`applyCell`, `tryApplyCell`, `foldMsgs` and `replay` do not, so a host that steps a
machine itself calls this first."

So a machine whose replies carry the request they answer behaved differently offline
than under `run`. The fixture (`src/identity-fold-parity.test.ts`) runs one search
machine over 24 Msgs with six late replies. On the base, 13 of its 19 tests fail: the
late replies overwrite the State and start `log` Cmds in `replay`, `foldMsgs`,
`foldUpdates`, `tryFoldMsgs`, `drive`, `step`, `foldEvents`, a bare `applyCell` and
`tryApplyCell` host, a guided fold, and `replayTrace` of a trace of every Msg sent.
After the change all 19 pass. This breaks the claim [ADR 0006](./0006-client-prediction-fold-seam-and-pure-boundary.md)
makes for the fold: it "agrees with `run`/`replay` by construction".

What a log holds decides whether replaying one changes. A Msg that folds to `null`
is never saved: [ADR 0041](./0041-store-save-receives-the-applied-message.md) says "a
Msg that folds to `null` (no cell, refused by identity) is not saved at all, so a
store never sees an event for a transition that did not happen". The recorder reads
`observe`, which hears only a committed transition, and a `Trace` is "The ordered,
non-null msgs as observed". The durable log of [ADR 0038](./0038-engine-owned-durable-log.md)
does keep a dropped Msg, as the source row plus an `ignored` receipt. Its recovery
restores committed State and consumed sources from the store's projection without
running committed reducers; only pending sources pass through the engine's own
`update`, which applies the identity filter. No offline fold reads those source
rows. So replaying a recorded trace or an event log is unchanged; only a Msg list a
test or host assembles, a `drive` trace, or a trace of every Msg sent can hold a late reply.

Systems with a command side and an event side keep the same line. Akka's command
handler "returns an Effect directive that defines what event or events, if any, to
persist", and "The same event handler is also used when the entity is started up to
recover its state from the stored events" (Akka typed persistence docs). Temporal's
rejected Update leaves the Workflow with "no indication that it was ever requested".
A rejected command is never an event, so replaying events never meets one.

## Decision

**`lookupCell`, the one selection `applyCell` and `tryApplyCell` read, asks `matchesIdentity` after its nullish-state refusal and before the update table. A Msg it refuses selects the cell that returns the State it arrived in and no Cmds.**

The drop is data in the return types that already exist: `applyCell` returns
`[state, []]`, and `tryApplyCell` returns `Ok([state, []])`. Every fold, host and test
helper over those two inherits it, so none of them has a guard to remember. The check
runs before the table, as `identityFilter` does, so a dropped Msg is never a refusal.

`matchesIdentity` stays the one rule and stays exported, as the question: a host that
must know before it steps whether a Msg will count (to log only the Msgs that
transitioned) asks it.

**Binding constraints.**

- A new fold or step over a machine calls `applyCellChecked` (the checked step, which runs the
  dev checks) or `tryApplyCell`. It does not select a cell itself, it does not ask
  `matchesIdentity` beside them, and it does not call `deepFreeze` or `assertPureResult`:
  those run only inside `checkedStep`.
- A drop is `[state, []]`, never `null`, a throw or a refusal. A fold reports nothing:
  it has no `onError` sink. Only the engine reports an `IdentityDropNotice` and skips
  the commit.
- A machine that declares no `identity` costs one `=== undefined` comparison per step.
- `identityFilter` stays in the engine. Its `reduce` then asks the same pure rule
  again. The two answers agree because `ofState` and `ofMsg` are pure.
- No new value export and no new field on `ReplayResult`. `CellTable<S, M>` is a type export that names the parameter these functions already took, with `identity` added.

## Consequences

- The changeset is a minor with a `**Breaking` callout: a test that folded a
  mismatched Msg on purpose now sees it dropped. A host that guarded `applyCell` with
  `matchesIdentity` is unchanged.
- `replayTrace` of a trace whose recorded Msg the current `identity` would drop
  diverges at that step, through the State and Cmds comparison it already makes.
- A machine with `identity` pays the rule twice per Msg under `run`: about 5 ns for a
  number identity and 0.45 microseconds for an object identity, measured in the
  reference spike with 1,000,000 calls.
- A host cannot tell a dropped Msg from a no-op transition by the result alone. It asks
  `matchesIdentity` first when it needs to.
- The one-request step over a stored run, planned after `driveOne` was removed
  (#1037), calls `applyCell` and so inherits the drop.
- `foldEvents` and the guided pbt fold now run the dev checks through the checked
  step: `deepFreeze` of State before the cell, `assertPureResult` after it.
  `tryFoldMsgs` reads the one step instead of its own copy.

## Records

no vocabulary impact

## Amendments

- **2026-12-10 — a wake runs committed reducers again ([0049](./0049-a-log-store-keeps-messages-and-the-state-only-where-they-cannot-rebuild-it.md), [#1092](https://github.com/kamp-us/demlik/pull/1092)).** The Context's "recovery restores committed State and consumed sources from the store's projection without running committed reducers" is history: a log store keeps each applied Msg and the State only at birth and at checkpoints, and a wake runs the Msgs after the newest State point through the engine's own fold, which asks the same identity rule. The decision is unchanged.
