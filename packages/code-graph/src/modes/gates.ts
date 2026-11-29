import { runBoundaryGate } from "../boundaries/gate.js";
import { runCollapseGate } from "../collapse/gate.js";
import { renderCollapse } from "../collapse/render.js";
import { runCommentGate } from "../comments/gate.js";
import { runLayerGate } from "../layers/gate.js";
import { renderUnreachable } from "../render/analysis.js";
import { runSmellGate } from "../render/ci.js";
import { prepareSmellGate, runSmellLedgerGate, smellGateNeedsEdges } from "../smells/gate.js";
import { prepareUnreachableGate, runUnreachableGate } from "../unreachable/gate.js";
import { type Ctx, type Face, flag, type Loaded, type Start, shown } from "./row.js";

// The unreachable gate reads its ledger before the analysis, whether or not it answers: a flag set it
// refuses is refused wherever the run was going.
const unreachableGate: Face = {
  phase: "prepared",
  start: (ctx: Ctx): Start => {
    const prepared = prepareUnreachableGate(
      ctx.opts,
      ctx.rootAbsolute,
      ctx.repoRoot,
      ctx.out.report,
    );
    if (prepared.kind === "refused") return { kind: "refused" };
    if (prepared.kind === "none") return { kind: "idle" };
    return {
      kind: "ready",
      started: {
        edges: false,
        run: ({ graph }: Loaded): number => runUnreachableGate(prepared.gate, graph, ctx.out),
      },
    };
  },
};

// `--ci` and `--accept-smells` are one gate: the smell ledger's, or today's severity gate when no
// rule is gated. It reads its ledger only when it answers.
const smellGate: Face = {
  phase: "prepared",
  start: (ctx: Ctx, answers: boolean): Start => {
    if (!answers) return { kind: "idle" };
    const prepared = prepareSmellGate(ctx.opts, ctx.rootAbsolute, ctx.repoRoot, ctx.out.report);
    if (prepared.kind === "refused") return { kind: "refused" };
    const { opts, out } = ctx;
    return {
      kind: "ready",
      started: {
        edges: smellGateNeedsEdges(prepared),
        run: ({ graph }: Loaded): number =>
          prepared.kind === "prepared"
            ? runSmellLedgerGate(prepared.gate, graph, out)
            : runSmellGate(graph, opts.failOn, opts.max),
      },
    };
  },
};

export const layers = flag({
  kind: "gate",
  flag: "--layers",
  help: "layer gate: every import edge that points up the declared layer stack or leaves a layer's `imports`",
  armedBy: "always",
  gate: {
    phase: "own",
    run: (ctx: Ctx): number =>
      runLayerGate({
        ...ctx.out,
        rootAbsolute: ctx.rootAbsolute,
        repoRoot: ctx.repoRoot,
        layerRulesFile: ctx.opts.layerRules,
      }),
  },
});

export const layerRules = flag({
  kind: "option",
  flag: "--layer-rules <file>",
  help: "JSON file declaring the layer stack and allowlist (required by --layers)",
});

