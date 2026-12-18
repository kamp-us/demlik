# demlik

A pnpm workspace; every package under `packages/` publishes to npm on its own version.

| Package | What it is |
|---|---|
| [`packages/tea`](./packages/tea) — `@demlik/tea` | TEA / Elm-Architecture library for durable, replayable state machines — one pure reducer, every host adapter. |
| [`packages/code-graph`](./packages/code-graph) — `@demlik/code-graph` | Agent-native TypeScript code-graph + smell CLI (oxc + tsgo → deterministic JSON). |

Each package's export map in its `package.json` **is** its contract. For tea,
[`MAINTAINING.md`](./packages/tea/MAINTAINING.md) stamps every subpath with the promise it
carries. Read that before adding, moving, or widening an export.

## Agent skills

Use [Matt Pocock’s engineering skills](https://github.com/mattpocock/skills) for project work.
Start an implementation from its ticket and spec. Put the user's observable outcome first
and reproduce it end to end with a realistic fixture. See [ADR 0051](.decisions/0051-ticket-workflow.md).

### Issue tracker

Use [local Markdown](docs/agents/issue-tracker.md) for specs and numbered tickets.
Keep an existing GitHub issue on GitHub when it is the requested source.

### Triage labels

[Tracker labels](docs/agents/triage-labels.md) map the five triage roles to each tracker.

### Domain docs

Tea and code-graph share [domain terms and decisions](docs/agents/domain.md).
Consult the [roadmap](ROADMAP.md) for priorities. For Tea API changes, follow the
[package guidance](packages/tea/AGENTS.md) and [published docs](packages/tea/docs/README.md).
For a new machine, start from a [type-checked example](packages/tea/examples/order.ts).
Regenerate reference pages with `pnpm --filter @demlik/tea docs:reference`.

## PRs

Run `pnpm typecheck && pnpm typecheck:test && pnpm lint && pnpm test` from the root before
opening a PR. [CI](.github/workflows/build.yaml) also checks the affected packages and
their dependents ([ADR 0036](.decisions/0036-one-build-per-event.md)).
Add a changeset for changes to the published surface.

Use `Closes #N` to close a GitHub issue and `Refs #N` for a cross-reference.
Keep local ticket numbers and tracker content private.
