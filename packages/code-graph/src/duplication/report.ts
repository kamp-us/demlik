import type { Opts } from "../cli.js";
import { loadOverrides, type Reporter } from "../config.js";
import type { LoadedProject } from "../extract/project.js";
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
import {
  findTypeDuplication,
  type ShapeTwin,
  TYPE_VIEWS,
  type TypeBranch,
  type TypeBuilder,
} from "./types.js";

const HUMAN_LIMIT = 20;
const VIEWS = ["clones", "clumps", ...TYPE_VIEWS] as const;
type ReportPart = { data: object; lines: string[] };

const GATE_FLAGS = [
  "ci",
  "layers",
  "writeCeilings",
  "acceptCrossings",
  "acceptDead",
  "acceptSmells",
] satisfies readonly (keyof Opts)[];

export function duplicationRequested(opts: Opts): boolean {
  return VIEWS.some((view) => opts[view]);
}

export function duplicationRefusal(opts: Opts): string | null {
  if (!duplicationRequested(opts)) {
    return opts.duplicationConfig === undefined
      ? null
      : "--duplication-config needs --clones, --clumps, --builders, --twins, --branches or --spread";
  }
  const gate = GATE_FLAGS.some((flag) => opts[flag] === true);
  if (!gate) return null;
  if (opts.spread) return "--spread is a planning view, never a gate; run gates separately";
  return TYPE_VIEWS.some((view) => opts[view])
    ? "--clones, --clumps, --builders, --twins and --branches are reports; run gates separately"
    : "--clones and --clumps are reports; run gates separately";
}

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
  opts: Opts,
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
  } satisfies Record<(typeof VIEWS)[number], () => ReportPart>;
  return VIEWS.filter((view) => opts[view]).map((view) => views[view]());
}

export function renderDuplication(
  loaded: LoadedProject,
  graph: Graph,
  settings: DuplicationReportSettings,
  opts: Opts,
  compositionRoots: readonly string[] = [],
): string {
  const parts = reportParts(loaded, graph, settings, opts, compositionRoots);
  const typeView = TYPE_VIEWS.some((view) => opts[view]);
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
