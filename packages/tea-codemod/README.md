# @demlik/tea-codemod

Moves a codebase from tea's many exports to its one export per concept
([ADR 0047](../../.decisions/0047-one-concept-one-export.md)). Every old import and call it knows is
rewritten to the new member form; every one it cannot rewrite safely is left as it is and listed
with its file and line.

**This package is `"private": true`.** It does not publish until the first slice of ADR 0047 that
needs consumers to run it. `renames.json` is seeded with the whole rename table, but no slice has
landed yet, so today a run reports what *would* change; it is not yet something to point at a
codebase without `--dry`.

```sh
# From a checkout of this repository, until it publishes:
pnpm --filter @demlik/tea-codemod build
node packages/tea-codemod/dist/bin.js one-export <path>... --dry

# Once published:
npx @demlik/tea-codemod one-export <path>... [--dry] [--print]
```

Each `<path>` is a file or a folder. `one-export` is the only transform, so the word is optional.
`node_modules`, `dist`, `.worktrees` and `.claude/worktrees` are never read.

- `--dry` reads and reports; it writes no file.
- `--print` prints each changed file to stdout.
- `--verbose` prints the whole stack of a file that failed, not its first line.

The run prints one line per place it left alone, then one summary. Both are sorted, so two runs over
the same tree print the same bytes:

```
hand edit  src/host.ts:12  `applyCell` is called on a bare object: wrap it in `defineMachine` first
hand edit  src/index.ts:3  namespace import of `@demlik/tea/pbt`: it has no static member list, rewrite its uses by hand

tea-codemod one-export (dry run: nothing written)
files           1794 read, 351 with a tea import
changed files   220 would change
imports         519 rewritten
uses            975 rewritten
hand edits      27
no row          9 names
errors          0
```

`no row` lists the tea names a file imports that `renames.json` has no row for. They stay as they
are. A name the table moves code *to* is never listed, so a migrated file reports none. The exit code
is 1 when `errors` is not 0 (a file that could not be read or parsed) and 0 otherwise; a hand edit
does not fail a run. A path that is not there stops the run with exit code 2, before it reads anything.

## What it rewrites

`renames.json` holds one row per old import. A row's `kind` says what the transform does with it:

| Kind | Before | After |
|---|---|---|
| same name | `import { debounce } from "@demlik/tea/flow"` | `import { debounce } from "@demlik/tea/timing"` |
| renamed export | `createAgentHost(...)` | `agentHost(...)` |
| member | `fromTimeout(ms, done)` | `Sub.timeout(ms, done)` |
| type member | `x: Dispose` | `x: Sub.Dispose` |
| error member | `e instanceof StoreConflictError` | `e instanceof Store.ConflictError` |
| verb | `applyCell(m, state, msg)` | `m.apply(state, msg)` |
| manual | `tryInterpret(...)` | untouched, and listed |

It rewrites the import and the use sites together: the new export is merged into a declaration the
file already has for that subpath (or the first one the move emptied, or a new one), a specifier
that is no longer used goes, an alias a rename kept stays, and an import that was `import type`
stays a type import. A verb is a call-shape rewrite, syntactic and without types: the receiver is
parenthesised when it is not an identifier, call or member expression, explicit type arguments on
the old call go (the machine now supplies State, Msg and Cmd), and `foldEvents(m, ctx, loaded,
msgs)` becomes `m.trace(msgs, { ctx, loaded })`.

It edits the file's text where each use and each import is, and leaves every other byte as it was.
The import it writes copies the file's own: quotes, spaces inside braces, semicolons, tabs or
spaces, line endings, and a list wrapped across lines stays wrapped. (A printer that rewrites the
tree reformats code it never meant to touch: recast turns `({ a }) as const` into `(({ a }) as
const)`, and a run over 300 files cannot afford that.)

It never touches an import from `./effect` or `./testing/effect`: they are out of scope, and
`renames.json` has no row for them.

## What it leaves for a hand edit

The transform decides every use of a file before it changes one. A use it cannot rewrite safely stays
as it is, its old import stays with it, and the run lists it:

- a **namespace or default import** (`import * as pbt from "@demlik/tea/pbt"`): it has no static
  member list;
- a **re-export** (`export { x } from`, `export * from`, `export { x }` of an imported name);
- a **dynamic `import()` or `require()`** of a tea subpath, and `import("...")` types;
- a verb called on a **bare `{ update }` object** (wrap it in `defineMachine` first), called with a
  spread, a comment among its arguments or a different number of arguments than its row reads, or
  **used as a value** (`xs.map(applyCell)`);
- a value that is not `.ok` or `.err` where `Outcome` was used;
- a **name the file already declares** that the new import would need (`type Store = ...` beside
  `StoreConflictError`), and a use where that name is **shadowed** by a parameter or a variable;
- a **manual** row (`tryInterpret`), and a verb row whose new form cannot be filled from the old
  call's arguments (`expectActiveSubs` today: its row names a `ctx` the old call does not pass).

## The table

`renames.json` is the one source: `outOfScope` (the subpaths the transform never touches), `kinds`
(the ADR's label for each kind of rewrite) and `rows`. A row:

```json
{"from": {"subpath": ".", "name": "applyCell"}, "kind": "verb",
 "to": {"subpath": ".", "call": "machine.apply(state, msg)"},
 "params": ["machine", "state", "msg"], "goal": 2}
```

- `from` is the old subpath and name; `to.subpath` is the subpath the new form is imported from.
- A member kind names `to.export` and a dotted `to.member` (`property` and `arb.msg`).
- A verb names `to.call`, the new call as source, with the old call's `params` in it. It names
  `to.export` too when the call starts with one (`testMachine(machine, ctx).step(state, msg)`).
- `to.valueMembers` moves a value member of the old name to another (`Outcome.ok` to `Cmd.ok`).
- `to.text` is the new form in the table's own words, for a row the other fields do not say.

The rename table in ADR 0047 is rendered from it, between two marker comments, by

```sh
pnpm --filter @demlik/tea-codemod run table
```

That is a generator and not a gate: it rewrites the ADR, and nothing fails when the two drift.

## Tests

`pnpm --filter @demlik/tea-codemod test` runs the transform over `fixtures/`: one folder per case,
named for the kind it shows, with the `input` file, the `expected` file and a `hand-edits.txt` that
lists what it must leave. Each fixture also runs a second time over its own output, which must change
nothing. A later slice adds its concept's rows to `renames.json` and a fixture folder beside these.

## Under jscodeshift

The transform is a plain [jscodeshift](https://github.com/facebook/jscodeshift) transform
(`src/one-export.ts`: `(fileInfo, api, options) => string | undefined`, with `parser = "tsx"`), so
`jscodeshift -t dist/one-export.cjs --parser=tsx <path>` runs it too, and so does `applyTransform`.
It reads the source with jscodeshift's own `ts` and `tsx` parsers, the ones `--parser=ts` and
`--parser=tsx` pick, and walks the tree with its `Collection` and ast-types scopes. A hand edit goes
to `api.report` and a count to `api.stats`.

The bin is its own small runner, because jscodeshift's reports reach the terminal in the order its
workers finish and its `api.stats` counts only under `--dry`, and a run here has to print the same
bytes twice. It reads a `.ts`, `.mts` or `.cts` file as TypeScript without JSX (where `<T>x` is a
cast) and the rest with it.
