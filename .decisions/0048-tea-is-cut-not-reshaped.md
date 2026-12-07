---
id: 0048
title: "tea is cut, not reshaped: published patterns are deleted and no codemod moves consumers"
status: accepted
date: 2026-12-06
tags: [tea, exports, api]
---

# 0048 — tea is cut, not reshaped

**What this decides:** tea gets smaller by deleting what it publishes, one subpath per pull
request. It does not move every concept onto one verb-bearing export, and no codemod rewrites
consumers. This supersedes [0047](./0047-one-concept-one-export.md).

## Context

0047 planned to turn 1,054 exports into 58 concept exports and to ship `@demlik/tea-codemod`
to move consumers. After it, tea 0.40.1 still had about 1,100 exports and 66k lines. An audit on
2026-12-06 found that the stateful patterns tea publishes over its kernel carry bugs a hand-written
program would not have: `saga`, `reconciler`, `monitored-run`, the paginated walk and
`resilientCall` advance on a duplicate or late answer; `batch-window` flushes a newer window on an
old timer; `workflow`'s reducer is impure. Reshaping those exports keeps the bugs. Coding agents
were sent to them by `AGENTS.md`, and the consumers' calls into them are not evidence that they
earn their place.

Elm takes the same position: "Actively trying to make components is a recipe for disaster in Elm"
and "Just write the helper functions you need" (Elm Guide, Structure).

## Decision

1. A published pattern with no kernel role is deleted, not renamed. A program that needs one
   writes it as State and Msgs in its own `update`. A pattern comes back only after the same code
   has been written by hand in two real programs.
2. A module that something still in tea is built on (the agent, jev, the Durable Object host)
   stops being published and stays internal until that dependent leaves.
3. One subpath per pull request, each with a changeset naming what went. Consumers are the two
   owners, who fix their own call sites.
4. `@demlik/tea-codemod` and `scripts/consumer-census.mjs` are deleted. 0047's rename table is
   kept in 0047 as the record of what it planned.

## Consequences

- `packages/tea-codemod` is gone, so a cut no longer edits `renames.json` or its fixtures.
- 0047's slices that already shipped stay; the rest are not built.
