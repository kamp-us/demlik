import { renderData } from "../data/render.js";
import { loadEnvKeyReport } from "../env-keys/query.js";
import { runHexagon } from "../hexagon/cli.js";
import { loadChurn, resolveChurnWindow, resolveHotspotsCliOptions } from "../hotspots/churn.js";
import { renderHotspots } from "../hotspots/render.js";
import { runOwners } from "../owners/run.js";
import {
  renderClusters,
  renderCrossRuntime,
  renderCycles,
  renderEnvKeys,
  renderInterfaceWidth,
  renderKinds,
  renderUnguarded,
} from "../render/analysis.js";
import { type Ctx, flag, type Loaded, shown } from "./row.js";

export const hexagon = flag({
  kind: "view",
  flag: "--hexagon",
  help: "emit one feature's Ports & Adapters (human; --json for data)",
  gateless: true,
  standalone: true,
  answer: {
    phase: "own",
    run: (ctx: Ctx): number => {
      runHexagon(ctx.rootAbsolute, ctx.out);
      return 0;
    },
  },
});

export const owners = flag({
  kind: "view",
  flag: "--owners",
  help: "emit who owns what in the scopes --boundary-rules declares under <path>, joined from the facts --boundaries and --hexagon read (human; --json for data): per feature the tables its adapters/driven/tables.ts declares, every other file that reaches one of them as a write (passed to insert, update or delete: B23's fact), a foreign-key (the file is itself a feature's tables file) or a read (named at run time and not written) with the file and where it sits, each followed through every re-export (export {t} from, export * from, export * as ns from, an imported name exported again, a feature's index.ts, a schema barrel, a circle of barrels) to the tables file that defines it, and the ports it offers and needs; per worker the bindings its configs declare, each with its kind, the files bindingOwners narrows it to and every site with where the file sits; per technology the interpreter root, the modules it covers and the files that import from the root; and under Not followed each file with a write it could not follow to a table, by kind (untraced-write: the table is not an import the file binds once, or is a name a file outside the tables files holds; unloaded-module: it comes from a module the run did not load; default-export; ambiguous-star: two export * supply it; export-equals: it comes through an export = module; raw-sql: SQL text that writes), the same rows as the tables: census of --boundaries. A view, never a gate: it reads no ledger and adds no rules key, exits 0 whatever the scopes hold, and exits 2 only for a rules file or a scope --boundaries also refuses, or beside any gate flag, --hexagon or --env-keys. Neither followed nor counted, because a name is followed and a value is not (no data flow): a table passed to a helper or to a computed member (db[\"insert\"](t)), a type-only re-export (erased at run time), a namespace taken whole, a read in raw SQL, and a pgSchema object imported from another module",
  gateless: true,
  exclusive: true,
  standalone: true,
  answer: {
    phase: "own",
    run: (ctx: Ctx): number =>
      runOwners(ctx.rootAbsolute, ctx.opts.boundaryRules, ctx.out, ctx.repoRoot),
  },
});

export const envKeys = flag({
  kind: "report",
  flag: "--env-keys",
  help: "env-var keys declared (wrangler vars/secrets, .dev.vars) but never read, and vice versa",
  gateless: true,
  answer: {
    phase: "own",
    run: (ctx: Ctx): number => {
      const report = loadEnvKeyReport(ctx.rootAbsolute, ctx.repoRoot);
      ctx.out.emit(`${renderEnvKeys(report, ctx.out.json, ctx.out.pretty)}\n`);
      return 0;
    },
  },
});

export const unguarded = flag({
  kind: "report",
  flag: "--unguarded",
  help: "effect nodes reachable from an entry with no auth on the path",
  implies: ["reach"],
  answer: shown((graph, { out }) => renderUnguarded(graph, out.json, out.pretty)),
});

export const clusters = flag({
  kind: "report",
  flag: "--clusters",
  help: "communities vs directories: where the layout lies (implies --cross-runtime)",
  implies: ["clusters"],
  answer: shown((graph, { out }) => renderClusters(graph, out.json, out.pretty)),
});

export const interfaceWidth = flag({
  kind: "report",
  flag: "--interface-width",
  help: "exports per package + external (outside-package) consumer counts; implies the edge pass",
  implies: ["interfaceWidth"],
  answer: shown((graph, { out }) => renderInterfaceWidth(graph, out.json, out.pretty)),
});

export const cycles = flag({
  kind: "report",
  flag: "--cycles",
  help: "module-import cycles, reported as participating files (implies --edges)",
  implies: ["edges"],
  answer: shown((graph, { out }) => renderCycles(graph, out.json, out.pretty)),
});

export const kinds = flag({
  kind: "report",
  flag: "--kinds",
  help: "classify each node entry|effect|auth|plain (implies --cross-runtime)",
  implies: ["kinds"],
  answer: shown((graph, { out }) => renderKinds(graph, out.json, out.pretty)),
});

export const crossRuntime = flag({
  kind: "report",
  flag: "--cross-runtime",
  help: "resolve env.<BINDING>.<method>() to the target worker (implies edges)",
  implies: ["crossRuntime"],
  answer: shown((graph, { out }) => renderCrossRuntime(graph, out.json, out.pretty)),
});

export const data = flag({
  kind: "report",
  flag: "--data",
  help: "data edges: which function reads or writes which D1 / Durable Object / KV / R2 / queue binding",
  implies: ["data"],
  answer: shown((graph, { out }) => renderData(graph, out.json, out.pretty)),
});

export const hotspots = flag({
  kind: "report",
  flag: "--hotspots",
  help: "churn x complexity hotspots (git log joined with complexity)",
  answer: {
    phase: "graph",
    run: (ctx: Ctx, { graph }: Loaded): number => {
      const { opts, out } = ctx;
      const resolved = resolveHotspotsCliOptions(opts.hotspotsDays, opts.hotspotsLimit, out.report);
      if (resolved === null) return 0;
      const window = resolveChurnWindow(resolved.days, opts.hotspotsSince);
      const churn = loadChurn(ctx.rootAbsolute, window);
      if (churn === null) {
        out.report(
          `${ctx.rootAbsolute} is not inside a git repository (or git is unavailable); --hotspots needs git history.`,
        );
        return 0;
      }
      out.emit(`${renderHotspots(graph, churn, window, resolved.limit, out.json, out.pretty)}\n`);
      return 0;
    },
  },
});

export const hotspotsDays = flag({
  kind: "option",
  flag: "--hotspots-days <n>",
  help: "hotspots window in days",
  default: "90",
});

export const hotspotsSince = flag({
  kind: "option",
  flag: "--hotspots-since <iso>",
  help: "window start ISO date (overrides --hotspots-days)",
});

export const hotspotsLimit = flag({
  kind: "option",
  flag: "--hotspots-limit <n>",
  help: "hotspots top-N (--json emits all rows)",
  default: "20",
});
