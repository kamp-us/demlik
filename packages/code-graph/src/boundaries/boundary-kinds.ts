// The one place a boundary kind's facts live. A kind is a variant of `BoundaryViolation` in
// `violation.ts` (its tag) and a row of `ROWS` below (every other fact about it). To add a rule:
//   1. add its variant to `violation.ts`;
//   2. add its row to `ROWS`: `satisfies KindRegistry` does not compile until every fact is given;
//   3. write the judge that emits it, and, only if its failure needs advice nobody prints yet,
//      the `Advice` name below and its lines in `ADVICE_LINES` of `render.ts`;
//   4. a `deployable` kind also needs its rows in `FILE_JUDGES` (`deployables/judge.ts`) and
//      `READS_WORKER_CONFIGS` (`deployables/deployables.ts`), which the compiler points at;
//   5. document it in its section of `docs/reference/boundaries.md` and in SPEC.md's
//      `--boundaries` row, which no check enforces.
// The ledger's kind list and its null-`to` rule, the failure report, the test-file role and the
// rules file's opt-in lists all read these rows. None of them keeps a list of kinds of its own.
import type { BoundaryKind } from "./violation.js";

// What a crossing is: an import edge, an impure use (a row of `IMPURE_GLOBALS` used or opened, a
// world library imported, a worker binding used, a table constructor called, a table written), a
// technology a file reaches that is not its own to reach (named, with no import specifier of its
// own), or an entry (a feature's, a package under a library root, a loop of workers, an entry file
// that holds more than re-exports) that no rule places.
export type Crossing = "import" | "impure" | "technology" | "entry";

// Which fix advice a kind's failure adds: `feature` is always printed, and the hexagonal, impure,
// library, deployable, shape, table, interpreter and test blocks only when a kind that needs
// them fails.
export type Advice =
  | "feature"
  | "hexagonal"
  | "impure"
  | "library"
  | "deployable"
  | "package"
  | "shape"
  | "table"
  | "interpreter"
  | "test";

// The rules-file key that turns a kind on, as a name: `shape` is `applicationShape`, `table` is
// `tableOwnership`, `deployable` is `acrossDeployables`. A kind such a key does not list does not
// run, so a release that adds a kind never fails the merge gate of a repo that did not ask for it.
export type Family = "shape" | "table" | "deployable";

export type KindRow = {
  // The rule as the report prints it. A number is never reused: B2, B5, B9 and B13 are retired.
  readonly rule: `B${number}`;
  readonly crossing: Crossing;
  readonly advice: Advice;
  // Whether a kind can cross to something that is not a file of the scope: a bare import
  // (`application-import-outside-allowlist`), an impure global or world library (`impure`), a worker
  // binding (`binding-outside-driven-adapter`), a table (`table-declared-outside-tables`,
  // `table-written-outside-owner`), a technology a file reaches (`technology-outside-interpreter`)
  // or an entry (`unknown-zone` of a feature, `index-not-exports-only` of an entry file,
  // `library-undeclared` of a package, `worker-call-cycle` of workers). Every other kind names its
  // target file, or for an import of a library (`library-imports-up`,
  // `adapter-library-imported-outside-driven`) or of another workspace
  // (`relative-import-crosses-workspace`, `package-import-crosses-deployable`) its directory.
  readonly mayHaveNoFile: boolean;
  // Whether a test file (the rules file's `testFiles`) is still judged by the kind. A test file
  // sits in no zone: it may import any file of its own feature, read the clock and use the console.
  // B1 and B4 still judge what a test imports across features, B3 a test in `lib`, B12 a library
  // test importing upward, B14 an adapter library imported from outside a driven adapter, and B19 a
  // relative path out of the workspace, whatever the file is named. B11 and B18 hold no file. B20
  // exists for the test role: it judges a test, and no other file. B22 and B23 do not judge a test,
  // which seeds the tables it runs against. B25 replaces B4 for a file under an interpreter root, so
  // it judges a test as B4 does. B24 leaves a test alone, as Binclusive's F17 does
  // (Binclusive/monorepo#8540): it reads only `ports.ts` and adapter files, and a test that imports a
  // covered module is no adapter for the technology.
  readonly judgesTestFiles: boolean;
  // The opt-in list that holds the kind, or null when no list does: another key (`interpreters`,
  // `compositionRoots`) or the declared place switches it.
  readonly family: Family | null;
};

export type KindRegistry = Readonly<Record<BoundaryKind, KindRow>>;

