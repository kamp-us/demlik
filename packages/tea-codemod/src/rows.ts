import data from "../renames.json";

/** The rewrite kinds, read from `renames.json`: its `kinds` table holds the ADR's label for each. */
export type Kind = keyof typeof data.kinds;

/** One row of the rename table: one old import and the one new form that replaces it. */
export interface Row {
  readonly from: { readonly subpath: string; readonly name: string };
  readonly kind: Kind;
  readonly to: {
    /** The subpath the new export is imported from. */
    readonly subpath: string;
    /** The export to import. A verb row names one only when its call starts with it. */
    readonly export?: string;
    /** The dotted path of the member on that export. */
    readonly member?: string;
    /** A verb's new call, written as source with the old call's parameter names in it. */
    readonly call?: string;
    /** A value member of the old name that moves to another member: `Outcome.ok` to `Cmd.ok`. */
    readonly valueMembers?: Readonly<Record<string, string>>;
    /** The new form as the table and a hand-edit line print it, for a row the fields do not say. */
    readonly text?: string;
  };
  /** A verb's old call parameters, in order. The new call names them. */
  readonly params?: readonly string[];
  readonly goal: number;
}

export interface Table {
  /** Subpaths the codemod never touches (ADR 0047, Scope). */
  readonly outOfScope: ReadonlySet<string>;
  readonly rows: readonly Row[];
  lookup(subpath: string, name: string): Row | undefined;
  /** Whether a name is one the table moves code to: a file that imports it is already migrated. */
  isNew(subpath: string, name: string): boolean;
}

const KINDS = new Set<string>(Object.keys(data.kinds));

const fail = (row: number, why: string): never => {
  throw new Error(`renames.json row ${row}: ${why}`);
};

const text = (value: unknown, row: number, field: string): string =>
  typeof value === "string" && value !== ""
    ? value
    : fail(row, `${field} must be a non-empty string`);

/** Check one row's shape and give it its type. A row the interpreter cannot read throws at load. */
function toRow(raw: unknown, index: number): Row {
  const row = raw as Row;
  text(row?.from?.subpath, index, "from.subpath");
  text(row.from.name, index, "from.name");
  text(row.to?.subpath, index, "to.subpath");
  if (!KINDS.has(row.kind)) fail(index, `unknown kind ${String(row.kind)}`);
  if (typeof row.goal !== "number") fail(index, "goal must be a number");
  const { kind, to } = row;
  if (kind === "verb") {
    text(to.call, index, "to.call");
    if (!Array.isArray(row.params)) fail(index, "a verb needs params");
  } else if (kind === "manual") {
    text(to.text, index, "to.text");
  } else {
    text(to.export, index, "to.export");
  }
  return row;
}

/** Build the lookup the transform reads. */
export function loadTable(source: unknown = data): Table {
  const file = source as { outOfScope: string[]; rows: unknown[] };
  const rows = file.rows.map(toRow);
  const byFrom = new Map<string, Row>();
  for (const row of rows) {
    const key = `${row.from.subpath} ${row.from.name}`;
    if (byFrom.has(key)) throw new Error(`renames.json: two rows for ${key}`);
    byFrom.set(key, row);
  }
  const fresh = new Set(
    rows.flatMap((row) =>
      row.to.export === undefined ? [] : [`${row.to.subpath} ${row.to.export}`],
    ),
  );
  return {
    outOfScope: new Set(file.outOfScope),
    rows,
    lookup: (subpath, name) => byFrom.get(`${subpath} ${name}`),
    isNew: (subpath, name) => fresh.has(`${subpath} ${name}`),
  };
}

/** `@demlik/tea` is `.`, `@demlik/tea/flow` is `./flow`, anything else is not tea. */
export function teaSubpath(specifier: unknown): string | null {
  if (typeof specifier !== "string") return null;
  if (specifier === "@demlik/tea") return ".";
  if (specifier.startsWith("@demlik/tea/")) {
    return `./${specifier.slice("@demlik/tea/".length)}`;
  }
  return null;
}

/** The inverse of {@link teaSubpath}. */
export function teaSpecifier(subpath: string): string {
  return subpath === "." ? "@demlik/tea" : `@demlik/tea/${subpath.slice(2)}`;
}
