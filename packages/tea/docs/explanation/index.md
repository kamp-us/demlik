# Explanation

Understanding-oriented discussion of `@demlik/tea` — why it is shaped the way it
is, and what each shape promises you. These pages stand on their own; read one
straight through without following a link. The words they use are each defined
in the [glossary](../glossary.md).

- [Cmd or Sub: do this once, or tell me whenever](./cmd-or-sub.md) — why a [Cmd](../glossary.md#cmd)
  that waits stops the machine [folding](../glossary.md#fold), why a watcher belongs in a
  [Sub](../glossary.md#sub) instead,
  and the one question that tells the two apart.
- [Which update form, and what a missing cell means](./pick-an-update-form.md) —
  reducer table or state × message table, why a missing transitions [cell](../glossary.md#cell) is a
  declared refusal rather than an omission, and how to ask a state what it
  accepts before you dispatch.
- [What durability actually promises](./durability-model.md) — snapshot restore,
  event-log replay, pending-work resume, and why an effect can run twice.
- [Why the case source outlives its active context](./retained-case-history.md) —
  committed retained history, reconstruction, and bounded reconnectable views.
- [What each run guard bounds](./what-bounds-a-run.md) — why `deadlineMs` is a
  no-progress watchdog and `maxElapsedMs` is the wall-clock cap, why a guard
  that fires does not cancel work in flight, and what an [agent](../glossary.md#agent)'s token total
  counts.
- [Why failures are values and bugs are throws](./errors-as-data.md) — the one
  question that decides an error's shape, and why a recoverable failure cannot be
  an `Error` object in a [Model](../glossary.md#model) that has to survive persistence.
- [What each import is allowed to do to you](./export-tiers.md) — the `stable` /
  [`battery`](../glossary.md#battery) / `experimental` tiers, what each promises across a version bump, and
  why the surface is not flat.
- [Coexisting with Cloudflare's `agents` SDK](./agents-sdk-coexistence.md) — who
  owns the alarm, the state cell and the loop when you are already inside an
  `agents` subclass, and which `@demlik/tea/do` exports you can adopt one at a
  time rather than all at once.

## Further reading — the decision records

The pages above are written for someone using the package. The records below are
written for someone maintaining it: they carry the alternatives considered and
the history, and they live in the repository rather than in the published docs.
They are one global ADR sequence, indexed in [`.decisions/`](https://github.com/kamp-us/demlik/blob/main/.decisions/index.md).

- [ADR 0001 — Resilience is built in-house, not installed](https://github.com/kamp-us/demlik/blob/main/.decisions/0001-no-offtheshelf-resilience.md) — why resilience is hand-built, not an off-the-shelf library.
- [ADR 0002 — A Durable-Object host layer, not a DO framework](https://github.com/kamp-us/demlik/blob/main/.decisions/0002-do-host-layer.md) — the `@demlik/tea/do` host is composable functions, not a base class.
- [ADR 0003 — The DO host targets event-sourced virtual actors](https://github.com/kamp-us/demlik/blob/main/.decisions/0003-do-targets-event-sourced-virtual-actors.md) — the target the DO host layer is converging toward.
- [ADR 0004 — An opt-in context-compaction seam on `createAgent`](https://github.com/kamp-us/demlik/blob/main/.decisions/0004-agent-context-compaction.md) — how an agent trims its own conversation without leaving the reducer.
- [ADR 0005 — Web timeline player: hosting + render primitive](https://github.com/kamp-us/demlik/blob/main/.decisions/0005-web-timeline-player-hosting-and-render-primitive.md) — where the devtools timeline is hosted and how it renders.
- [ADR 0006 — Client-prediction fold seam + runtime-free import boundary](https://github.com/kamp-us/demlik/blob/main/.decisions/0006-client-prediction-fold-seam-and-pure-boundary.md) — reusing the authoritative reducer on the client, and keeping the runtime out of that bundle.
- [ADR 0007 — Docs are a source-generated, drift-gated Diátaxis factory](https://github.com/kamp-us/demlik/blob/main/.decisions/0007-source-generated-diataxis-docs-factory.md) — why these docs are structured this way.
- [ADR 0008 — The reference drift gate fails with the patch, single-sourced](https://github.com/kamp-us/demlik/blob/main/.decisions/0008-reference-drift-gate-fails-with-the-patch.md) — how a stale reference tells you exactly what to regenerate.
- [ADR 0010 — Export-map tiers: kernel/battery/experimental](https://github.com/kamp-us/demlik/blob/main/.decisions/0010-export-map-tiers.md) — the record behind [What each import is allowed to do to you](./export-tiers.md).
- [ADR 0011 — Errors are data; a throw is reserved for a contract breach](https://github.com/kamp-us/demlik/blob/main/.decisions/0011-errors-as-data.md) — the record behind [Why failures are values and bugs are throws](./errors-as-data.md).
- [ADR 0015 — A convenience layer hides the wiring, never the state](https://github.com/kamp-us/demlik/blob/main/.decisions/0015-hide-the-wiring-never-the-state.md) — what a higher-level API may absorb, and what it may never hide.
- [ADR 0016 — Removal lands in a minor at 0.x](https://github.com/kamp-us/demlik/blob/main/.decisions/0016-removal-lands-in-a-minor-at-0x.md) — why there is no deprecation holding pattern while the package is pre-1.0.
- [ADR 0017 — Fencing is an optional `Store` widening](https://github.com/kamp-us/demlik/blob/main/.decisions/0017-fencing-is-an-optional-store-widening.md) — why refusing a second live writer added an interface instead of changing `Store<S>`.
- [ADR 0018 — `runInterpret` stays serial](https://github.com/kamp-us/demlik/blob/main/.decisions/0018-tool-overlap-inside-the-cmd-handler.md) — the ordering guarantee behind [Cmd or Sub](./cmd-or-sub.md), and why concurrent interpret was rejected.
- [TEA discipline & patterns](https://github.com/kamp-us/demlik/blob/main/.patterns/tea/tea-discipline.md) — the rules every machine here is held to, and the canon the library implements.
