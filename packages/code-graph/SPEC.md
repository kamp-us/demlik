# `@demlik/code-graph` — Specification

> **Status:** locked design (v2, post-review). This file is the contract. Read it before writing or changing any code in this package. If the code and this spec disagree, the spec wins until this file is changed first.

## 1. Purpose

An **agent-native** tool that walks a TypeScript folder and emits a structured graph an agent reads *before* a refactor — so the agent orients, finds the rot, gets exact coordinates, and knows blast radius without reading every file into context.

The primary user is a coding agent (Claude), not a human. Output is therefore: machine-parseable JSON, **token-efficient by default** (the bare command never dumps the full graph — see §10), and every node addressable by `file:line` so the agent can `Edit` precisely.

It does **not** rewrite code. It reads and reports.

## 2. Usage contract (how the agent uses it)

When sent to refactor folder `X`, the agent's first moves are Bash calls, not Reads:

| Goal | Call |
|---|---|
| Orient — health + worst offenders (first call) | `code-graph X` |
| Ranked refactor targets, re-rankable | `code-graph X --plan [--by rot\|impact\|complexity\|size]` |
| One file's functions + line ranges | `code-graph X --file <f>` |
| Blast radius before changing a signature (intra-package) | `code-graph X --blast <id>` |
| **Cross-package** blast radius (before changing a shared export) | `code-graph X --blast <id> --deep` |
| Where a name is declared, whether it is exported, who uses it (any kind) | `code-graph X --find <name>` |
| Full graph (rarely — large) | `code-graph X --graph` |
| Comment census — how much comment, of what kind, where | `code-graph X --comments` |
| Comment ratio ratchet (a gate) | `code-graph . --comments --ci` |
| What a package publishes, per export subpath (§13) | `code-graph <pkg> --api <map>` |
| What a branch did to it, and does it owe a changeset (§13) | `code-graph <pkg> --api <map> --api-base <rev> [--api-policy <file>]` |
| Does it publish a name nobody recorded, with no changesets or git base (§13.9) | `code-graph <pkg> --api <map> --ci` |

`--blast` requires an unambiguous target; pass the `id` (`file:name`), not a bare name. In default (`package`) scope, blast output is flagged incomplete for cross-package callers (§10).

## 3. Architecture

- **Two engines behind one seam (`src/engine/`).** oxc (`oxc-parser` + `oxc-resolver`) reads syntax and resolves module specifiers; tsgo (`@typescript/native-preview`, its `unstable/sync` API, pinned to one exact build) answers symbol questions. `src/engine/tsgo.ts` is the only module that imports tsgo, and oxc is imported only under `src/engine/` (`seam.test.ts` holds both). No hand-rolled parsing, ever; comment ranges follow TypeScript's leading/trailing rules (`src/syntax/trivia.ts`).
- **Two-pass loading:**
  1. **Cheap pass** — every visible source file parsed by oxc, **no tsconfig**, syntax only. Fills `name, file, lines, loc, commentLines, nestingDepth, complexity, imports`. No checker is started, so this is fast. `provenance.pass = "cheap"`.
  2. **Edge pass** — the target's nearest tsconfig drives module resolution (oxc-resolver) and a tsgo program over that tsconfig's files plus every loaded file. Resolves `calls[]`; `calledBy[]` is derived by **inverting** `calls[]` (never `findReferences`, which forces the whole monorepo into RAM). `provenance.pass = "edges"`. `--boundaries` reads only the import edges and each file's syntax tree (for the impure globals it uses by name, the modules it runs, when a deployable kind is listed the worker bindings it references, when B15 is listed the first form of an entry file that is not a named re-export, when a read allowance is declared the first data write of each driven file it lists, and when a table kind is listed the tables it passes to `insert`, `update` or `delete` and the drizzle table constructors it calls) and, for a deployable kind or a read allowance, the wrangler configs, read once, so it never starts tsgo.

**The edge pass is opt-in.** Only `calls`/`calledBy`/`importedBy`/`callChainDepth`, declaration `uses` (C6) and the smells `high-fan-in` + `deep-call-chain` require it. It runs when **any** of these is passed: `--blast <id>` (required — blast radius is a callers query), `--find <name>` (its answer carries uses), `--deep` (implies edges + monorepo scope), or `--edges` (opt-in; makes summary/plan/smells/graph include edge data + edge smells). With no flag the run stays cheap/fast (cheap-pass smells only, plus `directory-sprawl` which needs no type info — see §8-C4).
- **Node→id map.** Function enumeration (A1) runs on oxc's tree; the edge pass joins each function to its node in tsgo's tree by TypeScript start position and node kind, once, and every rule that reads a symbol resolves through that `tsgo Node → FunctionNode.id` map (C1).
- **Determinism:** **every** array in the output is sorted by a total order and deduped; JSON is serialized with sorted object keys. No `Date`, no random. Same input → same bytes. (Sort keys per array type in §6/§8.)

## 5. Data schema (the contract)

Defined once in `schema/` with zod, re-exported by the `schema.ts` barrel so every consumer still writes `./schema.js` (#4846). **Single sources of truth:**
- Every node `file`/`dir` key is **relative to the analyzed root** (the folder passed to `code-graph`), NOT the repo root. `graph.root` is that analyzed root expressed relative to cwd; join a key with the analyzed root to recover its absolute path.
- The **repo root** is `findRepoRoot(<analyzed root>)` (`extract/project.ts`), the first of these that exists, each searched upward before the next is tried: the nearest ancestor with `pnpm-workspace.yaml`; the nearest ancestor whose `package.json` has a `workspaces` key (a `package.json` that is not valid JSON does not count); the nearest ancestor with a `.git` directory or file; the analyzed root itself. Every ledger and ceiling file sits there, whichever folder a run analyzes.
- Threshold **defaults** live only on the zod schema via `.default(n)`. `thresholds.ts` does not exist as a second copy — the default object is `ThresholdsSchema.parse({})`.
- `SmellKind` is **derived** from the rule table: `type SmellKind = keyof typeof RULES`. The schema's kind enum and `rules.ts` cannot drift.

```ts
type SmellKind =
  | "long-function" | "deep-nesting" | "high-complexity" | "dense-undocumented"
  | "big-file" | "high-fan-in" | "deep-call-chain" | "directory-sprawl";
//  ^ derived as keyof typeof RULES; listed here for reference only.

// target is tagged AND directly addressable — no consumer re-derives the kind.
type SmellTarget =
  | { type: "function"; id: string; file: string; startLine: number }
  | { type: "module"; file: string }
  | { type: "directory"; dir: string };

type Smell = {
  kind: SmellKind;
  target: SmellTarget;
  value: number;             // measured value
  threshold: number;         // threshold it exceeded
  severity: "warn" | "high"; // "high" when value >= 2 * threshold, else "warn"
};

type FunctionKind =
  | "function" | "method" | "constructor"
  | "getter" | "setter" | "arrow" | "function-expression";

type CallSite = { calleeId: string; line: number; constArgs: string[] };  // calleeId may be `external:${name}`
type CallerSite = { callerId: string; line: number };  // line = where the caller calls this fn

type FunctionNode = {
  id: string;            // `${file}:${name}`; on within-file name collision, `${file}:${name}#${ordinal}`. Stable WITHIN a run.
  name: string;          // A2
  kind: FunctionKind;
  file: string;          // relative to the analyzed root (join with graph.root for absolute)
  startLine: number;
  endLine: number;
  loc: number;           // B1
  commentLines: number;  // A4 (the function's own leading + inner comment lines)
  nestingDepth: number;  // B2
  complexity: number;    // B3
  isExported: boolean;
  isTest: boolean;       // A3
  // The three call-graph fields are computed TOGETHER (one edge pass), so they
  // live or die together: ONE block, `null` in the cheap pass (edges not
  // computed), a populated object in the edge pass. There is no `calls: []` /
  // `callChainDepth: 0` that reads as "measured leaf, isolated" when edges were
  // never run — `edges: null` is the honest "unknown" (Nullable Is Two Functions).
  edges: {
    calls: CallSite[];      // edge pass; calleeId may be `external:${name}`
    calledBy: CallerSite[]; // edge pass; inverted from calls — ONE entry per call SITE
                            //   (self-recursion lists the fn itself N times; see fanIn below)
    callChainDepth: number; // C5; a real measured number (a genuine leaf = 0)
  } | null;                 // null = cheap pass (edge pass did not run)
  smells: Smell[];
  // Present ONLY on a `--headers` run (A5) and ABSENT otherwise — not `null`, unlike
  // `edges`: the field is opt-in output, not an uncomputed measurement, and a run
  // without the flag prints byte-for-byte what it printed before the field existed.
  header?: {
    text: string;           // the declaration header, a verbatim slice of the file (A5)
    overloads: { startLine: number; text: string }[];  // source order; [] when none
  };
};

type ModuleNode = {
  file: string;          // relative to the analyzed root (join with graph.root for absolute)
  loc: number;           // lines a person counts: the empty text after a final newline is not one
  commentLines: number;  // ALL comment lines in the file (functions' counts are subsets of this)
  functionIds: string[];
  imports: string[];     // raw module specifiers
  importedBy: string[];  // analyzed-root-relative files importing this one; edge pass only
  isTest: boolean;
  smells: Smell[];
};

type DeclarationKind = "type-alias" | "interface" | "enum" | "class" | "constant";
//  ^ never a FunctionKind, so a kind alone says which node set a node belongs to.

type UseKind = "export" | "import" | "type" | "value";

type UseSite = {
  file: string;
  line: number;
  kinds: UseKind[];   // C6; how the name is used on that line; unique, sorted, never empty
  members: string[];  // C6; the property names read straight off the name there; unique, sorted
};

type DeclarationNode = {
  id: string;            // `${file}:${kind}:${name}`; a same-kind, same-name repeat in one file (a merged
                         //   interface or enum) appends `#${ordinal}` in source order. The `kind:` segment
                         //   keeps it apart from every FunctionNode id and from a merged partner of
                         //   another kind (`interface Foo` + `const Foo`).
  name: string;          // `default` for an anonymous `export default class`
  kind: DeclarationKind;
  file: string;          // relative to the analyzed root
  line: number;          // the line of the declaration's first token (`export` included; for a
                         //   constant past its statement's first declarator, its own name)
  isExported: boolean;
  isTest: boolean;
  uses: UseSite[] | null; // C6; edge pass only. `null` = the edge pass did not run (or the node did
                          //   not join tsgo's tree), never `[]`, which reads as measured-unused
};

type DirectoryNode = {
  dir: string;           // directory relative to the analyzed root
  fileCount: number;
  functionCount: number;
  files: string[];
  smells: Smell[];
};

type Thresholds = {      // every field `.default(n)` in the schema — see SSOT note above
  longFunctionLoc: number;  // 60
  deepNesting: number;      // 4
  highComplexity: number;   // 10
  bigFileLoc: number;       // 400
  highFanIn: number;        // 10
  deepCallChain: number;    // 5
  directorySprawl: number;  // 10
};

type PlanRow = {
  id: string; file: string; startLine: number; endLine: number;
  score: number;
  // fanIn / calledByCount are `null` (UNKNOWN) when the edge pass did not run
  // (provenance.pass === "cheap") — never 0, which would read as measured-uncalled.
  // fanIn = count of DISTINCT caller functions, EXCLUDING the fn's own self-recursion
  //   (NOT calledBy.length — that's call SITES; a self-recursive fn would inflate).
  components: { smells: number; complexity: number; fanIn: number | null }; // why it ranked
  loc: number; complexity: number; calledByCount: number | null;
  smells: Smell[];
};

type Provenance =
  | { pass: "cheap" }
  | { pass: "edges"; tsConfig: string; scope: "package" | "deep" };

type Summary = {
  health: "healthy" | "rough" | "rotten"; // §5 health band
  fileCount: number;
  functionCount: number;
  smellCount: number;
  highSeverityCount: number;
  worstFile: string | null;        // highest module smell weight
  worstFunction: string | null;    // top PlanRow id
  topTargets: PlanRow[];           // top 10 by current ranking
  parseFailures: string[];         // surfaced here, not buried
};

type Graph = {
  root: string;                    // folder analyzed, relative to cwd; all node `file`/`dir` keys are relative to THIS root
  provenance: Provenance;
  thresholds: Thresholds;
  summary: Summary;
  // The opt-in reports (crossRuntime, reachability, clusters, interfaceWidth, data) sit here too,
  // each `null` unless its pass ran. `data` is the --data table: one DataEdge per call site on a
  // D1 / Durable Object / KV / R2 / queue binding (docs/reference/analyses.md#storage-access).
  data: DataReport | null;
  functions: FunctionNode[];
  declarations: DeclarationNode[]; // A1's second set; sorted by (file, line, kind, id). In every
                                   //   graph, cheap or edge; no summary, plan or smell reads it
  modules: ModuleNode[];
  directories: DirectoryNode[];
  smells: Smell[];                 // flattened, all smells
  stats: {
    fileCount: number;
    functionCount: number;
    totalLoc: number;
    totalCommentLines: number;     // = sum of ModuleNode.commentLines (no double-count)
    smellCount: number;
    parseFailures: string[];
  };
};
```

**Health band (`health.ts`):** `rotten` if `highSeverityCount > 5` OR `smellCount / max(fileCount,1) >= 1.0`; `healthy` if `highSeverityCount === 0` AND `smellCount / max(fileCount,1) < 0.3`; else `rough`.

**`--thresholds <file>` is a parse boundary (Parse-Don't-Validate):** the override file is parsed through `ThresholdsSchema.partial()` and the parsed result merged over defaults. A typo'd key or wrong-typed value is a parse error, not silent corruption. No `as`, no raw `JSON.parse` into `Thresholds`.

## 6. Extraction semantics

### A1 — what gets a node
Two node sets, widened from "named callables only" on the founder's ruling (https://github.com/kamp-us/demlik/issues/599#issuecomment-6102379297): function nodes exactly as below, and declaration nodes for the top-level declarations that are not functions.

**Declaration nodes (`DeclarationNode`, §5).** One per **top-level** statement of a loaded file (a direct child of the file, or of its `export` / `export default` wrapper) of kind: type alias (`type-alias`), interface (`interface`), enum and `const enum` (`enum`), class and abstract class (`class`), and each `const` declarator whose binding is a plain identifier (`constant`). A `declare` form counts as its plain form (`declare class`, `declare const`). Not a node: a `const` bound directly to an arrow or function expression (it is already a function node, so no name gets two), a destructured `const`, `let` / `var` / `using`, anything inside a function, class, `namespace` / `module` or `declare global` block, `export default <expression>`, and a function or overload signature (functions are the other set). Merged declarations stay one node each (`interface Foo` twice; `interface Foo` + `const Foo`). `isExported` is true when the statement carries `export` / `export default` or the file exports the name from its own top level (`export { Foo }`, `export default Foo`, `export = Foo`). Discovery is syntax only and runs in the cheap pass; uses are C6's. No metrics, smells, or header text.

**Function nodes.** Include: function declarations, class methods, constructors, get/set accessors, and arrow / function-expressions **assigned to a name** (variable, property, default export). **Exclude** anonymous inline callbacks (`arr.map(x => …)`) from the function list — but still count their nodes toward the **enclosing** function's `nestingDepth` and `complexity`. **Also exclude overload signatures and ambient/bodyless declarations** (`node.isOverload()` or `!node.hasBody()` on a `FunctionDeclaration`/`MethodDeclaration`): only the **implementation** (the one with a body) is enumerated, so a caller resolves to the real function — not to a phantom `loc:1` first signature — and calls to ambient stubs become honest `external:*`. The rule covers every class member, not only methods: a bodiless **constructor** (an overload signature, or one in a `declare class`) and a bodiless class **get/set accessor** (`abstract`, or in a `declare class`) are not nodes either. **One exception, kept on purpose:** an interface's `get` / `set` signature is a node although it has no body, because it is the only declaration of that accessor. (An overload's text is still reachable, as the implementation's `header.overloads` on a `--headers` run — A5 — never as a node.) One `forEachDescendant` pass switching on `node.getKind()`. Record each node in the node→id map (§3).

### A2 — name resolution
- Named node → its name.
- Arrow/fn-expression → parent `VariableDeclaration.getName()` or `PropertyAssignment` name.
- `id` collisions within a file resolved by a stable **within-file occurrence ordinal** (`#0`, `#1`, … in source order), not by start line (so ids don't churn when lines shift).

### A3 — file filters
Include `**/*.{ts,tsx}`. Exclude `**/*.d.ts`, `node_modules`, `dist`, `.next`, `**/__generated__/**`, `*.gen.ts`. Files matching `*.test.ts(x)` / `*.spec.ts(x)` / `*.test-d.ts(x)` / `*.spec-d.ts(x)` / `*.type-test.ts(x)` are **included** but tagged `isTest: true`.

### A4 — comment-line counting (no double-count)
Source of truth: **`Node.getLeadingCommentRanges()`** (already includes JSDoc, so JSDoc is NOT added separately) **PLUS `Node.getTrailingCommentRanges()`** for comments inside the span. A trailing `// x` after code on the same line (e.g. on a branch) is invisible to the leading ranges, so it MUST be gathered too — otherwise a fully-commented complex function reports `commentLines: 0` and fires a false `dense-undocumented`. Both leading and trailing ranges fold into the SAME dedup-by-physical-line set. Count distinct physical lines spanned by those ranges plus inline `//` / `/* */` ranges inside the node span; dedup overlapping/consecutive line ranges so `// a\n// b` = 2 and a 5-line block = 5, never more.
- `FunctionNode.commentLines` = comment lines attributable to that function (its leading ranges + leading-and-trailing ranges inside its span).
- `ModuleNode.commentLines` = **all** comment lines in the file (the file total; function counts are subsets).
- `stats.totalCommentLines` = sum of `ModuleNode.commentLines` (never sum of functions — avoids double counting).

### A5 — function headers (`--headers` only; `syntax/headers.ts`)
One rule for every function kind (declaration, method, constructor, getter, setter, arrow, function expression, default-export function):
- **The text is a verbatim slice of the file** — never reformatted or normalized.
- **It starts where `startLine` places the node.** An exported declaration's `export` / `export default` is included, as are a member's modifiers (`static`, `async`, accessibility, `get` / `set`). An arrow or function expression starts at its own first token (`async`, `<T>`, `(` or `function`), not at the binding that names it — the binding's name is the node's `name`.
- **It ends at the last token before the body**, so it holds the name, type parameters, parameters and return type as written and no part of the body. An arrow's header therefore ends on its `=>`, whether the body is a block or an expression. Whitespace and comments between that token and the body are not part of it.
- **No leading comment or JSDoc** — a comment above the function sits before the node's start and is never part of the header. Comments *inside* the header (between parameters, say) stay, because the text is verbatim.
- **A node with no body** (an interface `get`/`set`, a bodiless member) runs to its end, less the closing `;` or `,`.
- **Overloads** — on a bodied function declaration, method or constructor, `overloads` lists the unbroken run of same-named bodiless signatures directly above it (for a method: same name, same `static`-ness, same kind), in source order. Each carries its own `startLine` (its `export` included) and its text by the same rule, less the closing `;`. The comments between overloads are not part of any. Every other node lists `[]`. A1 still holds: an overload signature is **never** a node — this field is the only place one appears.

## 7. Metrics

