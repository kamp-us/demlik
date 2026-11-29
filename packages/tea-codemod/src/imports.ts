import type { ImportDeclaration, ImportSpecifier } from "jscodeshift";
import type { Edit } from "./edits.js";
import { teaSpecifier } from "./rows.js";
import { rangeOf } from "./uses.js";

/** The one import a file ends with for one new export. */
export interface Wanted {
  readonly subpath: string;
  readonly export: string;
  /** The name the file uses for it: the alias it already had, or the export's own name. */
  readonly local: string;
  /** Every old import that fed it was a type import, so it can stay one. */
  readonly typeOnly: boolean;
}

/** A specifier as babel parses it: `import { type X }` sets `importKind` on the specifier. */
type Specifier = ImportSpecifier & {
  importKind?: "type" | "typeof" | "value" | null;
};

export const importedName = (spec: ImportSpecifier): string => {
  const imported = spec.imported as { name?: string; value?: string };
  return imported.name ?? imported.value ?? "";
};

export const localName = (spec: ImportSpecifier): string =>
  spec.local?.name?.toString() ?? importedName(spec);

/** Whether a specifier is a type import, by its declaration (`import type`) or its own `type`. */
export const isTypeOnly = (
  decl: ImportDeclaration,
  spec: ImportSpecifier,
): boolean =>
  decl.importKind === "type" || (spec as Specifier).importKind === "type";

/** The specifier a declaration of `subpath` already holds for `name`, if any. */
export function findImported(
  decls: readonly ImportDeclaration[],
  subpath: string,
  name: string,
): ImportSpecifier | undefined {
  for (const decl of decls) {
    if (decl.source.value !== teaSpecifier(subpath)) continue;
    for (const spec of decl.specifiers ?? []) {
      if (spec.type === "ImportSpecifier" && importedName(spec) === name) {
        return spec;
      }
    }
  }
  return undefined;
}

/** One specifier of a declaration as the file will have it. */
interface SpecPlan {
  readonly imported: string;
  readonly local: string;
  typeOnly: boolean;
  /** The specifier as the file wrote it, until something about it changes. */
  text: string | undefined;
  readonly node: ImportSpecifier | undefined;
}

/** One import declaration as the file will have it. */
interface DeclPlan {
  readonly node: ImportDeclaration | undefined;
  source: string;
  kind: "type" | "value";
  /** A default import, which stays as it is. */
  readonly head: string;
  specs: SpecPlan[];
  changed: boolean;
  claimed: boolean;
}

/** How the file writes an import, so the one the codemod writes looks like its neighbours. */
interface Style {
  readonly quote: string;
  readonly space: string;
  readonly semi: string;
  readonly newline: string;
  readonly indent: string;
}

