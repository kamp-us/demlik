import { resolveLayerRules } from "../config.js";
import { loadCheapProject } from "../extract/project.js";
import type { Out } from "../run/out.js";
import { analyzeLayers, type LayerReport } from "./analyze.js";
import { LayerTieError } from "./classify.js";
import { renderLayers } from "./render.js";

export function runLayerGate(
  args: Out & {
    readonly rootAbsolute: string;
    readonly repoRoot: string;
    readonly layerRulesFile: string | undefined;
  },
): number {
  const rules = resolveLayerRules(args.layerRulesFile, args.report);
  if (rules === null) return 2;
  let analysis: LayerReport;
  try {
    analysis = analyzeLayers(loadCheapProject(args.rootAbsolute), args.repoRoot, rules);
  } catch (error) {
    if (!(error instanceof LayerTieError)) throw error;
    args.report(error.message);
    return 2;
  }
  const { stdout, exitCode } = renderLayers(analysis, rules.allowed, args.json, args.pretty);
  args.emit(`${stdout}\n`);
  return exitCode;
}
