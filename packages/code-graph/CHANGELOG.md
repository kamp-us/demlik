# @kampus/code-graph

## 0.18.0

### Minor Changes

- aab5d73: `code-graph <pkg> --api <map> --api-docs <shape> --ci` fails when a published declaration has a doc block that is missing or out of shape and nobody has excused it.

  Before, the doc report listed those declarations and exited 0, so a new public export with no doc block still landed green. Now `--ci` beside the report exits 1 on each one that `api-docs-ledger.json` at the repo root does not hold, and prints its finding lines:

  ```
  API DOCS LEDGER FAILED — 1 declaration(s) in scope packages/core not in api-docs-ledger.json:
    src/ledger/Log.ts:42  make  no doc block
  Fix each doc block, or record the declaration: --api <map> --api-docs <shape> --accept-api-docs --reason "<why>".
  ```

  `--accept-api-docs --reason "<why>"` records every such declaration, so a package with a backlog can turn the gate on today and fail only on what is new. An entry is `{ scope, block, file, name, reason }`, with no line number. When a recorded declaration has no finding any more, `--ci` drops its entry and prints it. On a run where the read could not see everything it drops nothing. It works like the API ledger (`--api <map> --ci`), needs no git and runs no emit.

  Two things changed on the way:

  - The doc report names a declaration inside a namespace with its namespaces, `Labels.long` where it printed `long`, in the text and in `name` of `--json`. Two namespaces of one file can each hold an `Options`, and the ledger needs to tell them apart.
  - `api-ledger.json` is written sorted by code unit, so it reads the same on every machine. A file whose names differ in case can be reordered the next time `--api <map> --ci` or `--accept-api` writes it. No entry is added or dropped by this.

- b73a3d6: `code-graph <pkg> --api <map> --api-docs <shape>` lists every published declaration whose doc block is missing or out of the shape you hold the package to.

  Before, nothing checked that a public export was documented. A lint rule sees the `export` keyword and cannot tell a published name from a private one, so a new public class could land with no doc block and every check stayed green. `--api <map>` already says which names a package publishes; `--api-docs` reads the source behind those names.

  `<shape>` is a JSON file you write: `skip` globs, the `order` tags stand in, and an `export` rule (`block` and `description`, each `"required"` or `"optional"`, with `required` and `forbidden` tags). code-graph ships no tag, order or rule of its own.

  ```
  src/ledger/Log.ts:42  make  no doc block
  src/ledger/Log.ts:57  open  missing @category
  api docs: 37 exports judged, 2 with a finding
  ```

  Each finding names the source file and line, the declared name and what is wrong: no doc block, an empty description, a missing tag, a forbidden tag, or a tag out of order. The members behind `export * as Name` and inside an `export namespace Name` are judged too, so a map that lists only a barrel does not pass with every member undocumented. The run exits 0 whatever it finds; when the read could not see everything (a re-export it could not resolve, a syntax error, a name with no declaration) it prints one warning line per gap on stderr.

  `@kampus/code-graph/api` exports the reader and the judgment: `readApiDocFacts`, `judgeApiDocs` and `ApiDocsShapeSchema`.

  One refusal of `--api <map>` changed on the way: a map entry in a folder whose name only starts with two dots, such as `..hidden/index.ts`, is inside the package and is no longer refused as lying outside it.

- c1f1c3a: `code-graph <featureDir> --hexagon` and `--owners` now read a feature's port list when it is written with `&`, with `extends` or as an alias, and say so when a list is still not read.

  Before, a `Commands` list written as `OrderIntents & { placeOrder }`, as `interface Billing extends BillingIntents { refund }` or as `Shipment = ShipmentBase` came back empty and printed `none`, so the report read as "this feature has no commands" and still exited 0. On 61 real feature folders that hid the main list of 26. A bag is now the members of every part it names: a type literal, an operand of `&`, an interface it extends, the declaration an alias points at. A name has to be declared exactly once in `ports.ts` itself, exported or not, so no module resolution or type checker is involved. A bag is still read whole or not at all: a part from another file, a generic part, a qualified name, a cycle of aliases, a union, or a member name written in two parts leaves the whole bag under Not read, and the reason names the operand that failed.

  A feature with no `create…` function is named too: when `ports.ts` exports exactly one pair `X` and `XDriven`, `X` is the feature, never a name made from the folder. With no pair, or two, `feature` stays `null`.

  **What changes for a reader of the output:** a list whose bag is not read is no longer an empty one. Text prints `not read: ports.ts:5 Orders: union type` where it printed `none`, and `commands` and `externalSystems` in `--json`, in `--hexagon` and per feature in `--owners`, hold `{ "notRead": { file, line, name, reason } }` where they held `[]`. A reader that iterates those two fields must test for the object first. Bags that were under Not read as `intersection type`, `bag alias` or `interface extends` are now bags, `feature` is non-null where it was `null` for a folder with one `X` and `XDriven` pair, and `--owners` shows the same lists `--hexagon` does. The rules are in SPEC §14.

- 743b86d: **Breaking:** `code-graph` now checks these companion requirements before another mode can silently ignore the flag. A missing requirement exits 2 with one stderr line and nothing written:

  - `--accept-crossings` needs `--boundaries`.
  - `--write-ceilings` needs `--comments` or `--collapse`. `--boundaries --write-ceilings` keeps its existing retired-flag refusal.
  - `--reason` needs an accepting run: `--boundaries --accept-crossings`, `--unreachable --accept-dead`, `--accept-smells`, `--api --accept-api`, or `--api --api-docs --accept-api-docs`.
  - `--dead-only` needs `--unreachable --ci`.
  - `--accept-dead` needs `--unreachable` and a non-empty `--reason`, without `--ci`.

  The standalone `--dead-only` and `--accept-dead` refusals already existed; these checks now also apply when another mode would have dropped the flags. Previously successful runs of `--layers --write-ceilings`, `--layers --reason x`, `--smells --reason x`, and `--unreachable --write-ceilings` now exit 2. `--owners --dead-only` and `--owners --accept-dead --reason x` change from 0 to 2. `--hexagon` with either companion is also refused before looking for `ports.ts`.

  `--ci --reason x` now exits 2 instead of running the smell gate, which ignored the reason (1 to 2 when that gate failed). `--spread ""` now exits 2 with `no closed set named ""`; it previously dropped the empty name and printed the summary with exit 0.

  When two rules are broken, `--unreachable --accept-smells --reason x` now reports the `--accept-smells` refusal before the unreachable gate's reason refusal. Both versions exit 2.

  The one-gate clause lists gateless modes in table order: `--hexagon, --owners and --env-keys`, previously `--hexagon, --env-keys and --owners`. Help follows the answer order, and its `--ci` sentence names every arming flag and the smell-acceptance gate.

  Other modifiers remain valid alone, including `--max 3`, `--fail-on warn`, `--hotspots-days 30`, and a valid `--collapse-config <f>`.

  For maintainers, a mode is one row of `src/modes/table.ts`, which owns dispatch order, help, gate rules and analysis passes.

- 48b1058: `--clumps` now reports repeated call shapes whose argument names vary between sites, beside existing exact-name clumps ranked by site count. Positional rows include varying reference slots (including static options-object keys), every site and the distinct-tuple count. Fixed slots are omitted, and the existing value and site floors apply without new settings. This supports reviewing Introduce Parameter Object or Preserve Whole Object refactorings when exact-name groups split a recurring shape. Existing exact-name and repeated-value findings, other views, gates and `--clones` are unchanged.
- 2dd398e: `code-graph --boundaries --migrate-ceilings` is removed, and with it the one-time move off `boundary-ceilings.json` that it did. The flag is now an unknown option: commander prints `error: unknown option '--migrate-ceilings'` and the run exits 1, where before it measured every declared scope, seeded `boundary-ledger.json` and deleted the count file.

  **What changes for a repo:** nothing, if it has a `boundary-ledger.json`. `boundary-ceilings.json` is no longer read or named. A repo that still holds one and has no ledger used to exit 2 on `--ci` and `--accept-crossings`, naming `--migrate-ceilings`; it now reads as a repo with an empty ledger, so `--ci` exits 1 on every crossing it measures. To move off the count file, run `code-graph . --boundaries --accept-crossings --reason "<why>"` once (it records every crossing, with no check against the old counts, so read the list first), commit `boundary-ledger.json` and delete `boundary-ceilings.json`. Every other `--boundaries` run prints the same bytes as before.

  `--migrate-ceilings` also no longer arms the one-gate check, so `--boundaries --comments --migrate-ceilings` now fails as an unknown option instead of with the one-gate refusal.

- 8c8d53b: Add four report-only views for finding where one decision or one shape is spread across files, all combinable with `--clones` and `--clumps` and refused beside any gate flag. They need an accessible `tsconfig.json`.

  - `--builders` lists named record types built inside functions in two or more files, split by discriminant. A literal that spreads a value of the owner's own type is an update, not a build. It leaves out port owners, all-optional patch shapes, component inputs, declared-content literals and composition roots.
  - `--twins` lists record declarations with the same property shape in two or more files.
  - `--branches` lists named types compared with a string literal or switched on in two or more files, with every site and the files outside the declaring file.
  - `--spread [name]` ranks closed string-literal unions and enums by `addCost`, the number of files you touch to add a case, with each member's files and the files holding a complete table, switch or array.

  `--duplication-config` now also sets `minProperties`, `discriminantKeys`, `testFilePatterns` and `generatedFilePatterns`.

- 2b2e74c: **Breaking:** Publish TEA and code-graph under the Kampus npm organization. Replace the package scope in dependency declarations and import specifiers, retaining the same subpaths.

  The optional EngineRun handler-family type marker is renamed to `~kampus/tea/handlers`; use the new package types together when wiring host adapters.