function styleOf(source: string, decls: readonly ImportDeclaration[]): Style {
  const first = decls[0];
  const texts = decls.map((decl) =>
    source.slice(rangeOf(decl).start, rangeOf(decl).end),
  );
  const named = texts.find((text) => text.includes("{"));
  const raw = (first?.source as { extra?: { raw?: string } })?.extra?.raw;
  const wrapped = texts.find((text) => /\{\s*\n/.test(text));
  return {
    quote: raw?.startsWith("'") ? "'" : '"',
    space: named !== undefined && /\{\S/.test(named) ? "" : " ",
    semi: texts[0]?.endsWith(";") ? ";" : "",
    newline: source.includes("\r\n") ? "\r\n" : "\n",
    indent:
      wrapped?.match(/\n([ \t]+)\S/)?.[1] ??
      (/^\t/m.test(source) ? "\t" : "  "),
  };
}

const specText = (spec: SpecPlan): string => {
  if (spec.text !== undefined) return spec.text;
  const name =
    spec.local === spec.imported
      ? spec.imported
      : `${spec.imported} as ${spec.local}`;
  return spec.typeOnly ? `type ${name}` : name;
};

/** The declaration as text. A list that was wrapped across lines and still has several names stays wrapped. */
function declText(plan: DeclPlan, style: Style, wrapped: boolean): string {
  const { quote, semi, newline, indent, space } = style;
  const kind = plan.kind === "type" ? "type " : "";
  const from = ` from ${quote}${plan.source}${quote}${semi}`;
  const names = plan.specs.map(specText);
  if (names.length === 0) return `import ${kind}${plan.head}${from}`;
  const lead = plan.head === "" ? "" : `${plan.head}, `;
  if (wrapped && names.length > 1) {
    const body = names.map((name) => `${indent}${name},`).join(newline);
    return `import ${kind}${lead}{${newline}${body}${newline}}${from}`;
  }
  return `import ${kind}${lead}{${space}${names.join(", ")}${space}}${from}`;
}

/** The lines a declaration takes, when it is alone on them; else just the declaration. */
function lines(source: string, start: number, end: number): [number, number] {
  let from = start;
  while (from > 0 && (source[from - 1] === " " || source[from - 1] === "\t")) {
    from -= 1;
  }
  let to = end;
  while (to < source.length && (source[to] === " " || source[to] === "\t")) {
    to += 1;
  }
  const alone =
    (from === 0 || source[from - 1] === "\n") &&
    (to >= source.length || source[to] === "\n" || source[to] === "\r");
  if (!alone) return [start, end];
  if (source[to] === "\r") to += 1;
  if (source[to] === "\n") to += 1;
  return [from, to];
}

function planOf(source: string, node: ImportDeclaration): DeclPlan {
  const specs: SpecPlan[] = [];
  let head = "";
  for (const spec of node.specifiers ?? []) {
    const text = source.slice(rangeOf(spec).start, rangeOf(spec).end);
    if (spec.type === "ImportSpecifier") {
      specs.push({
        imported: importedName(spec),
        local: localName(spec),
        typeOnly: (spec as Specifier).importKind === "type",
        text,
        node: spec,
      });
    } else if (spec.type === "ImportDefaultSpecifier") {
      head = text;
    }
  }
  return {
    node,
    source: node.source.value as string,
    kind: node.importKind === "type" ? "type" : "value",
    head,
    specs,
    changed: false,
    claimed: false,
  };
}

/**
 * Take the settled specifiers out of their declarations and put each wanted import where a reader
 * looks for it: in a declaration the file already has for that subpath, else in the first
 * declaration the move emptied, else in a new one after the file's last tea import. A declaration
 * left empty is dropped. What comes back is the edits that do it, on the original text.
 */
export function restructureImports(
  source: string,
  decls: readonly ImportDeclaration[],
  settled: ReadonlySet<ImportSpecifier>,
  wanted: readonly Wanted[],
): Edit[] {
  const style = styleOf(source, decls);
  const plans = decls.map((decl) => planOf(source, decl));
  const created: DeclPlan[] = [];

  for (const plan of plans) {
    const kept = plan.specs.filter(
      (spec) => spec.node === undefined || !settled.has(spec.node),
    );
    if (kept.length !== plan.specs.length) {
      plan.specs = kept;
      plan.changed = true;
    }
  }
  const emptied = (plan: DeclPlan) =>
    plan.changed && plan.specs.length === 0 && plan.head === "";
  const live = (plan: DeclPlan) => !emptied(plan) || plan.claimed;
  const hosts = () => [...plans, ...created];

  for (const want of wanted) {
    const at = teaSpecifier(want.subpath);
    const kind = want.typeOnly ? "type" : "value";
    const held = hosts().flatMap((plan) =>
      plan.source === at
        ? plan.specs
            .filter((spec) => spec.imported === want.export)
            .map((spec) => ({ plan, spec }))
        : [],
    )[0];
    if (held !== undefined) {
      // The file already imports it. Only a type import that now has to carry a value changes.
      const heldTypeOnly = held.plan.kind === "type" || held.spec.typeOnly;
      if (want.typeOnly || !heldTypeOnly) continue;
      held.plan.changed = true;
      if (held.plan.kind !== "type") {
        held.spec.typeOnly = false;
        held.spec.text = undefined;
        continue;
      }
      held.plan.specs = held.plan.specs.filter((spec) => spec !== held.spec);
    }

    const spec: SpecPlan = {
      imported: want.export,
      local: want.local,
      typeOnly: false,
      text: undefined,
      node: undefined,
    };
    // Where it goes, in order: a declaration the file keeps for this subpath and kind; one the
    // move emptied for this subpath; a kept declaration of the subpath, as an inline `type`; any
    // emptied one; a new one.
    const plain = (plan: DeclPlan) =>
      plan.source === at && plan.head === "" && live(plan);
    const exact = hosts().find((plan) => plain(plan) && plan.kind === kind);
    const inline = want.typeOnly
      ? hosts().find((plan) => plain(plan) && plan.kind === "value")
      : undefined;
    const spare = plans.filter((plan) => emptied(plan) && !plan.claimed);
    const emptiedHere = spare.find((plan) => plan.source === at);
    const reusable =
      emptiedHere ?? (inline === undefined ? spare[0] : undefined);

    if (exact !== undefined) {
      exact.specs.push(spec);
      exact.changed = true;
    } else if (reusable !== undefined) {
      reusable.source = at;
      reusable.kind = kind;
      reusable.specs = [spec];
      reusable.claimed = true;
    } else if (inline !== undefined) {
      spec.typeOnly = true;
      inline.specs.push(spec);
      inline.changed = true;
    } else {
      created.push({
        node: undefined,
        source: at,
        kind,
        head: "",
        specs: [spec],
        changed: true,
        claimed: true,
      });
    }
  }

  const edits: Edit[] = [];
  for (const plan of plans) {
    const node = plan.node as ImportDeclaration;
    const { start, end } = rangeOf(node);
    if (!live(plan)) {
      const [from, to] = lines(source, start, end);
      edits.push({ start: from, end: to, text: () => "" });
    } else if (plan.changed) {
      const wrapped = /\{\s*\n/.test(source.slice(start, end));
      edits.push({
        start,
        end,
        text: () => declText(plan, style, wrapped),
      });
    }
  }
  // A new declaration goes after the last one the file keeps; there is always one to put it after,
  // because a move that empties every declaration reuses the first for its new import.
  const anchor = plans.filter(live).pop();
  const after = anchor === undefined ? 0 : rangeOf(anchor.node).end;
  for (const plan of created) {
    edits.push({
      start: after,
      end: after,
      text: () => `${style.newline}${declText(plan, style, false)}`,
    });
  }
  return edits;
}