| Field | Rule |
|---|---|
| **B1 LOC** | `endLine − startLine + 1`. JSDoc is already excluded from a declaration's start position (verified), so no flag is needed; leading `//` comments do **not** count toward LOC. |
| **B2 nestingDepth** | Max block-nesting depth **within this function's own lexical body only**. Depth accounting **stops at a named-callable boundary**: a nested *named* function is its own `FunctionNode` and does not inflate the parent. Only anonymous inline callbacks contribute to the enclosing function. Depth-increasing nodes: `Block` under `IfStatement`, `For/ForIn/ForOf/While/Do`, `SwitchStatement`, `CatchClause`, anonymous-callback bodies. |
| **B3 complexity** | `1 + ` count of: `IfStatement`, ternary (`ConditionalExpression`), `For/ForIn/ForOf/While/Do`, each `CaseClause` (not `default`), `CatchClause`, and each `&&` / `\|\|` / `??` token. (Counts `??`; this is *not* identical to ESLint's `complexity` rule — exact token list is the contract.) Anonymous callbacks inside the body count toward this function. |

`nestingDepth` and `complexity` are computed in the **same** AST walk.

### Plan ranking (`plan.ts`, `--plan`)
Deterministic. Default axis `--by rot`: sort descending by `(1) smells.length, (2) complexity, (3) fanIn`, tiebreak `(file, startLine, id)` — the `id` final tiebreak makes the order total (two functions sharing a `(file, startLine)` are impossible in practice, but `id` guarantees a single deterministic ordering regardless). Other axes: `--by impact` = `fanIn` first; `--by complexity`; `--by size` = `loc`. `fanIn` = distinct caller functions excluding the fn's own self-recursion (**not** `calledBy.length`, which counts call sites — a self-recursive fn would otherwise rank as a phantom hub). Every `PlanRow` carries `components` so the agent can re-rank itself, and `file`/`startLine`/`endLine` so it can act without a second call. `--plan` answers **"where's the rot,"** `--by impact` answers **"what's risky to change."**

**fanIn is unknown without the edge pass.** In the cheap pass `calledBy` is not computed, so `fanIn`/`calledByCount` render as `null` (JSON) / `—` (human), never `0` — `0` would read as "measured uncalled" (the *Nullable Is Two Functions* trap). The `rot`/`complexity` scores therefore DROP the fanIn term in cheap mode (it coalesces to 0). **`--by impact` requires the edge pass** — if requested without `--edges`/`--deep`/blast having run, the CLI refuses cleanly (one-line stderr, non-zero exit) rather than return a degenerate all-fanIn-null ranking.

## 8. Edges

| # | Rule |
|---|---|
| **C1 calls[]** | `funcNode.getDescendantsOfKind(CallExpression)` → `.getExpression().getSymbol().getDeclarations()`. From the resolved declaration, climb to the enclosing named callable per A1/A2, then look it up in the **node→id map** (§3). Record `{ calleeId, line, constArgs }`. Unresolved/external → `calleeId: "external:${name}"`. `constArgs` are the **named constants** this call site passes: identifiers bound at module scope in the calling file (import binding or top-level `const`) whose name is also declared somewhere in the loaded set as a `const` with a literal initializer. A bare callee identifier and an object-literal property NAME are not arguments and never count. High-confidence-but-incomplete (misses dynamic dispatch, `any`, higher-order). |
| **C2 calledBy[]** | Inverted from all `calls[]` within the loaded set: **one entry per call SITE** — each caller contributes `{ callerId, line }`, and a self-recursive function appears in its own `calledBy` once per recursive site (kept so `--blast` can point at every line). No `findReferences`. **`fanIn`/`calledByCount` derive from this as the count of DISTINCT `callerId`s excluding the fn's own id** — never `calledBy.length` (see §7, §8 `high-fan-in`). |
| **C3 scope** | **Default `package`:** load target folder's nearest `tsconfig.json`; `calledBy` complete within that package. **`--deep`:** load whole monorepo (root tsconfig) for cross-package `calledBy`. `--deep` parses + type-resolves every workspace file: expect tens of seconds and high RAM on this monorepo; it is the heavy path, used on demand only. **One run, one tsconfig:** every file of a run is read with the tsconfig that run picked, so a root run or a `--deep` run does not read a package's own `paths`, and an import only the file's nearest `tsconfig.json` resolves gives no use site and no call edge (`calledBy` and `--blast` miss it). `--unreachable` treats the uses of every export in the file that import lands on as unknown (§10). |
| **C4 directory-sprawl** | Group source files by their **directory** (`dirname` of the analyzed-root-relative path). No naming convention. `DirectoryNode.fileCount`/`functionCount` per dir. (Replaces the unbuildable entity-based grouping.) **Cheap-pass:** this only needs the file list grouped by directory — no type info — so directories are built and the `directory-sprawl` smell is evaluated in the default (cheap) pass, not the edge pass. |
| **C5 callChainDepth** | Longest path in the call graph through this node, on the **callees** side. Cycles (recursion / mutual recursion) are collapsed via **strongly-connected-component condensation**, then longest path is computed on the resulting DAG in topological order, O(V+E). `external:*` nodes are excluded from the chain. A node inside a cycle inherits its SCC's collapsed depth. |
| **C6 declaration uses** | Edge pass only (`DeclarationNode.uses` is `null` in the cheap pass). Each declaration node joins tsgo's tree by `(kind, name, ordinal of that pair in source order)` over the file's top-level statements, read the same way on both sides; one that does not join keeps `uses: null` and is named in a stderr warning. A **use** is any identifier in a loaded file whose symbol — after following import and export aliases to the end (`getAliasedSymbol`), and for a `{ X }` shorthand property the value it reads — has the declaration among its declarations, except the declaration's own name. So import and re-export specifiers count (`import { X as Y }` and `export { X } from`), as do type positions, value positions, `new X()`, `extends` / `implements`, `typeof X`; a same-named local in another scope resolves to its own symbol and does not. A merged symbol's use counts for each of its declaration nodes. Only identifiers spelled like a declaration name or like a local an import binds are sent to the checker (only those can resolve to a top-level declaration), so the cost stays one batched symbol query per file. One `UseSite` per (file, line); sorted by (file, line). **Each site says how the name is used there.** `kinds` holds one kind per identifier on that line, decided by the identifier's nearest ancestor that settles it: an import specifier, a default or namespace import binding or an `import x = …` is `import`; an export specifier, or `export default X` / `export = X` whose whole expression is the name, is `export`; a heritage clause is `value` for a class `extends` and `type` for `implements` and for an interface `extends`; an expression with type arguments (the `Base<T>` of a heritage clause, or an instantiation expression `f<string>`) settles nothing, so the walk goes on past it; any other type node (a type reference, a `typeof X` type query, the type of `as` and `satisfies`, a type argument) is `type`; everything else, the JavaScript `typeof x` operator included, is `value`. A type argument inside a heritage clause (`extends Base<T>`) is `type` for `T`: its own type reference settles it first. `members` holds the name of each property read straight off the name on that line with dot access, `X.parse(…)` → `parse`, or off `ns.X` when the name is reached through a namespace import. A wrapper that leaves the value as it is does not hide the read: parentheses, `X!`, `X as T`, `<T>X` and `X satisfies T` are looked through, by TypeScript's own `isOuterExpression`, so `(X).parse(…)` and `X!.parse(…)` give `parse` too. Only the first property of a chain is listed, never an element access (`X["a"]`), and never a qualified name (`X.Y` in a type annotation or in `typeof X.Y`); a dotted name in a heritage clause (`extends X.Y`, `implements X.Y`) is a property access and lists `Y`. **What the two lists cannot say:** a member is a dot access in the syntax, whatever is done with it, so `X.parse = f`, `delete X.parse` and `const p = X.parse` list `parse` as `X.parse(…)` does: a listed member says the property is touched on that line, not that it is called. And they describe the line, not where the value goes next. A name passed as an argument (`validate(X)`), bound to another name (`const s = X`), destructured or spread is a `value` use with no members, and in `X.optional().parse(…)` only `optional` is listed, so no `parse` member is not proof that nothing parses with it. Both lists are unique and sorted in code-unit order (`Array.prototype.sort()` with no comparator). Only loaded files are walked, so in either scope a use outside the analyzed directory is not seen. |

## 9. Smells (`rules.ts` — the SSOT keyed table)

`RULES: Record<SmellKind, { describe, threshold, evaluate }>`. `SmellKind = keyof typeof RULES`. Adding a smell = one entry; the schema enum and renderers derive from it.

| Smell kind | Rule | Default threshold key | Target |
|---|---|---|---|
| `long-function` | `loc > t.longFunctionLoc` | 60 | function |
| `deep-nesting` | `nestingDepth > t.deepNesting` | 4 | function |
| `high-complexity` | `complexity > t.highComplexity` | 10 | function |
| `dense-undocumented` | `complexity > t.highComplexity && commentLines === 0` | (reuses highComplexity) | function |
| `big-file` | module `loc > t.bigFileLoc` | 400 | module |
| `high-fan-in` | `fanIn > t.highFanIn` (fanIn = distinct callers excl. self-recursion, **not** `calledBy.length`) | 10 | function |
| `deep-call-chain` | `callChainDepth > t.deepCallChain` | 5 | function |
| `directory-sprawl` | `fileCount > t.directorySprawl` | 10 | directory |
| `dependency-cycle` | member of a VALUE-import SCC of size `> t.dependencyCycle` — a runtime `A→B→…→A` cycle; **`typeOnly` edges excluded** (a type-only cycle is runtime-erased, harmless) | 1 (flag size ≥ 2) | module |
| `cross-boundary-import` | value out-edges leaving the module's boundary `> t.crossBoundaryImports` (boundary = the module's **owning package** — its nearest workspace-member `package.json` dir (every visible `package.json` dir without a workspace manifest), discovered from the workspace layout, #2446) | 0 (any crossing) | module |

> **`render/` and `extract/` directory-sprawl gate:** `render/` holds one renderer per CLI output mode, and `extract/` holds one parser/scanner per extraction concern (cohesion, not sprawl) — both exceed the default `directorySprawl` (10). `selfcheck.thresholds.json` bumps `directorySprawl` to 16 for the self-gate ONLY — the shipped default is unchanged, and the number has not moved since. A feature that would push `render/` or `extract/` past it owns a DIRECTORY instead (`layers/`, `collapse/`, `hotspots/`, `env-keys/`, `schema/`): the fix for a full drawer is another drawer, never a bigger number (#4846).

`severity`: `"high"` when `value >= 2 * threshold`, else `"warn"` — **except** the two coupling smells, whose thresholds (1 / 0) make `2 * t` a degenerate band: `dependency-cycle` is `high` for a tangle of ≥ 4 modules, `cross-boundary-import` `high` for ≥ 5 crossings, else `warn`.

**Pass split.** `high-fan-in`, `deep-call-chain`, **and the two coupling smells** (`dependency-cycle`, `cross-boundary-import`) are **edge-pass** smells — coupling reads the resolved+tagged `importEdges` (the module import graph, #2437/#2441), which only populate once the edge pass has run (§3); on a cheap run their facts are `null` (no data, no claim). Every other smell — including `directory-sprawl` (it needs only the directory file-count, no type info, §8-C4) — is a **cheap-pass** smell and fires on the default run. The coupling smells flag members/sources on the flat `Smell[]`; `--smells` (human) adds a **Coupling** section that lists each cycle's members, the cross-boundary edges grouped source→target, and the worst-coupled modules ranked (cycle membership + crossing count), so the import graph the audit found write-only (Discussion #2400) is finally read. The section respects the same thresholds (`dependencyCycle` / `crossBoundaryImports`) the flat smells use, so raising a threshold hides the below-threshold detail here too (#2446).

**Boundary = the owning package (#2446).** A module's boundary is the nearest package root (`discoverPackageRoots`): a visible `package.json` directory selected by the repo's `pnpm-workspace.yaml` `packages`, or the root `package.json`'s `workspaces` (array or Yarn object form) when there is no pnpm manifest. Workspace patterns are matched as pnpm matches them; the repo root package and analyzed root are always included. An empty pnpm manifest or one without `packages` includes only the root package. Malformed workspace declarations throw naming the file. Without a workspace manifest, every visible `package.json` directory is still a package root. A fixture manifest outside the workspace patterns is neither a B11 library nor a B19 package boundary. So a **cross-boundary edge crosses a PACKAGE**, the meaningful signal. Consequence to know: a **single-package scoped run** (e.g. `code-graph --edges services/foo/src`) has one boundary, so it reports **zero** cross-boundary edges even when subdirs import each other — that is correct, it is all one package. Real cross-**package** coupling surfaces at a **repo-root** run or `--deep`, where each package is its own boundary. (The v1 per-dir boundary inflated the count — 69 intra-package edges on `audit-agents/src` — by treating every top-level dir/file as a boundary.)

## 10. CLI surface

```
code-graph <path> [flags]
```

**Every mode is one row.** `modes/table.ts` holds one row per flag, in the order a run answers: its flag text, its help line, its kind (`gate`, `report`, `view`, or `option` for a flag that rides a mode), the passes it asks of the analysis (`implies`: edges, kinds, reach, the type checker, …), what it needs, and its runner. The compiler refuses a row that lacks a fact its kind needs, and `Opts`, `--help`, the one-gate rule, the edge-pass need and the refusals below are all read from the rows (`modes/decide.ts`), so a new mode is one row and its runner. `decide(given)` is a pure function of the flags the command line gave: a refusal, or the mode that answers.

**A flag that rides a mode, given without it, exits 2.** One stderr line names the flag and the mode it needs, and says nothing was written: `--accept-crossings` needs `--boundaries`; `--write-ceilings` needs `--comments` or `--collapse` (`--boundaries --write-ceilings` keeps its own retired-flag line); `--accept-dead` needs `--unreachable`; `--dead-only` needs `--unreachable --ci`; `--reason` needs a mode that records one (`--boundaries`, `--unreachable`, `--accept-smells`, `--api`); `--duplication-config` needs a duplication view; the `--api` flags need `--api`. A flag of the `--api` grammar is refused before every other check; the rest are refused after the one-gate rule and the duplication rule below, so a command that breaks two rules reports the one met first.

**A run takes one gate.** The modes below answer in the table's order, except that an armed gate answers before any report or view, and each returns, so a second gate would never run and a green would say nothing about it. `modes/decide.ts` decides this from the flags alone, before any ledger or ceilings file is read, and exits 2 with one stderr line naming the flags: two of `--layers`, `--boundaries`, `--comments`, `--collapse` and `--unreachable` when a run also carries `--ci`, `--write-ceilings`, `--accept-crossings` or `--accept-dead` (`--layers` counts without them, since it always gates), or `--hexagon`, `--owners` or `--env-keys` beside any such gate, plain `--ci` or `--accept-smells`, or `--owners` beside `--hexagon` or `--env-keys` (it is the one report that takes no other mode). A `--ci` riding one named gate is not a second gate. The API ledger's `--api <map> --ci` and `--api <map> --accept-api` answer before this check and refuse any other gate flag with their own line (§13.9), so they keep to one gate too, and so do the doc gate's two runs (§13.11). Two report flags in one run, such as `--cycles --kinds`, are not refused: one report is dropped and no gate is lost.

| Flag | Behavior |
|---|---|
| (none) | **`Summary`** as JSON: health band, counts, worst file/function, top-10 targets (with coordinates), parse failures. The orientation block — never the full graph. |
| `--graph` | Full `Graph` as compact JSON to stdout (the large dump, on demand) |
| `--plan [--by rot\|impact\|complexity\|size]` | Ranked `PlanRow[]` (human table, top 20). `--json` → full `PlanRow[]`. fanIn shows `—`/`null` unless the edge pass ran; **`--by impact` without edges is refused** (clean stderr, non-zero exit) — it needs the call graph |
| `--smells` | All smells grouped by kind (human). `--json` → `Smell[]` |
| `--tree` | Indented `file → function  L12-48  loc=36 cx=8 nest=3 [smell markers]` |
| `--hexagon` | One feature's Ports & Adapters inventory (§14), human text; `--json` for data |
| `--owners --boundary-rules <file>` | Who owns each table, binding and technology of every scope the rules file declares at or under the analyzed path, who reaches into it, and which writes it could not follow (§15): human text; `--json` for data. A view, never a gate: exit 0 whatever the scopes hold, 2 only where `--boundaries` would refuse to start. Adds no rules-file key and reads and writes no ledger |
| `--file <f>` | One module + its functions only. Warns if `<f>` is in `parseFailures` |
| `--blast <id>` | Direct + transitive callers of `<id>`: list of `{ callerId, file, line, depth }` + `callChainDepth`. **Lists DISTINCT external callers only** — the target's own self-recursion is excluded from `callers` (so `callers.length` equals the target's `fanIn`) and surfaced separately as `recursiveSelfCalls` (count of self-call sites), shown as a `recursive: N self-calls` note in the human render. If a **bare name** matches >1 function, prints all candidate ids and exits non-zero. Output carries `scope`; in `package` scope sets `crossPackageCallersOmitted: true` and warns to re-run with `--deep` |
| `--find <name>` | Name lookup over both node sets (§6 A1): every `FunctionNode` and `DeclarationNode` whose `name` is exactly `<name>`, printed as JSON `{ name, scope, matches }` (`--pretty` indents it). Each match is `{ id, name, kind, file, line, isExported, uses }`, sorted by (file, line, id); `line` is a function's `startLine` or a declaration's `line`. A declaration's `uses` are C6's; a function's are its `calledBy` sites as `{ file, line, kinds: ["value"], members: [] }` (the caller's file), one per (file, line): a call is a value use, and one shape serves both node sets. **Several matches are data, not an error:** exit 0 whatever the count, and no match prints `matches: []` with a stderr warning. Runs the edge pass (like `--blast`) |
| `--edges` | Opt-in edge pass at `package` scope (§3): summary/plan/smells/graph include `calls`/`calledBy`/`importedBy`/`callChainDepth` and the edge smells (`high-fan-in`, `deep-call-chain`). Without it (and without `--blast`/`--deep`) the run stays cheap. |
| `--deep` | Edge pass loads the whole monorepo (C3); implies `--edges` at `deep` scope |
| `--headers` | Every `FunctionNode` in the JSON (`--graph`, `--file <f> --json`, `--tree --json`) carries `header`: its declaration header as written and its overload signatures with their start lines, by the §6-A5 rule (starts where `startLine` places the node, ends at the last token before the body, an arrow's on `=>`, no leading comment). Overloads appear only through this field; they are never nodes (§6-A1). Rides either pass. Without the flag `header` is absent and every output is unchanged |
| `--clones`, `--clumps` | Opt-in duplication reports (§16), combinable in one run. Reuse the loaded oxc syntax and graph; no tsconfig required. Existing views, collapse JSON, and gates are unchanged |
| `--builders` | Named record types built inside functions in two or more files (§16), report only; requires a tsconfig for each scanned source file |
| `--twins` | Matching non-generic record declarations in two or more files (§16), report only; requires a tsconfig for each scanned source file |
| `--branches` | Named types branched on in two or more files (§16), report only; requires a tsconfig for each scanned source file |
| `--spread [name]` | Files involved in adding a closed-set case (§17), ranked by `addCost`; optional exact union or enum name; planning view, requires a tsconfig |
| `--duplication-config <file>` | Strict partial duplication settings (§16), with schema-owned defaults; requires `--clones`, `--clumps`, `--builders`, `--twins`, `--branches` or `--spread` |
| `--html` | Emit a self-contained HTML report (human view — header + hotspot treemap + hub call-graph + sortable top-targets table; see `HTML-VIEW.md`). **Implies the edge pass** (the call-graph section needs `calls`). Pair with `--out <file>` to write the report directly (banner-safe); never an agent surface |
| `--out <file>` | Write the view payload straight to `<file>` via `fs.writeFileSync` instead of stdout. The **banner-safe** artifact path (#1761): under the `pnpm code-graph` wrapper, pnpm's run banner lands on stdout, so `… --html > report.html` prepends the banner to the file — `--out` sidesteps stdout entirely, so the file carries only the document. Applies to every view (`--html`, `--graph`, `--smells`, `--plan`, `--tree`, `--file`, `--blast`, default summary). A one-line `wrote N bytes to <file>` confirmation goes to **stderr**, never the file |
| `--comments` | Comment CENSUS. Every comment range from `extract/metrics.ts`'s `collectModuleCommentRanges` (the SAME walk `ModuleNode.commentLines` counts — the census total and `stats.totalCommentLines` are one computation) gets exactly ONE bucket, first match wins: `pragma` → `license` → `marker` → `commented-out-code` → `banner` → `file-header` → `docblock` → `block` → `inline`. Each bucket rolls into exactly one CLASS via `classOf` (an exhaustive switch, so a tenth bucket cannot skip the question): **`mechanical`** = `banner` + `commented-out-code` (removable with no judgment), **`protected`** = `pragma` + `license` + `marker` (never touch), **`prose`** = the rest (the volume — a comment carrying rationale is not a defect, and the tool passes no verdict on it). The three classes partition `commentLines`. Lines are attributed to the FIRST range covering them, so per-bucket lines partition the file's comment lines exactly. Rolled up by bucket, by package scope (`discoverPackageRoots`, longest match), and by file, ranked by comment lines descending, tiebroken on path. Human view caps files and scopes at 20; `--json` emits the whole `CommentCensus`. Report only. Standalone (cheap pass, no Graph) |
| `--comments --ci` | Comment RATCHET over the SAME `CommentCensus` (`comments/gate.ts` owns the one load — no mode recomputes a ratio). Each scope's `ratio`, expressed in percentage points at 1 dp, is compared to `comment-ceilings.json` at the repo root (`{ default, slackPoints, scopes }`, parsed through `config.ts` — a typo'd key or wrong-typed value exits 2 with one line). Two failure directions: **EXCEEDED** (`measured > ceiling`) and **SLACK** (`ceiling − measured > slackPoints`), the latter being the ratchet — a ceiling far above reality is no longer a ceiling. A scope with no recorded entry inherits `default` and is checked for EXCEEDED only. Exit 1 on any violation, 0 otherwise; `--json` emits the `RatchetVerdict`. `--write-ceilings` rewrites the file from the current measurement, ceilings rounded UP to 1 dp, `default`/`slackPoints` carried forward, vanished scopes dropped |
| `--boundaries` | Boundary report over each scope the boundary rules declare at or under the analyzed path (`boundaries/analyze.ts`), exit 0. From each file's import edges: **B1** a feature importing another anywhere but its `index.ts` or `adapters/driven/tables.ts`; **B3** `lib` importing a feature; **B4** a file in no feature and no `lib` importing a feature anywhere but its `index.ts`. From each file's syntax tree, over one catalog of impure globals (`IMPURE_GLOBALS` in `boundaries/impure.ts`, one row per global, and one row for the family `process.<member>`, every static member of `process` being its own global; `boundaries/impure-uses.ts` reads a file once and returns its uses as plain data): **B7 `impure`** fires on any catalog global used by name, or opened as a module (`node:fs`, `node:child_process`), in a file whose place may not be impure, once per file per global (`process.hrtime()` and `process.hrtime.bigint()` are one `process.hrtime`). The place comes from the entry's `from` path: the zone table in `boundaries/rules.ts` has one `mayBeImpure` column, `false` for the index, ports, application and driving zones, and a `pure: true` library is a place that may not be impure either. A module global is opened by a runtime import: the syntax tree says which specifiers a file runs (`runtimeSpecifiers` in `syntax/imports.ts`), the import edge only where one resolves. Not a use: a type position, a type-only import in any spelling (`import type`, `import { type Stats }`, `export { type Stats } from`, `import type x = require()`, a type-position `import()`), a bare `process`, `process[k]`, a name the file binds itself (per file, fails open), and anything that needs data flow. **Feature layout:** hexagonal, in two path forms of one table (`LAYOUTS` in `boundaries/rules.ts`, which selects the zone rows of `HEXAGONAL_ZONES`, or of `PORT_ZONES`, whose type has no `index`, `tables` or `unknown` row). The per-feature layout, where each declared feature is a hexagon, zones each feature file by its path: the zones are `index.ts`, `ports.ts`, `application/**`, `adapters/driving/**`, `adapters/driven/tables.ts` and `adapters/driven/**`; any other entry is in no zone. The port layout, read from a scope whose `features` list all three of `application`, `driving-adapters` and `driven-adapters`, is one hexagon for the whole scope with its zones straight under `src/`: `application/driving-ports/**` and `application/driven-ports/**` are the ports, the rest of `application/**` the application, `driving-adapters/**` the driving zone and `driven-adapters/**` the driven zone, and every file under the three folders is in a zone. It adds **B6 `application-imports-adapter`** (`application/` importing its own feature's `adapters/`, or the port layout's `driving-adapters/` and `driven-adapters/`), **B8 `driving-reaches-driven`** (`adapters/driving/` importing its own `application/` or `adapters/driven/`, and the port layout's `driving-adapters/` importing `application/` or `driven-adapters/`, except a driven file a read allowance licenses, below) and **B10 `unknown-zone`** (one entry per feature entry in no zone, `from` the entry's path, `specifier` the entry). A file in no feature and no `lib` may import any feature's `adapters/driving/` and `adapters/driven/` (the composition root), and every zone of the port layout, which has no `index.ts` to go through. A scope that lists a port-layout folder and a feature folder, a scope that lists some but not all three port-layout folders (`layoutIssue` of `boundaries/rules.ts`, one line naming the folders it leaves out) and a scope that lists none while its `src/` holds one (`unlistedPortFolderIssue`, read where the scope is loaded) exit 2 and write nothing, because a folder the scope does not list would leave its files unjudged. The rules file has no `layout` key (the folders `features` lists pick the layout), no owner key for impure globals and no `contracts` key, and a rules file that names a deleted key exits 2 and writes nothing. **Library types:** the rules file's `libraryTypes`, `libraries`, `libraryRoots`, `worldLibraries` and `allowImportNames` keys (`boundaries/libraries/schema.ts`) declare libraries of named types as a table (`{ "<type>": { imports, pure, importedFrom? } }`, not `--layers`' total order, in which `adapter` and `ui` could not be siblings). The five-type example: `contract` imports `contract` and `util`; `kernel` imports `kernel`, `contract` and `util`; `util` imports `util`; `adapter` imports `contract`, `kernel` and `util`, is not pure and is `importedFrom` `["driven"]`; `ui` imports `ui`, `contract`, `kernel` and `util`; `contract`, `kernel`, `util` and `ui` are `pure`, with `"libraryRoots": ["packages"]` and `"libraries": { "packages/orders-contract": "contract", "packages/clock-adapter": "adapter" }`. A `worldLibraries` entry is a glob in which `*` stays within one segment of the name, and it matches the package and its subpaths (`@sentry/*` matches `@sentry/node` and `@sentry/node/integrations`, never `@sentryx/node`). Each declared library is a scope named by its directory, beside one scope per `libraryRoots` entry. A bare specifier, or a subpath of one, resolves to the workspace package of that name (`workspacePackages` and `matchPackage` of `layers/resolve-target.ts`, shared; never `exports`, never tsgo), and `boundaries/libraries/violations.ts` judges the edges and impure-global uses already read: **B11 `library-undeclared`** (a package at any depth under a `libraryRoots` entry that `libraries` does not name, one entry per package: scope the root, `from` the package directory, `specifier` its path below the root), **B12 `library-imports-up`** (an import to a library whose type is not in the importer's `imports`, unless the importer's `allowImportNames` entry for that library lists every name the file takes from it, one entry per importer file and library however many specifiers or subpaths, `to` the library's directory, type-only imports judged; an import of an undeclared workspace package is counted, not judged; `allowImportNames` is `{ "<importer directory>": { "<imported directory>": ["<name>", …] } }`, spelled as ESLint's `no-restricted-imports` option, each list non-empty, and a name is the exported name (`import { A as B }` and `export { A } from` take `A`), summed over all the file's imports of the library, root specifier and subpaths and type-only imports included; a default import, `import * as ns`, `export * from`, `import()`, `import x = require()` and `import "m"` take no readable name (`importedNamesOf` of `syntax/imports.ts`, read in `loadModules` only for a scope that has an allowance, carried on `BoundaryModule` into `LibraryFile`) and are B12 whatever the list says; the allowance waives B12 only, so B14 still judges; no kind, ledger shape, `ImportEdgeSchema` or `--graph` byte changes), **B7 `impure`** also judges a `pure: true` library (any catalog global used by name or opened as a module, and any `worldLibraries` specifier imported in any spelling, one entry per file per global or per specifier as written; a call on an injected object names no global and is not seen) and **B14 `adapter-library-imported-outside-driven`** (an import of a library whose type lists `importedFrom` zones, from a file in none of them: `driven` is a hexagon's driven zone (`adapters/driven/`, or `driven-adapters/` in the port layout), `configurator` a file outside every feature, a library's own files included, and `any` no constraint; `to` the library's directory). A library's import is one verdict, B12 first. A type used in `libraries` and absent from `libraryTypes`, a type in an `imports` that is not declared, an `importedFrom` zone outside the three, a `libraries` path that is no package root, a `libraryRoots` entry that is no directory, a `worldLibraries` entry that is no glob or matches an impure global (whose ledger entry it would share), an `allowImportNames` importer or imported library that is no declared library, one whose importer type already lists the imported library's type (it would enforce nothing) and, judged where the scope is loaded (`allowanceIssue` of `boundaries/libraries/allowance.ts`), a name the importer never imports from that library exit 2 and write nothing, each in one line naming `allowImportNames` and the entry. **Application shape:** six keys of the rules file (`boundaries/shape/schema.ts`) judge a hexagonal feature's own files. The example: `{ "applicationShape": ["index-not-exports-only", "application-import-outside-allowlist"], "applicationMayImport": ["contract", "kernel", "util"], "pureDependencies": ["zod"], "testFiles": ["**/*.test.ts"], "readAllowance": { "services/api": { "driven": ["src/orders/adapters/driven/order-reads.ts"], "decidedBy": ["kernel"] } }, "compositionRoots": ["src/index.ts", "src/schema.ts"] }`. `applicationShape` is the list of kind names that run (none by default; a kind outside the two exits 2), so a release that adds a kind never fails the gate of a repo that did not name it. **B15 `index-not-exports-only`**: the entry file of a declared library (`src/index.ts` of its own scope; an inner barrel such as `src/schema/index.ts` is not judged) or of a hexagonal feature (`src/<feature>/index.ts`, the `exportsOnly` column of the zone table, `true` for `index` alone) whose first statement that is not a named re-export (`firstOffendingForm` of `boundaries/shape/entry-file.ts`, read from the syntax tree where the file is loaded and only for a file named `index.ts` with B15 listed) is one of six forms: `export *` (also `export * as ns from` and `export type * from`), `export default`, `local export` (`export { a }` with no `from`), `import`, `declaration` (a `const`, `function`, `class`, `type`, `interface` or `enum`, exported or not) and `statement` (anything else, `export {} from` included, which names no member). A named re-export is any `export … from` that names its members, and an empty file is clean. One entry per file: scope the file's, `from` the file, `to` null, specifier the first offending form in source order, which is the whole identity, so a file that fixes its first form and keeps another is a new entry. **B16 `application-import-outside-allowlist`**: an import of an `application/` file of a hexagonal feature (the `importAllowlist` column of the zone table: the zones of its own feature it may import, `ports` and `application`) other than another feature's `index.ts`, a `lib` folder file, a workspace library whose type `applicationMayImport` lists (a list of `libraryTypes` names; no default, no built-in type name) and a package a `pureDependencies` glob matches (`inPackageGlobs` of `boundaries/libraries/libraries.ts`, the matcher `worldLibraries` uses, so a package and its subpaths with `*` inside one name segment). Type-only imports are judged. One verdict per import: an import another kind judges is that kind's alone (`boundaries/shape/application.ts` leaves B1 and B6 the edges `judged` for them, B14 a library whose type names an `importedFrom` that does not include the zone, and B7 a module global the file opens when it runs, `impureModulesOpened`; a type-only import of `node:fs` stays B16's). One entry per file and target: `to` the file when the import lands in one the scope loads (scope-qualified), null for a package or a path it does not load, specifier as written (the first of the file's edges), `typeOnly` only when every import of the target is. B16 never runs outside `application/`. `applicationMayImport` and `pureDependencies` while B16 is not listed, an `applicationMayImport` or `decidedBy` type `libraryTypes` lacks, a `pureDependencies`, `testFiles` or `compositionRoots` entry that is no glob, a non-empty `compositionRoots` with an empty or absent `testFiles`, a `readAllowance` scope with no `features`, an empty `driven`, a `decidedBy` that is present and empty, a `driven` file not under a driven zone, `adapters/driven/` or `driven-adapters/` (`shapeDeclarationIssue` of `boundaries/shape/declaration.ts`) or that the scope does not load, and, with `readAllowance` declared, a wrangler config the run cannot parse (`readShape` of `boundaries/shape/shape.ts`) exit 2 and write nothing. **Test role:** `testFiles` is a list of globs of `kinds/glob.ts`, each matched against a file's scope-relative path and against its repo-relative path (`isTestFile` of `boundaries/zones/test-role.ts`; at scope `.` the two are one string), in every scope the pass reads, so a glob that matched before still matches and one such as `services/*/test-support/**` reaches worker scopes alone; a matched file sits in no zone. Which kinds judge it is the `judgesTestFiles` fact of each kind's row in `KINDS` of `boundaries/boundary-kinds.ts` (`satisfies Record<BoundaryKind, KindRow>`, so a kind added later does not compile until it has a row; `judgedInTestFile` of `boundaries/zones/test-role.ts` reads it): B1, B3, B4, B12, B14, B19, B20, B21 and B25 do, B6, B7, B8, B10, B15, B16, B17, B22, B23 and B24 do not (B11 and B18 hold no file; a test seeds the tables it runs against). Every kind judges the file and the table then drops the rest, and a matched file is never a `unknown-zone` entry, so an entry holding only matched files is none. A rules file without `testFiles` judges every file as before. **Composition roots:** `compositionRoots` is a list of globs of the files that assemble the whole app (a worker entry, the module that builds every feature's schema), matched as `testFiles` are (`matchesGlobs` of `boundaries/zones/test-role.ts`), and it is the switch for **B20 `test-reaches-composition-root`**: a rules file that lists none runs no B20, so a release that adds the rule fails no repo that did not ask for it. A listed file is also clean for B17, as its worker's `main` is. The terms are Cockburn's hexagon (a test is a driving adapter on one application's ports) and Seemann's composition root (the one place the wiring happens); a test that reaches a root tests the wiring, and loads every feature to do it. A file is in reach (`rootReachOf` of `boundaries/zones/test-reach.ts`) when it matches a root glob, or opens a file in reach when it runs: a static import, an `export … from` and a dynamic `import()` count; `import type`, `import { type X }`, `export { type X } from`, a type-position `import()` and an import that resolves to no file the scope loads do not (`runtimeSpecifiers`, as for B7). The walk goes back from the roots over the scope's runtime import edges and ends on a cycle; a root in another scope is out of reach. For each file `testFiles` matches that matches no root glob, B20 is one entry per file it opens that is in reach: scope the file's, `from` the test, `to` the first file on its way to a root (the root itself when it opens one directly), specifier the first one written, `typeOnly` false. The identity is `(scope, kind, from, to)`, so a test that reaches a root by two routes has two entries and fixing a route prunes exactly its entry. A helper that `testFiles` matches is a test file and is reported for its own first file as well as by each test that opens it; one no glob matches is only the first file of the tests that open it. A deliberate test of the wiring is accepted by name with `--accept-crossings --reason`. **Read allowance:** `readAllowance` (`{ "<scope>": { driven: [...], decidedBy?: [...] } }`) is B8's declared exception (`boundaries/zones/reads.ts`): a driving file importing a listed driven file of its own feature is not B8 when it also imports, when it runs (`runtimeSpecifiers`), a library whose type is in `decidedBy`; it never licenses `application/` or an unlisted file. `decidedBy` is optional: a scope's entry that leaves it out says the reads of the scope decide nothing, so a listed read-only driven file is licensed for any driving file of its feature, whatever else that file imports (`ScopeAllowance.decidedBy` is then `null`, decided in `drivenReadsOf` after the write check, with no second key or flag). Omission is the only spelling: `decidedBy: []` exits 2 as an allowance that grants nothing. The tool does not check that such an adapter decides nothing; review holds it, as it holds an ORM write. A rules file judges each scope by its own entry. A listed file whose worker's data binding it writes through (`firstWrite`: the call-site finder `--data` runs, over `ServiceManifest.dataBindings`, and `accessOf` as `--data` computes it, so a D1 `prepare` or `exec` of a literal `INSERT`, `UPDATE`, `DELETE`, `REPLACE`, `CREATE`, `DROP` or `ALTER`, a KV or R2 `put` or `delete`, a queue `send`) is never licensed: every driving file that imports it is B8 as if undeclared, and the report names the first write in source order (`write: { file, line, binding }` on the `--json` row, a `[write: …]` note on the plain row and the `--ci` failure line, none of it in the ledger entry, whose shape and key are any B8's). What it cannot see: an ORM write, a site `accessOf` calls `unknown` (a non-literal SQL string, a Durable Object stub), and a binding read through an object not named `env`. **Across deployables:** the rules file's `acrossDeployables` and `bindingOwners` keys (`boundaries/deployables/schema.ts`) add four rules that run **only when listed**: `acrossDeployables` is the list of kind names to run (none by default; an unknown kind exits 2), so a release that adds a kind never fails the gate of a repo that did not name it. A wrangler config the run cannot parse exits 2 and writes nothing when B17, B18 or B21 is listed (`unreadableConfigsIssue` of `boundaries/deployables/deployables.ts`): one line naming each such file, so a worker is never dropped from the judgment silently. A `.json` or `.jsonc` config cannot be parsed when it has any syntax error, read as wrangler's `parseJSONC` reads it (`readConfigDocument` of `extract/wrangler-config.ts`: comments, trailing commas and a leading BOM are fine, an error anywhere in the file counts, none is repaired), and a `.toml` config when it has a syntax error; a config that is not an object is unread too. `--data`, `--cross-runtime` and `--env-keys` print the same files as `UNPARSED CONFIG` and read nothing from them (`--env-keys` withholds the reads under one as `read-site-owner-unparsed`, and a read is judged by the nearest wrangler config above its file, parsed or not); B19 reads no config and a rules file listing none of B17, B18 and B21 is not refused for one. **B17 `binding-outside-driven-adapter`**: a reference to a binding the owning worker's deploy config declares (a service binding, or a D1, Durable Object, KV, R2 or queue binding, one row per kind of `JUDGED` in `boundaries/deployables/deployables.ts`; a Workflow binding is `false`), in a file of a read scope (a feature scope's or a declared library's) that is not under a hexagon's driven zone, `adapters/driven/` or `driven-adapters/` (the `touchesBindings` column of the zone table, `true` for `driven` and `tables`) and is not a composition root of the worker it is judged against: its `main` (`isWorkerMain` of `boundaries/deployables/deployables.ts`: the file that worker's wrangler config names, `ServiceManifest.main` made repo-relative where the config is read, which wires the worker's own bindings to the adapters; a config with no `main`, or one naming no file the scope loads, cleans nothing) or a file `compositionRoots` lists (the `roots` of `rootReachOf`, so a worker whose `main` opens its wiring module on the first request wires in both, and a file that only reaches a root is not one), one entry per file per binding: scope the file's, `from` the file, `to` null, specifier the binding's name. A file's worker is the nearest wrangler config above it (`ownerOf` of `extract/cross-runtime.ts`), top-level environment only, as `--cross-runtime`; a `main` is clean only for that worker, so a file one worker names as `main` that sits under a nearer worker's directory is judged against the nearer worker, and the census still counts a `main`'s sites. The references are the call-site finder `--data` runs (`bindingSites` of `data/extract.ts`, generic over what a binding is, so `--data`'s `DataBindingKind` and output are unchanged): syntax only, `env.X`, `this.env.X`, `c.env.X`, `env["X"]`, one level of aliasing, a destructure off `env`, a binding handed on whole as an argument; a binding reached through an object not named `env`, more than one level of aliasing, an `env.<name>` block of the config and Hyperdrive are not seen. A test file is judged like source unless `testFiles` names it (the test role, above), and then B17 does not judge it while B19 still does. `bindingOwners` (`{ "<scope>": { "<binding>": ["<scope-relative owner file>", …] } }`) narrows a binding to exact files and never exempts a file from the driven adapters: with an owner list a binding is clean only in a listed file that is also in a driven zone, or in the worker's `main`, which the list does not narrow because wiring a narrowed binding to its adapter is `main`'s job. Listed without B17, for a scope with no `features`, with an owner that is no file the scope loads, that is not under a driven zone (`adapters/driven/` or `driven-adapters/`), that sits under no worker config, or for a binding the owning worker does not declare, it exits 2 and writes nothing. **B18 `worker-call-cycle`**: a strongly connected component of two or more workers (`stronglyConnectedComponents` of `extract/scc.ts`) over the declared service-binding graph of every wrangler config in the repo (`boundaries/deployables/cycles.ts`; `services[]` entries of the top-level environment only, a worker named by its config's `name`, else its directory's): one entry per component, scope `.`, `from` the workers sorted and joined with `, `, `to` null, specifier the edges inside the component, each `<worker>.<BINDING> -> <worker>`, sorted and joined with `; `. The declared graph is used on purpose: it is cheap, and a binding declared and never used is itself drift. A binding to a worker with no config in the repo is no edge and is counted; a Durable Object or Workflow binding with a `script_name` is no edge; a worker that binds itself is no cycle. A component that gains a worker or an edge is a new entry and the old one is pruned. Only a run whose analyzed path is the repo root measures it (`reconcile` leaves a scope outside the analyzed path alone). **B19 `relative-import-crosses-workspace`**: a relative import (`isRelativeName` of `syntax/imports.ts`; static, `export … from`, dynamic and type-only) whose target path, the specifier joined onto the importer's directory, sits in another workspace than the importer's, each the nearest ancestor directory holding a `package.json` (the repo root only when it holds one); a file or target in no workspace is placed in the scope root. No resolution is done, so a path that does not exist is judged, and a bare specifier and a path alias are not. One entry per importer and other workspace: `from` the importer, `to` the target's workspace directory (`.` the repo root), specifier the first one written, `typeOnly` only when every import of that workspace is. A file under a library nested in a feature scope is judged in the library's own scope only, as for B12-B14. **B21 `package-import-crosses-deployable`**: a bare import whose package name (scoped `@a/b` or bare `b`, subpath stripped) names another workspace that holds a worker config at its root, as read by the manifest catalog, is one crossing. The importer belongs to its nearest workspace; it need not itself be a worker. Library packages, workspaces with no worker config at their root and a workspace importing its own package name are clean. Static imports, `export … from`, dynamic imports and type-only imports count, test files included. One entry per importer and target workspace, shaped as B19: `from` the importer, `to` the target workspace directory, specifier the first one written, `typeOnly` only when every import of that workspace is. Workspace roots and the package name map are read once per run, only when the kind is listed (roots shared with B19); deployables come from the existing catalog, with no second list. **Tables:** the rules file's `tableOwnership` key (`boundaries/tables/schema.ts`) adds two rules that run **only when listed**: it is the list of kind names to run (none by default; an unknown kind exits 2), so a release that adds a kind never fails the gate of a repo that did not name it. A kind listed while no scope in the file uses the per-feature layout exits 2 and writes nothing, in one line naming `tableOwnership` (`tableDeclarationIssue` of `boundaries/tables/declaration.ts`), because a rules file with no feature to own a table would enforce nothing. A table's owner is the feature whose `adapters/driven/tables.ts` declares it: the `declaresTables` column of the zone table, `true` for the `tables` zone alone. Both kinds judge a scope laid out per feature and no other (`judgeTables` of `boundaries/tables/judge.ts`): the port layout, which has no `tables` zone, and a scope with no `features`, a declared library whose fixtures call table constructors, are judged by neither. The facts are read from the syntax tree where the file is loaded, only when a kind is listed (`tableFactsOf` of `boundaries/tables/tables.ts`): no type checker and no data flow. **B22 `table-declared-outside-tables`**: a call of `pgTable`, `sqliteTable` or `mysqlTable` bound by an import from `drizzle-orm/pg-core`, `drizzle-orm/sqlite-core` or `drizzle-orm/mysql-core` respectively (`TABLE_CONSTRUCTORS`; a named import, an alias such as `pgTable as table` and a namespace member `pg.pgTable(…)` are followed), in a file of a per-feature scope that is not a feature's `adapters/driven/tables.ts`: a driven file beside it, a file in no feature, a `lib` file. One entry per file per constructor: `to` null, specifier the constructor's imported name. A function of the same name that the file defines or imports from elsewhere, and a mention in a string or a comment, are no call of a constructor. **B23 `table-written-outside-owner`**: a call whose callee is a static member named `insert`, `update` or `delete` on any receiver (`db.insert(t)`, `this.db.delete(t)`, `db?.insert(t)`, `tx.update?.(t)`) and whose first argument is a binding the file imported at run time (a named import or an alias; `import type` and `import { type t }` are erased), or a member `ns.t` of a namespace import, that comes to a table a feature's `adapters/driven/tables.ts` exports, once every re-export is followed (`followerOf`, `boundaries/tables/follow.ts`, by ECMA-262's ResolveExport: §15, "Following a name"), in a file whose place is not the owning feature: another feature, a `lib` folder or a file in no feature. The owner is the feature of the tables file the name comes to (`placeOf`, as B1 reads it), so no path logic is repeated. Reads, joins, foreign keys and a type-only import stay clean, as the `openToFeatures` row of `tables` wants, and a feature writing its own table is clean. One entry per file per table: `to` null, specifier the name the tables file exports the table under, so `import { orders as o }` is `orders`, and an alias or a rename on the way through a barrel changes no identity. The owner is a diagnostic of the report (`owner` on the `--json` row, a `[owner: <feature>]` note on the plain row and the `--ci` failure line, none of it in the ledger entry, whose shape and key are any B22's: `noteOf` of `boundaries/violation.ts`). A file under an interpreter root is a file in no feature for B22 and B23, so its table declaration is B22, its write of a feature's table is B23, and its import of that feature's `tables.ts` is also B25. A root that keeps a table of its own accepts the B22 by name (`--accept-crossings --reason`). **What B22 and B23 follow, count and leave alone** is the one table of §15 ("What the view follows, counts and does not see"): every re-export form is followed, a write the run cannot follow to a table (`untraced-write`, `unloaded-module`, `default-export`, `ambiguous-star`, `export-equals`, `raw-sql`; the kinds are rows of `UNFOLLOWED`, `boundaries/tables/unfollowed.ts`) is counted, and what is neither carries its reason. **The `tables:` census** sits beside the violations as the library and deployable censuses do (`tableCensus`, `boundaries/tables/census.ts`; the plain report and `--json`, not `--ci` or `--accept-crossings`): one line `tables: N not followed (untraced-write a, unloaded-module b, …)` with every kind and an explicit `0`, then one row per file and kind, and `--json` carries `tables: { notFollowed, rows }`. It is `null` and prints nothing where the rules file lists neither kind, so such a file's output is the bytes it had before, and it never changes an exit code. A test file is judged by neither (the test role, above); a deliberate write is accepted by name with `--accept-crossings --reason`. **Interpreters:** the rules file's `interpreters` key (`boundaries/interpreters/schema.ts`) declares, per scope, the one interpreter of each technology: `{ "<scope>": { "<technology>": { root, modules } } }`, with `root` a scope-relative folder (`src/interpreters/cli`) and `modules` the modules the technology covers. A `modules` entry that starts with `src/` is a scope-relative path (a file with its extension dropped, or a folder), matched on the file an import resolves to, however it was spelled; every other entry is a package glob spelled as `worldLibraries` spells it (`inPackageGlobs` of `boundaries/libraries/libraries.ts`: the package and its subpaths, `*` inside one segment), matched on the specifier as written. A non-empty key is the switch for B24 and B25, `{}` is the same as leaving it out, and there is no `kinds` list. Several technologies may share a scope, and a module listed under two of them is two entries on a file that imports it. The vocabulary is tea's: one interpreter owns the I/O of one technology (`.patterns/tea/patterns/01-invariants.md`, invariant 3), and a feature keeps no ports or adapters for a technology an interpreter covers. A file under a declared root is a new `Place` (`interpreter`), and its row of the zone table (`INTERPRETER_ZONE` in `boundaries/rules.ts`, `satisfies ZoneRule`, so a column left out does not compile) is an adapter's: `mayBeImpure` `true` (so `node:fs` and `fetch` there are no B7, while the same use in a feature's `ports.ts` still is), `touchesBindings` `true` (no B17 there, and `bindingOwners` accepts a file under a root as an owner), `libraryZone` `driven` (a library that lists `importedFrom: ["driven"]` imports cleanly from a root, and one that lists only `configurator` is B14), `imports` and `importAllowlist` `null`, `declaresTables` and `exportsOnly` `false`, `openToFeatures` `false` and `openToOutside` `true`; the last two are read only for an edge into a feature zone, so on this row they say nothing, and no rule judges a feature importing an interpreter file. `readAllowance` stays feature-only. A file under an interpreter root is a file in no feature for B22 and B23, so its table declaration is B22, its write of a feature's table is B23, and its import of that feature's `tables.ts` is also B25. A root that keeps a table of its own accepts the B22 by name (`--accept-crossings --reason`). The table kinds do not read this row for a root: `declarations` and `ownedOutside` of `boundaries/tables/judge.ts` test `place.kind` first, so `declaresTables` `false` is not what makes a root's declaration B22, and a root has no own feature, so every owned table it writes is a B23. `boundaries/tables/interpreter-roots.test.ts` pins both. **B24 `technology-outside-interpreter`** judges only `ports.ts` (the `ports` zone) and a file whose zone is an adapter (`zone.adapter`: `adapters/driving/`, `adapters/driven/` with `tables.ts`, any other entry under `adapters/`, and the port layout's `driving-adapters/` and `driven-adapters/`), never `application/` or `index.ts`, and it fires when any import edge of such a file lands in a module its scope's technology lists: static, type-only, `export … from`, dynamic `import()`, type-position `import()` and `import x = require()` all count, because all are `importEdges`. A file a nested library owns is not judged here, as for B12-B14 and B17. One entry per file per technology: scope the file's, `from` the file, `to` null, `specifier` the technology's name (the ledger key is `(scope, kind, from, technology)`), `typeOnly` true only when every matching edge is type-only. A technology no scope lists is never judged, which keeps a local effect such as git, Playwright or the keychain clean. Its `judgesTestFiles` is `false`: it reads only `ports.ts` and adapter files. **B25 `interpreter-imports-feature`** judges any import edge of a file under a root that lands in a file of any feature of its scope, `index.ts` included: one entry per file and target, `to` the feature file (scope-qualified), `toFeature` its feature, `specifier` the first one written, `typeOnly` only when every import of the target is. It is the only verdict for these edges, so B4 does not also fire, and its `judgesTestFiles` is `true`, as B4's is. Both kinds read only the zone's name and `adapter` flag, which both layouts supply, so the port layout is judged by the same code. A rules file that names a scope with no `features`, a technology with an empty `modules`, a package entry that is no glob, a root that is, holds or sits inside a declared feature folder or a `lib` folder, two roots in one scope where one is, holds or sits inside the other (`interpreterDeclarationIssue` of `boundaries/interpreters/declaration.ts`) and, judged where the scope is loaded (`interpreterFilesIssue`), a root that holds no source file the scope loads or a `src/` module that names no file or folder the scope loads exits 2 and writes nothing, each in one line naming `interpreters` and the entry. The report gains no census and `--json` no key. With a library key declared the report gains a census (`libraries`: the libraries per type, the undeclared packages, the imports left unjudged), and with a deployable kind listed another (`deployables`: per worker that holds a binding site, its sites as `{ file, line, binding }`, the files and the bindings with their site counts, and the service bindings in the repo to a worker with no config in it; the B18 scope's report lists its workers). `--cross-runtime` accepts any receiver of a binding call and resolves it with the type checker, the census only `env`, a `.env` member and one level of alias, and every service-binding call `--cross-runtime` reports has a census site on the same file, line and binding. A rules file that declares none of the library keys, lists no deployable kind, declares none of the six shape keys (`compositionRoots` among them: left out, B20 does not run) lists no table kind and names no scope in `interpreters` is exactly as before: no wrangler config is read, no further repo listing is made, the report, the ledger and the graph are unchanged, and `--json` gains no key; a rules file that declares a `readAllowance` lists the repo once and reads the wrangler configs once, shared with any deployable kind. The graph JSON and `ModuleNode` gain nothing; `ImportEdge.typeOnly` still means only `import type` / `export type … from` |
| `--boundaries --ci` | Boundary LEDGER gate (`boundaries/gate.ts`). `boundary-ledger.json` at the repo root holds one entry per crossing import (B1–B4, B6, B8, B12 (net of the names `allowImportNames` licenses) and B14 between libraries, B16, an `application/` import outside its allowlist, B19 between workspaces, B21 into another deployable package, B20 from a test to the first file on its way to a composition root, and B25 from a file under an interpreter root to a feature file), per impure-global use (B7), per worker binding (B17), per table constructor called outside a tables file (B22), per table written outside its owner (B23) and per technology a feature file reaches outside its interpreter (B24), and per entry no rule places (B10, a feature's, B11, a package's, B15, an entry file that holds more than named re-exports, and B18, a loop of workers), `{ scope, kind, from, to, specifier, reason? }` with `to` null for a B16 import of a package or a path the scope does not load (where `specifier` is the target as written), for an impure global or world library (kind `impure`, where `specifier` is the global, or the library as written), for a `binding-outside-driven-adapter` entry (where `specifier` is the binding's name), for a `table-declared-outside-tables` or `table-written-outside-owner` entry (where `specifier` is the constructor's imported name, or the table's exported name), for a `technology-outside-interpreter` entry (where `specifier` is the technology's name) and for an `unknown-zone`, `index-not-exports-only`, `library-undeclared` or `worker-call-cycle` entry (where `specifier` is the entry: for B15 the first offending form of the entry file `from` names, for the cycle, the edges between the workers `from` lists), and `to` a library's directory, not a file, for B12 and B14, and a workspace's directory for B19 and B21, keyed by `(scope, kind, from, to ?? specifier)` and written sorted with sorted keys (`boundaries/ledger.ts`). An entry is one file per global however many sites use it. **Exits 1** when a measured crossing has no entry, listing each (scope, rule, importer, target, specifier). It never fails because an entry has no crossing: every run rewrites the ledger without the entries whose crossing is gone, among the scopes it measured, and prints them. Improvements are written back; only growth fails. Exits 2 on a malformed ledger. `--json` emits `{ passed, scopesChecked, unrecorded, pruned }` |
| `--boundaries --accept-crossings --reason "<text>"` | The only way the ledger grows: adds every unrecorded crossing, each carrying the reason, and prunes as `--ci` does. With no non-empty `--reason` it exits 2 and writes nothing. `--boundaries --write-ceilings` exits 2 naming `--accept-crossings`; `--comments` and `--collapse` keep `--write-ceilings` |
| `--layers --layer-rules <file>` | Layer gate (`layers/gate.ts`), no `--ci` needed: exit 1 on an undeclared violation, a stale `allowed` entry or a site count that differs from the recorded one, exit 2 on an invalid rules file. A violation is an edge between two layered files that breaks one of two rules (`ruleBroken` of `layers/classify.ts`): `upward`, into a higher layer, and `outside-imports`, into a lower layer the importer's `imports` leaves out. A layer with no `imports` key may import anything below it, `imports: []` only itself, and an edge inside one layer always passes. An `imports` entry that names no declared layer, or a layer above the one declaring it, exits 2 with one line naming both, before any analysis (`importsIssue` of `layers/rules.ts`). `allowed` excuses either rule by `from` and `to` with a site count. The census counts direction, so an `outside-imports` edge is `down`; external, unlayered and unresolved imports are counted with no verdict. With any layer declaring `imports`, each edge line carries an `[upward]` or `[outside-imports]` tag and each `--json` edge in `violations` and `undeclared` a `rule` field. A rules file with no `imports` anywhere prints what it printed before the key existed: no tag, no `rule`, and every violation it reports is upward. Details in `docs/reference/layers.md` |
| `--data` | Data edges (`Graph.data`, a `DataReport`): one edge per call site on a D1 / Durable Object / KV / R2 / queue binding, kind from the owning worker's wrangler config, access `read` / `write` / `unknown`. Syntax only, so it rides the cheap pass or the edge pass. `--json` emits the report; `--graph --data` carries it on the graph |
| `--thresholds <file>` | Merge partial overrides parsed through `ThresholdsSchema.partial()` |
| `--pretty` | Pretty-print JSON output |
| `--json` | Force JSON output on a view command |
| `--ci [--fail-on high\|warn] [--max <n>]` | Exit non-zero per policy: `--fail-on high` (default) fails only on `high` severity; `--max <n>` fails if smell count exceeds `n`. Unchanged, output and exit codes alike, while `smell-ledger.json` at the repo root is absent or names no rule in `gated` |
| `--ci` with a smell ledger | Smell LEDGER gate (`smells/gate.ts`), in place of `--fail-on` / `--max`, once `smell-ledger.json` at the repo root names rules in `gated` (any of the ten `RULES`; none gated by default). `entries` hold one recorded smell per `(rule, target)`, `{ rule, target, value, reason }`: `target` repo-relative, a function by its id (`<file>:<name>`, plus `#<n>` only for a repeated name, never its start line), a module by its file, a directory by its path; `value` the measure it may not exceed; written sorted with sorted keys (`smells/ledger.ts`). Only smells of a gated rule count, at any severity: a smell of another rule neither fails nor is recorded. **Exits 1** on a smell of a gated rule the ledger does not name, or on a recorded one whose value grew (each listed, recorded and measured). Improvements are written back: an entry whose smell shrank is lowered to its new value, and one whose smell is gone is pruned, both printed. A run touches only entries under the analyzed path, so `code-graph .` and `code-graph packages/core` judge `packages/core` alike. A gated rule only the edge pass measures (`high-fan-in`, `deep-call-chain`, `dependency-cycle`, `cross-boundary-import`) turns the edge pass on, so its entries are measured and never pruned unmeasured. Exits 2, before any analysis, on an unreadable or schema-invalid ledger, an unknown rule name or a duplicate. `--json` emits `{ passed, scope, gated, unrecorded, worsened, lowered, pruned }` |
| `--accept-smells --reason "<text>"` | The only way the smell ledger grows: adds every unrecorded smell of a gated rule under the analyzed path and raises every recorded one that grew to its measured value, each carrying the reason, and lowers and prunes as `--ci` does. Exits 2, writing nothing, without a non-empty `--reason`, with `--ci`, with no rule gated, or beside `--unreachable`, `--boundaries`, `--comments`, `--collapse` or `--layers`. `--json` emits `{ scope, gated, accepted, raised, lowered, pruned, reason }` |
| `--unreachable --ci [--dead-only]` | Unreachable LEDGER gate (`unreachable/gate.ts`), never the smell gate. `unreachable-ledger.json` at the repo root holds one entry per `--unreachable` finding, `{ scope, kind, id, reason }`, keyed by `(scope, kind, id)`: `scope` the analyzed path relative to the repo root, `kind` the finding's kind (`dead` or `only-called-from-tests` from `unreachable[]`, or `unused-export` from `unusedExports[]`), `id` its scope-relative function or declaration id; written sorted with sorted keys (`unreachable/ledger.ts`). An `unused-export` is an exported function or declaration (type alias, interface, enum, class, constant) outside the public surface that no other loaded file uses by the checker's resolution: an import, a re-export, a reference, or a whole-module take (`import * as`, `export *`, `import("…")`). A test file's import counts as a use. The public surface is `publicSurfaceFiles` (`query/surface.ts`), the set `public-entry-surface` reads, where an `exports` target ending in `*` makes every file below it public. An entry (an entry-kind function, a class holding one, a convention-named or wrangler-bound export) is never a finding, and a symbol in `unreachable[]` carries no `unused-export` (`query/unused-exports.ts`). A file an import reaches under the importer's nearest `tsconfig.json` or a project it references, and not under the run's tsconfig (`filesReachedOnlyByNearestTsConfig`, `syntax/imports.ts`), has its exports' uses unknown: none is an `unused-export`, a function that would be `dead` or `only-called-from-tests` is withheld as `uses-unknown`, and the file is named on stderr. The withholding is per file, because the resolver names the file and not the export, so a really unused export there is reported by the package's own run and not by the root run. A package run withholds the same way when a file it loads reaches an export through a tsconfig other than the run's own, a referenced project or a nested tsconfig with its own `paths` such as `e2e/tsconfig.json`, so neither the package run nor the root run reports it. **Exits 1** when no entry in any scope names a finding's symbol at its kind, and no entry of another scope names the symbol with the wider of the two scopes holding the kind further along `dead`, `only-called-from-tests`, `unused-export` (`packages/a` with `src/x.ts:f` and `.` with `packages/a/src/x.ts:f` are one symbol; a wider run sees all a narrower run sees and more, `uses-unknown` aside, so `packages/a` can measure `dead` where the root measures `only-called-from-tests`, or `only-called-from-tests` where the root measures `unused-export`, and the reverse split is a code change), listing each. It never fails because an entry has no finding: it rewrites the ledger without the analyzed scope's entries whose finding is gone, and prints them; entries of other scopes are untouched. All three kinds are gated by default; `--dead-only` gates only `dead`: an `only-called-from-tests` or `unused-export` finding neither fails nor is pruned. Withheld symbols are not findings. Exits 2 on an unreadable or schema-invalid ledger, before any analysis. `--json` emits `{ passed, scope, gated, unrecorded, pruned }` |
| `--unreachable --accept-dead --reason "<text>"` | The only way the unreachable ledger grows: adds every unrecorded finding of the analyzed scope, each carrying the reason, and drops that scope's entries whose finding is gone. Exits 2, writing nothing, without a non-empty `--reason`, with `--ci`, or without `--unreachable`. `--json` emits `{ scope, accepted, pruned, reason }` |
| `--api <map>` | Published-API view: per export subpath, every published name with its emitted declaration text (§13.3). Standalone; reads emitted declarations, never the graph |
| `--api-base <rev>` | With `--api`: the API diff against a base commit (§13.4) |
| `--api-policy <file>` | With `--api` and `--api-base`: the bump ratchet (§13.5). Exit 1 on a miss |
| `--api <map> --ci` | API LEDGER gate (§13.9): fails on a published name `api-ledger.json` at the repo root does not hold. No git base. Never the smell gate |
| `--api <map> --accept-api --reason "<text>"` | The only way the API ledger grows (§13.9) |
| `--api <map> --api-docs <shape>` | Doc report (§13.10): every published declaration whose source doc block is missing or out of the shape the JSON file `<shape>` describes. Reads source, runs no emit, exit 0 |
| `--api <map> --api-docs <shape> --ci` | DOC gate (§13.11): fails on a declaration with a finding that `api-docs-ledger.json` at the repo root does not hold. No git base. Never the smell gate |
| `--api <map> --api-docs <shape> --accept-api-docs --reason "<text>"` | The only way the doc gate's ledger grows (§13.11) |

**Emitting output — one way, banner-safe.** With no `--out`, a view writes its document to stdout (unchanged). To capture it to a file, prefer `--out <file>`: because the `pnpm code-graph` wrapper prints its run banner to stdout, a bare `… > report.html` redirect interleaves that banner above the document (an invalid artifact, #1761), whereas `--out` writes the file directly and leaves the banner harmlessly on stdout. If you must redirect stdout instead, run banner-free — `pnpm --silent code-graph …` or `tsx tools/code-graph/src/index.ts …` directly.

## 11. Edge cases (nailed)

- **Name collisions** in a file → `id` gets `#ordinal` (source order), stable within a run.
- **Overloads** → only the **implementation** (the bodied declaration) is a node; overload signatures and bodyless/ambient declarations are excluded (§6-A1). A caller resolves to the real function, not a phantom `loc:1` first signature. Their text reaches the output only through the implementation's `header.overloads`, on a `--headers` run (§6-A5).
- **Parse failures** → the TS parser is error-tolerant and won't throw on syntax errors. A file is recorded in `stats.parseFailures` when the parser's own `parseDiagnostics` array (read off `sourceFile.compilerNode` through a typed module augmentation — it's `@internal`, no Program/language service built, so this is cheap) reports a syntax error, or `addSourceFileAtPath` throws. Absence of the field is treated as "no parse failure" (`Array.isArray` guard). Failed files are excluded from metrics; never crash the run; surfaced in `summary.parseFailures` and in `--file`/`--blast` warnings.
- **External calls** → `external:${name}`, kept (not dropped) so fan-out is visible; excluded from `callChainDepth` (C5).
- **Empty folder** → valid `Graph` with empty arrays, zeroed stats, `health: "healthy"`.
- **Tests** → included, `isTest:true`; renderers may dim them but never drop them.
- **`id` stability** → stable **within a single run**. A stored id from a prior run may not match after edits; the agent should re-run rather than cache ids across edits.

## 12. Build phases (each a runnable commit, verified before the next)

| Phase | Build | Verify |
|---|---|---|
| **0 — Scaffold + schema** | package (adds + pins `ts-morph`), tsup, `schema/` (zod, owns threshold defaults + derives `SmellKind` from `RULES`; `schema.ts` re-exports it) | `tsx` runs; emits empty `Graph` (`health: healthy`); typecheck passes; `ThresholdsSchema.parse({})` yields the defaults |
| **1 — Cheap graph + summary** | `project.ts` (no tsconfig, parse-failure detection), `functions.ts` (+node→id map), `metrics.ts`, `health.ts`; default summary + `--graph` + `--file` | Run on `services/audit-agents`; hand-check one function's line range, hand-count its complexity, confirm a documented function's `commentLines` is **not** double-counted |
| **2 — Smells + plan** | `rules.ts` (keyed table), `plan.ts` (+`--by`), `--smells` + `--plan` | Obviously-long functions rank first; `--by impact` reorders by fan-in; ranking + components pass the smell test |
| **3 — Edges** | **Opt-in** edge pass (triggered by `--edges`/`--blast`/`--deep`, §3): tsconfig-backed load, `calls[]` via node→id map → invert `calledBy` with call-site lines, imports/importedBy, `callChainDepth` (SCC condensation); the edge smells fan-in / deep-chain. `directories.ts` + the `directory-sprawl` smell run in the **cheap** pass (§8-C4). `--blast` + `--deep`. | Pick a known util, confirm `calledBy` call-sites match a grep; confirm recursion doesn't infinite-loop the chain; `--blast` in package scope warns about omitted cross-package callers; default run stays fast with only cheap-pass smells (+ directory-sprawl). |
| **4 — Agent ergonomics** | `--tree`, `--ci` (+`--fail-on`/`--max`); CLAUDE.md routing row so agents discover it | Dogfood on a real refactor |

**Order rationale:** schema first (no rework, SSOT locked); cheap pass + summary next (the default output, most value, zero perf risk); IP (smells/plan) third; the only perf-sensitive pass (edges) last, kept cheap via inversion. Phase 4 makes the tool *discoverable*.

**Verification discipline:** every phase validated against `services/audit-agents`, with ≥1 hand-checked number per phase before relying on the output in a real refactor.

## 13. Published-API mode (`--api`)

An opt-in mode that answers two questions about one package: what does each export subpath publish, as a consumer's types see it, and what did a change do to that. It has three steps over one input. The **view** (§13.3) lists the published names. The **diff** (§13.4) compares the view at a base commit with the view now. The **ratchet** (§13.5) checks the diff against the package's changesets and a bump policy. Each step adds one flag, and each later step runs the earlier ones. The **API ledger** (§13.9) is a separate gate over the view alone, for a repo with no changesets. The **doc report** (§13.10) reads the source behind the same names and says which are not documented in the caller's shape.

### 13.1 What it reads, and what it leaves alone

- **Emitted declarations, not the oxc graph.** The mode runs the pinned tsgo itself (`tsgoBinary()` in `src/engine/tsgo.ts`) with declaration-only emit into a temp folder, then opens a tsgo program where each source file that emitted reads as its emitted declarations (§13.3). It runs neither the cheap pass nor the edge pass and never reads the `Graph` or its nodes, including the nodes #599 and #600 add. Source text misses what a consumer gets: an inferred return type, a private type folded into a public name. The emitted declarations carry both.
- **§6-A3 still holds.** The `**/*.d.ts` exclusion filters the source graph's files. This mode's `.d.ts` files are the ones it emitted into its own temp folder, and they never enter the source graph.
- **Existing output does not change.** With none of `--api`, `--api-base` and `--api-policy` on the command line, no emit runs, no temp folder is made, and every existing flag's output is byte-identical to before: the summary, `Graph`, every report and every gate. The mode adds no key to `Graph` and changes no existing type.
- **The checkout is never written, but for the ledger.** The view, the diff and the ratchet write only inside temp folders outside the checkout. They change no file, index entry or ref in the checkout (§13.4 says how the base commit is read). The API ledger (§13.9) writes one file, `api-ledger.json`, and the doc gate (§13.11) one, `api-docs-ledger.json`; neither touches an index entry or a ref.

### 13.2 Input: the API map

The caller says which subpaths exist, which source file each comes from, and its tier. code-graph reads no `package.json` `exports`, no build config (`tsup.config.ts` or any other) and no `MAINTAINING.md`.

`--api <file>` names a JSON file with this shape:

```json
{
  ".": { "entry": "src/index.ts", "tier": "stable" },
  "./testing": { "entry": "src/testing/index.ts", "tier": "stable" },
  "./labs": { "entry": "src/labs/index.ts", "tier": "experimental" }
}
```

- **Keys** are export subpaths, spelled as the caller spells them. **`entry`** (required) is the source file for that subpath, relative to the analyzed `<path>`. **`tier`** (optional) is any non-empty string.
- **The subpath-to-source map is the caller's.** code-graph holds no `dist/X` → `src/X` rule anywhere, in the CLI or the library. An export map points at build output, and only the package's own build config knows which source file each entry comes from, so any rule here would be a guess about one package's layout. This follows the ruling on #601 ([option (b)](https://github.com/kamp-us/demlik/issues/601#issuecomment-6102379089)), and the map has the same subpath → source shape as #601's `SubpathEntries`: an API map without its tiers is one.
- **A tier is an opaque string.** code-graph never interprets it. It copies the tier onto the view and the diff, and the ratchet uses it only as a key into the caller's policy (§13.5). `stable`, `battery` and `experimental` mean nothing to code-graph. A package that stamps its tiers in a `MAINTAINING.md` reads them with its own reader and writes them into the map.
- **Parse boundary.** The file is parsed through a zod schema (`ApiMapSchema`), as `--thresholds` is (§5). An unknown key, an empty map, an empty `entry` or an empty `tier` exits 2. So does an `entry` that is not a `.ts`, `.tsx`, `.mts` or `.cts` file, that lies outside `<path>`, or that does not exist.

### 13.3 The view

`code-graph <path> --api <map>`, where `<path>` is the package root.

**Emit.** The tsconfig is the one package scope picks for `<path>`: `resolveEdgeTsConfig(<path>, "package", repoRoot)` (§8-C3); none exits 2. code-graph runs tsgo on it with `--noEmit false --declaration --emitDeclarationOnly --declarationMap false --noEmitOnError false --incremental false --composite false --rootDir <path> --outDir <temp>/out --declarationDir <temp>/out`. Because code-graph sets `rootDir`, `outDir` and `declarationDir` itself, an entry's emitted file follows from the emit's own rule, not from any guess about the package: `src/testing/index.ts` emits to `<temp>/out/src/testing/index.d.ts` (`.tsx` → `.d.ts`, `.mts` → `.d.mts`, `.cts` → `.d.cts`). A type error does not stop the emit; tsgo's diagnostic count goes to stderr as one warning line. Exit 2 when tsgo fails to start, or when an entry has no emitted file (for example, the tsconfig does not include it).

**Program.** A tsgo program opens over the files the tsconfig holds plus the entries, with the tsconfig's compiler options. Each source file that emitted keeps its path and reads as its emitted declarations, through the tsgo API's `readFile` callback: `src/a/index.ts` holds the text of `<temp>/out/src/a/index.d.ts`. So a specifier in the emitted text resolves from where the compile resolved it, by the compile's own rules: a bare specifier walks every parent `node_modules` with the nearest winning, `#` imports read the package's `package.json`, `paths` apply, and an ambient `declare module` in a source `.d.ts` is in the program. Nothing is linked or copied, and nothing is written to the checkout. A file that emitted nothing (a dependency, a source `.d.ts`) reads as it is on disk. A `.js` file under `allowJs` also reads as it is on disk, because declaration text does not parse as JavaScript; its names are listed with its source text.

**A read that still cannot resolve.** From each entry, the view walks the module specifiers a published name can pass through. In a file that emitted that is `import`, `export … from`, `import x = require()` and `import()` types. Past that, only `export … from` counts and is followed, through a source `.d.ts`, a `declare module` block the walk reaches, a `.js` under `allowJs` and a dependency's `.d.ts`: only a re-export can hand on a name, and `skipLibCheck` keeps the compile quiet about these files. A plain import there, or an emitted file's plain import of a file that did not emit, is neither counted nor followed, so a dependency's missing optional type does not hold back pruning for good. A side-effect `import "x"` is never counted, because it brings in no name and a script or a JS-only package resolves with no module symbol. A specifier that resolves to no module prints one stderr line, `code-graph: warning: <file> names "<specifier>", which the read could not resolve; any name behind it is missing or has no text`, where `<file>` is the emitted path, or the absolute path of a file that did not emit, and adds one to the run's diagnostic count. On a run with no other warning, a published name with no text, which is how `import { a } from "nowhere"; export { a }` in a dependency reads, does the same: `code-graph: warning: <subpath> publishes "<name>", which the read found no text for; a module behind it may not resolve`. So the API ledger prunes nothing on that run (§13.9). `--api` itself still exits 0.

**Names.** For each subpath, the entry's module symbol comes from the module step #601 adds to `src/resolve.ts` (the step behind `resolveModuleExport`). The view enumerates that symbol's exports with `exportsOf` and follows each through aliases, renames and `export *` with `aliasTarget`. It imports #601's step and never writes a second one. Every exported name is listed, types and values alike. A default export is the name `default`, and `export =` is the name `export=`. A name re-exported from a dependency is listed with its declaration text from the dependency's own `.d.ts`.

**Text.** A name's `text` is the emitted text of each of its declarations, from the first token to the end of the statement (a variable's whole variable statement), with every comment removed, trailing whitespace trimmed, blank lines dropped and indentation kept as emitted. A doc-comment edit therefore changes no text. Several declarations (overloads, an interface merged with a namespace) join with `\n`, in emitted file order, then position. A renamed export keeps the declared name in its text: `export { plain as increment }` lists `increment` with the text of `declare function plain…`.

**References.** A name also carries the text of every declaration it reaches that its subpath does not publish, so a change to a private type is a change to the published name that uses it. From each of the name's declarations, every type reference and `typeof` query resolves to a symbol. A declaration of that symbol is added, and walked in turn, when its file emitted and it is not the declaration of a name this subpath publishes. A published name the walk meets is not inlined, because its change shows on its own row. A declaration in a dependency or a source `.d.ts` is not followed. The key is `<emitted file, relative to <temp>/out>#<declared name>` (for example `src/core.d.ts#Options`), and the value is that declaration's text by the rule above.

**JSON.** Output is a `PublishedApi`:

```ts
type ApiEntryText = {
  text: string;
  references: Record<string, string>; // "<emitted file>#<declared name>" → text
};

type PublishedApi = {
  root: string;     // <path> relative to cwd, as Graph.root
  compiler: string; // the pinned tsgo version that emitted
  subpaths: Record<string, {
    entry: string;        // as the map gave it
    tier: string | null;  // as the map gave it; null when absent
    names: Record<string, ApiEntryText>;
  }>;
};
```

Every subpath in the map is a key, including one that publishes nothing (`names: {}`). The JSON is serialized with sorted keys, like every code-graph output (§3). No key or text holds an absolute path, and the temp folder is removed before exit, on success and on failure. The same commit and the same map give the same bytes. It goes to stdout, or to `--out <file>`; `--pretty` indents it.

**Example.** A package `packages/demo` with three subpaths:

```ts
// src/index.ts
export * from "./core";

// src/core.ts
type Options = { readonly retries: number };
/** Builds a runner. */
export function make(options: Options) {
  return { options, started: false };
}
export const VERSION = "1";

// src/testing/index.ts
export { expectEmitted } from "./expect";

// src/testing/expect.ts
export function expectEmitted<T>(actual: readonly T[], expected: NoInfer<T>): void {}

// src/labs/index.ts
export const flag = true;
```

With the map in §13.2, `code-graph packages/demo --api demo-api.json --pretty` run from the repo root prints:

```json
{
  "compiler": "7.0.0-dev.20260707.2",
  "root": "packages/demo",
  "subpaths": {
    ".": {
      "entry": "src/index.ts",
      "names": {
        "VERSION": {
          "references": {},
          "text": "export declare const VERSION = \"1\";"
        },
        "make": {
          "references": {
            "src/core.d.ts#Options": "type Options = {\n    readonly retries: number;\n};"
          },
          "text": "export declare function make(options: Options): {\n    options: Options;\n    started: boolean;\n};"
        }
      },
      "tier": "stable"
    },
    "./labs": {
      "entry": "src/labs/index.ts",
      "names": {
        "flag": {
          "references": {},
          "text": "export declare const flag = true;"
        }
      },
      "tier": "experimental"
    },
    "./testing": {
      "entry": "src/testing/index.ts",
      "names": {
        "expectEmitted": {
          "references": {},
          "text": "export declare function expectEmitted<T>(actual: readonly T[], expected: NoInfer<T>): void;"
        }
      },
      "tier": "stable"
    }
  }
}
```

`make`'s inferred return type shows in its text, and the private `Options` shows under its references. `compiler` is whatever version the package pins.

### 13.4 The diff

`code-graph <path> --api <map> --api-base <rev>`.

**Reading the base.** `<rev>` resolves with `git rev-parse --verify <rev>^{commit}` in the repository that holds `<path>`. A rev that does not resolve exits 2. (In CI, fetch the base commit first: `actions/checkout` fetches one commit by default.) The base commit's whole tree is written from the repository's objects into a second temp folder, with `git archive <sha>` piped into `tar -x -C <temp>/base`, so a tsconfig `extends` that points outside the package still resolves. `<temp>/base/<path>/node_modules` and `<temp>/base/node_modules` are symlinks to the checkout's installed `<path>/node_modules` and repo-root `node_modules`, so the base resolves its dependencies against what is installed now. The view (§13.3) then runs on `<temp>/base/<path>` with the same map. The only git commands the mode runs are `rev-parse`, `archive` and `ls-tree` (§13.5), all of which only read. It never runs `checkout`, `switch`, `stash`, `worktree`, `reset`, `read-tree`, `update-ref` or any other command that writes the checkout's files, index or refs. The diff child's test asserts that `git status --porcelain`, the index and `HEAD` are the same before and after a run.

A subpath whose entry does not exist at the base has every name `added`. An entry missing now exits 2, as in the view.

**A base-side map (library only).** One map cannot name a subpath the working tree deleted: its entry is missing now, and that exits 2. So a change that deletes a whole subpath is invisible to a one-map diff. `diffPublishedApi` takes an optional `baseMap` in its options to close that: a function called once with `<temp>/base/<path>`, the package root inside the base tree, that returns the API map the package had at that commit (or a promise of it). The caller reads it from the base tree's own files, the same way it reads the working tree's map. With `baseMap`:

- The base side is read through the base map, and the working tree through `map`. The fallback above does not apply: a base map entry the base tree lacks throws `ApiInputError` (`base API map: <subpath>: entry <entry> does not exist at the base <sha, 12 chars>`), and a base map that fails §13.2's shape throws `invalid base API map: …`. An empty base map is valid: the package published nothing then.
- A subpath in `map` and not in the base map has every name `added`.
- A subpath in the base map and not in `map` is a key of the diff too, with **the tier the base map gave it** and every name it published `removed`. A moved subpath is both: the old one all `removed`, the new one all `added`.
- A subpath in both keeps `map`'s tier, as in a one-map diff.
- A base commit that has no `<path>` folder is not handed to `baseMap`: every name is `added`.

A call that passes no `baseMap` reads both sides through `map` and returns what it returned before, byte for byte. The CLI passes none and has no flag for one, so `--api-base` output does not change.

**Compare.** Per subpath, a name published now and not at the base is `added`. A name published at the base and not now is `removed`. A name in both whose `text` or `references` differ is `changed`. Equality is exact string equality on the text rules of §13.3.

**JSON.** Output is an `ApiDiff`:

```ts
type ApiDiff = {
  root: string;     // as PublishedApi.root
  base: string;     // the base commit's full sha
  compiler: string;
  subpaths: Record<string, {
    tier: string | null;
    added: Record<string, { after: ApiEntryText }>;
    removed: Record<string, { before: ApiEntryText }>;
    changed: Record<string, { before: ApiEntryText; after: ApiEntryText }>;
  }>;
};
```

Every subpath in the map is a key, including one with no change, and so is every subpath only a base-side map names. The keys are in sorted order. The serialization and determinism rules of §13.3 apply. The diff reports and does not gate: it exits 0 whatever it finds.

**Example.** Against the §13.3 package as the base (commit `4b1c0de…`), a branch adds `readonly delayMs?: number` to the private `Options`, drops `NoInfer` from `expectEmitted`, and replaces `./labs`'s `flag` with `export const level = 2;`. `code-graph packages/demo --api demo-api.json --api-base origin/main --pretty` prints (the `4b1c0de…` sha in full in the real output):

```json
{
  "base": "4b1c0de…",
  "compiler": "7.0.0-dev.20260707.2",
  "root": "packages/demo",
  "subpaths": {
    ".": {
      "added": {},
      "changed": {
        "make": {
          "after": {
            "references": {
              "src/core.d.ts#Options": "type Options = {\n    readonly retries: number;\n    readonly delayMs?: number;\n};"
            },
            "text": "export declare function make(options: Options): {\n    options: Options;\n    started: boolean;\n};"
          },
          "before": {
            "references": {
              "src/core.d.ts#Options": "type Options = {\n    readonly retries: number;\n};"
            },
            "text": "export declare function make(options: Options): {\n    options: Options;\n    started: boolean;\n};"
          }
        }
      },
      "removed": {},
      "tier": "stable"
    },
    "./labs": {
      "added": {
        "level": { "after": { "references": {}, "text": "export declare const level = 2;" } }
      },
      "changed": {},
      "removed": {
        "flag": { "before": { "references": {}, "text": "export declare const flag = true;" } }
      },
      "tier": "experimental"
    },
    "./testing": {
      "added": {},
      "changed": {
        "expectEmitted": {
          "after": {
            "references": {},
            "text": "export declare function expectEmitted<T>(actual: readonly T[], expected: T): void;"
          },
          "before": {
            "references": {},
            "text": "export declare function expectEmitted<T>(actual: readonly T[], expected: NoInfer<T>): void;"
          }
        }
      },
      "removed": {},
      "tier": "stable"
    }
  }
}
```

`make`'s own text did not move, but its private `Options` did, so `make` is `changed`.

### 13.5 The ratchet

`code-graph <path> --api <map> --api-base <rev> --api-policy <file>`.

**The bump policy** is the caller's, a JSON file parsed through `BumpPolicySchema`:

```json
{
  "callout": "**Breaking",
  "tiers": {
    "stable": {
      "added": { "bump": "minor" },
      "changed": { "bump": "minor", "callout": true },
      "removed": { "bump": "minor", "callout": true }
    },
    "experimental": {
      "added": { "bump": "none" },
      "changed": { "bump": "none" },
      "removed": { "bump": "none" }
    }
  }
}
```

- **`tiers`** maps a tier string to one row per change kind. Every row names all three kinds, `added`, `changed` and `removed`. A kind's rule is `bump`, one of `none` < `patch` < `minor` < `major`, and `callout`, which defaults to `false`. A rule's `callout` is `false`, `true`, or `{ "or": "<second marker>" }`.
- **`callout`** is the marker text, non-empty. A rule with `callout: true` is met only when a counted changeset's body contains this text. The marker is policy, not a constant, because each package marks a breaking change its own way.
- **`{ "or": "<second marker>" }`** on a rule is met when a counted changeset's body contains the policy's `callout` text or this non-empty text. It is how a package lets an author state that a change is not a break, as `@demlik/tea` does on its `changed` rows ([ruling](https://github.com/kamp-us/demlik/issues/777#issuecomment-6564371162)): `"changed": { "bump": "minor", "callout": { "or": "**Additive (declaration only)" } }`. Only the rule that names a marker accepts it, so a `removed` rule with `callout: true` beside it still needs the policy's marker. The ratchet reads markers and not the change, so either marker is the author's word: a real break under the second marker passes.
- **`default`** is optional and has the shape of one `tiers` row. It applies to a subpath whose tier the policy does not name, and to a subpath with no tier. Without `default`, a diff row whose subpath's tier the policy does not name, or whose tier is `null`, exits 2 naming the subpath and tier, so no change passes unpoliced.
- An unknown key exits 2. code-graph ships no policy and no default row: every rule is the caller's, and it adds none stricter.

**Which changesets count.** The changeset folder is `.changeset/` at the repo root (`findRepoRoot(<path>)`). A file counts when all four hold:

1. It is a `.md` file directly in `.changeset/` and is not `README.md`.
2. It exists in the checkout's working tree.
3. It does not exist in the base commit's tree (`git ls-tree --name-only <sha> -- .changeset/`).
4. Its frontmatter names the package, the `name` in `<path>/package.json`, with a bump of `major`, `minor` or `patch`.

The frontmatter is the changesets format: a block between two `---` lines whose lines read `"<package>": <bump>`. A file whose frontmatter does not parse exits 2 naming it. The body is everything after the closing `---`. A missing `<path>/package.json`, or one with no `name`, exits 2.

The **highest bump** is the largest bump the counted files give the package, or `none` when no file counts. The **callout is found** when any counted file's body contains the policy's `callout` text. A **second marker is found** when any counted file's body contains it.

**Verdict.** Each diff row (subpath, kind, name) takes its rule from the policy by its subpath's tier. A row misses when its rule's `bump` is above the highest bump, or when its rule asks for a callout and no marker it accepts is found. Exit 0 when nothing misses, 1 when anything does.

**Output.** The default is human text on stdout. A pass is one line, which ends `callout found`, the second markers found when no callout is (`"**Additive (declaration only)" found`), or `no callout`:

```text
API RATCHET: pass — 4 changes against 4b1c0de, highest changeset bump minor, callout found
```

A miss is one block per missing row, then a summary line. A rule with a second marker names both (`needs a minor changeset with a "**Breaking" or "**Additive (declaration only)" callout`):

```text
API RATCHET: make in . (stable) changed — needs a minor changeset with a "**Breaking" callout; found none
  before:
    export declare function make(options: Options): {
        options: Options;
        started: boolean;
    };
    src/core.d.ts#Options: type Options = {
        readonly retries: number;
    };
  after:
    …the same, with the after text…
API RATCHET: 2 of 4 changes miss their bump against 4b1c0de
```

The block names the name, its subpath, its tier and its change kind, and prints the before and after text with references (an `added` row has no before, a `removed` row no after). `--json` prints an `ApiRatchetVerdict` instead:

```ts
type Bump = "none" | "patch" | "minor" | "major";

type ApiRatchetVerdict = {
  passed: boolean;
  base: string;          // full sha
  package: string;       // <path>/package.json name
  changesets: string[];  // counted files, repo-relative, sorted
  highestBump: Bump;
  calloutFound: boolean;
  otherMarkersFound: string[]; // second markers the policy's rules name that were found, sorted
  misses: Array<{        // sorted by subpath, then name, then kind
    subpath: string;
    tier: string | null;
    name: string;
    kind: "added" | "removed" | "changed";
    needs: { bump: Bump; callout: boolean | { or: string } };
    before: ApiEntryText | null; // null for added
    after: ApiEntryText | null;  // null for removed
  }>;
};
```

**Example.** On the §13.4 diff with the policy above and no changeset, `--json` prints:

```json
{
  "base": "4b1c0de…",
  "calloutFound": false,
  "changesets": [],
  "highestBump": "none",
  "misses": [
    {
      "after": { "references": { "src/core.d.ts#Options": "type Options = {\n    readonly retries: number;\n    readonly delayMs?: number;\n};" }, "text": "export declare function make(options: Options): {\n    options: Options;\n    started: boolean;\n};" },
      "before": { "references": { "src/core.d.ts#Options": "type Options = {\n    readonly retries: number;\n};" }, "text": "export declare function make(options: Options): {\n    options: Options;\n    started: boolean;\n};" },
      "kind": "changed",
      "name": "make",
      "needs": { "bump": "minor", "callout": true },
      "subpath": ".",
      "tier": "stable"
    },
    {
      "after": { "references": {}, "text": "export declare function expectEmitted<T>(actual: readonly T[], expected: T): void;" },
      "before": { "references": {}, "text": "export declare function expectEmitted<T>(actual: readonly T[], expected: NoInfer<T>): void;" },
      "kind": "changed",
      "name": "expectEmitted",
      "needs": { "bump": "minor", "callout": true },
      "subpath": "./testing",
      "tier": "stable"
    }
  ],
  "otherMarkersFound": [],
  "package": "@demo/pkg",
  "passed": false
}
```

and exits 1. The `./labs` rows need `none`, so they never miss. With `.changeset/demo-options.md` added on the branch:

```md
---
"@demo/pkg": minor
---

**Breaking:** `expectEmitted` no longer pins `expected` to `actual`'s type, and `make` takes `delayMs`.
```

the same run prints `"changesets": [".changeset/demo-options.md"]`, `"highestBump": "minor"`, `"calloutFound": true`, `"misses": []`, `"passed": true`, and exits 0. A `patch` changeset with the callout, or a `minor` one without it, still misses both rows.

### 13.6 Flags and exit codes

| Flags | Runs | Prints | Exit |
|---|---|---|---|
| `--api <map>` | view | `PublishedApi` JSON | 0, 2, 3 |
| `--api <map> --api-base <rev>` | view at the base and now, then diff | `ApiDiff` JSON | 0, 2, 3 |
| `--api <map> --api-base <rev> --api-policy <file>` | the above, then ratchet | human verdict; `--json` gives `ApiRatchetVerdict` | 0 pass, 1 miss, 2, 3 |
| `--api <map> --ci` | view, then the API ledger (§13.9) | human verdict; `--json` gives `{ passed, scope, unrecorded, pruned }` | 0 pass, 1 unrecorded name, 2, 3 |
| `--api <map> --accept-api --reason "<text>"` | view, then the API ledger's accept (§13.9) | human summary; `--json` gives `{ scope, accepted, pruned, reason }` | 0, 2, 3 |
| `--api <map> --api-docs <shape>` | the doc report (§13.10); no view and no emit | one line per finding and a count line; `--json` gives `{ declarations, gaps, judged }` | 0, 2, 3 |
| `--api <map> --api-docs <shape> --ci` | the doc report, then the doc gate (§13.11) | human verdict; `--json` gives `{ passed, scope, unrecorded, pruned }` | 0 pass, 1 unrecorded declaration, 2, 3 |
| `--api <map> --api-docs <shape> --accept-api-docs --reason "<text>"` | the doc report, then the doc gate's accept (§13.11) | human summary; `--json` gives `{ scope, accepted, pruned, reason }` | 0, 2, 3 |

`--json`, `--pretty` and `--out` apply as in §10; no flag but those and the ones each row names combines with `--api`. Exit 2, with one stderr line naming the cause and nothing written, for:

- `--api-base` without `--api`, `--api-policy` without `--api-base`, or `--api` with any view, analysis or gate flag a row does not name;
- an invalid map (§13.2) or policy (§13.5);
- no tsconfig for `<path>`, tsgo failing to start, or an entry with no emitted file;
- a base rev that does not resolve, or a failed `git archive`;
- with `--api-policy`: no `name` in `<path>/package.json`, a changeset whose frontmatter does not parse, or a tier with no policy row and no `default`;
- the ledgers' own refusals, in §13.9 and §13.11.

Exit 3 for any other error inside the run, on every row: one stderr line, `code-graph: unexpected error: <message>`, no stack trace and nothing on stdout. The emit's diagnostics warning (§13.3) is a line of its own and still comes first when tsgo reported any. An `--out` file that cannot be written is one of these and exits 3, not 2. So exit 1 always means a ratchet miss, an unrecorded name or an unrecorded declaration, never a crash.

### 13.7 Library subpath `@demlik/code-graph/api`

The mode ships as the `./api` export (`src/api.ts`, a barrel over `src/api/`), built and verified like the other subpaths: `package.json` `exports`, the tsup entry, and a row in `scripts/verify-exports.mjs`.

| Export | Result |
|---|---|
| `readPublishedApi(root, map, options?)` | `Promise<PublishedApi>`: the view |
| `diffPublishedApi(root, map, base, options?)` | `Promise<ApiDiff>`: the diff; `base` is any rev. Its options also take `baseMap` (§13.4) |
| `readChangesetsSince(root, base, options?)` | `ChangesetsSince`: `{ package, changesets }`, where each `Changeset` is `{ file, bump, body }` and only counted files appear |
| `ratchetApiDiff(diff, policy, changesets)` | `ApiRatchetVerdict`; pure, no I/O |
| `readApiDocFacts(root, map, options?)` | `ApiDocFacts`: `{ facts, gaps }`, one fact per published declaration with its source doc block (§13.10); synchronous, no emit |
| `judgeApiDocs(facts, shape)` | `ApiDocsReport`: `{ judged, declarations }`; pure, no I/O |
| `ApiMapSchema`, `BumpPolicySchema`, `ApiDocsShapeSchema` | the zod schemas the CLI parses through |

It also exports the types `ApiMap`, `ApiEntryText`, `PublishedApi`, `ApiDiff`, `ApiDiffOptions`, `BumpPolicy`, `Bump`, `Changeset`, `ChangesetsSince`, `ApiRatchetVerdict`, `ApiDocsShape`, `ApiDocFact`, `ApiDocGap`, `ApiDocFacts`, `ApiDocFinding`, `JudgedDeclaration`, `ApiDocsReport` and the error class `ApiInputError`. `root` is the package root and resolves against cwd when relative. `options` is `{ repoRoot?: string }`, defaulting to `findRepoRoot(root)`. Every input the CLI refuses with exit 2 makes the library throw `ApiInputError` with the same message, and the CLI maps that error to exit 2. The CLI is a thin caller of these exports and holds no logic of its own. The API ledger (§13.9) and the doc gate (§13.11) are the command line's alone, like the unreachable and smell ledgers, and add no export here.

### 13.8 Where it is documented

- `docs/reference/cli.md` gains a "Published API" section: the three flags, what each prints, and the exit codes of §13.6, pointing here for the JSON.
- `docs/reference/library.md` gains an "API" section for `@demlik/code-graph/api`: the exports of §13.7, the map and policy shapes, and one example.

Each child documents the part it builds: the view child `--api` and `readPublishedApi`, the diff child `--api-base` and `diffPublishedApi`, the ratchet child `--api-policy`, `readChangesetsSince` and `ratchetApiDiff`.

### 13.9 The API ledger (`--api <map> --ci`)

`--api-base` reports and gates nothing, `--api-policy` passes once the author adds a changeset, and both need a base commit in the checkout. The ledger gates a new public name with neither a changeset nor git, the same shape as the unreachable ledger (§10).

`api-ledger.json` at the repo root (`findRepoRoot(<path>)`), beside `unreachable-ledger.json` and `smell-ledger.json`, holds one entry per published name, `{ scope, subpath, name, reason }`, written with sorted keys and sorted by scope, subpath, then name, each compared by code unit, so the file reads the same on every machine (`src/api/ledger/`, which holds one ledger for this file and the doc gate's, §13.11). `scope` is `<path>` relative to the repo root (`.` for the root itself). `subpath` is the map's key. `name` is a key of that subpath's `names` in the view (§13.3). An entry is keyed by `(scope, subpath, name)`, where the scope keeps two packages of one workspace apart. It records names and never signatures, so a change to a recorded name's text is not a failure: what that change owes is the ratchet's question.

- **`--api <map> --ci`** runs the view and **exits 1** when a name the view lists has no entry, listing each by subpath and name. It never fails because an entry's name is gone: it rewrites the ledger without the run's scope's entries whose name the view no longer lists, and prints them, so a subpath dropped from the map prunes its names. Entries of other scopes are untouched, and a run with nothing to prune does not write. An absent ledger holds nothing, so every published name fails.
- **`--api <map> --accept-api --reason "<text>"`** is the only way the ledger grows: it adds every unrecorded name of the run's scope, each carrying the trimmed reason, and prunes as `--ci` does. An entry already held keeps the reason it has.
- **An entry is never pruned unmeasured.** On a run whose emit reported diagnostics, or whose read could not resolve a specifier (§13.3), `--ci` and `--accept-api` prune nothing and keep every entry the view does not list, because a name behind a broken `export *` reads exactly like a removed one. Each kept entry is printed, with the words "the compiler reported errors or the read could not resolve a module". The gate still gates: a name the view lists with no entry exits 1, and `--accept-api` adds it. A name with no text, which is how a syntax error such as `export function (` reads, is neither listed nor recorded on such a run.
- **The tradeoff of that rule:** the count covers the whole tsconfig, so a type error nowhere near an export holds back a real removal too, and a package with a standing error never prunes. The entry stays, each run names it, and the first clean run prunes it. A stale entry could let a removed name come back without failing; this gate takes that over losing a written reason. Refusing the run instead would stop a package with a standing error from using the gate at all, and the emit's count cannot say which diagnostics touch an export.
- **`--json`** prints `{ passed, scope, unrecorded, pruned }` for `--ci`, and `{ scope, accepted, pruned, reason }` for `--accept-api`. A name in `unrecorded` or `accepted` is `{ scope, subpath, name }`; an entry in `pruned` also has its `reason`. On a run whose emit reported diagnostics, or whose read could not resolve a specifier, `pruned` is `[]` and both add `unmeasured`, the entries kept as above, each with its `reason`; the key is absent on any other run. Every list stands in the file's order.
- **No git.** The path runs the view and reads and writes the one file. It works in a folder that is not a git repository, and it reads no `.changeset/`, no `package.json` `exports` and no base commit.
- **Exit 2, with one stderr line and nothing written:** `--accept-api` without a non-empty `--reason`, with `--ci`, or without `--api`; `--reason` with `--api --ci`; either beside `--api-base`, `--api-policy` or any flag other than `--json`, `--pretty` and `--out`; an invalid map (§13.2); no tsconfig or no emitted entry (§13.6); and an unreadable or schema-invalid ledger (an unknown key, a missing field, a blank reason or a duplicate key), which is read before any emit. A bad entry of any scope refuses the run.

`--ci` keeps its other meanings without `--api`, and `--api-base` and `--api-policy` runs do not read this file.

```sh
code-graph packages/tea --api tea-api.json --accept-api --reason "baseline"   # once
code-graph packages/tea --api tea-api.json --ci                               # in lint
```

### 13.10 The doc report (`--api <map> --api-docs <shape>`)

The view says what a package publishes. This report says whether each published declaration carries a doc block in the shape its maintainer holds it to. A lint rule sees the `export` keyword and cannot tell a published name from a private one; the map can (§13.2).

- **It reads source, never the emitted declarations.** The view's text has no comments (§13.3), and a tsconfig with `removeComments` leaves none in an emit. The report opens a tsgo program over the package's tsconfig with no text overlay, so every file reads as it is on disk. It runs no emit, needs no git and writes no file.
- **The shape is the caller's.** code-graph ships no tag, no tag list, no order and no default rule, as it ships no bump policy (§13.5).

**Which declarations are judged.** For each subpath of the map, every name its entry module exports, followed through aliases, renames and `export *` to its declarations:

- One declaration per name: the first of the name's declarations in file order, then source order. An overload set and a merged declaration are therefore one, judged where the first one stands. A declaration inside a `declare module "…"` block is passed over while the name has a declaration outside one, so a module augmentation never takes the place of the declaration it adds to.
- A declaration reached by two subpaths, or under two names, is one declaration. It keeps every `{ subpath, name }` that reaches it.
- `export * as Name from "./module"` publishes one name for a whole module, and so do `import * as Name from "./module"; export { Name }` and a re-exported ambient `declare module "name"` block. The report judges that module's own exports in its place, each reached as `Name.<member>`, and so on through a namespace inside a namespace; a module already being read on the way is not entered again. The `export * as` line itself is not judged.
- `export namespace Name { … }` and `export declare namespace Name { … }` publish the names their body exports the same way: each is a declaration, reached as `Name.<member>`, and so on through a namespace inside a namespace. A namespace already being read on the way is not entered again. What a class or an enum of the same name adds to it, a static or an enum member, is not exported from the namespace's body and is not a member. A dotted `namespace A.B.C { … }` is one statement with one doc block: it is judged once, as `A`, and `B` and `C` are only steps in its members' names.
- A namespace that stands alone is a declaration like any other, judged at its own statement. A namespace merged with a function, a class, an interface or an enum is part of that one declaration (the first bullet), and its members are judged all the same.
- A declaration outside the analyzed path, or under a `node_modules` folder below it, is a dependency's and is not judged. So is one behind a relative re-export that leaves the analyzed path. The folders above the analyzed path are not looked at, so a package that itself sits under a `node_modules` folder is judged like any other. A name with a declaration in a dependency is the dependency's and is not judged, also when one of the package's own files augments it.
- A file that matches one of the shape's `skip` globs is out: its declarations are not judged, not counted and never a finding.
- A declaration is named by the name it is declared with (`make` for `export { make as create }`), and stands at the line of its statement's first token. `export const { a, b } = pair` is two declarations on one statement.
- A declaration inside a namespace carries the namespaces it is declared in, outermost first: `long` in `export namespace Labels` is `Labels.long`, and `x` in `namespace A.B.C` is `A.B.C.x`. So two namespaces of one file can each hold an `Options` and stay two names. A `declare module "…"` block adds nothing to a name, and neither does the name a module is reached under (`export * as Name`): that one is in `reachedBy`.
- A declaration with no name of its own is named `default`: `export default 42` is one declaration, `default`, judged at that statement.
- A published name that is empty, which is how a syntax error such as `export function (` reads, is not judged; the `syntax-error` gap below speaks for it.
- The report reads ES exports. Where a module holds `export =`, what is assigned is not judged.
- Three things a package can publish are not declarations here, and are not judged wherever they are reached: a class's static and an enum's member, which belong to their class or enum; a property assigned onto a function (`make.defaults = …`); and a type a JavaScript file declares inside a comment (`@typedef`, `@callback`).
- A name that stands for a JSON module (`import pkg from "./package.json"; export { pkg }`) has no declaration of its own: it is not judged and is no gap.

**The doc block of a declaration** is the last `/** … */` comment among the leading comments of its statement, as TypeScript attaches them. `/**/` is no block. A line comment between the block and the declaration changes nothing. A description block followed by a second block reads as the second block alone, so `/** Describes it. */` above `/** @internal */` is a block with an empty description.

**The parts of a block.** Each line loses its leading whitespace, one `*` and one space.

- A line whose trimmed text starts with three backticks opens or closes a fence. A fence line and every line inside a fence are text, never a tag.
- Outside a fence, a line whose trimmed text starts with `@`, a letter and then letters, digits, `_` or `-`, up to whitespace or the line's end, is a tag line, and that prefix is its tag. A tag written twice is listed twice.
- The description is everything before the first tag line, trimmed. It is empty when the block holds only tags. An `@` anywhere but the start of a line is text.

**The shape file** is JSON, parsed through `ApiDocsShapeSchema` (strict: an unknown key is refused):

```json
{
  "skip": ["**/internal/**", "**/*.test-support.ts"],
  "order": ["@deprecated", "@default", "@see", "@stability", "@category", "@since"],
  "export": {
    "block": "required",
    "description": "required",
    "required": ["@stability", "@category"],
    "forbidden": ["@since", "@example"]
  }
}
```

| Key | Meaning |
|---|---|
| `skip` | Globs (`src/kinds/glob.ts`) matched against a file's path relative to the analyzed path, `/`-separated. Optional; no glob is rewritten, so `*.test-support.ts` alone matches only a file at the root. |
| `order` | The order tags stand in, for every block kind. Optional. |
| `export` | The rule for the doc block of a published declaration. A block kind with no rule is not judged. |
| a rule's `block` | A required key. `"required"`: a declaration with no block is a finding. `"optional"`: it is not, and a block that is there is still held to the rest of the rule. |
| a rule's `description` | A required key. `"required"`: a block with an empty description is a finding. `"optional"`: it is not. |
| a rule's `required`, `forbidden` | Tags a block must carry, and tags it must not. Both optional. |

A tag is written with its `@` and compared as written, so `@Category` is not `@category`. The file is refused when a tag is not an `@` and a name, when a list names a tag twice, when one rule both requires and forbids a tag, when a `skip` glob is empty or does not compile, when it holds no rule for any block kind, and when its rules ask for nothing (every rule `optional` twice over with no tag, and no `order`).

**Block kinds** are the rows of `BLOCK_KINDS` (`src/api/docs/kinds.ts`); a row's key is the shape file's key for its rule.

| Block kind | Whose block | With no block it reads |
|---|---|---|
| `export` | a published declaration | `no doc block` |

**Finding kinds** are the rows of `FINDING_KINDS` in the same file. The rows stand in the order the findings of one declaration print in; this table is that order, and nothing else decides it.

| Kind | Raised when | It reads |
|---|---|---|
| `missing-block` | the rule's `block` is `required` and the declaration has no block | the block kind's own words, above |
| `missing-description` | there is a block, the rule's `description` is `required` and the description is empty | `the description is empty` |
| `missing-tag` | there is a block and it lacks a tag of the rule's `required`; one finding per tag, in the list's order | `missing @category` |
| `forbidden-tag` | there is a block and it carries a tag of the rule's `forbidden`; one finding per tag however often it is written, in the list's order | `@since is forbidden` |
| `tag-out-of-order` | there is a block and a tag `order` names stands after a tag `order` places later; one finding per tag line that stands too late, in the block's order | `@category comes before @stability` |

The order check reads the block's tags top to bottom and keeps the latest-placed tag seen so far. A tag `order` does not name is passed over. A tag placed earlier than the one kept is a finding that names the kept tag first. A tag written twice in a row is in order, and a tag written twice, both times too late, is two findings.

**What it prints.** One line per finding, `<file>:<line>  <name>  <what it reads>`, with two spaces between the parts, then one count line:

```
src/ledger/Log.ts:42  make  no doc block
src/ledger/Log.ts:57  open  missing @category
api docs: 37 exports judged, 2 with a finding
```

Declarations print by file, then line, then name, each compared by code unit; the findings of one declaration print in the order of the table above. `<file>` is relative to the analyzed path and `/`-separated, and no absolute path is printed. The count line names how many declarations were judged and how many of them have a finding (`1 export`, `2 exports`). `--json` prints one object with sorted keys:

```json
{
  "declarations": [
    {
      "block": "export",
      "file": "src/ledger/Log.ts",
      "findings": [{ "kind": "missing-block" }],
      "line": 42,
      "name": "make",
      "reachedBy": [{ "name": "create", "subpath": "." }]
    }
  ],
  "gaps": [],
  "judged": 37
}
```

`declarations` holds only the declarations with a finding, in print order. A finding is `{ kind }`, with `tag` for `missing-tag` and `forbidden-tag`, and `tag` and `before` for `tag-out-of-order`, where `tag` stands too early and `before` is the tag it stands in front of. `reachedBy` is sorted by subpath, then name.

**A read that could not see everything says so.** A declaration the read never found would otherwise be missing from the count with no sign. Each gap is one warning line on stderr, and one item of `gaps` in `--json`; stdout's finding lines and the exit code do not change.

| Gap | When | The line, after `code-graph: warning: ` |
|---|---|---|
| `unresolved-specifier` | a re-export (`export … from`) in one of the package's own files names a module the program could not resolve, on the way from a module the report read: a map entry, or a module read as a namespace. A module declared in several places, a source file with a `declare module` block that augments it or an ambient module in two blocks, is read from every one of them. `unresolvedSpecifiers` (`src/api/read.ts`, the view's own walk) finds it, asked for re-exports only | `<file> names "<specifier>", which the read could not resolve; a name behind it is not judged` |
| `syntax-error` | the parser reported a syntax error in one of the package's own files, wherever it stands in the program | `<file> has <n> syntax error(s); a declaration in it may not be judged` |
| `no-declaration` | a name exported from one of the package's own files has no declaration at all | `<subpath> publishes "<name>", which the read found no declaration for; it is not judged` |

Gaps print in the table's order, and inside a kind by file then specifier, by file, and by subpath then name. One of the package's own files is a file inside the analyzed path and under no `node_modules` folder below it, the same test that keeps a dependency's declaration out. In `--json` a gap is `{ kind, file, specifier }`, `{ kind, file, count }` or `{ kind, subpath, name }`, in the table's order.

- An import the program could not resolve is no gap. An import hides no name; a name published from one reads with no declaration and is the last row's.
- A dependency's file is no gap, whatever is wrong in it: only a dependency's names stand behind it, and those are not judged. So the report does not enter a dependency's module behind `export * as Name` at all, and a name a dependency's own file exports with no declaration behind it, such as its re-export of an optional peer that is not installed, is no gap.
- A syntax error counts in any of the package's own files, also one that publishes nothing. The parser's count cannot say which errors touch an export, the same tradeoff the API ledger takes for the compiler's diagnostics (§13.9).
- A name declared in a dependency, a name declared in a file the shape skips and an `export * as` line are left out by rule and are no gap.
- A gap in a file the shape skips stands. The read runs before the shape, and a re-export in a skipped file can lead to a file that is not skipped.

**Flags and exit codes.** `--api <map> --api-docs <shape>` prints the report and exits 0 whatever it finds. It takes `--json`, `--pretty` and `--out`; with `--ci` or `--accept-api-docs` it is the doc gate (§13.11). Exit 2, with one stderr line and nothing written: `--api-docs` without `--api`; `--api-docs` beside any other flag but the doc gate's (§13.11), `--api-base`, `--api-policy`, `--accept-api` and a `--reason` with no `--accept-api-docs` among them; an unreadable or invalid shape file, which is read before the map's entries are checked and before any program opens; an invalid map (§13.2); and no tsconfig for `<path>`. Exit 3 as in §13.6. With `--api-docs` absent, every other run of §13.6 prints the bytes and exits with the code it did before.

**Library.** `@demlik/code-graph/api` exports the reader, the judgment and the schema (§13.7). `readApiDocFacts(root, map, options?)` returns `{ facts, gaps }`: one fact per declaration (`block`, `file`, `line`, `name`, `reachedBy`, and `text`, the doc block as written or `null`), unjudged and with no skip applied. `judgeApiDocs(facts, shape)` is pure: it applies `skip` and the rules and returns `{ judged, declarations }`. The CLI reads the two files, calls the two functions and prints.

### 13.11 The doc gate (`--api <map> --api-docs <shape> --ci`)

The doc report lists and exits 0, so a new public export with no doc block still lands green. The gate fails that run. It is the API ledger (§13.9) with another file, another key and another measure, and it keeps that section's rules one for one; `src/api/ledger/` holds one ledger and a row for each of the two.

`api-docs-ledger.json` at the repo root, beside `api-ledger.json`, holds one entry per excused declaration, `{ scope, block, file, name, reason }`, written with sorted keys and sorted by scope, block, file, then name, each compared by code unit. `scope` is as in §13.9. `block`, `file` and `name` are the report's own (§13.10): the block kind, the file relative to `<path>`, and the declaration's name with its namespaces. An entry is keyed by `(scope, block, file, name)`. It records a declaration and never its findings: an excused declaration stays excused while its findings change, and is one entry until its doc block is in shape. It holds no line number, so code moving inside a file changes nothing.

- **`--api <map> --api-docs <shape> --ci`** runs the report and **exits 1** when a declaration with a finding has no entry, printing each such declaration's finding lines as the report prints them (§13.10), indented by two spaces. It never fails because an entry is stale: it rewrites the ledger without the run's scope's entries whose declaration has no finding in this run, and prints them. The declaration's block may be in shape now, or the declaration is gone, renamed, moved to another file, no longer published, or in a file the shape skips; an entry does not say which. Entries of other scopes are untouched, and a run with nothing to prune does not write. An absent ledger holds nothing, so every declaration with a finding fails.
- **`--api <map> --api-docs <shape> --accept-api-docs --reason "<text>"`** is the only way the ledger grows: it adds every unrecorded declaration with a finding of the run's scope, each carrying the trimmed reason, and prunes as `--ci` does. An entry already held keeps the reason it has.
- **An entry is never pruned unmeasured.** On a run whose read reported a gap (§13.10), `--ci` and `--accept-api-docs` prune nothing and keep every entry with no finding, because a declaration the read could not see reads exactly like one that was fixed. Each kept entry is printed, with the words "the read could not see everything". The gate still gates: a declaration with a finding and no entry exits 1, and `--accept-api-docs` adds it. The gap warnings print on stderr as in the report.
- **The tradeoff of that rule** is §13.9's: a syntax error in any of the package's own files is a gap, so it holds back a real prune too, and the first run with no gap prunes.
- **A moved or renamed declaration is a new one.** Its old entry is pruned and the declaration fails until it is fixed or accepted again, with a reason written for where it stands now.
- **One key, one entry.** A file can declare one name twice only inside two `declare module "…"` blocks, which add nothing to a name (§13.10). Those two declarations share an entry: it is added once, and it stays while either has a finding. A failed run counts them as one declaration and prints the finding lines of both.
- **What it prints.** Text, where an entry's line is `  <file>  <name>`:

```
API DOCS LEDGER FAILED — 2 declaration(s) in scope packages/core not in api-docs-ledger.json:
  src/ledger/Log.ts:42  make  no doc block
  src/ledger/Log.ts:57  open  missing @category
  src/ledger/Log.ts:57  open  @since is forbidden
Fix each doc block, or record the declaration: --api <map> --api-docs <shape> --accept-api-docs --reason "<why>".
pruned 1 entry from api-docs-ledger.json — the declaration has no finding any more:
  src/ledger/Log.ts  close
```

  A passing run prints `api docs ledger: PASS — scope <scope>, <n> recorded declaration(s), none new.` and then any pruned or kept entries. A kept list starts `kept <n> entr(y|ies) in api-docs-ledger.json — the read could not see everything, so this run cannot say these declarations are fixed or gone; the first run with no gap decides:`. `--accept-api-docs` prints `accepted <n> declaration(s) of scope <scope> into api-docs-ledger.json, reason "<reason>":` with one entry line each, or `accept-api-docs: no unrecorded declaration — nothing to add.`, and then the same pruned or kept lists. The report's count line is not printed.
- **`--json`** prints `{ passed, scope, unrecorded, pruned }` for `--ci`, and `{ scope, accepted, pruned, reason }` for `--accept-api-docs`. A declaration in `unrecorded` or `accepted` is `{ scope, block, file, name }`, in the report's order; an entry in `pruned` also has its `reason`, in the file's order. On a run whose read reported a gap, `pruned` is `[]` and both add `unmeasured`, the entries kept as above, each with its `reason`; the key is absent on any other run. The findings themselves are the report's to print (`--api <map> --api-docs <shape> --json`).
- **No git, no emit.** The path runs the report and reads and writes the one file. It works in a folder that is not a git repository.
- **Exit 2, with one stderr line and nothing written:** `--accept-api-docs` without a non-empty `--reason`, with `--ci`, or without `--api <map> --api-docs <shape>`; `--reason` with `--ci`, or with neither; either run beside `--api-base`, `--api-policy`, `--accept-api` or any flag other than `--json`, `--pretty` and `--out`; the report's own refusals (§13.10); and an unreadable or schema-invalid ledger (an unknown key, a missing field, a blank reason or a duplicate key), which is read after the shape file and before any program opens. A bad entry of any scope refuses the run.

`--api <map> --api-docs <shape>` with neither flag stays the report: it reads no ledger and exits 0. `--api <map> --ci` without `--api-docs` stays the API ledger and does not read this file.

```sh
code-graph packages/core --api core-api.json --api-docs core-docs.json --accept-api-docs --reason "baseline"   # once
code-graph packages/core --api core-api.json --api-docs core-docs.json --ci                                    # in lint
```

## 14. Feature hexagon (`--hexagon`)

`code-graph <featureDir> --hexagon` reads syntax through the oxc seam, without a
tsconfig, type checker, model call or configuration. It reads only this allowlist:

- **Port:** a direct `export type ForX = <function type>` or
  `export type ForX = <type reference>`, with `For` followed by a capital letter.
  The alias itself is non-generic; a generic port alias is listed as not read.
  A generic function type (`<T>(x: T) => T`) is a plain port and is preserved. Port expressions print as written, without resolving
  aliases, scopes, imported types or substituting generic arguments.
- **Bag:** a direct `export type Name = <parts>` or
  `export interface Name extends <parts> { member: Type; ... }`, declared once and
  non-generic. A part is a type literal `{ member: Type; ... }`, an interface's own
  body, or a name: an operand of `&`, an `extends` clause, or the whole right side of
  an alias. A name is read when `ports.ts` itself declares it exactly once, exported
  or not, as a non-generic type alias or interface, and that declaration is read as
  a bag in turn. A bag's members are the members of all its parts, so
  `Orders = OrderIntents & { placeOrder: ForPlacing }`, `interface Billing extends
  BillingIntents { refund: ForRefunding }` and `Shipment = ShipmentBase`, an alias of
  an alias, are each read. A declaration reached by two paths, as the base of a
  diamond of `extends` is, gives its members once.
  Every member of every part must be a plain property signature with a written
  type; `readonly` and optional `?` properties are allowed. Computed keys, a member
  written twice in one part, index/call/construct signatures, methods and accessors
  are not read, and neither are parenthesized, mapped, conditional or union shapes.
  The bag is read whole or not at all: a member name written in two parts, a name
  `ports.ts` imports, does not declare or declares more than once, a qualified name
  (`Remote.Bag`), a name with type arguments, a generic declaration and a cycle of
  aliases each leave the whole bag under Not read. The reason says which: an
  operand's carries `operand <Name>:` and the innermost operand that fails, and a
  cycle is `cyclic alias`. Property types themselves remain as written.
- **Factory:** a direct module-level `export function createX` with a body, or
  `export const createX =` an arrow or function expression in `application/*.ts`.
  Its exported binding name supplies `X`, including for named function expressions.
  Export lists, re-exports, default exports and namespace forms are not factories.

The factory in the file named after the feature directory takes precedence,
then factories whose `X` and `XDriven` `ports.ts` exports, then file/name order.
With no factory, the feature is the one name `X` for which `ports.ts` exports both
`X` and `XDriven`, read or not, whatever the folder's functions are called. With no
such name, or with two, no feature is named, because nothing here chooses between
them: print `Factory: not found`, leave both sections empty (unless `ports.ts` is
not read, below), and list every readable bag under Other bags. Do not infer a
feature from the directory name; JSON `feature` is `null` when none is named.
`X` supplies Commands; `XDriven` supplies External systems.

Print sections in order: Commands, External systems, Other bags, Ports declared
in ports.ts but in no bag, Use cases, Adapters, Not read. Empty sections print
`none`; JSON uses empty arrays. A list whose bag is under Not read is no empty
list: Commands or External systems then holds the one row that says so,
`not read: ports.ts:5 Orders: union type` in text and `{"notRead": {file, line,
name, reason}}` in JSON in place of the array, with no member of that bag. A
`ports.ts` that does not parse or cannot be read has no bag to look in, so both
lists hold its `<source>` row, `not read: ports.ts:1 <source>: cannot parse source`
(or `cannot read source`), whether or not a factory names a feature. Members keep
their written names, optional `?` and types. If a member's entire written type is
exactly the name of a readable
port, also print that port's written expression. Only that exact match counts a
port as used. Aliases, nested references, qualified names and generic
instantiations do not count; unreadable bags do not consume ports.

Every module export in `ports.ts` outside the allowlist appears under Not read
as `file:line Name: reason` (`notRead` objects in JSON). Export lists and re-exports
are listed by their exported names, wildcard exports as `*`, default declarations
by their declared name (or `default`). Each declaration in a merge is listed.
No partial bag is read. Syntax errors or unreadable source files produce a
`<source>` entry at line 1, without guessing declarations. Adapter contents are
not parsed. Unsupported shapes never cause a non-zero exit.

Use cases list every visible `application/*.ts` file and its directly exported
functions in the same forms as factories, without the `createX` name restriction.
Adapter files are visible `.ts`/`.tsx` files recursively under `adapters/driving/`
and `adapters/driven/`. Standard source exclusions (§6 A3) apply, with tests
included. File keys are relative to the feature directory. Bags, members, ports,
functions and file lists sort lexically. Not read sorts by file, numeric line,
name, then reason; JSON object keys use the existing stable serializer. No
timestamps or absolute paths enter a successful report. `--pretty` and `--out`
work as on other views. No options or library subpaths are added.

Only missing `ports.ts` or an unreadable selected directory exits 2, with a clear
stderr message naming the path and no report. Cyclic bag aliases are Not read;
readable properties referring to bags are printed without traversing them. A
property type that names a bag is only text; a part is followed only where `&`,
`extends` or an alias names it.

## 15. Owners view (`--owners`)

`code-graph <path> --owners --boundary-rules <file>` prints, for each scope the rules file declares
at or under the analyzed path, who owns the scope's tables, bindings and technologies, and who
reaches into the tables. It is a view and never a gate: it adds no rules-file key, reads and writes
no ledger (`boundary-ledger.json` records accepted crossings, which are no fact about the code), and
changes no byte of any `--boundaries` output. It loads a scope as `--boundaries` does (`loadScope`,
`boundaries/run/load.ts`, after the same `readRun` of `boundaries/run/reads.ts`), so the two read the same
files and refuse the same scopes. A file `testFiles` lists is no part of the view, as it is none of
B23.

Every row comes from a function the gate also calls; the view has no detector of its own.

| Row | Source |
|---|---|
| The feature that owns a table: the one whose `adapters/driven/tables.ts` defines the name an import comes to, once every re-export is followed | `followerOf`, `boundaries/tables/follow.ts`: the one function that says whose a table is, which B23, `reachOf` and the census all ask |
| The tables a feature owns | `tableFactsOf(…).declared` of its tables file, `boundaries/tables/tables.ts` |
| `write` reach | `outsideWrites`, `boundaries/tables/judge.ts`, the function B23 judges |
| `foreign-key` and `read` reach | `tableFactsOf(…).references`, joined by `reachOf`, `boundaries/tables/reach.ts`, through the same `ownedOutside` |
| Not followed | `notFollowedOf`, `boundaries/tables/judge.ts`, the rows of the `tables:` census (`tableCensus`, `boundaries/tables/census.ts`) |
| Binding sites | `bindingSitesOf`, `boundaries/deployables/bindings.ts`, the rows of the deployable census |
| Ports | `readHexagon`, `hexagon/read.ts` (§14) |
| Technologies | the `interpreters` key (B24, B25) |

**Facts read whether or not a gate is on.** The view reads the table facts of every kind and the
wrangler configs, even where the rules file lists no `tableOwnership` kind and no `acrossDeployables`
kind. Only a scope laid out per feature has owners: a port-layout scope is listed with no features.
The analyzed path selects scopes as `--boundaries` does, so `code-graph services/auditer --owners`
prints that scope only.

**Output.** Human text, or `--json` for `{ scopes, notRead }`; `--pretty` and `--out` work as on the
other views. Lists sort lexically, JSON keys go through the stable serializer, and no timestamp or
absolute path enters the report, so two runs over one tree print the same bytes. Each scope lists:

- **Features**, by name. A feature lists its `tables`, its `reach` and its ports, `commands` and
  `externalSystems`, as `readHexagon` returns them for `src/<feature>`: a list whose bag is not read,
  or whose `ports.ts` is not read, holds the row that says so, in text and in `--json`, as it does
  under `--hexagon`. A feature with no `ports.ts` lists empty ports.
- **Workers**, by the service name their config gives them, each with the bindings the scope's files
  reference: the binding's kind, the files `bindingOwners` narrows it to, and every site with its
  line and where the file sits. The sites are those of the deployable census, less the files
  `testFiles` lists.
- **Technologies**, by name, for each one the scope's `interpreters` declares: its root and its
  modules as the rules file spells them, and every file outside the root that imports a file under
  it, type-only imports and re-exports included, as B24 counts them.
- **Not followed**, by file then kind: each file with a write the run could not follow to a table,
  as the `tables:` census of `--boundaries` lists it (below). `none` where there is no such file.
- **Not read**, once per run: a wrangler config that does not parse, whose worker's bindings are
  then missing.

**Reach rows.** One row per (file, owner, table), sorted by table then file, with the file and where
it sits. `access` is the strongest of three, in this order:

| `access` | The file |
|---|---|
| `write` | passes the table to `insert`, `update` or `delete`; B23's own fact, so the rows equal the `table-written-outside-owner` entries of `--boundaries` for the scope |
| `foreign-key` | is itself a feature's `adapters/driven/tables.ts` and names the table, the one place #866 opens another feature's table to |
| `read` | names the table at run time and does not write it: a select, a join or a condition, which syntax alone does not tell apart |

A file's place is `feature <name> (<zone>)`, `lib`, `interpreter <technology>`, `elsewhere` (in the
scope, in no feature), or, for a binding site, `worker main`. A table is a name that the owner's
tables file declares as one, `export const x = <constructor>(…)` or `export const x = <schema>.table(…)`,
so an enum or a schema object exported beside the tables makes no row.

**Following a name.** A file names a table through the module it imported it from, and that module
may only re-export it. `followerOf` (`boundaries/tables/follow.ts`) follows the name to the module
that defines it by ECMA-262's own algorithm, ResolveExport (16.2.1.7.2.2,
https://tc39.es/ecma262/#sec-resolveexport): a local export first, then an indirect one
(`export { a as b } from`, `export * as ns from`), then `export *`; a name two stars supply with
different bindings is ambiguous; `default` is never supplied by a star; and a circle of re-exports
is cut by the (module, name) pairs already visited, not by a depth. An imported binding that is
exported (`import { t } from "./m"; export { t }`) is an indirect export, as ParseModule files it
(16.2.1.7.1). The module's export table is read from syntax by `exportEntriesOf`
(`boundaries/tables/exports.ts`); `tableFactsOf` stays the only reader of table syntax. The table's
identity is the name its owner's tables file exports it under, whatever it was called on the way.
The follower reads the facts of the scope's loaded files and nothing behind them: no type checker, no
data flow, no `api/` import, and a run whose rules file lists no table kind never builds its index.

**What the view follows, counts and does not see.** Every case below is one of three: followed (a
row of the view, an entry of B23), counted (a row under Not followed, a line of the census), or
neither, with the reason it is neither.

| Case | Outcome | Why |
|---|---|---|
| `export { t } from "./m"`, `export { t as u } from "./m"` | followed | an indirect export: the table keeps the name its tables file exports it under |
| `export * from "./m"` | followed | a star export supplies every name of the module but `default` |
| `export * as ns from "./m"`, and `import * as ns from "./m"; export { ns }`, written as `ns.t` or `b.ns.t` | followed | a namespace export, entered one name at a time |
| `import { t } from "./m"; export { t }`, with or without `as` | followed | ECMA-262 files an imported, then exported, binding as an indirect export |
| A feature's own `index.ts`, a schema barrel such as `drizzle/schema.ts`, a chain of them of any length, a circle of them | followed | the walk keeps the (module, name) pairs it has visited, as ResolveExport does, so a circle ends and a name no module defines comes to nothing |
| A write whose table the run cannot trace: a variable, a call result, a parameter that shadows the import, a spread, the result of `require()` or `await import()`; or an import of a name that a file outside the tables files holds, or a member of one (`o` of `export const o = orders`, `schema.t` of `export const schema = { t }`, a table a `lib` or loose file declares) | counted as `untraced-write` | no syntax says which table it is, and the run follows a name, not a value (no data flow). A table a `lib` or loose file declares has no feature to own it, and B22 reports where it is declared. `Map#delete(key)` with a variable key is counted too, since syntax cannot tell it from a write; a literal key is not |
| A write whose table is imported from a module the run did not load: a package, a path no loaded file answers | counted as `unloaded-module` | the module may define a table a feature owns |
| A table written through `export default`, `import t from`, or `export { default as t }` | counted as `default-export` | no star supplies `default`, and a default carries no name to be the table's identity |
| A name that two `export *` supply with different bindings | counted as `ambiguous-star` | ResolveExport answers ambiguous: the module has no such export |
| A name from a module that says `export = x` | counted as `export-equals` | the export is one object whose members the syntax does not name |
| Raw SQL that begins as a write (`INSERT INTO`, `REPLACE INTO`, `UPDATE … SET`, `DELETE FROM`) in a string or a template | counted as `raw-sql` | a table named in a string is no import |
| `export type { t } from`, `export { type t } from`, `export type * from`, `import type` | neither | erased at run time: it writes nothing |
| A table passed to a helper (`insertInto(db, t)`) or to a computed member (`db["insert"](t)`) | neither | `insertInto` is any function and `["insert"]` any key; only a static member named `insert`, `update` or `delete` is a write, so the file lists as a read |
| A namespace taken whole (`...ns`, `use(ns)`), a member name (`row.orders`), an object key, an export list, a table named in raw SQL that only reads | neither | none of these is a table named at run time, and a read in raw SQL is no write to count |
| A `pgSchema(...).table(...)` declaration, `pgView`, `pgEnum`, sequences | neither | B22 reads the three constructors by name; the schema object a `.table(…)` call is made on is not resolved |

`Not followed` and the census are one list from one function, `notFollowedOf`, so the counts are
equal. `testFiles` are out of both, as they are out of B23. The view adds no rules-file key, no exit
code and no gate: `--owners` exits 0 whatever it lists. Nothing crosses scopes, and no technology is
inferred: the section lists those the rules file declares. A technology's importers are another
matter: they count a type-only import and a re-export of the root.

**Exit codes.** 0 whatever the scopes hold, including a repo full of B23 entries and a rules file
declaring no scope. 2, with one stderr line and no report, where `--boundaries` would refuse to
start: an unreadable or invalid rules file, a path that is not a directory, or a scope the gate
refuses at the edge (a library or a `bindingOwners` entry the repo cannot honour, a port folder the
rules file does not list). A wrangler config that does not parse costs the view that worker's
bindings, which it names under Not read, and costs the run only where the rules file names
something that config must hold: a `bindingOwners` entry under it, or a `readAllowance`. `--owners`
takes no other mode: beside a gate, `--hexagon`, `--env-keys` or `--accept-smells` it exits 2 under
§10.

## 16. Duplication reports

`code-graph src --builders --twins --branches --clones --clumps --json` combines
five views of duplication and branch distribution. Each flag also works alone.
These are reports, never gates:
findings exit 0, no ledger or ceiling is read or written. Gate flags beside any
view exit 2 before any ledger is read. Existing report precedence applies; these
five flags combine with each other. No existing JSON shape or collapse signal
changes, so whole-function consumers continue to receive the same candidates.

Expression clones and data clumps reuse the selected pass's loaded oxc syntax
and graph without a tsconfig. Builders, twins and branches use the existing tsgo
engine and checker context, grouping scanned files by their nearest `tsconfig.json`.
Each file is scanned once, even when other programs also import it. Only files
inside the analyzed scope contribute sites or twin declarations. Builder and
branch owners may be declared outside it. A missing tsconfig exits 2 with an
explanation.

Every view includes `parseFailures`. Clone/clump site coordinates are relative
to the analyzed root, with a nullable enclosing `functionId`, 1-based lines and
columns, and UTF-16 `startOffset`/`endOffset` (exclusive end). Type-view
locations use `{ file, line }`, also relative with 1-based lines; branch sites
add `via: "compare" | "switch"`. JSON is complete and deterministic; human text
shows the top 20 groups of each kind, with every
site in each shown group. Without these flags no new analysis runs and existing
output remains unchanged.

### Expression clones

The reference is [jsinspect](https://github.com/danielstjules/jsinspect#overview):
it compares AST structure, matches identifiers and literals by default, and
allows a configurable minimum node count. Its default of 30 targets larger
fragments. This view uses the same size measure, calibrated to small expressions:
the acceptance fixture `{ kind: "Bad", text: f.text, list: f.list }` has 14 oxc
AST nodes. `cloneMinNodes` therefore defaults to 14 and `cloneMinFiles` to 3.
These are report settings, not a claim that jsinspect recommends these defaults.

Fingerprints retain node kinds, operators, child order, identifier names and
decoded literal values. Positions, comments, raw literal spelling and parentheses
do not affect equivalence. `cloneIgnoreIdentifiers` and `cloneIgnoreLiterals`
(both false by default) allow broader structural matching, as jsinspect's
`--no-identifiers` and `--no-literals` do. No tokenizer or dependency is added.
Only expression subtrees are candidates, independent of enclosing function names,
LOC or complexity. A clone contained at every site in a larger reported clone is
suppressed. Groups rank by file count, then node count, then fingerprint.

### Data clumps

The reference is [Data Clumps](https://refactoring.guru/smells/data-clumps):
recurring groups of variables passed to methods suggest Introduce Parameter
Object or Preserve Whole Object, subject to human review.

For each statically named callee, collect identifiers and static dotted members
passed directly, inside object/array values or inside nested call arguments.
Object keys and nested callees do not count. Parentheses and TypeScript value
wrappers are transparent. Computed members, spreads, callbacks and derived
expressions are not followed. Literals are excluded from cross-site groups.
Report closed frequent sets of at least `clumpMinValues` (3) names at
`clumpMinSites` (3) distinct call sites. A subset with the same sites as its
superset is redundant; a subset with more sites remains useful and is retained.
Exact-name groups keep their shape and relative order: site count, then value
count, callee and values.

The same callee also groups calls by argument count, reference positions and
static options-object keys (key order is irrelevant). Only direct references
and direct object-property references count here, not nested calls or arrays.
Within each shape, discard slots whose name is constant across all sites.
Report a `kind: "positional"` row when at least `clumpMinValues` varying reference
slots remain at `clumpMinSites` sites. A single exact tuple produces no extra row.
No new threshold is needed. Rows carry `slots`, `distinctTupleCount`, `siteCount`
and all `sites`; numeric slots are zero-based arguments and `"5.outage"` means
the `outage` key of argument 5. Thus three occurrences each of
`run(c, sA, tA, ctx, "A.a", { outage: OA })` and its B/C variants produce
slots `[1, 2, "5.outage"]`, 9 sites and 3 distinct tuples. Positional rows merge
beside exact-name rows by site count, then slot/value count, callee and lexical
slot/value order; exact rows precede positional rows at otherwise equal rank.
Unsupported options keys (computed, spread, duplicate or method) exclude a call
from shape grouping. Literal values do not affect shape or tuple counts.

`repeatedArguments` reports a name, string or number present in two or more
different arguments of a single call, including nested object values. Argument
indexes are zero-based. Repetition inside only one argument does not count.
Both reports compare syntax spellings, not binding identity or runtime values;
same-named locals can be unrelated, and an alias can hide a real clump.

### Type builders

`--builders` finds object literals with at least `minProperties` properties
(default 3) inside function bodies, including expression-bodied arrows. Module
initializers and parameter defaults are excluded. A literal is an update, and
excluded for an owner, only when it spreads an existing value of that owner type
or that type with some fields optional. Spreading a fresh literal, a conditional
optional-field object (`...(c ? { k } : {})` or
`...(k === undefined ? {} : { k })`), or an unrelated object still counts as a
build. Its own properties and spread properties count toward `minProperties`;
conditional fields remain optional. In particular,
`{ ...{ key: n }, header: "H", cell: "C" }` is a build.
An owner is a port when at
least half of the properties on its checker-declared type have a call signature.
Port owners are never reported: their builds are adapter implementations,
including builds whose values are identifiers or calls returning functions.
The count uses the resolved owner's declared properties, regardless of the
literal's value syntax or a utility alias's selected properties.
An owner is a patch shape when every property on its checker-declared type is
optional. Patch owners are never reported: different builds intentionally set
different fields. This includes named `Partial<T>` aliases and type literals
whose members are all optional. A required property whose value type includes
`undefined` is still required, so it prevents the patch exclusion.
An owner that is a component's input is also never reported, including when
the value is built standalone before it is passed to the component. A component
is a function declaration, arrow or function expression in the analyzed source
whose body returns a JSX element, self-closing element or fragment, including
under parentheses or a conditional. Returns inside nested functions belong to
those functions. The input is the first parameter's declared type. Input owners
are that type's owner, the owners of its checker-declared property types, and
the owners of element types of array or tuple properties, including readonly
arrays and tuples. Properties are read through the checker, including inherited
and mapped properties; nested record properties are not recursively traversed.
The exclusion applies across the analyzed tsconfigs and to every discriminant
variant of the owner. A function that only returns a string is not a component,
and an unrelated owner with the same property shape remains reportable.
Literals consisting entirely of declared content are also skipped: methods,
strings, templates, JSX and arrow/function expressions. Parentheses, `as` and
`satisfies` wrappers are unwrapped before classifying each property's value,
so `cell: (<span />)` remains JSX. Computed values and numeric or boolean
literals do not qualify as declared content.
With `--boundary-rules <file>`, the shared boundary-rules resolver supplies `compositionRoots` globs; matching files contribute no object-literal builds or branch sites. `--twins` still includes declarations in those files. Runs without the flag are unchanged.

The checker supplies each literal's contextual type. The utility aliases `Pick`,
`Omit`, `Partial`, `Readonly`, `Required` and `NonNullable` resolve through their
first type argument. Unions and intersections resolve through their members
when those have named owners. A named alias owns the remaining type, including
a union of anonymous inline members. Anonymous types have no owner. An owner's
declaration must be source rather than a `.d.ts` or a file under `node_modules`,
after resolving symlinks. Owners may be outside the analyzed scope. Tests and
generated files contribute no build sites. The default test exclusions include
`**/testing.*`, so modules such as `src/testing.ts` that export fixtures are test
support, alongside fixture directories and mock modules.

The first literal property whose name is configured as a discriminant and whose
value is a string literal separates variants as `Type{key=value}`. The default keys, in the settings schema, are
`kind`, `type`, `_tag`, `tag`, `status`, `phase`, `outcome` and `event`. Quoted
property names and no-substitution template literals also qualify.
When no configured key matches, the owner's declared properties extend this
rule: the first property in declaration order whose declared type is a closed
union of two or more string literals and whose build value is a literal in that
union separates the variant. Literal property order does not change this choice.
Open strings, unions containing non-string members and nonliteral build values
do not qualify. Thus `{ reason: "missing", at, by }` and
`{ reason: "immutable", at, by }` of
`type Refusal = { reason: "missing" | "immutable"; at: number; by: string }`
are different cases. Two files building `reason: "missing"` report
`Refusal{reason=missing}`. Configured keys keep precedence and do not require a
declared string-literal union.

Report owners, or owner/discriminant pairs, built in at least two distinct files.
Each row contains `name`, the owner's declaration `file` and `line`, sorted
`files`, and every build location in `sites`. Rows rank by distinct files, then
site count, then name and declaration location. Sites sort by file and line.
These findings identify repeated construction of one owned type from potentially
different inputs; they do not assert expression equivalence.

A measurement on this public repository
(`pnpm --filter @demlik/code-graph exec node --import tsx src/index.ts ../tea/src --builders --twins --json`)
reported 9 builder groups and 0 shape twins.
These are observed report groups, not confirmed duplication.

### Shape twins

`--twins` examines non-generic interfaces and type aliases whose right-hand side
is a type literal. A declaration needs at least `minProperties` property
signatures (default `3`, shared with builders), no other members and no heritage
clauses. Tests and generated files are excluded.

Its key is the sorted list of `name[?]:normalizedTypeText` entries, joined with
`; `. Type text collapses whitespace and removes a leading `readonly `;
property-level `readonly` modifiers also do not affect the key. Property order
does not matter; optionality, an extra property and other type-text differences
do. This is a syntactic shape comparison, not structural type equivalence.

Report each key declared in at least two distinct files. A row contains `shape`,
sorted `files` and every declaration in `decls` as `{ name, file, line }`.
Rows rank by file count, then shape; declarations sort by file, line and name.

### Type branches

`--branches` measures where a named type is decided across files. It collects
comparisons of `<expr>.<prop>` with a string literal using `===`, `!==`, `==`
or `!=`, with the literal on either side, and every `switch (<expr>.<prop>)`.
No-substitution template literals also qualify as strings. A switch contributes
one site, regardless of its number of cases. Any property name qualifies;
neither `discriminantKeys` nor `minProperties` applies to branches.

The checker type of `<expr>` supplies its alias symbol, otherwise its symbol.
An unaliased union uses the single named owner among its members, or is silent
when there is no such owner or more than one. Nullable unaliased unions are
normalized with the checker's non-nullable type so `Shape | undefined` retains
the `Shape` alias when its inline members would otherwise be anonymous. Anonymous
object types have no owner. The same source ownership rule as builders applies:
the declaration must not be a `.d.ts` or under `node_modules` after resolving
symlinks. The declaration may be outside the analyzed scope.

Tests and generated files matching the type views' settings contribute no sites.
Report each owner branched on in two or more distinct files. Branching only in
the declaring file or only in one consumer file is silent. A row contains the
owner's `name`, declaration `file` and `line`, every site as `{ file, line, via }`,
sorted distinct `files`, and `outside`, the subset of those files other than the
declaring file. Rows rank by distinct files, then site count, then name and
declaration location. Sites sort by file and line. Each scanned file contributes
once even when imported by several tsconfig projects. These are review leads
for concentrating decisions at their owner, not proof that each site implements
the same rule.

A measurement on this public repository
(`pnpm --filter @demlik/code-graph exec node --import tsx src/index.ts ../tea/src --branches --json`)
reported 17 named types branched on in two or more files, with 109 branch sites,
87 outside the declaring file. These are observed report groups and sites.

### Settings and output

`--duplication-config` reads a strict partial object through
`DuplicationReportSettingsSchema`. Unknown keys, wrong types, invalid floors and
malformed file globs exit 2. Defaults live only on the schemas. Existing
clone/clump settings retain their defaults and meaning. The type views add:

| Setting | Default | Meaning |
|---|---|---|
| `minProperties` | `3` | Minimum object-literal properties for builders and property signatures for twins |
| `discriminantKeys` | `kind`, `type`, `_tag`, `tag`, `status`, `phase`, `outcome`, `event` | Property names separating builder variants before the fallback to declared closed string-literal unions |
| `testFilePatterns` | `**/*.test.*`, `**/*.spec.*`, `**/*.fixture.*`, `**/*.test-d.ts`, `**/__fixtures__/**`, `**/__tests__/**`, `**/fixtures/**`, `**/test-helpers/**`, `**/fakes/**`, `**/fake-*`, `**/in-memory-*`, `**/stub-*`, `**/*test-worker.*`, `**/*.stories.tsx`, `**/mocks.*`, `**/testing.*`, `**/__mocks__/**`, `**/test/**` | Files excluded from all four type views, including test-support modules |
| `generatedFilePatterns` | `**/*.d.ts`, `**/*.graphql.ts`, `**/__generated__/**`, `**/.next/**` | Generated files excluded from all four type views |

Patterns use the existing relative-path glob syntax. Overrides replace an entire
array; an empty array disables that exclusion or configured discriminant list.
Type-derived discriminants still apply when `discriminantKeys` is empty. Core source
loading exclusions still apply. Type-view patterns do not change clone/clump
exclusions.

JSON contains `settings` and `parseFailures`, plus `clones`,
`clumps`/`repeatedArguments`, `builders`, `twins` and `branches` only when their
flags are requested. Type settings appear only when a type view is requested, preserving
existing clone/clump report bytes. Each group includes all its sites; clones
also carry a fingerprint, node/file counts and a 240-character sample.

## 17. Case spread planning view

`code-graph src --spread` reports every type alias in the scanned
source whose checker type is a closed union of string literals, using the same
string-literal classifier as `--branches`, and every enum declared there.
Open unions containing `string`, mixed string/number unions, anonymous types
and dependency declarations are excluded. A generic alias qualifies when its
declared type is already a closed string-literal union. Declarations with no uses remain in
the list with zero counts. Distinct declarations retain their file and line
even when their names match.

`--spread <name>` selects declarations with that exact name and prints every
member's files. Put the path first: `code-graph <path> --spread [name]`.
An absent name exits 2 with an explanation. `--json` emits
`spread` rows beside the shared `settings` and `parseFailures`; the full list
includes every member's files. It combines with the reports in §16. Findings
exit 0. This is a planning view, never a gate: gate flags are refused before
any ledger is read or written. There is no spread threshold or CI mode.

Each row contains:

| Field | Meaning |
|---|---|
| `name`, `file`, `line` | Declaration name, analyzed-root-relative path and 1-based line |
| `enumerators` | Sorted distinct files that explicitly cover every member in one typed construct: a required-key table in one of the forms below, a switch whose case labels cover the subject's entire closed set, or an array literal contextually typed with the union as its element type and containing every member |
| `members` | Members sorted by name, each as `{ name, files }`, with sorted distinct non-test file paths |
| `spreadMedian` | File count of the lower median member, after sorting members by file count and then name; zero for an empty enum |
| `spreadMax` | Largest member file count, or zero for an empty enum |
| `addCost` | Size of the distinct union of `enumerators` and the selected median member's `files` |

Rows sort by descending `addCost`, then name, declaration file and line. Human
output shows the entire ranked table. JSON uses the same order.

Table forms are `Record<S, V>`, `Readonly<Record<S, V>>`,
`Required<Record<S, V>>`, intersections containing these tables, and mapped
types `{ [K in S]: V }`, including readonly mapped types. Named and generic
aliases to these forms count. An annotation or `satisfies` supplies the table
type; `as const` and chained `satisfies` preserve it. `Partial<Record<S, V>>`
and optional mapped types contribute uses of the listed members but never
become enumerators, even when every member is listed. `Readonly` preserves
requiredness, `Partial` makes the keys optional, and `Required` restores it,
including `Required<Partial<Record<S, V>>>`.

String members count where a literal expression's contextual or declared type,
comparison operand type or switch subject type is that named set, an alias of
it, or a union wrapper containing it. Null and undefined are stripped before
matching. Matching uses alias-symbol identity, or
checker type identity with the set's declared type when that declared type has
no alias symbol (including inferred unions, `keyof`, array elements and indexed
properties). A type parameter counts through a constraint matching the same
rules. Alias-named sets stay separate from differently named or inline unions
with identical members. For a set with no alias symbol, an identical inline or
derived union counts whenever the checker gives it the same type identity;
these counts do not distinguish the semantic origin of those identical types.
Literal-type operands of the standard-library `Extract` and `Exclude`
utilities count against their set input. Literal expressions contextually typed
with either utility also count against that input, including arguments to
utility-typed parameters and named aliases of the utility result. Other
generic value arguments do not inherit set identity from a sibling argument.
Record keys count as typed member uses, including identifier keys. Unannotated
strings and arrays and strings typed merely as `string` do not count.
Literals that directly define a type alias or enum are declarations, not uses.
Enum members count by checker-resolved references, including computed object
keys, renamed enum imports and type references. Equal-valued enum members
remain separate rows; exhaustive constructs cover the distinct runtime values.
Object coverage uses JavaScript property keys; switches and arrays preserve
the distinction between numeric and string values.
Partial arrays and switches contribute member uses without becoming enumerators.
Repeated uses within a file count once.

Array element types are read only for arrays and tuples. Values are resolved
only when those types identify a closed set; nested arrays, tuples, Sets and
Records are visited as their own constructs, not as scalar members of an outer
array. A checker failure skips the affected node's discovery or use, emits its
file, line and error on stderr, and continues with its children and siblings.
Such warnings mean the reported counts may be incomplete.

Files and checker contexts use §16's project discovery and nearest-tsconfig
grouping. Only files inside the selected directory contribute uses. As with
branch owners, a referenced set may be declared outside that directory.
Rows merge by declaration location across projects; files imported into
several programs are not counted twice. Test and generated files use the
existing `testFilePatterns` and `generatedFilePatterns` defaults and overrides.
With `--boundary-rules <file>`, the shared resolver supplies `compositionRoots`;
matching files contribute neither member uses nor enumerators. Globs match
both scope-relative and repository-relative paths. Set declarations remain
visible even when their declaring file is a composition root.

For `Tag = "a" | "b" | "c"`, a complete table and complete switch in two files
are both enumerators. If a third file compares a `Tag` with `"a"`, then `"a"`
has three files while `"b"` and `"c"` each have two: `spreadMedian = 2`,
`spreadMax = 3`, and `addCost = 2`. A test naming `"b"` and an unrelated
untyped `"a"` do not change these numbers. A second union used only in its
own complete table has `addCost = 1`.

The numbers describe observed case locality for planning. They do not prove
the full change set: adding a case also changes its declaration and may
require new behavior, tests or files that the current source cannot name.