- 48b1058: Add report-only `--clones` and `--clumps` views for repeated normalized expressions,
  recurring named argument groups, and values repeated across arguments of one call.
  Combine both flags for one report. Existing views, collapse JSON and gates are unchanged.

### Patch Changes

- b10f782: `code-graph <featureDir> --hexagon` and `--owners` now mark a feature's two main lists as not read when its `ports.ts` does not parse or cannot be read.

  Before, a `ports.ts` with a syntax error printed `none` under both Commands and External systems and held `[]` for `commands` and `externalSystems` in `--json`, so the report read as "this feature has no commands" while the file had not been read at all; only the Not read section named it. Now both lists hold the `<source>` row, `not read: ports.ts:1 <source>: cannot parse source` in text and `{ "notRead": { "file": "ports.ts", "line": 1, "name": "<source>", "reason": "cannot parse source" } }` in `--json` and per feature in `--owners`, whether or not a `create…` function names the feature. The reason is `cannot read source` when the file cannot be read. A `ports.ts` that parses prints as before, and the exit code stays 0.

- b8f86ed: `--spread` no longer crashes with `Maximum call stack size exceeded` on a project where a type parameter's constraint does not resolve, such as `<C extends Cmd>` while `Cmd` comes from an import that cannot be found, and a tsgo request that fails halfway ends the run with that first failure.

  Before, the first such type sent the walk around `NonNullable<NonNullable<…>>` until the stack ran out. The overflow also left the rest of a tsgo reply on the pipe, so every later checker call failed with `Expected fixed 3-element array (0x93)`, the report printed dozens of `spread: skipped` lines, and the run exited 2 with that framing error. Now the walk strips `null` and `undefined` only from a union that has one, and a session that lost step with its server throws the first failure, `the tsgo session lost step with its server: …`, from every later call. An error the server reports for one node still skips only that node.

## 0.17.0

### Minor Changes

- 4c67608: Every use site of a declaration now says how the name is used there. A `UseSite` was `{ file, line }` and is `{ file, line, kinds, members }`, in `--graph --edges` and in `--find`.

  `kinds` lists, sorted, each way the name is used on that line: `import`, `export`, `type` or `value`. `members` lists, sorted, the properties read straight off the name on that line, so `orderSchema.parse(input)` is a `value` use with `members: ["parse"]`, and a schema that is only ever imported and used as `typeof orderSchema` shows no `value` use at all. That answers "is this schema parsed here, or only read as a type?" from one `--find`, without opening each file. The lists describe the line, not where the value goes next: a name passed as an argument or bound to another name is a `value` use with no members.

  **What changes for a reader of the output:** every use site gains two keys and loses none, so a reader that takes `file` and `line` is untouched. Two readers do have to change. One that parses the JSON with a strict schema of its own must allow `kinds` and `members`. One that builds a `UseSite` by hand, or parses older output with `UseSiteSchema`, must supply both: they are required, never optional. A function's call sites in `--find` carry `kinds: ["value"]` and `members: []`, so both node sets print one shape. The rule for each kind is in SPEC §8 C6.

## 0.16.0

### Minor Changes

- B17 `binding-outside-driven-adapter` is clean in a file `compositionRoots` lists, as it is in the worker's wrangler `main`. A worker that keeps its entry small and opens the module that builds every adapter on the first request wires its bindings in both files, and the second one no longer needs a ledger entry per binding. A file that only reaches a root is still judged.

## 0.15.0

### Minor Changes

- e5d595d: `code-graph --boundaries` (B23 `table-written-outside-owner`) and `--owners` now follow a table through every re-export to the `adapters/driven/tables.ts` that defines it, by ECMA-262's own algorithm, `ResolveExport`: `export { t } from`, `export { t as u } from`, `export * from`, `export * as ns from`, an imported binding exported again, a feature's `index.ts`, a schema barrel such as `drizzle/schema.ts`, chains of them of any length and circles of them, read as a named import, an alias, `ns.t` or `b.ns.t`. One function says whose a table is, for the gate, the view and the census alike; an entry still names the table by the name its tables file exports it under.

  **What changes in a repo that has a schema barrel and lists a `tableOwnership` kind:** B23 is louder. Every write that reached a table through the barrel was silent before and is a `table-written-outside-owner` entry now, so `--ci` fails on each until it is fixed or accepted with `--accept-crossings --reason`. `--owners` lists the same files as `write`, `read` and `foreign-key` rows. A repo whose rules file lists no table kind prints the bytes it printed before.

  What the run still cannot follow is counted instead of left silent. A rules file that lists a table kind gets a `tables:` census beside the violations (`tables` in `--json`) with one count per kind, `untraced-write`, `unloaded-module`, `default-export`, `ambiguous-star`, `export-equals` and `raw-sql`, an explicit `0` for a kind with none, and one row per file and kind. A write of a name that a file outside the tables files holds (`export const o = orders`, then `db.insert(o)`) is counted as `untraced-write` too: it is no B23 entry, since the run follows a name and not a value, and it is never read as clean. `--owners` lists the same rows under `Not followed`. The census is no gate and changes no exit code. The SPEC, `docs/reference/boundaries.md` and `docs/reference/cli.md` carry one table that lists every case as followed, counted or neither, with the reason for each case that is neither.

- a37bf85: `code-graph --boundaries` gains `interpreters`, a rules key that gives each technology one interpreter, and two kinds that hold it: B24 `technology-outside-interpreter` and B25 `interpreter-imports-feature`. Naming a scope in `interpreters` is the switch, so a rules file without it, or with `{}`, reports, gates and writes the same bytes as before.

  ```json
  {
    "interpreters": {
      "apps/cli": {
        "cli": {
          "root": "src/interpreters/cli",
          "modules": ["@b8e/kontrol-operations", "src/util/graphql"]
        }
      }
    }
  }
  ```

  B24 reports a feature's `ports.ts` or adapter file (either layout) that imports a module a technology of its scope covers, once per file per technology: static, type-only, `export … from`, dynamic and type-position `import()` and `import x = require()` all count, and test files and a technology no scope lists are not judged. B25 reports a file under a root that imports any file of a feature, `index.ts` included, and replaces B4 for those edges. A file under a root is an adapter in the zone table: it may be impure, may use a worker binding (and be a `bindingOwners` owner), and satisfies `importedFrom: ["driven"]`.

  A scope with no `features`, an empty `modules`, a package entry that is no glob, a root that is, holds or sits inside a feature or `lib` folder, two roots where one holds the other, a root with no source file the scope loads, or a `src/` module that names no file or folder the scope loads exits 2 and writes nothing.

- c4e8bc1: `code-graph <path> --owners --boundary-rules <file>` prints who owns what in the scopes the rules file declares under the path, and who reaches in. Per feature: the tables its `adapters/driven/tables.ts` declares, every other file that reaches one of them labelled `write` (passed to `insert`, `update` or `delete`, B23's own fact), `foreign-key` (the file is itself a feature's tables file) or `read` (named at run time and not written), with the file and where it sits, and the ports it offers and needs as `--hexagon` prints them. Per worker: each binding's kind, the files `bindingOwners` narrows it to, and every site. Per technology a scope's `interpreters` declares: the interpreter root and the files that import from it. `--json` returns the same as data.

  It is a view and never a gate: it adds no rules-file key, reads and writes no ledger, exits 0 whatever the scopes hold, and exits 2 only where `--boundaries` would refuse to start. It exits 2 beside any gate flag, `--hexagon` or `--env-keys`. It reads syntax only, so a namespace taken whole and a table named in raw SQL are not matched. `--boundaries` prints the same bytes as before.

- 7a43a43: `code-graph --boundaries` gains B22 `table-declared-outside-tables` and B23 `table-written-outside-owner`, enabled only when a rules file lists them in the new `tableOwnership` key. B22 reports a drizzle table constructor (`pgTable`, `sqliteTable`, `mysqlTable`) called outside a feature's `adapters/driven/tables.ts`. B23 reports a table a feature declares that a file outside that feature passes to `insert`, `update` or `delete`, one entry per file per table, and names the owner in the report. Reads, joins, foreign keys, a type-only import and test files stay clean.

  Both read syntax only, so a table passed through a helper or written through raw SQL is not matched as a write; the SPEC and `docs/reference/boundaries.md` list each case and say which are counted. Neither judges a port-layout scope or a scope with no features, and an unknown kind name, or a kind listed where no scope uses the per-feature layout, exits 2 and writes nothing. Entries have a null `to` and work with `--ci`, `--accept-crossings` and `--migrate-ceilings`, which seeds them without counting them against a ceiling. A rules file that does not list a kind gets the same report, ledger and `--json` bytes as before.

- b9e8f89: A package is now a workspace member per `pnpm-workspace.yaml` or the root `package.json`'s `workspaces` (array or Yarn object form). Workspace patterns are matched as pnpm matches them. A fixture `package.json` outside those patterns no longer counts as a package, so it no longer triggers B11 or creates a package boundary for B19, including in scoped runs. An empty `pnpm-workspace.yaml` or one without `packages` holds only the root package, as pnpm reads it. Repos without a workspace manifest are unchanged.

## 0.14.0

### Minor Changes

