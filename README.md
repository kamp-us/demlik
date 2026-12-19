# TEA

The TEA monorepo. Each package publishes to npm on its own version.

| Package | What it is |
|---|---|
| [`@kampus/tea`](./packages/tea) | A TEA / Elm-Architecture TypeScript library for durable, replayable state machines: one pure reducer, every host adapter. |
| [`@kampus/code-graph`](./packages/code-graph) | Scan TypeScript for refactor targets, call graphs, and architecture violations. |

## Migrating to the Kampus packages

Install the maintained package under the new scope and update your imports:

| Previous package | Replacement |
| --- | --- |
| `@demlik/tea` | `@kampus/tea` |
| `@demlik/code-graph` | `@kampus/code-graph` |
| `@demlik/core` | `@kampus/tea` |
| `@demlik/do` | `@kampus/tea/do` |
| `@demlik/react` | `@kampus/tea/react` |
| `@demlik/mem` | `@kampus/tea/mem` |

The four separate adapter/core names were reserved packages. The maintained
library publishes its host adapters through TEA subpaths. The retired
structure-sweep and backlog-sweep tools remain retired; the Jev library is
available at `@kampus/tea/jev`.

## Working here

```sh
pnpm install
pnpm typecheck && pnpm typecheck:test && pnpm lint && pnpm test   # across packages; CI runs more
pnpm --filter @kampus/tea <script>                                # one package
```

Code-graph runs from the repository root through its built CLI:

```sh
pnpm --filter @kampus/code-graph build
node packages/code-graph/dist/index.js packages/code-graph/src --plan
node packages/code-graph/dist/index.js packages/code-graph --graph --edges --out graph.json
```

The default scan needs no tsconfig; call-graph analysis uses the package's tsconfig.
See the [code-graph README](./packages/code-graph/README.md) for common commands and the
[documentation index](./packages/code-graph/docs/README.md) for detailed guides.

Releases go through [changesets](./.changeset/README.md): `pnpm changeset`, then a version PR.