// One row per kind, in the order `BOUNDARY_KINDS` has always listed them: the ledger's refusals
// print the kinds in this order. A new row goes at the end.
const ROWS = {
  "adapter-library-imported-outside-driven": {
    rule: "B14",
    crossing: "import",
    advice: "library",
    mayHaveNoFile: false,
    judgesTestFiles: true,
    family: null,
  },
  "application-import-outside-allowlist": {
    rule: "B16",
    crossing: "import",
    advice: "shape",
    mayHaveNoFile: true,
    judgesTestFiles: false,
    family: "shape",
  },
  "application-imports-adapter": {
    rule: "B6",
    crossing: "import",
    advice: "hexagonal",
    mayHaveNoFile: false,
    judgesTestFiles: false,
    family: null,
  },
  "binding-outside-driven-adapter": {
    rule: "B17",
    crossing: "impure",
    advice: "deployable",
    mayHaveNoFile: true,
    judgesTestFiles: false,
    family: "deployable",
  },
  "cross-feature": {
    rule: "B1",
    crossing: "import",
    advice: "feature",
    mayHaveNoFile: false,
    judgesTestFiles: true,
    family: null,
  },
  "driving-reaches-driven": {
    rule: "B8",
    crossing: "import",
    advice: "hexagonal",
    mayHaveNoFile: false,
    judgesTestFiles: false,
    family: null,
  },
  impure: {
    rule: "B7",
    crossing: "impure",
    advice: "impure",
    mayHaveNoFile: true,
    judgesTestFiles: false,
    family: null,
  },
  "index-not-exports-only": {
    rule: "B15",
    crossing: "entry",
    advice: "shape",
    mayHaveNoFile: true,
    judgesTestFiles: false,
    family: "shape",
  },
  "interpreter-imports-feature": {
    rule: "B25",
    crossing: "import",
    advice: "interpreter",
    mayHaveNoFile: false,
    judgesTestFiles: true,
    family: null,
  },
  "lib-imports-feature": {
    rule: "B3",
    crossing: "import",
    advice: "feature",
    mayHaveNoFile: false,
    judgesTestFiles: true,
    family: null,
  },
  "library-imports-up": {
    rule: "B12",
    crossing: "import",
    advice: "library",
    mayHaveNoFile: false,
    judgesTestFiles: true,
    family: null,
  },
  "library-undeclared": {
    rule: "B11",
    crossing: "entry",
    advice: "library",
    mayHaveNoFile: true,
    judgesTestFiles: true,
    family: null,
  },
  "outside-imports-feature-internal": {
    rule: "B4",
    crossing: "import",
    advice: "feature",
    mayHaveNoFile: false,
    judgesTestFiles: true,
    family: null,
  },
  "relative-import-crosses-workspace": {
    rule: "B19",
    crossing: "import",
    advice: "deployable",
    mayHaveNoFile: false,
    judgesTestFiles: true,
    family: "deployable",
  },
  "package-import-crosses-deployable": {
    rule: "B21",
    crossing: "import",
    advice: "package",
    mayHaveNoFile: false,
    judgesTestFiles: true,
    family: "deployable",
  },
  "table-declared-outside-tables": {
    rule: "B22",
    crossing: "impure",
    advice: "table",
    mayHaveNoFile: true,
    judgesTestFiles: false,
    family: "table",
  },
  "table-written-outside-owner": {
    rule: "B23",
    crossing: "impure",
    advice: "table",
    mayHaveNoFile: true,
    judgesTestFiles: false,
    family: "table",
  },
  "technology-outside-interpreter": {
    rule: "B24",
    crossing: "technology",
    advice: "interpreter",
    mayHaveNoFile: true,
    judgesTestFiles: false,
    family: null,
  },
  "test-reaches-composition-root": {
    rule: "B20",
    crossing: "import",
    advice: "test",
    mayHaveNoFile: false,
    judgesTestFiles: true,
    family: null,
  },
  "unknown-zone": {
    rule: "B10",
    crossing: "entry",
    advice: "hexagonal",
    mayHaveNoFile: true,
    judgesTestFiles: false,
    family: null,
  },
  "worker-call-cycle": {
    rule: "B18",
    crossing: "entry",
    advice: "deployable",
    mayHaveNoFile: true,
    judgesTestFiles: true,
    family: "deployable",
  },
} as const satisfies KindRegistry;

export const KINDS: KindRegistry = ROWS;

// The kinds a family lists, as the type `z.enum` reads.
export type KindsOf<F extends Family> = {
  [K in BoundaryKind]: (typeof ROWS)[K]["family"] extends F ? K : never;
}[BoundaryKind];

export const BOUNDARY_KINDS = Object.keys(KINDS) as BoundaryKind[];

const ruleNumber = (kind: BoundaryKind): number => Number(KINDS[kind].rule.slice(1));

// A family's kinds in rule order, which is the order its refusal prints them in.
export function kindsOf<F extends Family>(family: F): [KindsOf<F>, ...KindsOf<F>[]] {
  const kinds = BOUNDARY_KINDS.filter((kind) => KINDS[kind].family === family).sort(
    (a, b) => ruleNumber(a) - ruleNumber(b),
  );
  return kinds as [KindsOf<F>, ...KindsOf<F>[]];
}

export function crossingOf(entry: { readonly kind: BoundaryKind }): Crossing {
  return KINDS[entry.kind].crossing;
}
