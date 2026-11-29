import type { CollapseSettings } from "../collapse/settings.js";
import type { DuplicationReportSettings } from "../duplication/settings.js";
import type { LoadedProject } from "../extract/project.js";
import type { NodeKindRules } from "../kinds/rules.js";
import type { Out } from "../run/out.js";
import type { Graph, Thresholds } from "../schema.js";
import type { Key, Opts } from "./table.js";

// What a run reads once, at the edge, and hands to the one mode that answers.
export type Ctx = {
  readonly opts: Opts;
  // The flags the command line itself gave, by their option key.
  readonly given: ReadonlySet<Key>;
  readonly rootAbsolute: string;
  readonly repoRoot: string;
  readonly out: Out;
  readonly thresholds: Thresholds;
  readonly kindRules: NodeKindRules;
  readonly collapseSettings: CollapseSettings;
  readonly duplicationSettings: DuplicationReportSettings;
  // Every pass the flags given ask for, with the passes they stand on.
  readonly passes: ReadonlySet<Pass>;
};

export type Loaded = { readonly graph: Graph; readonly loaded: LoadedProject };

// An analysis a mode asks of the run. A pass names the pass it builds on in PASS_NEEDS, so a row
// states only what it asks for and the run loads whatever that stands on.
export type Pass =
  | "edges"
  | "crossRuntime"
  | "kinds"
  | "reach"
  | "clusters"
  | "interfaceWidth"
  | "deep"
  | "headers"
  | "data"
  | "typeChecker";

export const PASS_NEEDS = {
  edges: [],
  crossRuntime: ["edges"],
  kinds: ["crossRuntime"],
  reach: ["kinds"],
  clusters: ["crossRuntime"],
  interfaceWidth: ["edges"],
  deep: ["edges"],
  headers: [],
  data: [],
  typeChecker: [],
} as const satisfies Record<Pass, readonly Pass[]>;

// A gate that reads its ledger before the analysis runs: it may refuse, and it may need the edge pass.
export type Started = { readonly edges: boolean; readonly run: (loaded: Loaded) => number };
export type Start =
  | { readonly kind: "refused" }
  | { readonly kind: "idle" }
  | { readonly kind: "ready"; readonly started: Started };

// How a mode answers: on its own, before any analysis (it loads what it needs), on the loaded graph,
// or as a gate that starts first. `answers` says whether this face is the one the run will use.
export type Face = (
  | {
      readonly phase: "own";
      readonly run: (ctx: Ctx) => number | Promise<number>;
    }
  | { readonly phase: "graph"; readonly run: (ctx: Ctx, loaded: Loaded) => number }
  | { readonly phase: "prepared"; readonly start: (ctx: Ctx, answers: boolean) => Start }
) & { readonly refuse?: never };

export type Prepared = Extract<Face, { readonly phase: "prepared" }>;

// Rows that belong together for a rule only the family states.
export type Family = "duplication";

// A flag that is given without what it needs is refused before anything runs. `all` must all be
// given; `any` needs one of its keys, or one flag of a family. `says` is the refusal line, which
// names the flag and what it needs; left out, the interpreter derives it from those keys.
export type Needs<Keys extends string> = {
  readonly all?: readonly Keys[];
  readonly any?: readonly Keys[] | { readonly family: Family };
  readonly says?: string;
};

type Shared<Keys extends string> = {
  readonly help: string;
  readonly default?: string;
  readonly collect?: true;
  readonly implies?: readonly Pass[];
  readonly needs?: Needs<Keys>;
  // The modes this flag has no effect without: a warning, never a refusal.
  readonly ignoredWithout?: readonly Keys[];
};

// A flag that is not a mode: it rides one.
type OptionShape<Keys extends string> = Shared<Keys> & { readonly kind: "option" };

// A mode that can fail a run. `armedBy` are the flags that make it gate (a run that gives none only
// reports); "always" gates whenever it is given. The `gate` face answers an armed run, and `answer`
// the rest; left out, `gate` answers both.
type GateShape<Keys extends string> = Shared<Keys> & {
  readonly kind: "gate";
  readonly armedBy: "always" | readonly Keys[];
  readonly gate: Face;
  readonly answer?: Face;
  // Gates only when no named gate does (the smell gate).
  readonly fallback?: true;
  // Refused beside any named gate, given or not armed.
  readonly alone?: { readonly says: string };
};

// A mode that reads and never fails a run.
type ReportShape<Keys extends string> = Shared<Keys> & {
  readonly kind: "report" | "view";
  readonly answer: Face;
  // Answers without a gate: refused beside a gate (the one-gate rule).
  readonly gateless?: true;
  // Takes no other gateless mode beside it.
  readonly exclusive?: true;
  // Reads no ledger: it answers before any gate starts.
  readonly standalone?: true;
  readonly family?: Family;
};

export type RowShape<Keys extends string> =
  | ((OptionShape<Keys> | GateShape<Keys> | ReportShape<Keys>) & {
      readonly first?: never;
      readonly refuse?: never;
    })
  | (GateShape<Keys> & {
      // This mode's grammar answers before other gate checks or preparation.
      readonly first: true;
      readonly refuse?: (flags: Pick<Ctx, "given">) => string | null;
    });

// The flag text starts with the kebab-case of its key, as Commander derives the key from the flag.
type Kebab<S extends string> = S extends `${infer Head}${infer Tail}`
  ? `${Head extends Lowercase<Head> ? Head : `-${Lowercase<Head>}`}${Kebab<Tail>}`
  : S;
type FlagOf<K extends string> = `--${Kebab<K>}` | `--${Kebab<K>} ${string}`;

export type Row<K extends string, Keys extends string> = RowShape<Keys> & {
  readonly flag: FlagOf<K>;
};

// One row, checked on its own for the fields its kind needs.
export function flag<const T extends RowShape<string> & { readonly flag: string }>(row: T): T {
  return row;
}

// The table of every flag of the CLI: each key must be the camelCase of its flag, and a row may
// name only keys the table holds. The table keeps the type of its rows when one is wrong, so a
// wrong row is an error at that row and at its entry, not in everything that reads the table.
export function defineFlags<const T>(
  rows: T & { [K in keyof T & string]: Row<K, keyof T & string> },
): T {
  return rows;
}

// A face that prints one rendering of the loaded graph and exits 0.
export const shown = (render: (graph: Graph, ctx: Ctx) => string): Face => ({
  phase: "graph",
  run: (ctx: Ctx, { graph }: Loaded): number => {
    ctx.out.emit(`${render(graph, ctx)}\n`);
    return 0;
  },
});

type Settled = {
  readonly stdout: string | null;
  readonly warning: string | null;
  readonly exitCode?: number;
};

// A face for a flag that takes a value: it prints the render's stdout, warns on stderr, and exits
// with the code the render names.
export const settledWith = (
  key: "blast" | "find" | "file",
  render: (graph: Graph, ctx: Ctx, value: string) => Settled,
): Face => ({
  phase: "graph",
  run: (ctx: Ctx, { graph }: Loaded): number => {
    const value = ctx.opts[key];
    if (value === undefined) return 0;
    const { stdout, warning, exitCode } = render(graph, ctx, value);
    if (warning) process.stderr.write(`${warning}\n`);
    if (stdout !== null) ctx.out.emit(`${stdout}\n`);
    return exitCode ?? 0;
  },
});
