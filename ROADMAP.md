# @demlik/tea — Roadmap

> What we build next in this package, and why, in order. GitHub milestones are the
> operational projection of the rows below; the pipeline reads this file to join an
> open milestone to the work it stands for. Revised when a release lane opens or closes.

## How this roadmap works

An **arc** is a themed chapter of work on the library, projected onto one GitHub
milestone. A **campaign** is a bounded cross-cutting push that is not a release lane —
a docs sweep, a gate hardening — also pinned to a milestone. Exactly one arc is active
at a time; priority is relative to it. The join key is the `#<number>` cell, never the
title, so renaming an arc cannot silently repoint it.

## Arcs

| Arc | Milestone | State | What it covers |
|---|---|---|---|
| Kernel hardening | #1 | active | The reducer/runtime kernel and its host adapters — the surfaces `src/` already ships behind the kernel export tier. The v0.6 release lands the two-engine split (epic #273): the neutral core at `@demlik/tea`, the Promise engine at `./promise`, the Effect engine at `./effect`, with DI and the battery layer removed. |
| Code-graph hardening | #8 | queued | Non-urgent gaps in `@demlik/code-graph`, about half of them in its `--boundaries` rules, that the active campaigns do not admit. Takes p2 work, and the kernel stays the active arc. |

## Campaigns

Exactly three cells per row — `build`'s scope fence reads this table and a fourth column makes
the whole thing unreadable, so what a campaign covers goes in prose above it, not in a column.

**Tuval on tea** (#2). Tuval, kamp-us/phoenix's process desk, is built on tea and runs its own
Effect host beside it (`packages/tuval/src/host/actor.ts` plus `demlik-bridges.ts`). This campaign
ships, in one release, everything Tuval needs to delete that host and run fully on
`@demlik/tea/effect`, then drop its own copies of persistence, process, test and React glue. It
ends with a phoenix PR that moves Tuval onto the release, which phoenix plans and builds. The
Effect engine leaves the experimental tier only once it powers Tuval fully. Declared and started 2026-09-24,
ruled in grilling session #325, shipped as `@demlik/tea` 0.18.0. Done 2026-09-25: Tuval runs on
`@demlik/tea/effect` and its own host is deleted (kamp-us/phoenix#9785, PR kamp-us/phoenix#9798).

**Binclusive agent migration** (#3). Binclusive's audit brain (`services/audit-agents` in
Binclusive/monorepo) is moving from LangGraph onto `@demlik/tea/agent`, and the move hit four gaps
in the agent layer. This campaign closes them, each as one feature sized to what that consumer
actually does: multimodal message parts so a vision agent can show the model a screenshot (#330),
agent tracing into Langfuse over OpenTelemetry via a `@demlik/tea/otel` subpath (#331), per-turn
token usage for context-size compaction and budgets (#332), and a durable sub-agent-as-tool (#333).
`./agent` is experimental, so none of it carries semver ceremony. It ends when the four ship; the
Binclusive-side cutover is planned and built in that repo. Declared and started 2026-09-24.

**Code coordinates** (#4). code-graph proposes and proves a codebase's structure, Jev judges what
each file means, and CI ratchets hold the result. This campaign brings the toolset into the
workspace: `@demlik/code-graph` syncs with the passes built after its snapshot (#344), then
`@demlik/structure-sweep` and `@demlik/backlog-sweep` land as packages over `@demlik/tea/jev` (#345).
Declared and started 2026-09-24. Done 2026-12-09: code-graph synced (#344), and both sweep packages
were deleted from the repo; their published versions are deprecated on npm. The mover's open
issues closed with the package, and code-graph's B19 gap (#753) moved to Code-graph hardening (#8).

**tea docs sweep** (#5). `@demlik/tea` has more consumers than its docs were written for. A sweep
read every page as four readers — a newcomer from npm, an app developer on the Promise engine, an
Effect-fluent agent builder, and someone looking up an API fact — and checked each page against the
Diátaxis modes. This campaign fixes what it found: the README's dead links (#537), then the pages
that contradict the source, the tasks no page covers, and a generated reference that cannot answer
"what does this take" (#538). It ends when #538's children ship. Declared and started 2026-10-03.

**Child machine helpers** (#6). A host that runs child machines under a parent copies about 90
lines of Effect code from the many-machines how-to and has to avoid the three race bugs that page
lists; Tuval wrote it by hand and hit all three. This campaign ships plain-function helpers on
`@demlik/tea/effect` that do the dangerous steps, so no host has to read that list to get it right
(#556, ruled in grilling session #554). The host keeps its own table, ids and Msg names: no
supervisor and no registry, so #312 stands. It ends when #556 ships. Declared and started
2026-10-04.

**Code facts for agents** (#7). Before an agent changes code it asks plain questions: where is
this name declared, what is its signature as written, who uses it, and which export subpath
publishes it. tea-fabrika's facts step (usirin/tea-fabrika) asks them of `@demlik/code-graph` for
every name a ticket mentions, and today falls back to `git grep` and throwaway probe files because
the graph only holds functions. This campaign closes those gaps: declaration nodes for types,
classes and constants with their uses (#599), each declaration's header as written, overloads
included (#600), and asking a module what it exports without a probe file (#601). Each ships on
its own. It ends when all three ship and the facts step drops its workarounds. Declared and
started 2026-10-10.

| Campaign | Milestone | State |
|---|---|---|
| Tuval on tea | #2 | done |
| Binclusive agent migration | #3 | active |
| Code coordinates | #4 | done |
| tea docs sweep | #5 | active |
| Child machine helpers | #6 | active |
| Code facts for agents | #7 | active |

## Dependencies

No cross-row dependencies are declared yet. One row per real dependency when there is one.
