import type { Reporter } from "../config.js";
import type { AnalysisOptions } from "../extract/analysis.js";
import {
  assembleGraph,
  assembleGraphWithEdges,
  type DataOptions,
  type NodeFields,
} from "../extract/assemble.js";
import {
  type EdgeScope,
  type LoadedEdgeProject,
  type LoadedProject,
  loadCheapProject,
  loadEdgeProject,
} from "../extract/project.js";
import type { NodeKindRules } from "../kinds/rules.js";
import type { Pass } from "../modes/row.js";
import type { Graph, Thresholds } from "../schema.js";

type GraphRun = {
  rootAbsolute: string;
  repoRoot: string;
  // What the run asks of the analysis, read from the flags it was given (modes/decide.ts).
  passes: ReadonlySet<Pass>;
  thresholds: Thresholds;
  kindRules: NodeKindRules;
  report: Reporter;
};

function selectedAnalysis({ passes, kindRules, repoRoot }: GraphRun): AnalysisOptions | null {
  const crossRuntime = passes.has("crossRuntime");
  const interfaceWidth = passes.has("interfaceWidth");
  return crossRuntime || interfaceWidth
    ? {
        crossRuntime,
        kinds: passes.has("kinds"),
        reach: passes.has("reach"),
        clusters: passes.has("clusters"),
        interfaceWidth,
        kindRules,
        repoRoot,
      }
    : null;
}

export function loadGraph(args: GraphRun): { graph: Graph; loaded: LoadedProject } | null {
  const { passes, rootAbsolute, repoRoot, thresholds, report } = args;
  const analysis = selectedAnalysis(args);
  const scope: EdgeScope = passes.has("deep") ? "deep" : "package";
  const data: DataOptions | null = passes.has("data") ? { repoRoot } : null;
  const fields: NodeFields = { headers: passes.has("headers") };
  if (!passes.has("edges")) {
    const loaded = loadCheapProject(rootAbsolute);
    return { loaded, graph: assembleGraph(loaded, thresholds, data, fields) };
  }
  let loaded: LoadedEdgeProject;
  try {
    loaded = loadEdgeProject(rootAbsolute, scope, repoRoot);
  } catch {
    report(`no tsconfig found for edge pass at ${rootAbsolute}; edges unavailable`);
    return null;
  }
  const graph = assembleGraphWithEdges(
    loaded,
    thresholds,
    scope,
    loaded.tsConfigPath,
    analysis,
    data,
    fields,
  );
  return { graph, loaded };
}