export const boundaries = flag({
  kind: "gate",
  flag: "--boundaries",
  help: "feature boundaries: cross-feature imports not through <feature>/index.ts (B1), lib/ importing a feature (B3), a file in no feature importing a feature's internals (B4); a scope that declares features in --boundary-rules lays its features out as index.ts, ports.ts, application/, adapters/driving/ and adapters/driven/ (or, when it lists all three of application, driving-adapters and driven-adapters, as one hexagon with those folders straight under src/ and its ports in application/driving-ports/ and application/driven-ports/; a scope lists one layout, never both, and never only some of the three), and judges application/ importing its own adapters/ (B6 application-imports-adapter), a file touching the outside world in index.ts, ports.ts, application/ or adapters/driving/ through any process.<member> (process.env, process.hrtime, process.platform, …), fetch, the clock or a module such as node:fs (B7 impure; a type-only import of node:fs or node:child_process opens nothing), adapters/driving/ importing its own application/ or adapters/driven/ (B8 driving-reaches-driven) and a feature entry no zone names (B10 unknown-zone); libraries the rules file declares (libraryTypes, libraries, libraryRoots, worldLibraries, allowImportNames of --boundary-rules) are judged between packages: a package under a library root no library names (B11 library-undeclared), a library importing a library whose type its own type does not list, unless allowImportNames (importer, then imported library, then names) licenses every name the file takes from it (B12 library-imports-up), a pure library touching the outside world or importing a world library (B7 impure) and a library imported from outside the zones its type names (B14 adapter-library-imported-outside-driven), with a census of the libraries; the shape of a hexagonal feature's own files, for the kinds the applicationShape key lists and none run until listed: an entry file (a library's src/index.ts, a feature's index.ts) that holds more than named re-exports (B15 index-not-exports-only) and an application/ import outside its allowlist of its own ports.ts and application/, another feature's index.ts, lib, a library whose type applicationMayImport lists and a pureDependencies package (B16 application-import-outside-allowlist), where testFiles, matched against a file's scope-relative and its repo-relative path, takes a test file out of the zones (B6-B8, B10, B15, B16 and B17 stop judging it), compositionRoots (globs of the files that assemble the whole app, matched the same way, with testFiles listed) turns on B20 test-reaches-composition-root, which reports a test file that opens, when it runs, a file from which a composition root is reached (one entry per file the test opens that is in reach, named for the first file on the way to a root; a test is a driving adapter on one application's ports in Cockburn's hexagon, and a composition root is the one place the wiring happens in Seemann's; a deliberate test of the wiring is accepted by name with --accept-crossings --reason), readAllowance lets a driving adapter import a listed driven file that holds no data write beside a library of a decidedBy type, or with no such import when the entry leaves decidedBy out (B8); across deployables, the kinds the acrossDeployables key of --boundary-rules lists are judged, and none run until listed: a worker binding its owning worker declares used outside a hexagonal feature's adapters/driven/ (driven-adapters/ in the port layout) and outside that worker's composition roots, which wire its own bindings: its wrangler main and each file compositionRoots lists (B17 binding-outside-driven-adapter), workers that bind each other in a loop (B18 worker-call-cycle, scope \".\", measured only by a run at the repo root), a relative import into another workspace (B19 relative-import-crosses-workspace) and a package import into another deployable workspace (B21 package-import-crosses-deployable), with a census of the worker bindings read; the tables of a hexagonal feature, for the kinds the tableOwnership key lists and none run until listed: a drizzle table constructor (pgTable, sqliteTable, mysqlTable) called in a file that is not a feature's adapters/driven/tables.ts (B22 table-declared-outside-tables) and a table a feature declares, passed to insert, update or delete by a file outside that feature, the name followed through every re-export to the tables file that defines it (B23 table-written-outside-owner; the report names the owner, a write it cannot follow to a table is counted in a tables: census beside the violations, a test file is not judged, and the port layout and a scope with no features are not judged by either); and, for a scope the interpreters key of --boundary-rules names, a feature's ports.ts or adapter file that imports a module of a technology that scope gives one interpreter (B24 technology-outside-interpreter) and a file under that interpreter's root that imports a feature (B25 interpreter-imports-feature) (gateable via --ci against boundary-ledger.json: fails on a crossing the ledger does not name, prunes entries whose crossing is gone)",
  // `--write-ceilings` is retired here: the gate refuses it with its own line, so it still arms.
  armedBy: ["ci", "acceptCrossings", "writeCeilings"],
  gate: {
    phase: "own",
    run: (ctx: Ctx): number =>
      runBoundaryGate({
        ...ctx.out,
        rootAbsolute: ctx.rootAbsolute,
        repoRoot: ctx.repoRoot,
        boundaryRulesFile: ctx.opts.boundaryRules,
        ci: ctx.opts.ci === true,
        writeCeilings: ctx.opts.writeCeilings === true,
        acceptCrossings: ctx.opts.acceptCrossings === true,
        reason: ctx.opts.reason,
      }),
  },
});

export const acceptCrossings = flag({
  kind: "option",
  flag: "--accept-crossings",
  help: 'with --boundaries: add every crossing boundary-ledger.json does not name yet, each carrying --reason "<why>" (required)',
  needs: { all: ["boundaries"] },
});

export const boundaryRules = flag({
  kind: "option",
  flag: "--boundary-rules <file>",
  help: "JSON file of boundary-declaration overrides, which --owners reads too (features per scope, lib; libraryTypes: each library type, the types it imports, whether it is pure and where it may be imported from; libraries: package directory to type; libraryRoots: directories whose every package must be declared; worldLibraries: package globs a pure library may not import; acrossDeployables: the deployable rules to run, any of binding-outside-driven-adapter, worker-call-cycle, relative-import-crosses-workspace and package-import-crosses-deployable, none by default; bindingOwners: per scope, each worker binding and the scope-relative driven-adapter files that may use it, besides the main of the worker; applicationShape: the shape rules to run, any of index-not-exports-only and application-import-outside-allowlist, none by default; applicationMayImport: library types an application/ file may import, none by default; pureDependencies: package globs an application/ file may import; testFiles: globs of test files, each matched against the scope-relative and the repo-relative path of a file, which sit in no zone; compositionRoots: globs of the files that assemble the whole app, matched the same way, which a test may not open when it runs, directly or through other files (B20 test-reaches-composition-root; none by default, and it needs testFiles), and where B17 accepts a worker's own bindings; readAllowance: per scope, driven files a driving adapter may import and, optionally, the decidedBy library types that make it so; left out, a listed file that only reads is licensed for any driving file; tableOwnership: the table rules to run, any of table-declared-outside-tables and table-written-outside-owner, none by default, and it needs a scope laid out per feature; interpreters: per scope that declares features, each technology's one interpreter as a root folder and the modules it covers, package globs and scope-relative src/ paths, which turns on B24 technology-outside-interpreter and B25 interpreter-imports-feature for that scope) merged over defaults",
});

