import { loadOverrides, type Reporter } from "../config.js";
import type { LoadedProject } from "../extract/project.js";
import type { DuplicationView, Opts } from "../modes/table.js";
import { stableStringify } from "../render/json.js";
import type { Graph } from "../schema.js";
import { spreadLines } from "../spread/render.js";
import { findExpressionClones } from "./clones.js";
import { findDataClumps } from "./clumps.js";
import type { Site } from "./scan.js";
import {
  type DuplicationReportSettings,
  DuplicationReportSettingsSchema,
  DuplicationSettingsSchema,
} from "./settings.js";
import { findTypeDuplication, type ShapeTwin, type TypeBranch, type TypeBuilder } from "./types.js";

const HUMAN_LIMIT = 20;
type ReportPart = { data: object; lines: string[] };

// The views a run of these flags renders, with the flags it was given.
export type DuplicationRequest = Pick<Opts, DuplicationView | "json" | "pretty">;

export function readDuplicationSettings(
  file: string | undefined,
  report: Reporter,
): DuplicationReportSettings | null {
  const defaults = DuplicationReportSettingsSchema.parse({});
  return file === undefined
    ? defaults
    : loadOverrides(file, DuplicationReportSettingsSchema.partial(), defaults, report);
}

const location = (site: Site): string => `${site.file}:${site.startLine}:${site.startColumn}`;

function cloneLines(clones: ReturnType<typeof findExpressionClones>): string[] {
  const lines = [`expression clones: ${clones.length}`];
  for (const clone of clones.slice(0, HUMAN_LIMIT)) {
    lines.push(`  ${clone.fileCount} files, ${clone.nodeCount} nodes: ${clone.expression}`);
    lines.push(...clone.sites.map((site) => `    ${location(site)}`));
  }
  return lines;
}

function clumpLines(report: ReturnType<typeof findDataClumps>): string[] {
  const lines = [`data clumps: ${report.clumps.length}`];
  for (const clump of report.clumps.slice(0, HUMAN_LIMIT)) {
    const description =
      "values" in clump
        ? `{${clump.values.join(", ")}} at ${clump.siteCount} sites`
        : `slots [${clump.slots.join(", ")}] at ${clump.siteCount} sites, ${clump.distinctTupleCount} distinct tuples`;
    lines.push(`  ${clump.callee}: ${description}`);
    lines.push(...clump.sites.map((site) => `    ${location(site)}`));
  }
  lines.push(`repeated arguments: ${report.repeatedArguments.length}`);
  for (const repeated of report.repeatedArguments.slice(0, HUMAN_LIMIT)) {
    lines.push(
      `  ${location(repeated.site)} ${repeated.callee}: ${repeated.value} in arguments ${repeated.arguments.map((a) => a.index).join(", ")} (zero-based)`,
    );
  }
  return lines;
}

function builderLines(builders: readonly TypeBuilder[]): string[] {
  const lines = [`type builders: ${builders.length}`];
  for (const builder of builders.slice(0, HUMAN_LIMIT)) {
    lines.push(
      `  ${builder.name} (${builder.file}:${builder.line}): ${builder.files.length} files, ${builder.sites.length} sites`,
    );
    lines.push(...builder.sites.map((site) => `    ${site.file}:${site.line}`));
  }
  return lines;
}

function twinLines(twins: readonly ShapeTwin[]): string[] {
  const lines = [`shape twins: ${twins.length}`];
  for (const twin of twins.slice(0, HUMAN_LIMIT)) {
    lines.push(`  ${twin.files.length} files: ${twin.shape}`);
    lines.push(...twin.decls.map((decl) => `    ${decl.name} (${decl.file}:${decl.line})`));
  }
  return lines;
}

function branchLines(branches: readonly TypeBranch[]): string[] {
  const lines = [`type branches: ${branches.length}`];
  for (const branch of branches.slice(0, HUMAN_LIMIT)) {
    lines.push(
      `  ${branch.name} (${branch.file}:${branch.line}): ${branch.files.length} files, ${branch.sites.length} sites, ${branch.outside.length} outside`,
    );
    lines.push(...branch.sites.map((site) => `    ${site.file}:${site.line} ${site.via}`));
  }
  return lines;
}

function reportParts(
  loaded: LoadedProject,
  graph: Graph,
  settings: DuplicationReportSettings,
  opts: DuplicationRequest,
  compositionRoots: readonly string[],
): ReportPart[] {
  let types: ReturnType<typeof findTypeDuplication> | undefined;
  const typeReport = () => {
    types ??= findTypeDuplication(loaded, settings, opts, compositionRoots);
    return types;
  };
  const views = {
    clones: () => {
      const clones = findExpressionClones(loaded, graph, settings);
      return { data: { clones }, lines: cloneLines(clones) };
    },
    clumps: () => {
      const clumps = findDataClumps(loaded, graph, settings);
      return { data: clumps, lines: clumpLines(clumps) };
    },
    builders: () => {
      const { builders } = typeReport();
      return { data: { builders }, lines: builderLines(builders) };
    },
    twins: () => {
      const { twins } = typeReport();
      return { data: { twins }, lines: twinLines(twins) };
    },
    branches: () => {
      const { branches } = typeReport();
      return { data: { branches }, lines: branchLines(branches) };
    },
    spread: () => {
      const spread = typeReport().spread.filter(
        (row) => typeof opts.spread !== "string" || row.name === opts.spread,
      );
      if (typeof opts.spread === "string" && spread.length === 0) {
        throw new Error(`no closed set named "${opts.spread}"`);
      }
      return { data: { spread }, lines: spreadLines(spread, typeof opts.spread === "string") };
    },
  } satisfies Record<DuplicationView, () => ReportPart>;
  const requested = (Object.keys(views) as DuplicationView[]).filter(
    (view) => opts[view] !== undefined,
  );
  return requested.map((view) => views[view]());
}

export type DuplicationRun = {
  readonly loaded: LoadedProject;
  readonly graph: Graph;
  readonly settings: DuplicationReportSettings;
  readonly opts: DuplicationRequest;
  // A view that asks the type checker is among them: their output reads differently.
  readonly typeChecker: boolean;
  readonly compositionRoots?: readonly string[];
};

export function renderDuplication(run: DuplicationRun): string {
  const { loaded, graph, settings, opts, typeChecker: typeView } = run;
  const parts = reportParts(loaded, graph, settings, opts, run.compositionRoots ?? []);
  const report = {
    settings: typeView ? settings : DuplicationSettingsSchema.strip().parse(settings),
    parseFailures: [...loaded.parseFailures],
    ...Object.assign({}, ...parts.map((part) => part.data)),
  };
  if (opts.json) return stableStringify(report, opts.pretty === true);
  return [
    typeView
      ? "duplication: a report, never a gate; findings need review"
      : "duplication: a report, never a gate; syntax matches need review",
    ...parts.flatMap((part) => part.lines),
    ...loaded.parseFailures.map((file) => `  cannot parse: ${file}`),
  ].join("\n");
}
