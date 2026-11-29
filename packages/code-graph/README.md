# @demlik/code-graph

Scan TypeScript to find refactor targets, trace calls, and check architecture rules.
The default scan measures functions and reports possible maintenance problems. Optional
reports cover reachability, storage access, duplicate logic, comments, and git hotspots.

## Invocation

Requires Node.js 20 or later. Install it in the project you want to analyze:

```sh
pnpm add -D @demlik/code-graph
pnpm exec code-graph src
pnpm exec code-graph src --plan
```

The path must be a directory. Paths are relative to where you run the command.

Choose the report you need; these examples use `code-graph` as shorthand for
`pnpm exec code-graph`:

| Goal | Command |
|---|---|
| Rank refactor targets | `code-graph src --plan` |
| Browse files and functions | `code-graph src --tree` |
| Inspect one feature's Ports & Adapters | `code-graph src/orders --hexagon` |
| See who owns a table and who reaches into it | `code-graph . --owners --boundary-rules boundary-rules.json` |
| Inspect one function's callers | `code-graph src --blast example.ts:calculate` |
| Look up a name: where it is declared, whether it is exported, who uses it | `code-graph src --find Order` |
| Save a call graph | `code-graph src --graph --edges --out graph.json` |
| Browse an HTML report | `code-graph src --html --out report.html` |
| Find unreachable functions | `code-graph src --unreachable` |
| Check architecture boundaries | `code-graph . --boundaries` |
| Find churn and complexity hotspots | `code-graph src --hotspots` |
| Find repeated expressions and argument groups | `code-graph src --clones --clumps` |
| Find one record type built in several files and shapes declared twice | `code-graph src --builders --twins` |
| Find a union decided in several files | `code-graph src --branches` |
| Estimate the files involved in adding a closed-set case | `code-graph src --spread` |
| Inspect every member's files for one union or enum | `code-graph src --spread Tag` |

The default scan uses oxc and needs no tsconfig. Call-graph reports use tsgo and require
an accessible `tsconfig.json`. The path controls which files are scanned; `--deep`
changes where the tsconfig is found, without adding files to the scan.

Use `--json` for machine-readable reports and `--out <file>` to save them.
`--clones` and `--clumps` need no tsconfig and never gate. They report syntax
matches for review, including every matching site in JSON. `--clumps` also ranks
repeated call shapes whose reference names differ: positional rows list the
varying argument slots (including options keys), site count and distinct-tuple
count beside the existing exact-name groups. See
[duplication reports](docs/reference/analyses.md#expression-clones-and-data-clumps)
for normalization, size floors and limits.
`--builders` reports named record types constructed inside functions across
files, even when the expressions use different inputs. It excludes port owners
(at least half of their checker-declared properties have call signatures),
including implementations built with identifier or call values.
An object literal is an excluded update only when it spreads an existing value
of its owner type, including that type with optional fields. Spreads of fresh
literals, conditional fields or unrelated objects still count as builds.
Patch owners, whose checker-declared properties are all optional, are also
excluded, including named `Partial<T>` aliases. Builders split by configured
discriminant keys or, when none matches, the first owner-declared property whose
type is a closed string-literal union and whose build value is a literal in it.
Test-support modules such as `src/testing.ts` are excluded by default.
`testFilePatterns` includes `**/testing.*`, `**/*.fixture.*` and `**/*.test-d.ts`.
See the [settings reference](SPEC.md#settings-and-output).
It also excludes component input owners, even when built before being passed:
the first parameter's declared type, its checker-declared property types, and
element types of array or tuple properties (including readonly ones). Components
are function declarations, arrows or function expressions in the analyzed source
whose bodies return JSX, including fragments, parentheses and conditionals.
String-returning functions do not qualify.
It also skips literals made entirely of declared content, such as strings,
templates, JSX and functions, after unwrapping parentheses, `as` and `satisfies`.
With `--boundary-rules <file>`, files matching the rules' `compositionRoots`
globs contribute no builder or branch sites. Twins still include their declarations.
`--twins` reports matching record declarations with at least `minProperties`
property signatures (default `3`), the same setting used by `--builders`.
`--branches` reports named types whose properties are
compared with string literals or switched on in two or more files, with every
site and the files outside the declaring file. These three require accessible
tsconfigs and combine with `--spread` and `--clones`/`--clumps`; all six are
reports, never gates. On this public repository,
`pnpm --filter @demlik/code-graph exec node --import tsx src/index.ts ../tea/src --builders --twins --json`
reported 9 builder groups and 0 shape twins.
`pnpm --filter @demlik/code-graph exec node --import tsx src/index.ts ../tea/src --branches --json`
reported 17 branch groups, 109 branch sites and 87 sites outside the declaring
file. See
[SPEC §16](SPEC.md#16-duplication-reports) for ownership, exclusions, settings and
measurement details.

`--spread` ranks closed string-literal union aliases and enums by `addCost`,
worst first. `enumerators` lists files containing a complete `Record` object,
exhaustive switch, or typed array of members. Each member's `files` lists the
non-test files that name it in a typed use. `spreadMedian` and `spreadMax` are
the median and largest member file counts. The median selects the lower middle
member for an even-sized set, sorting by file count, then member name.
`addCost` counts distinct enumerator files plus that median member's files,
counting overlap once. The declaring literals themselves are excluded.
`--spread Tag` shows every member's files; `--json` includes them for the entire
ranked list. This is a planning view, never a gate, and findings exit 0.
It requires a tsconfig and shares the type reports' test/generated exclusions
and `--duplication-config` settings. With `--boundary-rules`, composition-root
files contribute no uses or enumerators. See [the spread reference](SPEC.md#17-case-spread-planning-view)
for exact counting and scope rules.

The [CLI reference](docs/reference/cli.md) lists every flag, scope rule, and exit code.

## Documentation

Start with the [documentation index](docs/README.md), or go directly to:

- **How-to:** [Enforce architecture boundaries](docs/how-to/enforce-boundaries.md).
- **Reference:** [CLI](docs/reference/cli.md), [analyses](docs/reference/analyses.md),
  [layers](docs/reference/layers.md), [boundaries](docs/reference/boundaries.md),
  and [library API](docs/reference/library.md).
- **Explanation:** [How analysis works](docs/explanation/how-analysis-works.md), including
  what the reports can and cannot establish.

## Working in this checkout

From the workspace root:

```sh
pnpm --filter @demlik/code-graph build
node packages/code-graph/dist/index.js packages/code-graph/src --plan
node packages/code-graph/dist/index.js packages/code-graph --graph --edges --out graph.json
node packages/code-graph/dist/index.js packages/code-graph --html --out report.html
```

This repository has package tsconfigs and no root tsconfig. Run call-graph reports on
a package directory. See [scope rules](docs/reference/cli.md#pass-selection-and-scope)
for other repository layouts.

To run the source directly, without building:

```sh
pnpm --filter @demlik/code-graph exec node --import tsx src/index.ts src --plan
```

That command runs inside the package, so its paths are package-relative.

Run the package checks:

```sh
pnpm --filter @demlik/code-graph typecheck
pnpm --filter @demlik/code-graph lint
pnpm --filter @demlik/code-graph test
pnpm --filter @demlik/code-graph build
pnpm --filter @demlik/code-graph verify:exports
```

[Benchmark findings](bench/FINDINGS.md) record the engine measurements and reproduction commands.
