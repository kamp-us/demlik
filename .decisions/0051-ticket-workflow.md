---
id: 0051
title: Drive implementation from a ticket and its spec
status: accepted
date: 2026-12-18
tags: [workflow]
---

# Drive implementation from a ticket and its spec

Supersedes [ADR 0013](0013-fabrika-is-the-work-pipeline.md).

## Context

The same ready ticket could send a contributor through two different planning and
review processes. A local ticket number could also be mistaken for a public issue.

## Decision

Use [Matt Pocock’s skills](https://github.com/mattpocock/skills) for engineering work.
The [tracker guide](../docs/agents/issue-tracker.md) determines where the spec,
dependencies, acceptance evidence and completion live. Start each ready ticket in a
fresh context. Use the agreed test boundaries and review the result against the
spec and project standards.

## Consequences

A checkout can work from a local spec without publishing it or running a lane operator.
Existing GitHub work keeps its public history. We retire the repository’s automatic
Fabrika plugin setup. CI still uses its pinned catalog guard and the governed roots
in `.fabrika.jsonc` to check CODEOWNERS coverage.