export const comments = flag({
  kind: "gate",
  flag: "--comments",
  help: "comment census: comment lines per bucket and class (mechanical / protected / prose), by scope and by file",
  armedBy: ["ci", "writeCeilings"],
  gate: {
    phase: "own",
    run: (ctx: Ctx): number =>
      runCommentGate({
        ...ctx.out,
        rootAbsolute: ctx.rootAbsolute,
        repoRoot: ctx.repoRoot,
        ci: ctx.opts.ci === true,
        writeCeilings: ctx.opts.writeCeilings === true,
      }),
  },
});

export const writeCeilings = flag({
  kind: "option",
  flag: "--write-ceilings",
  help: "with --comments: rewrite comment-ceilings.json; with --collapse: record this scope's partial-twin count in collapse-ceilings.json. Not for --boundaries, whose crossings live one per entry in boundary-ledger.json: use --accept-crossings --reason",
  // `--boundaries` is named so its own retired-flag line answers, not this one.
  needs: {
    any: ["comments", "collapse", "boundaries"],
    says: "--write-ceilings only rides --comments or --collapse; nothing was written.",
  },
});

export const collapse = flag({
  kind: "gate",
  flag: "--collapse",
  help: "collapse candidates (a report) + partial twins: a shared decision prologue over the same named constants, diverging afterwards (gateable via --ci). Implies --kinds",
  implies: ["kinds"],
  armedBy: ["ci", "writeCeilings"],
  gate: {
    phase: "own",
    run: (ctx: Ctx): number =>
      runCollapseGate({
        ...ctx.out,
        rootAbsolute: ctx.rootAbsolute,
        repoRoot: ctx.repoRoot,
        writeCeilings: ctx.opts.writeCeilings === true,
        thresholds: ctx.thresholds,
        kindRules: ctx.kindRules,
        settings: ctx.collapseSettings,
      }),
  },
  answer: shown((graph, ctx) =>
    renderCollapse(graph, ctx.rootAbsolute, ctx.collapseSettings, ctx.out.json, ctx.out.pretty),
  ),
});

export const collapseConfig = flag({
  kind: "option",
  flag: "--collapse-config <file>",
  help: "JSON file of collapse-setting overrides merged over defaults",
});

export const unreachable = flag({
  kind: "gate",
  flag: "--unreachable",
  help: "exported symbols with no path from any entry, and unused-export: an exported function, type, interface, enum, class or constant outside the public surface (barrels, worker mains, package.json main/module/types/browser/bin/exports targets, a target ending in * making every file below it public, and what those re-export) that no other file imports, re-exports or uses, a test file's import counting as a use (implies --kinds); with --ci, gates them against unreachable-ledger.json at the repo root instead of gating smells: fails on a finding (dead, only-called-from-tests or unused-export) the ledger does not name, and prunes this scope's entries whose finding is gone",
  implies: ["reach"],
  armedBy: ["ci", "acceptDead"],
  gate: unreachableGate,
  answer: shown((graph, { out }) => renderUnreachable(graph, out.json, out.pretty)),
});

export const acceptDead = flag({
  kind: "option",
  flag: "--accept-dead",
  help: 'with --unreachable: add every finding of this scope unreachable-ledger.json does not record yet, counting an entry of another scope that covers it (entries keyed by scope, kind and id), each carrying --reason "<why>" (required); not with --ci',
  needs: { all: ["unreachable"] },
});

export const deadOnly = flag({
  kind: "option",
  flag: "--dead-only",
  help: "with --unreachable --ci: gate only `dead` findings; an `only-called-from-tests` or `unused-export` finding neither fails the run nor is pruned from the ledger",
  needs: { all: ["unreachable", "ci"] },
});

export const ci = flag({
  kind: "gate",
  flag: "--ci",
  help: 'CI gate: exit non-zero per --fail-on / --max policy; when smell-ledger.json at the repo root names rules in its "gated" list, gates those rules\' smells against its entries instead (--fail-on and --max are ignored, and smells of other rules neither fail nor are recorded): fails on a smell of a gated rule the ledger does not name, at any severity, or on a recorded one whose value grew, and writes back entries whose smell shrank (value lowered) or is gone (pruned); an edge-pass rule gated turns the edge pass on. {one-gate rule}',
  armedBy: "always",
  fallback: true,
  gate: smellGate,
});

export const failOn = flag({
  kind: "option",
  flag: "--fail-on <level>",
  help: "CI severity to fail on: high | warn",
  default: "high",
});

export const max = flag({
  kind: "option",
  flag: "--max <n>",
  help: "CI: fail if total smell count exceeds <n>",
});

export const acceptSmells = flag({
  kind: "gate",
  flag: "--accept-smells",
  help: 'record today\'s smells of the rules smell-ledger.json gates: add every one the ledger does not name (entries keyed by rule and repo-relative target), raise each recorded one that grew to its measured value, each carrying --reason "<why>" (required), and lower and prune as --ci does; exits 2 when no rule is gated; not with --ci',
  armedBy: "always",
  fallback: true,
  gate: smellGate,
  alone: {
    says: "--accept-smells runs on its own, not with --unreachable, --boundaries, --comments, --collapse or --layers; nothing was written.",
  },
});
