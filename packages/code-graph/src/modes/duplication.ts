import { resolveBoundaryRules } from "../config.js";
import { renderDuplication } from "../duplication/report.js";
import { type Ctx, type Face, flag, type Loaded } from "./row.js";

// One face for the six views: a run that gives several renders them together, in table order.
const duplication: Face = {
  phase: "graph",
  run: (ctx: Ctx, { graph, loaded }: Loaded): number => {
    try {
      const rules =
        ctx.passes.has("typeChecker") && ctx.opts.boundaryRules !== undefined
          ? resolveBoundaryRules(ctx.opts.boundaryRules, ctx.out.report)
          : undefined;
      if (rules === null) return 0;
      ctx.out.emit(
        `${renderDuplication({ loaded, graph, settings: ctx.duplicationSettings, opts: ctx.opts, typeChecker: ctx.passes.has("typeChecker"), compositionRoots: rules?.compositionRoots })}\n`,
      );
    } catch (error) {
      ctx.out.report(error instanceof Error ? error.message : String(error));
    }
    return 0;
  },
};

export const clones = flag({
  kind: "report",
  flag: "--clones",
  help: "repeated normalized expressions across files (report only; no tsconfig needed)",
  family: "duplication",
  answer: duplication,
});

export const clumps = flag({
  kind: "report",
  flag: "--clumps",
  help: "named values passed together and values repeated across arguments (report only)",
  family: "duplication",
  answer: duplication,
});

export const builders = flag({
  kind: "report",
  flag: "--builders",
  help: "named record types built in several files (report only; needs tsconfig)",
  family: "duplication",
  implies: ["typeChecker"],
  answer: duplication,
});

export const twins = flag({
  kind: "report",
  flag: "--twins",
  help: "record shapes declared in several files (report only; needs tsconfig)",
  family: "duplication",
  implies: ["typeChecker"],
  answer: duplication,
});

export const branches = flag({
  kind: "report",
  flag: "--branches",
  help: "named types branched on in several files (report only; needs tsconfig)",
  family: "duplication",
  implies: ["typeChecker"],
  answer: duplication,
});

export const spread = flag({
  kind: "view",
  flag: "--spread [name]",
  help: "files to touch to add a closed-set case (planning report; needs tsconfig)\nput the path first: code-graph <path> --spread [name]",
  family: "duplication",
  implies: ["typeChecker"],
  answer: duplication,
});

export const duplicationConfig = flag({
  kind: "option",
  flag: "--duplication-config <file>",
  help: "JSON overrides for duplication reports",
  needs: { any: { family: "duplication" } },
});
