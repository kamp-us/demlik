import { renderFind } from "../declarations/find.js";
import { renderBlast } from "../render/blast.js";
import { renderFile } from "../render/file.js";
import { renderGraph } from "../render/graph.js";
import { renderHtml } from "../render/html.js";
import { renderPlan } from "../render/plan.js";
import { renderSmells } from "../render/smells.js";
import { renderTree } from "../render/tree.js";
import { isPlanAxis, type PlanAxis } from "../smells/plan.js";
import { type Ctx, flag, type Loaded, settledWith, shown } from "./row.js";

export const html = flag({
  kind: "view",
  flag: "--html",
  help: "emit a self-contained HTML report (human view); implies the edge pass",
  implies: ["edges"],
  answer: {
    phase: "graph",
    run: (ctx: Ctx, { graph }: Loaded): number => {
      ctx.out.emit(renderHtml(graph));
      return 0;
    },
  },
});

export const graph = flag({
  kind: "view",
  flag: "--graph",
  help: "emit the full Graph JSON (the large dump)",
  answer: shown((graph, { out }) => renderGraph(graph, out.pretty)),
});

export const blast = flag({
  kind: "view",
  flag: "--blast <id>",
  help: "callers of <id> (direct + transitive); requires the edge pass",
  implies: ["edges"],
  answer: settledWith("blast", (graph, { out }, id) =>
    renderBlast(graph, id, out.json, out.pretty),
  ),
});

export const find = flag({
  kind: "view",
  flag: "--find <name>",
  help: "every function and top-level declaration (type alias, interface, enum, class, constant) named <name>, as JSON: kind, file, line, exported flag and uses; implies the edge pass",
  implies: ["edges"],
  answer: settledWith("find", (graph, { out }, name) => renderFind(graph, name, out.pretty)),
});

export const file = flag({
  kind: "view",
  flag: "--file <f>",
  help: "emit one module + its functions",
  answer: settledWith("file", (graph, ctx, file) =>
    renderFile(graph, ctx.rootAbsolute, file, ctx.out.pretty),
  ),
});

export const plan = flag({
  kind: "view",
  flag: "--plan",
  help: "emit ranked refactor targets (human table; --json for PlanRow[])",
  answer: {
    phase: "graph",
    run: (ctx: Ctx, { graph }: Loaded): number => {
      const requested = ctx.opts.by;
      let axis: PlanAxis = "rot";
      if (isPlanAxis(requested)) {
        axis = requested;
      } else {
        process.stderr.write(`warning: unknown --by axis "${requested}"; falling back to "rot".\n`);
      }
      if (axis === "impact" && graph.provenance.pass !== "edges") {
        ctx.out.report("--by impact needs the call graph; add --edges");
        return 0;
      }
      ctx.out.emit(`${renderPlan(graph, axis, ctx.out.json, ctx.out.pretty)}\n`);
      return 0;
    },
  },
});

export const by = flag({
  kind: "option",
  flag: "--by <axis>",
  help: "plan ranking axis: rot | impact | complexity | size",
  default: "rot",
  ignoredWithout: ["plan"],
});

export const smells = flag({
  kind: "view",
  flag: "--smells",
  help: "emit all smells grouped by kind (human; --json for Smell[])",
  answer: shown((graph, { out }) => renderSmells(graph, out.json, out.pretty)),
});

export const tree = flag({
  kind: "view",
  flag: "--tree",
  help: "emit an indented file → function tree with inline smell markers",
  answer: shown((graph, { out }) =>
    out.json ? renderGraph(graph, out.pretty) : renderTree(graph),
  ),
});