- c0119a2: Allow a feature to import another feature's `adapters/driven/tables.ts` without B1, so table definitions can declare foreign keys without loading the other feature's entry. Tables otherwise keep the driven-zone rules, and B16 still judges application imports when enabled. Existing B1 ledger entries for these imports are pruned by `--ci`.
- 42f42bd: `code-graph --boundaries` gains B21 `package-import-crosses-deployable`, enabled only when a rules file lists it in `acrossDeployables`. A package import of another workspace whose root holds a worker config is one crossing per importer and target workspace, including subpaths and type-only imports. Test files are judged too. Libraries, non-worker apps and a workspace importing its own package name are clean.

  The rule uses the existing worker manifest catalog and reads workspace package names once per run. An unreadable worker config exits 2 and writes nothing while B21 is listed. Entries have B19's workspace target shape and work with `--ci`, `--accept-crossings` and `--migrate-ceilings`.

## 0.13.0

### Minor Changes

- a382e71: Add an API ledger, so a repo with no changesets can fail lint on a new public name. `--api <map> --accept-api --reason "<why>"` records today's published names in `api-ledger.json` at the repo root. `--api <map> --ci` then exits 1 on a published name the ledger does not hold, listing each by subpath and name, and prunes entries whose name is gone. An entry is keyed by scope, subpath and name, so a signature change on a recorded name is not a failure. The path runs no git command and needs no base commit, and `--json` prints `{ passed, scope, unrecorded, pruned }`. An unreadable or schema-invalid ledger exits 2 before any emit. `--api-base` and `--api-policy` runs keep their output and exit codes.
- 0b2dcba: `--layers` can fail an import that skips a layer. A layer in the rules file may now list the lower layers it can import, as `"imports": ["coordination"]`. An edge to a lower layer outside the list breaks the rule `outside-imports` and fails with exit 1, the same as an upward edge, and an `allowed` entry can excuse it under the same site count and stale checks. `"imports": []` lets a layer import only itself, and imports inside one layer always pass.

  An `imports` entry that names an unknown layer, or a layer above the one declaring it, exits 2 before any analysis. When any layer declares `imports`, the text report tags each edge `[upward]` or `[outside-imports]` and the `--json` edges carry a `rule` field. A rules file with no `imports` prints exactly what it printed before.

- ee79bab: A run now takes one gate. `code-graph` answers with the first mode its flags reach, so `--unreachable --ci --boundaries` ran only the boundary gate and could exit 0 over a new dead export. Two of `--layers`, `--boundaries`, `--comments`, `--collapse` and `--unreachable` with `--ci`, `--write-ceilings`, `--accept-crossings`, `--accept-dead` or `--migrate-ceilings`, and `--env-keys` or `--hexagon` beside a gate, plain `--ci` or `--accept-smells`, now exit 2 with one line naming them, before any ledger or ceilings file is read.

  **A command that names two gates now fails on upgrade.** Split it into one command per gate. A `--ci` riding one named gate, a gate run alone and two report flags such as `--cycles --kinds` behave as before.

- 133cded: A bump policy rule can accept a second changeset marker. `--api-policy` reads `"callout": { "or": "<second marker>" }` on a rule, met when a counted changeset's body carries the policy's `callout` or that text, so a package can let a `changed` row take a marker saying the change is not a break while `removed` still needs the callout. A miss names both markers. The verdict gains `otherMarkersFound`, the second markers found, and `@demlik/code-graph/api` gains `calloutMet(rule, verdict)` for a caller that prints its own verdict. A policy with no second marker is judged and printed as before, apart from `otherMarkersFound: []` in `--json`. A rule's `callout` type is now `boolean | { or: string }`, so code that reads it as a plain boolean needs to handle the third form once a policy uses it.
- 3493f95: The repo root no longer needs a `pnpm-workspace.yaml`. `findRepoRoot` and every mode built on it now answer, in order: the nearest ancestor with `pnpm-workspace.yaml`; the nearest ancestor whose `package.json` has a `workspaces` key; the nearest ancestor with a `.git` directory or file; the analyzed folder. So in an npm, yarn, bun or single-package repo, `code-graph packages/core` and `code-graph .` read one ledger at one root. A repo with `pnpm-workspace.yaml` gets the same root as before, and a `package.json` that is not valid JSON just does not count.

  **A ledger recorded in an analyzed folder must be moved to the root.** In a repo with no `pnpm-workspace.yaml`, a run on `packages/core` used to read and write `packages/core/unreachable-ledger.json`. It now reads the root's file and will not find the old one. Move each `boundary-ledger.json`, `unreachable-ledger.json`, `smell-ledger.json`, `api-ledger.json`, `comment-ceilings.json` and `collapse-ceilings.json` to the root, merging entries where two folders each hold one, and change each entry's `scope` or `target` to be relative to the root. Nothing migrates them for you.

  The rest of what reads the root moves with it in those repos: `.changeset/`, the paths in `--layers`, the env-key and data reports, and `--deep`, which now looks for its tsconfig at or above the new root and exits 2 when none is there.

  **`--unreachable --ci` reads an entry from any scope.** An entry now covers a finding when it names the same symbol at the same kind in any scope, or names the symbol from another scope with the wider of the two scopes holding the kind further along `dead`, `only-called-from-tests`, `unused-export`. `packages/core` with `src/x.ts:f` and `.` with `packages/core/src/x.ts:f` are one symbol, and the kind may differ because a run on a package cannot see what another package does: an export only another package's test calls is `dead` there and `only-called-from-tests` at the root, and an export a test names and another package's code reaches is `only-called-from-tests` there and `unused-export` at the root. The reverse split is a code change: a package's `only-called-from-tests` entry does not cover a `dead` finding at the root, with or without `--dead-only`. This also applies in a pnpm workspace: a root run that used to fail on a finding a package run had accepted now passes. A changed kind is a new finding unless another scope's entry covers it, so a test added to a symbol a package recorded as `dead`, or deleted from one recorded as `only-called-from-tests` that the root measures as `unused-export`, passes a root run until that package's own run fails. A run still prunes only its own scope's entries, and the ledger's format does not change.

- 8fce4bc: `--unreachable` reports `unused-export`: an exported function, type alias, interface, enum, class or constant, outside the public surface, that no other loaded file uses. Uses are checker-resolved, so a same-named identifier elsewhere never hides a finding, and a test file's import counts as a use. The findings sit in their own `unusedExports` list of the reachability report. Public is the set `public-entry-surface` already reads, with one fix: an `exports` target ending in `*` (such as `"./dist/*"`) now makes every file below it public, so in such a package a `dead` or `only-called-from-tests` export is withheld as `public-entry-surface` instead. Otherwise `unreachable`, `withheld` and the counts do not change.

  `--unreachable --ci` gates `unused-export` by default, `--accept-dead` records it, and `--dead-only` leaves it out. **An existing `--unreachable --ci` run can go red on upgrade** until the new findings are accepted with `--unreachable --accept-dead --reason "<why>"` or their `export` keywords are dropped.

- 6eb8d69: `--unreachable` no longer reports false findings when packages define their own `paths` alias. A root run, or a `--deep` run, reads one tsconfig, so an import like `@/useda` that only the file's nearest `tsconfig.json` resolves gave no use site, and the exports it reaches were reported as `unused-export` (or `dead`). Every export in a file reached that way is now "uses unknown": none is a finding, a function that would be one is withheld under the new reason `uses-unknown`, and the file is named on stderr.

  The limit: a really unused export in such a file is reported by the package's own run and not by the root run, so run the gate on the package as well. Call edges through such an import stay missing, so `--blast` and `calledBy` do not list those callers. A package's own run withholds the same way when a file it loads reaches an export through a tsconfig other than the run's own: a project its `tsconfig.json` references, or a nested tsconfig with its own `paths` such as `e2e/tsconfig.json`. Neither the package run nor the root run reports a really unused export there.

### Patch Changes

- dafceff: `--api` now works on a package whose tsconfig sets `declarationDir`, whether directly or through `extends`. It used to write its declarations into that folder and then exit 2, blaming `include`. The emit now goes to the temp folder like every other package's, so the view, `--api-base`, `--api-policy` and the API ledger read the same as if the option were not set, and the checkout stays untouched.
- c2b3caf: The API ledger no longer loses recorded reasons when the tree does not compile. On a run whose emit reported diagnostics, `--api <map> --ci` and `--api <map> --accept-api` prune nothing: every entry the view does not list stays, each is printed with a note that the compiler reported errors, and `--json` lists them under a new `unmeasured` key beside an empty `pruned`. New names still fail and can still be accepted, and a blank name from a syntax error is neither listed nor recorded, so `--accept-api` on such a tree can no longer write a ledger the next run refuses to read. A type error anywhere in the tsconfig holds back a real removal too; the entry prunes on the first clean run.
- 7db34a4: `--api` now sees the same modules the compile saw, so it no longer drops names re-exported from a dependency installed at the repo root, which is where npm and yarn workspaces put them. The read gives each source file its emitted declarations in place, so `export *` and `export { x } from` over a hoisted package, `#` imports, `paths` and a `declare module` in a source `.d.ts` all resolve as they did in the compile, and the nearest install wins. `--api-base`, `--api-policy` and the API ledger read the same way. A specifier the read still cannot resolve on the way to a published name, including an `export *` in a source `.d.ts`, a `.js` under `allowJs` or a dependency, now prints a warning naming it and counts as a diagnostic, so the ledger prunes nothing on that run instead of deleting a recorded name and its reason. A published name that comes out with no text, on a run with no other warning, does the same. A name reached through `paths` now shows its emitted text instead of its source text, and a name from a `.js` under `allowJs` now shows its source text instead of its emitted text. Nothing is linked or written to the checkout.
- 46b15a8: A file's `loc` no longer counts the empty line after its final newline, so it matches `wc -l` and an editor. A file of exactly 400 lines now reads as 400, with no `big-file` smell at the default limit, where it used to read as 401. The same number feeds `totalLoc`, the tree and HTML reports, and the comment census's `loc` and `blankLines`. A file's `codeLines` and `ratio` do not change, so no recorded comment ceiling moves, and line numbers in findings stay where they were.

  **Recorded `big-file` values drop by one on the next `--ci`.** An entry is lowered to the new number and an entry recorded at 401 for a 400-line file is pruned. Neither fails the run, but a repo that also fails CI on an uncommitted ledger needs to commit that one rewrite.

