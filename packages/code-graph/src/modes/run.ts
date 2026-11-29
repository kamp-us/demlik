import { renderSummary } from "../render/summary.js";
import { loadGraph } from "../run/graph.js";
import { type Decision, ignoredWarnings, startFaces } from "./decide.js";
import { type Ctx, type Face, type Pass, type Started, shown } from "./row.js";

// The answer of a run that gives no mode.
const SUMMARY: Face = shown((graph, { out }) => renderSummary(graph, out.pretty));

type Answer = Extract<Decision, { kind: "answer" }>;

// Starts every gate that reads a ledger before the analysis. A refusal ends the run; a gate that
// answers hands back what it will run on the loaded graph.
function startGates(ctx: Ctx, face: Face): { refused: boolean; started: Started | null } {
  let started: Started | null = null;
  for (const gate of startFaces(ctx.given)) {
    const start = gate.start(ctx, gate === face);
    if (start.kind === "refused") return { refused: true, started: null };
    if (start.kind === "ready" && gate === face) started = start.started;
  }
  return { refused: false, started };
}

// Loads the graph the flags ask for and answers on it.
function answerOnGraph(ctx: Ctx, face: Face, started: Started | null): number {
  for (const warning of ignoredWarnings((key) => ctx.opts[key], ctx.given)) {
    process.stderr.write(`${warning}\n`);
  }
  const passes: ReadonlySet<Pass> =
    started?.edges === true ? new Set([...ctx.passes, "edges" as const]) : ctx.passes;
  const loaded = loadGraph({
    passes,
    rootAbsolute: ctx.rootAbsolute,
    repoRoot: ctx.repoRoot,
    thresholds: ctx.thresholds,
    kindRules: ctx.kindRules,
    report: ctx.out.report,
  });
  if (loaded === null) return 0;
  if (face.phase === "prepared") return started === null ? 0 : started.run(loaded);
  return face.phase === "graph" ? face.run(ctx, loaded) : 0;
}

// Runs the mode a decision names and returns the exit code it resolved to.
export function runAnswer(ctx: Ctx, decision: Answer): number | Promise<number> {
  const face = decision.entry === null ? SUMMARY : decision.face;
  if (face === null) return 0;
  if (decision.standalone) return face.phase === "own" ? face.run(ctx) : 0;
  const { refused, started } = startGates(ctx, face);
  if (refused) return 0;
  return face.phase === "own" ? face.run(ctx) : answerOnGraph(ctx, face, started);
}