- 1f81d82: code-graph now reads `*.type-test.ts` and `*.type-test.tsx` files as tests, beside `*.test.ts`, `*.spec.ts` and `*.test-d.ts`. Their exports no longer show up in `--unreachable` as `unused-export` or `dead`, an export used only from one reports as `only-called-from-tests`, and the module's `isTest` and the comment census say test. A public function that only such a file calls is no longer counted as reached, so it moves to `withheld` as `public-entry-surface`. The exact name is required, so a production file such as `load-test.ts` stays production code.
- c5cbf0f: **You now get exact versions of these dependencies instead of a range.** Each is pinned at the version this repo already tested against. A fresh install now gets the version listed here, which can be older than the one the range would have picked: `zod`'s old range could reach a newer 4.x, and `@demlik/backlog-sweep` now holds it at 4.5.4.

  - `@demlik/tea`: `@standard-schema/spec` 1.1.0
  - `@demlik/code-graph`: `chalk` 5.6.2, `commander` 11.1.0, `jsonc-parser` 3.3.1, `smol-toml` 1.9.0
  - `@demlik/structure-sweep`: `smol-toml` 1.9.0, `tinyglobby` 0.2.17, `yaml` 2.9.0
  - `@demlik/backlog-sweep`: `zod` 4.5.4

  If your project uses a different version of one of these, your install now holds a second copy instead of sharing one. `@demlik/tea`'s peer ranges have not changed.

## 0.12.0

### Minor Changes

- 16e368e: `--unreachable` no longer reports a function as dead when its only caller is withheld. A function called only by a withheld function is now withheld as `called-by-withheld`, not reported as `dead` or `only-called-from-tests`. The walk starts from functions withheld as `public-entry-surface` or `referenced-in-non-test-file`, follows calls and references, and wins over `referenced-in-non-test-file`. Test-support functions start no walk, and `reachableCount` is unchanged. `called-by-withheld` is a new value of the `withheld[].reason` field in the JSON output.
- 75de37e: Add `code-graph <featureDir> --hexagon` to print a deterministic Ports & Adapters inventory from source: commands, external systems, other bags, unbagged ports, use cases and adapters. Use `--json` for data, `--pretty` to indent JSON, and `--out` to save either view.

### Patch Changes

- e72e007: Calls to `const` arrow functions and function expressions now become call edges. A call like `innerArrow(x)` to `export const innerArrow = (x) => …` used to get a `workspace:<file>:<name>` callee id that no node had, so the arrow's `calledBy` stayed empty and `--unreachable` reported it as `dead`. The call now points at the arrow's own node, the same way a call to a `function` declaration does, so `--unreachable` stops reporting these as dead and `calledBy`, `--blast`, `callChainDepth` and fan-in count them. A target that lives in workspace source outside the analyzed folder still gets its `workspace:` id.

## 0.11.0

### Minor Changes

- ee1dbb1: The smell gate can now be switched on at today's count. Name the rules to gate in `smell-ledger.json` at the repo root (`{ "gated": ["big-file"] }`), record today's smells once with `--accept-smells --reason "<why>"`, and from then on `--ci` fails only on a smell of a gated rule the ledger does not name, at any severity, or on a recorded one that got worse, such as a 900-line file grown to 950. Improvements are written back: an entry whose smell shrank is lowered, and one whose smell is gone is pruned, so the ledger only tightens. Entries are keyed by rule and repo-relative target (a function by its id, never its line), so one file covers every package and `code-graph .` judges a package the same as `code-graph packages/core`. Gating an edge-pass rule turns the edge pass on. A repo that gates no rule keeps today's `--ci`, `--fail-on` and `--max` unchanged.
- 34b13a4: `code-graph <dir> --unreachable --ci` now gates dead exports against `unreachable-ledger.json` at the repo root, instead of quietly running the smell gate. Record today's findings once with `--unreachable --accept-dead --reason "<why>"`; from then on `--ci` fails only on a finding the ledger does not name, and drops entries whose finding is gone, so the ledger only shrinks. Entries are keyed by scope, kind and id, so one file covers many packages. Both kinds (`dead`, `only-called-from-tests`) are gated by default; `--dead-only` gates only `dead`. `--reason` now also rides `--accept-dead`. A plain `--ci` is unchanged.

### Patch Changes

- 1fc9316: code-graph now reads vitest type-test files as tests: `*.test-d.ts`, `*.spec-d.ts`, `*.test-d.tsx` and `*.spec-d.tsx`, beside `*.test.ts` and `*.spec.ts`. Their exports no longer show up in `--unreachable` as `dead`, a call from one counts as a test call (`only-called-from-tests`), and `--clusters` leaves them out of the production clusters.

## 0.10.0

### Minor Changes

- 22929da: `code-graph --boundaries` can license some names of a library to one importer. A rules file's new
  `allowImportNames` key (`{ "<importer>": { "<imported library>": ["<name>", …] } }`, both directories
  as `libraries` writes them, named as ESLint's `no-restricted-imports` option is) waives B12
  `library-imports-up` for a file when the allowance lists every name it imports from that library, so a
  repo whose client apps import a service's contract library directly can record today's imports with
  `--accept-crossings`, keep the names a client legitimately produces out of the ledger, and watch the
  ledger shrink as clients move to the generated types.

  - A name is the exported name, summed over all of a file's imports of the library: `import { A as B }`
    and `export { A } from` take `A`, a subpath and a type-only import count. A default import,
    `import * as ns`, `export * from`, `import()` and `import "m"` take no readable name and stay B12
    whatever the list says. The entry is unchanged: one per importing file and library.
  - Exit 2 with nothing written, in one line naming `allowImportNames`, for an importer or an imported
    library that is no declared library, an importer whose type already lists the imported library's
    type, and a name the importer never imports from that library.
  - A rules file without the key runs as before. There is no new kind, and `--graph`, the ledger and
    `ImportEdgeSchema` are unchanged.

  A port-layout scope now lists all three of `application`, `driving-adapters` and `driven-adapters`. A
  scope that lists some of them, or lists none while its `src/` holds one, exits 2 with one line naming
  the scope and the folders it leaves out and writes nothing, where it used to leave those folders'
  files unjudged and unreported. The port layout's zone table no longer carries an `index` or an
  `unknown` row, and a port scope can no longer produce an `unknown-zone` entry.

- 6b8d68e: `code-graph --boundaries` reads a service laid out in Cockburn's top-level port shape, not only the
  per-feature one. A scope whose `features` list `application`, `driving-adapters` and
  `driven-adapters` is one hexagon with those three folders straight under `src/`: a binding used in
  `driven-adapters/` is no longer a false B17, and B6 (an application importing an adapter) and B8 (a
  driving adapter reaching an application use case or a driven adapter) now run on that shape, where
  they were silent.

  - `application/driving-ports/` and `application/driven-ports/` are the ports zone, the rest of
    `application/` is the application, `driving-adapters/` and `driven-adapters/` are the driving
    and driven zones. B7 judges them like the per-feature zones, and a file outside the three
    folders, such as a worker entry, may import any of them, so B4 does not flag the wiring.
  - A folder named for a port-layout zone makes the scope a port-layout scope. A scope that lists
    one of them and a feature folder exits 2 with a message naming the scope and the two kinds, and
    writes nothing.
  - `bindingOwners` and `readAllowance` accept a file under `src/driven-adapters/`; their refusals
    now name both the per-feature path and the port-layout path.
  - The rules file gains no key. The zone paths of both layouts are one table in `rules.ts`, and B6
    reads whether the target is an adapter from that table. The per-feature layout's verdicts and
    ledger entries are unchanged.

## 0.9.0

### Minor Changes

- 752bfd1: `code-graph --boundaries` reports a test that loads the whole app. The rules file has a new key, `compositionRoots`: globs of the files that assemble the app (a worker entry, the module that builds every feature's schema), matched against a file's scope-relative or repo-relative path as `testFiles` are. Listing one turns on B20 `test-reaches-composition-root`, and a rules file without the key runs no B20.

  - A test (a file `testFiles` matches) gets one entry for each file it opens that is in reach: `from` the test, `to` that file, which is the first file on the way to a root, or the root itself when the test opens it directly. A file is in reach when it matches a root glob or opens a file in reach, through a static import, an `export … from` or a dynamic `import()`. `import type`, `import { type X }`, `export { type X } from`, a type-position `import()` and an import that resolves to no file the scope loads open nothing.
  - The entry is keyed by `(scope, kind, from, to)`, so a repo adopts B20 at today's count with `--accept-crossings --reason` and the count only goes down: fixing a shared helper prunes every entry behind it. A deliberate test of the wiring stays in the ledger by name and with a reason.
  - A non-empty `compositionRoots` with an empty or absent `testFiles`, and a `compositionRoots` entry that is no glob, exit 2 and write nothing.
  - `BoundaryRules` gains `compositionRoots`, and `BOUNDARY_KINDS` gains `test-reaches-composition-root`. `--migrate-ceilings` seeds a B20 crossing without counting it against a legacy ceiling.

## 0.8.0

### Minor Changes

- 9915b2e: `diffPublishedApi` from `@demlik/code-graph/api` can now see an export subpath that was deleted. Pass
  `baseMap` in its options: a function that gets the package root inside the base commit's tree and
  returns the API map the package had then. The base is read through that map, so a subpath only the
  base had is reported with the base's tier and every name it published as `removed`, and a moved
  subpath shows as one removed and one added. `ApiDiffOptions` is the new options type. Without
  `baseMap` the result is unchanged, and the CLI's `--api-base` output is unchanged.
- 5d04176: `code-graph --boundaries` reports one kind, `impure`, where it reported five. A file that is impure where its place forbids it is one entry, and the place comes from the entry's `from` path. This is a hard break with no alias: a `boundary-ledger.json` or `boundary-rules.json` that names an old kind or key is refused.

  - `impure-application` (B7), `door-outside-driven-adapter` (B9) and the world half of `impure-library` (B13) become `impure`, labelled B7. It fires in `application/`, `index.ts`, `ports.ts`, a driving adapter and a pure library, and not in a driven adapter or a test file. A pure library's world-library import is still reported, now under `impure`, and the type-only count stays.
  - `door-outside-owner` (B5) is deleted, with the `doors` key of the rules file and the `process` member check that only it used. `impure-rules` (B2) is deleted, with the `global` flag on a ledger entry and the `layout` and `contracts` rules keys. Hexagonal is the only layout, so the `rules` layout is gone. Ledger entries of the five old kinds must be removed, and a `--ci` run writes the new `impure` entries once you accept them. B2, B5, B9 and B13 are retired and not reused.
  - `--json` impure entries carry `specifier` and `typeOnly` and no `feature` or `global` key.
  - The catalog of impure globals is `IMPURE_GLOBALS`, in `impure.ts`. The word "door" is gone from the code, the docs, the README and the CLI help.
  - `@demlik/code-graph/boundaries` now exports `BoundaryRulesSchema` and the `BoundaryRules` type, so a tool can parse a `boundary-rules.json` with the same schema the CLI uses.
  - `BOUNDARY_KINDS` is derived from the table of crossings in `violation.ts`, so a kind cannot be added without a row. Its name and element type are unchanged, and it now holds `impure` and none of the five old kinds.

## 0.7.0

### Minor Changes

- f6339b0: Types, interfaces, enums, classes and constants now get nodes. The graph has a new `declarations`
  list: one node per top-level declaration that is not already a function, with its name, kind,
  file, line, exported flag and `uses`. With the edge pass, `uses` lists every `file` and `line` where
  the type checker resolves a name to the declaration, through renamed imports and re-exports;
  without it, `uses` is `null`.

  The new `--find <name>` prints every function and declaration with that bare name as JSON, each
  with its kind, file, line, exported flag and uses. A name with several matches is listed, not
  refused. Function ids, metrics, smells, `calls` / `calledBy` and `--blast` are unchanged.

- 3aa9334: Add `--headers`: each function node in the JSON gets a `header` field with its declaration header as written, from where its `startLine` points to the last token before its body, with no leading comment. An overloaded function also lists its overload signatures, in source order, each with its start line. Without the flag the field is absent and the output does not change.
- f8f7b9e: New: diff a package's published API against a base commit. `code-graph <package> --api <map>
--api-base <rev>` and `diffPublishedApi(root, map, base)` from `@demlik/code-graph/api` list, per
  export subpath, the names added, removed and changed since `<rev>`, with before/after declaration
  text and the subpath's tier. A change to a private type shows as a change to the published name
  that uses it. The base commit's tree is read from git's objects into a temp folder outside the
  checkout, so the checkout's files, index, branch and stash are left as they were; the "after" side
  is the working tree as it is. A rev that names no commit exits 2. Without `--api-base`, nothing
  changes.
- f8f7b9e: New: gate a PR on its published-API diff. `code-graph <package> --api <map> --api-base <rev>
--api-policy <file>` checks every added, removed and changed name against the changesets added
  since `<rev>`. The policy is a JSON file the caller writes: per tier and change kind, the least
  bump (`none`, `patch`, `minor`, `major`) and whether a callout is owed, plus the callout's marker
  text. code-graph ships no policy of its own, and a changed name whose tier the policy gives no row
  and no `default` exits 2 instead of passing. The changesets that count are the `.changeset/*.md`
  files the base commit lacks whose frontmatter names the package; the highest of their bumps is the
  bump found. It exits 0 on a pass and 1 on a miss, printing one block per name that misses with its
  subpath, tier, change kind, the bump needed and found, and the before/after text; `--json` prints
  the verdict. `readChangesetsSince`, `ratchetApiDiff` and `BumpPolicySchema` from
  `@demlik/code-graph/api` are the library side. Without `--api-policy`, nothing changes.
- f8f7b9e: New opt-in mode: the published-API view. `code-graph <package> --api <map>` and
  `readPublishedApi(root, map)` from the new `@demlik/code-graph/api` subpath list, per export
  subpath, every name the package publishes with its declaration text as a consumer's types see it.
  You write the map (`{ "<subpath>": { "entry": "<source file>", "tier"?: "<string>" } }`); code-graph
  reads no export map or build config. It emits the package's declarations with the pinned tsgo into
  a temp folder outside the checkout, so an inferred return type shows in a name's text, and each name
  carries the text of the unpublished declarations it references, so a change to a private type shows
  on the published name that uses it. The output is sorted JSON, the same bytes for the same commit.
  Without `--api`, every other output is unchanged. `@demlik/code-graph/resolve` also exports
  `moduleSymbolOf`, the file-to-module-symbol step the view shares with `resolveModuleExport`.
- 29bb830: `InProcessGraph` (`@demlik/code-graph/resolve`) can now ask a module file directly what it exports.
  `resolveModuleExport(moduleFile, exportName)` follows re-exports and aliases from the module itself
  and returns an `ExportDeclaration`: the declaring file, the declared name, and the 1-based line of
  the declaration's first token. An entry file that only re-exports no longer needs a probe file that
  imports it, and the line tells two declarations of one name in one file apart.
  `resolvePublishingSubpaths(entries, exportName)` takes your own subpath-to-source map and returns
  each subpath that publishes the name, with its declaration. It never guesses how build output maps
  back to source. An entry whose source file does not exist comes back as an `UnresolvableSubpath`
  (`{ subpath, given, entry, unresolvable: "missing-entry-file" }`) for every name asked, so a stale
  map shows up instead of reading as "does not publish"; the result type is `SubpathAnswer`.
  `resolveExportOrigin` and `ExportOrigin` are unchanged.
- 26d22c9: B17 `binding-outside-driven-adapter` now treats the file a worker's wrangler config names as `main`
  as clean for that worker's own bindings, because that file is where the worker wires its bindings
  to the driven adapters. It holds whether or not the file sits in a feature and whether or not
  `bindingOwners` names the binding, so a repo no longer carries an accepted exception for each
  worker's entry file. Every other file that reads a binding outside a driven adapter, a sibling of
  `main` included, is still B17, and `bindingOwners` still refuses an owner that is not under an
  `adapters/driven/`.

  `testFiles` now matches a glob against a file's repo-relative path as well as its scope-relative
  path. Every glob that matched before still matches, and a repo-relative glob such as
  `services/*/test-support/**` allows test helpers in worker scopes alone. At scope `.` the two paths
  are one string.

### Patch Changes

- b45811c: Fix: `code-graph --api` (alone, with `--api-base`, or with `--api-policy`) no longer ends a crash
  with exit 1, the code the ratchet uses for a miss. Any error that is not a refused input now prints
  one line, `code-graph: unexpected error: <message>`, with no stack trace, and exits 3. An `--out`
  file that cannot be written is one of these. Exits 0, 1 and 2 mean what they did.

  Fix: the tsgo server code-graph starts no longer prints a stray `context canceled` line on stderr
  when a run ends. This applies to every mode that reads types, not only `--api`.

- 1dbb4e4: Bodiless constructors and bodiless class get/set accessors are no longer function nodes. A constructor's overload signatures, an `abstract` accessor and the members of a `declare class` used to each get a node; now only the constructor or accessor with a body does, as SPEC §6 A1 already said. Interface `get` / `set` signatures stay nodes. Function ids change in files that had such members: a phantom node is gone, and the `#n` ordinals of the real constructors and accessors beside it no longer count it. Code without them gets the same output as before.

## 0.6.0

### Minor Changes

- 656ae73: A scope that declares `features` in the boundary rules is now a hexagon: its features are laid out
  in the hexagonal zones, so B6-B10 judge it, and B9 judges every catalog door in its `index.ts`,
  `ports.ts` and `adapters/driving/`, with no second list to keep. The `layout` key is now only an
  opt-out: `layout: { "<scope>": "rules" }` keeps a scope on the `rules/` layout, which is what a scope
  with no `layout` entry used to get. The `strictDriving` key is removed, because every hexagonal
  scope has what it switched on, and a rules file that still holds it is refused as an unknown key.

  To upgrade a rules file, add `layout: { "<scope>": "rules" }` for each scope that declares
  `features` and relied on the `rules/` layout, and delete `strictDriving`.

## 0.5.0

### Minor Changes

- 5029103: `readAllowance`'s `decidedBy` is now optional, so a driving adapter that only reads can be
  licensed without a library import it has no reason to make. A scope's entry that leaves `decidedBy`
  out licenses every listed driven file that only reads for any driving file of its own feature,
  whatever else that file imports, and `--boundaries --ci` stops reporting those reads as B8. A listed
  file that writes through a data binding is still B8 for every driving file that imports it,
  `application/` and a file the entry does not list are still B8, and the tool does not check that the
  adapter decides nothing: review holds that, as it holds an ORM write.

  Omission is the only spelling of the weaker rule: `decidedBy: []` is still refused (exit 2, as an
  allowance that grants nothing). A rules file that names `decidedBy` in every scope it declares, or
  declares no `readAllowance`, reports, gates and writes the same bytes as before, and each scope of
  one rules file is judged by its own entry.

## 0.4.0

### Minor Changes

- 143392a: `--boundaries` now judges across deployables, beside the feature level (B1-B10) and the library
  level (B11-B14). A repo of several workers and shared packages turns on three new kinds by naming
  them in a new `--boundary-rules` key, `acrossDeployables`, and each fails the merge gate by name as a
  `boundary-ledger.json` entry, recorded with `--accept-crossings --reason` and pruned as it is fixed:

  - **B17 `binding-outside-driven-adapter`**: a worker binding (a service binding, or a D1, Durable
    Object, KV, R2 or queue binding) its owning worker's deploy config declares, used in a file that is
    not under a hexagonal feature's `adapters/driven/`. One entry per file per binding. It reuses the
    syntax-only call-site finder `--data` runs (`env.X`, `this.env.X`, `c.env.X`, one level of aliasing,
    a destructure off `env`), so it runs on the cheap pass and starts no type checker. An optional
    second key, `bindingOwners`, narrows a binding to exact driven-adapter files, as `doors` does.
  - **B18 `worker-call-cycle`**: two or more workers that bind each other in a loop, one entry per
    strongly connected component of the service-binding graph the wrangler configs declare. Its scope
    is `.`, and only a run at the repo root measures it.
  - **B19 `relative-import-crosses-workspace`**: a relative import whose target sits in another
    workspace than the importer, judged by nearest `package.json`. One entry per importer and other
    workspace; a path alias and a bare specifier are not judged.

  **The three kinds are off until listed**, so a minor release never fails the gate of a repo that did
  not ask for them. A rules file that lists none is unchanged: its report, ledger entries and `--json`
  are exactly what they were, no wrangler config is read, and no further repo listing is made. With a
  kind listed, `--boundaries` ends its report with a census of the worker bindings it read (`deployables`
  in `--json`). `--migrate-ceilings` seeds the three kinds without counting them against a ceiling. A
  bad declaration (a kind outside the three, or a `bindingOwners` that cannot be honoured) exits 2 and
  writes nothing, and so does a wrangler config it cannot parse while B17 or B18 is listed, so a worker
  is never dropped from the judgment silently.

  The `@demlik/code-graph/boundaries` subpath accepts the three new kinds in a ledger, so its
  published schema widens. An older release refuses a ledger that holds them, so upgrade the tool
  before committing one.

- 21298eb: `--boundaries` now judges the shape of a hexagonal feature's own files, beside the feature level
  (B1-B10), the library level (B11-B14) and the deployable level (B17-B19). Two new kinds fail the
  merge gate by name, each a `boundary-ledger.json` entry recorded with `--accept-crossings --reason`
  and pruned as it is fixed, and four more `--boundary-rules` keys change what the existing rules
  judge. Six new keys in all:

  - `applicationShape`: the kinds that run, none by default.
  - **B15 `index-not-exports-only`**: the entry file of a declared library (`src/index.ts`) or of a
    hexagonal feature (`src/<feature>/index.ts`) that holds anything but named re-exports. One entry
    per file; the specifier is the first offending form in source order (`export *`,
    `export default`, `local export`, `import`, `declaration` or `statement`) and the whole identity.
  - **B16 `application-import-outside-allowlist`**: an `application/` import of anything but its own
    `ports.ts` and `application/`, another feature's `index.ts`, a `lib` folder, a library whose type
    `applicationMayImport` lists, or a package `pureDependencies` matches. Type-only imports are
    judged. An import another kind judges (B1, B6, B7, B14) is that kind's alone.
  - `applicationMayImport` and `pureDependencies`: what B16 allows beyond the zones. They need B16
    listed, and there is no built-in type name.
  - `testFiles`: globs of the files that are tests. A matched file sits in no zone, and one table (a
    row per kind) says which kinds still judge it: B1-B5, B12, B14 and B19 do; B6-B10, B13, B15, B16
    and B17 do not. A test beside a feature's `index.ts` is no B10 entry.
  - `strictDriving`: scopes where B9 judges every catalog door in `index.ts`, `ports.ts` and
    `adapters/driving/`, declared or not.
  - `readAllowance`: per scope, the driven files a driving adapter may import when it also imports a
    library of a `decidedBy` type when it runs. A listed file that writes through a data binding (the
    access `--data` computes) is never licensed, and the report names the write; the ledger entry
    keeps the shape and key of any B8.

  **B15 and B16 are off until `applicationShape` lists them**, so a minor release never fails the gate
  of a repo that did not ask for them. A repo that declares none of the six keys is unchanged: its
  report, ledger entries and `--json` are exactly what they were, no wrangler config is read and no
  further repo listing is made. A bad declaration (a kind outside the two, a key that needs B16 while
  it is off, a type `libraryTypes` lacks, an invalid glob, a scope that is not hexagonal, a driven file
  that is not under `adapters/driven/` or that the scope does not load) exits 2 and writes nothing, and
  so does a wrangler config it cannot parse while `readAllowance` is declared. `--migrate-ceilings`
  seeds the two kinds without counting them against a ceiling.

  The `@demlik/code-graph/boundaries` subpath accepts the two new kinds in a ledger, so its published
  schema widens. An older release refuses a ledger that holds them, so upgrade the tool before
  committing one.

- 006b1a3: `--boundaries` now judges the package level beside the feature level. A repo whose packages are
  libraries of declared types (contract, kernel, util, adapter, ui) declares them in the
  `--boundary-rules` file with four new keys, and four new kinds fail the merge gate by name, each a
  `boundary-ledger.json` entry recorded with `--accept-crossings --reason` and pruned as it is fixed:

  - `libraryTypes`: each type, the types it may import (a table, not `--layers`' total order), whether
    it is `pure`, and optionally where a library of it may be imported from (`importedFrom`:
    `driven`, `configurator` or `any`). The type names are the rules file's, not the tool's.
  - `libraries`: a package's directory, to its type. Each is a scope named by its directory.
  - `libraryRoots`: directories whose packages must each be declared.
  - `worldLibraries`: package globs a pure library may not import (`@sentry/*` matches `@sentry/node`
    and its subpaths).

  - **B11 `library-undeclared`**: a package under a library root that `libraries` does not name.
  - **B12 `library-imports-up`**: an import to a library whose type the importer's type does not
    list, resolved by package name, subpaths included. Type-only imports are judged.
  - **B13 `impure-library`**: in a pure library, any world door used by name or opened as a module,
    and any import of a world library. A call on an injected object is not seen.
  - **B14 `adapter-library-imported-outside-driven`**: an import of a library from outside the zones
    its type's `importedFrom` names.

  `--boundaries` ends its report with a census of the libraries, the undeclared packages and the
  imports left unjudged. `--migrate-ceilings` seeds the four kinds without counting them against a
  ceiling. A bad declaration, and the key `pureDependencies`, exit 2 and write nothing.

  `discoverPackageRoots` and `listVisibleFiles` of `@demlik/code-graph/project` take an optional
  trailing `listing` (a repo's files listed once, which a run over many scopes shares); called without
  it they behave as before.

  A rules file that declares none of the four keys is unchanged: its report, its ledger entries and a
  ledger written before this release read and gate exactly as they did. An older release refuses a
  ledger that holds the new kinds, so upgrade the tool before committing one.

### Patch Changes

- 602a7a4: `--env-keys` now lists every wrangler config it could not parse, as `UNPARSED CONFIG` lines under
  its header and as a sorted `unparsedConfigs` array in `--json` (`[]` when every config parses),
  as `--data` and `--cross-runtime` already do. A read is judged by the nearest wrangler config above
  its file, parsed or not; when that config is an unparsed one the read is withheld as the new reason
  `read-site-owner-unparsed`, where it used to be reported as `read, never declared` against the worker
  above it or counted as `read-site-owner-unknown`. A config that cannot be parsed declares no key.

  The exit code and flags are unchanged, and a workspace whose configs all parse prints what it
  printed before, with `--json` gaining the one key.

- c2b4cad: A wrangler config with a syntax error anywhere is now unparsed. The loader used to repair a mistake
  in the middle of a `.json` or `.jsonc` file into an object and count it as read, so a worker whose
  service binding the mistake lost escaped `--boundaries`, which could return green over input it
  could not see. It now reads a config as wrangler's own reader does, and a config with a syntax error
  is listed as unparsed:

  - `--boundaries` refuses on it (exit 2, one line naming the file, nothing written) when
    `binding-outside-driven-adapter` (B17), `worker-call-cycle` (B18) or a `readAllowance` is
    declared, as it already did for a config that fails outright.
  - `--data` and `--cross-runtime` print it as `UNPARSED CONFIG` and read no binding from it.

  Comments, trailing commas and a leading byte-order mark stay accepted, so a config wrangler deploys
  is never refused. Output shapes, flags and exports are unchanged.

## 0.3.0

### Minor Changes

- a7d1f46: `--boundaries` now understands a second feature layout, Alistair Cockburn's hexagonal zones, one
  scope at a time. A `layout` key in the `--boundary-rules` file opts a scope in:
  `"layout": { "services/api": "hexagonal" }`. That scope's features are laid out as `index.ts`,
  `ports.ts`, `application/`, `adapters/driving/` and `adapters/driven/`, and five new kinds judge
  inside them, each a `boundary-ledger.json` entry recorded with `--accept-crossings --reason` and
  pruned as it is fixed:

  - **B6 `application-imports-adapter`**: `application/` importing its own feature's `adapters/`.
  - **B7 `impure-application`**: any world door used by name or module door opened in
    `application/`, declared or not.
  - **B8 `driving-reaches-driven`**: `adapters/driving/` importing its own `application/` or
    `adapters/driven/` instead of going through `ports.ts` and `index.ts`.
  - **B9 `door-outside-driven-adapter`**: a declared door used in `index.ts`, `ports.ts` or
    `adapters/driving/`.
  - **B10 `unknown-zone`**: a feature entry outside those zones (`domain/`, `helpers.ts`,
    `adapters/shared/`), once per entry.

  A file outside every feature may import any feature's adapters (the composition root). A `layout`
  for a scope with no `features`, a value other than `rules` or `hexagonal`, and a door owner in a
  hexagonal `index.ts`, `ports.ts`, `application/` or `adapters/driving/` exit 2 and write nothing.

  A scope without `layout` keeps the `rules/` layout and is unchanged: its report, its ledger entries
  and a ledger written before this release read and gate exactly as they did.

- 35c7028: `--boundaries` now holds every `process` member to the purity of `rules/`, and stops counting a
  type-only import as a door use.

  - **Every `process.<member>` is a B2 door in `rules/`.** The catalog's seven `process` rows become
    one family row, and each member is its own door. A rules file that calls `process.hrtime()`, reads
    `process.platform` or `process.versions`, or calls `process.on(...)` passed as pure before and is
    now an `impure-rules` entry named for the member (`process.hrtime`), one per file per member:
    `process.hrtime()` beside `process.hrtime.bigint()` is one entry. The seven names the catalog
    listed before (`env`, `argv`, `stdin`, `stdout`, `stderr`, `exit`, `cwd`) keep their spelling, so a
    `boundary-ledger.json` written by the previous release gates unchanged for them. A repo's first
    `--ci` after upgrading lists the current uses of every member beyond those seven until
    `--accept-crossings --reason "<why>"` records them. A `doors` declaration may now name any member
    (`process.platform`, `process.hrtime.bigint`); the bare `process` is the whole family and exits 2,
    and so does a member Node's own `process` does not have, naming the nearest one it does
    (`process.envv` names `process.env`).
  - **A type-only import opens no door.** `import { type Stats } from "node:fs"`,
    `export { type Stats } from`, `import type x = require("node:fs")`, `import("node:fs").Stats` and
    `typeof import("node:fs")` in a type no longer count as B5 `door-outside-owner` uses of `node:fs`
    or `node:child_process`, so entries already ledgered for them are pruned on the next `--ci`. A
    file that also imports the module at run time is still one use, and inside `rules/` a type-only
    import is still the B2 import entry it was.

  The graph JSON, `ModuleNode` and `ImportEdge.typeOnly` are unchanged.

- 57f9037: `--boundaries` now sees the outside world, not only imports. One catalog names the world doors a
  file can open (`process.env`, `process.argv`, `process.stdin`/`stdout`/`stderr`/`exit`/`cwd`,
  `Date.now`, `new Date()` with no argument, `Math.random`, `crypto.randomUUID`,
  `crypto.getRandomValues`, `performance.now`, `fetch`, `setTimeout`, `setInterval`, `globalThis`,
  `console`, and the modules `node:fs` and `node:child_process`), and two checks read it:

  - **B5 `door-outside-owner`**: a `doors` key in the `--boundary-rules` file,
    `{ "<scope>": { "<door>": ["<scope-relative owner file>", …] } }`, declares who may open a door.
    A use of a declared door in any other file is a ledger entry. A declaration may be narrower than a
    catalog row (`process.stdin.isTTY` under `process.stdin`). A bad declaration (a door outside the
    catalog, a scope that declares no `features`, an owner that names no loaded file, an owner under
    `src/<feature>/rules/`) exits 2 and writes nothing.
  - **B2 `impure-rules` on globals**: inside `src/<feature>/rules/**` every use of any catalog door,
    declared or not, is now a B2 entry. Before, a rules file that read `process.env`, called `fetch`
    or asked the clock for the time passed as pure because B2 read import edges only. A repo's first
    `--ci` after upgrading lists its current uses until `--accept-crossings --reason "<why>"` records
    them.

  An entry is one file per door, so the ledger names which files still depend on a door, not how
  often. `boundary-ledger.json` gains the kind `door-outside-owner` (its `to` is `null`, as for a B2
  bare import) and an optional `"global": true` on an `impure-rules` entry for a global read by name,
  which keeps a global `fetch` and a bare `import "fetch"` from one file two entries. A ledger written
  before this change reads and gates exactly as it did. `--boundaries --migrate-ceilings` compares
  only import crossings against the recorded count and seeds the door and global entries into the
  ledger with the same reason, so a repo that predates the doors still migrates.

### Patch Changes

- 73b3187: A `doors` declaration of a mistyped `process` member is refused again. Since the `process` rows
  became one family, `process.envv` was accepted and policed nothing; it now exits 2 naming the
  door, the Node that judged it and the nearest member that Node has (`process.env`), and writes
  nothing. The members come from the running Node's own `process`, read by name at the config edge,
  so every real member stays declarable (`process.on`, `process.hrtime.bigint`, `process.stdin.isTTY`)
  and no list is kept in the catalog. The check ends at the member: what lies below it is the
  runtime's. Door detection, ledger entries and reports never consult it, so a repo gives the same
  ledger and report on every supported Node, and a member only some Nodes have
  (`process.loadEnvFile`) is refused with the Node named where the running one lacks it.
- c3eb502: A `doors` declaration of a `process` member the running process lacks is refused naming the
  platform as well as the Node version, for example `door "process.getuid" in "packages/app" is not a
member of process on Node v22.1.0 (win32).`, so a team whose CI runs on more than one host can see
  which host refused. The member set is the running process's, so it depends on the Node version, the
  platform (`process.getuid` is POSIX-only) and the launch mode (`process.send` needs an IPC channel),
  not the version alone; the README, `SPEC.md` and ADR 0023 now say so. Which declarations are
  accepted and refused does not change, and door detection, ledger entries and reports never read the
  platform, so every host still writes the same ledger and report.

## 0.2.1

### Patch Changes

- 16402be: `--layers` resolves tsconfig `paths` aliases instead of filing them as `external`.

  A bare specifier that is neither relative nor a workspace package name now resolves through the
  importing file's nearest `tsconfig.json`, `extends` followed, with the same `oxc-resolver` options
  the edge pass uses and no type-checker. An alias such as `@app/features/billing/x` that lands on a
  file inside the repo is layered and judged like a relative import, so an upward aliased import is
  now a violation. An alias that matches a `paths` key but names no file is counted and listed as
  UNRESOLVED. An npm dependency, installed or not, a node builtin and a scheme import stay
  `external`, and a repo with no tsconfig gets the same census as before.

## 0.2.0

### Minor Changes

- 0280414: `--layer-rules` path patterns gain two forms, so a layer can be declared by a file's role in its
  name rather than by its folder:

  - `**` as a whole segment matches zero or more whole path segments: `apps/**/y` claims `apps/y` and
    `apps/p/q/y`.
  - `*` inside a segment matches zero or more characters and never crosses `/`: `**/*-plumbing.ts`
    claims every `*-plumbing.ts` file at any depth.

  A whole-segment `*` keeps its one-or-more meaning, and `?`, `[...]`, `{}` and `!` stay literal.

  Specificity now compares depth (segments other than `**`), then literal segments (segments with no
  `*`), then literal characters (characters other than `*` and `/`). The first two keys are the old
  order, so a pattern using neither new form ranks as before; where two patterns tied on both, the
  old order picked one alphabetically.

  That alphabetical pick is gone. When a file's most specific patterns tie on all three keys and
  belong to different layers, `--layers` refuses: exit code 2, one line naming the file and both
  patterns, and no census or violations. A tie inside one layer is not refused.

## 0.1.0

### Minor Changes

- 28b8dbb: `--boundaries`: rule **B4** judges imports from code outside every declared feature (#393).

  Until now the pass only looked at an importer inside a declared feature or a
  `lib` folder, so under incremental adoption, with one feature declared and the
  rest of the tree undeclared, any other file could reach into a feature's
  internals unflagged. B4 closes that: a file in no declared feature and no `lib`
  folder may import a feature only through its `src/<feature>/index.ts`; any
  other file of the feature, `rules/` included, is a B4
  `outside-imports-feature-internal` violation. `lib` importers stay with B3, and
  B1–B3 verdicts are unchanged.

  Each B4 crossing is its own entry in `boundary-ledger.json`, so a scope with
  outside-to-internal imports today fails `--boundaries --ci` on every one the
  ledger does not name after upgrading. Record the ones that stay with
  `code-graph <scope> --boundaries --accept-crossings --reason "<why>"`, then
  remove them one crossing at a time.

- c874afd: `--boundaries --ci` gates a per-edge ledger instead of a per-scope count (#412).

  `boundary-ledger.json` at the repo root holds one entry per crossing import (scope, rule kind,
  importer, target or bare specifier, the specifier as written, and an optional reason), keyed by
  `(scope, kind, from, to ?? specifier)` and written sorted. The gate exits 1 only when a measured
  crossing has no entry, and lists each one, so removing one crossing and adding a different one in
  the same scope now fails. Entries whose crossing is gone are pruned from the file on every run and
  printed, never failed on. The ledger grows only through
  `--boundaries --accept-crossings --reason "<why>"`, which refuses without a reason.
  `--boundaries --write-ceilings` now exits 2 naming `--accept-crossings`; `--comments` and
  `--collapse` keep `--write-ceilings`.

  **Migration.** A repo with a `boundary-ceilings.json` runs this once, from the repo root, and
  commits the result:

  ```sh
  code-graph . --boundaries --migrate-ceilings
  ```

  It seeds `boundary-ledger.json` from the crossings measured now and deletes
  `boundary-ceilings.json`. It refuses (exit 2, nothing written) when any scope crosses more than
  its recorded count: remove the new crossings first. Until then `--boundaries --ci` exits 2 naming
  `--migrate-ceilings`.

  New subpath `@demlik/code-graph/boundaries`: the ledger schema, reader and writer, and
  `rekeyBoundaryLedgerFile(file, moves)` / `rekeyBoundaryLedger(ledger, moves)`, which re-key the
  entries whose importer or target moved so a tool that moves files keeps the ledger in step in the
  same commit.

  `InProcessGraph` (from `@demlik/code-graph/resolve`) gains `dispose()`. A graph now holds one tsgo
  session from its first `resolveExportOrigin` call instead of starting tsgo on every call, with
  the same answers. `dispose()` ends that tsgo process; a lookup after it throws.

- 9ed000f: code-graph records which function reads or writes which Workers binding (#457).

  `--data` emits one data edge per call site on a D1, Durable Object, KV, R2 or queue binding: the
  function, the binding name, its kind (from the owning worker's wrangler config) and the access —
  `read`, `write`, or `unknown` where the call site does not decide it. `--graph --data` carries the
  same report on the graph as a new top-level `data` field, `null` when the pass did not run, so
  every existing field is unchanged. The wrangler catalog now types `d1_databases`, `kv_namespaces`,
  `r2_buckets` and `queues.producers`.

- 923f36c: `--layers`: no layer stack or allowlist ships, and the gate refuses without one (#379).

  The default `layers` and `allowed` described one consumer's monorepo, so every
  other repo was gated against a stack that was never its own. Both now default to
  empty. **Migration:** if you ran `--layers` on the implicit stack, declare your
  stack in a JSON file and pass it with `--layer-rules <file>`; the README shows the
  format. `--layers` with no declared stack now exits 2 with a one-line message
  naming `--layer-rules` instead of running. A rules file that declares its own
  stack gets the same verdict and exit code as before. A failing gate's
  `Fix:` lines now point at the `allowed` array in your `--layer-rules` file.

- 8f68ec4: `--kinds` and `--unreachable` learn entrypoint-export conventions, with a built-in Next.js
  preset (#468).

  An entrypoint-export convention is a file glob, relative to the package that owns the file,
  plus the export names that count as entries in files it matches (`default` names the default
  export whatever its local name). A matched export classifies as `entry` with the convention's
  name as its evidence and roots the reachability walk, so it no longer lands in `--unreachable`
  as `dead`; an export the convention does not list is judged as before.

  The `nextjs` preset covers the app router under `app/**` and `src/app/**` (special-file default
  exports, metadata, `generateStaticParams`, route segment config, route handlers), the pages
  router under `pages/**` and `src/pages/**`, and the root `middleware` / `proxy` and
  `instrumentation` files. It activates for a package that lists `next` in `dependencies` or
  `devDependencies`, and anywhere on `--entry-preset nextjs` or `"entryExportPresets": ["nextjs"]`
  in the `--node-kinds` file. Your own conventions go under `entryExportConventions` in that file
  and add to the active presets rather than replacing them.

- a68f8f1: `--kinds`: the default node-kind rules are framework-generic only (#360).

  The defaults no longer name one consumer's own functions and SDKs. Removed:
  the `ScanCredential` / `ProjectCiBotContext` arms of `require…`, the
  `MachineToken` / `RunnerToken` / `GithubWebhookSignature` arms of `verify…`,
  `assertProjectBelongsToOrg`, `getUserMembership`, `getSessionFromHeaders`,
  the `^dodopayments:` network call, the whole `vm-spawn` effect kind and the
  `program/commands/` CLI-command path. A codebase that relied on any of them
  adds them back through `--node-kinds <file>`; the README shows how. A snapshot
  test now pins the full default set, so any later change to it is a reviewed
  diff.

- 2401a65: code-graph reads TypeScript with oxc and tsgo instead of ts-morph (#397).

  Every syntax pass (function discovery, metrics, comments, env keys, layers, the module and import
  graph) parses with `oxc-parser` and resolves specifiers with `oxc-resolver`; `--boundaries` now
  builds its import edges from those alone and no longer pays for call resolution. Callee and caller
  resolution, node kinds, references, cross-runtime method resolution and `loadInProcessGraph` run on
  tsgo's checker. CLI flags, JSON output and config keys are unchanged, and the output matches the
  ts-morph engine's on the parity fixture byte for byte.

  **New runtime dependencies:** `oxc-parser`, `oxc-resolver` and `@typescript/native-preview` (the
  tsgo API, `unstable/*`, pinned to one exact dev build). `ts-morph` is no longer a dependency.

  **Breaking, `@demlik/code-graph/project`:** `loadEdgeProject`, `loadCheapProject` and the
  ts-morph-typed `LoadedProject` / `LoadedEdgeProject` are removed, since they returned ts-morph's
  `Project`. The subpath keeps `listVisibleFiles`, `listSourceFiles`, `discoverPackageRoots`,
  `resolveEdgeTsConfig`, `toRelative`, `findRepoRoot` and the `EdgeScope` type. Build a ts-morph
  program yourself from `resolveEdgeTsConfig` and `listSourceFiles` if you need one.

- 4326dc5: New `--boundaries` pass
  (configured by `--boundary-rules`, gated per crossing by `boundary-ledger.json`,
  which grows only through `--accept-crossings`); one gitignore-aware file lister behind
  every pass; `--kinds` entries for `WorkerEntrypoint` / `DurableObject` public
  methods, each carrying `reach` and `guards` (Pothos `authScopes` counts);
  effects matched on the callee's declaration rather than its name; `--graph`
  with analysis flags on; end lines in `--collapse --json`; and a
  `@demlik/code-graph/project` export of `loadEdgeProject`. `--boundaries`
  declares no contract packages by default — list them under `contracts` in
  the rules file (#344).
- 47b49b6: Add lowering stages 2 to 5 to structure-sweep, and expose code-graph's SCC pass as
  `@demlik/code-graph/scc` (#423).

  - **`@demlik/code-graph/scc`** re-exports `stronglyConnectedComponents` and `sccMembers`. No CLI
    flag, JSON schema or config key changes.
  - **Stage 2, lowering** (`lowerStage`, `loweringInput`). Parses a file with `oxc-parser` and
    writes one fact per `return`, per `throw`, and per call under a non-empty
    path condition. Each fact carries atoms with their own spans and a `return` / `throw` / `call`
    outcome. Names are neutral and `console` calls (plus any added logging roots) are stripped. A
    function that does not parse lowers to `unknown` (`undetermined`).
  - **Stage 3, the lexicon** (`resolveStage`, `loadLexicon`, `proposeLexicon`).
    `structure-sweep.lexicon.json` maps an identifier to a `flag`, `entitlement`, `role`, `plan`,
    `setting` or `env` concept. Resolution is deterministic, and the lexicon's fingerprint keys the
    stage. `proposeLexicon` drafts entries through the gate and never writes over the reviewed file.
  - **Stage 4, callee summaries** (`summarize`). Walks the call graph leaves-first by SCC. Each
    summary carries return-value facts and each branch's stage-5 label as a `FactValue`. A caller's
    `=== null` check on a callee's result resolves to the callee's condition, and each SCC's key cites
    its callees' summary digests.
  - **Stage 5, the branch label** (`branchLabelQuestion`, `labelBranches`, `branchLabeller`). Labels
    are `rule`, `defence`, `plumbing` and `could-be-data`, and each criterion has a definition and
    anchoring examples. Jev names the atoms and spans it relies on before it gives the label, and that
    evidence is recorded with the answer. `evaluateAnchoring` compares the flip rate with and without
    the examples.
  - `gate`, `gateAll` and `Asker` take an optional answer type, and `Gated` now carries each item's
    `settled` outcome.

### Patch Changes

- edfac47: `--data` scopes binding aliases lexically (#463).

  An alias such as `const db = c.env.DB` used to leak into every sibling anonymous callback that
  shared its enclosing named function — or, since #460, the whole module — so a second Hono handler's
  own `db` parameter or `const db = c.env.OTHER` could resolve to the first handler's binding. Aliases
  now follow JavaScript's own scoping: every function (arrow, function expression, method, function
  declaration) opens a scope that inherits the one around it, and so does every block, `for` head,
  `switch` and `catch` for its `let`/`const`/class declarations, while a `var` stays with its
  function. A parameter or declaration of the same name shadows the outer alias only where it is in
  scope, so sibling callbacks and sibling blocks each resolve their own `db`, and an outer alias still
  reaches the code a nested block's redeclaration does not cover. Which function holds a site is
  unchanged.

- be60ee2: `--data` no longer drops binding sites silently (#460).

  A call site with no named function around it — a module-scope Hono handler,
  `app.get("/", (c) => c.env.DB.prepare(...))` — used to produce nothing. It now lands in a new
  `unattributed` array on the `DataReport`, carrying its file, line and column, and the human report
  counts it. Every data edge gains a `column`, and edges are deduplicated on it, so two same-method
  calls on one line (a read beside a write in one `db.batch([...])`) stay two edges instead of
  collapsing into the last one. Both fields are additive.

## 0.0.3

### Patch Changes

- `@demlik/code-graph/resolve` resolves. 0.0.2 shipped `exports["./resolve"]` pointing at `./src/resolve.ts`, which is not in the tarball; the export map now points at `dist/` directly instead of relying on a `publishConfig` override only `pnpm pack` applies.
