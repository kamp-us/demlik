/**
 * Boundary parse for the typedoc JSON model.
 *
 * typedoc emits a large, loosely-typed JSON tree (`typedoc --json`). We never
 * trust it structurally — this module parses the raw `unknown` at the boundary
 * into the small, closed domain the reference generator actually consumes
 * (`DocModule` / `DocSymbol`), throwing on anything malformed. No `as` casts:
 * every field is checked with a type guard before it is read.
 */

import { commentText, isRecord, printDeclaration } from "./typedoc-declaration";

export { isRecord };

/** A single exported symbol on a module page (one table row, one declaration). */
export interface DocSymbol {
  readonly name: string;
  readonly kindLabel: string;
  /** One-line summary (first sentence of the symbol's TSDoc), possibly empty. */
  readonly summary: string;
  /**
   * The declaration as TypeScript: a function's signatures, a type's shape.
   * `null` only for a re-export whose target lies outside the project. A
   * function always carries one — the parse refuses a function with no call
   * signature.
   */
  readonly declaration: string | null;
  /**
   * The symbol's TSDoc carries `@experimental`: it has no stability promise,
   * whatever tier the subpath exporting it is stamped with.
   */
  readonly experimental: boolean;
}

/** A curated module: its own reference page. */
export interface DocModule {
  /** typedoc module name — "index" for the root barrel, else the dir name. */
  readonly name: string;
  /** The module-level TSDoc summary (from `@packageDocumentation`). */
  readonly summary: string;
  readonly symbols: readonly DocSymbol[];
}

// typedoc ReflectionKind is a numeric bitflag. Only the kinds a public module
// barrel can re-export at top level are mapped; anything else renders "Other".
const KIND_MODULE = 2;
const KIND_NAMESPACE = 4;
const KIND_REFERENCE = 4194304;
// A value an export can be (a function, an object, a class), which a namespace
// of the same name merges with: the namespace holds the value's types.
const VALUE_KINDS: ReadonlySet<number> = new Set([32, 64, 128]);
const KIND_LABELS: ReadonlyMap<number, string> = new Map([
  [4, "Namespace"],
  [8, "Enum"],
  [32, "Variable"],
  [64, "Function"],
  [128, "Class"],
  [256, "Interface"],
  [2097152, "Type"],
  [4194304, "Reference"],
]);

export function kindLabel(kind: number): string {
  return KIND_LABELS.get(kind) ?? "Other";
}

/**
 * The comment that documents a symbol. typedoc parks a function's TSDoc on its
 * first call signature rather than on the declaration reflection, so reading
 * only `sym.comment` leaves every documented function with an empty summary.
 * Prefer the declaration's own comment; fall back to the first signature's.
 */
function symbolComment(sym: Record<string, unknown>): unknown {
  if (isRecord(sym.comment)) return sym.comment;
  const [first] = Array.isArray(sym.signatures) ? sym.signatures : [];
  return isRecord(first) ? first.comment : undefined;
}

/** Whether a symbol's TSDoc carries the `@experimental` modifier tag. */
function isExperimental(comment: unknown): boolean {
  return (
    isRecord(comment) &&
    Array.isArray(comment.modifierTags) &&
    comment.modifierTags.includes("@experimental")
  );
}

/**
 * Every reflection in the project, by id — the lookup {@link resolveReference}
 * needs. Built once per parse by walking the whole tree, because a reference
 * and its target routinely live on different modules.
 */
function indexById(
  root: Record<string, unknown>,
): Map<number, Record<string, unknown>> {
  const byId = new Map<number, Record<string, unknown>>();
  const visit = (node: unknown): void => {
    if (!isRecord(node)) return;
    if (typeof node.id === "number") byId.set(node.id, node);
    if (Array.isArray(node.children)) for (const c of node.children) visit(c);
  };
  visit(root);
  return byId;
}

/**
 * Follow a re-export to the declaration it names.
 *
 * typedoc emits a symbol as a `Reference` (kind 4194304) whenever the module
 * exporting it is not the module declaring it — which is what EVERY entry point
 * that re-exports another entry point's symbol produces. Read as-is, such a row
 * renders "Reference" with an empty summary: the reader is told the name exists
 * and nothing else, and the page silently got worse the moment a subpath opened
 * over a module another subpath already carried (#205).
 *
 * A re-export is the same declaration reached by another path, so the row
 * renders the TARGET's kind and TSDoc under the name the module exports it as.
 * A reference whose target is missing from the project — one pointing outside
 * it, the shape `excludeExternals` leaves behind — falls back to the reference
 * itself rather than throwing: an unresolvable pointer is a thin row, not a
 * malformed model.
 */
function resolveReference(
  sym: Record<string, unknown>,
  byId: ReadonlyMap<number, Record<string, unknown>>,
): Record<string, unknown> {
  const seen = new Set<number>();
  let current = sym;
  while (
    current.kind === KIND_REFERENCE &&
    typeof current.target === "number"
  ) {
    if (seen.has(current.target)) return current;
    seen.add(current.target);
    const next = byId.get(current.target);
    if (next === undefined) return current;
    current = next;
  }
  return current;
}

/**
 * Parse the raw typedoc project JSON into the curated module list. Throws a
 * descriptive error if the tree is not the expected `{ children: Module[] }`
 * shape — a malformed model must fail loudly, never silently emit empty docs.
 */
export function parseTypedocModel(
  raw: unknown,
  declarationFor: typeof printDeclaration = printDeclaration,
): DocModule[] {
  if (!isRecord(raw) || !Array.isArray(raw.children)) {
    throw new Error(
      "typedoc model: expected an object with a `children` array",
    );
  }
  const byId = indexById(raw);
  const modules: DocModule[] = [];
  for (const child of raw.children) {
    if (!isRecord(child)) {
      throw new Error("typedoc model: a `children` entry is not an object");
    }
    if (typeof child.name !== "string" || typeof child.kind !== "number") {
      throw new Error("typedoc model: a module is missing `name`/`kind`");
    }
    if (child.kind !== KIND_MODULE) continue;
    const kids = Array.isArray(child.children) ? child.children : [];
    const entries: { sym: Record<string, unknown>; name: string }[] = [];
    for (const sym of kids) {
      if (
        !isRecord(sym) ||
        typeof sym.name !== "string" ||
        typeof sym.kind !== "number"
      ) {
        throw new Error(
          `typedoc model: a symbol on module '${child.name}' is malformed`,
        );
      }
      entries.push({ sym, name: sym.name });
    }
    // The name is the module's (that is how a consumer imports it); the kind,
    // the TSDoc and the printed shape are the declaration's, followed through
    // any re-export.
    const decls = entries.map(({ sym }) => resolveReference(sym, byId));
    // `function workQueue` and `namespace workQueue` are ONE export whose types
    // ride on it (ADR 0047, R3), but typedoc reflects them as two. The value is
    // the row; its namespace is printed under it, never listed beside it.
    const valueNames = new Set(
      entries.flatMap(({ name }, i) =>
        VALUE_KINDS.has(Number(decls[i]?.kind)) ? [name] : [],
      ),
    );
    const companions = new Map<string, Record<string, unknown>>();
    entries.forEach(({ name }, i) => {
      const decl = decls[i];
      if (decl?.kind === KIND_NAMESPACE && valueNames.has(name))
        companions.set(name, decl);
    });
    const symbols: DocSymbol[] = [];
    entries.forEach(({ sym, name }, i) => {
      const decl = decls[i];
      if (decl === undefined) return;
      if (decl.kind === KIND_NAMESPACE && companions.get(name) === decl) return;
      const companion = companions.get(name);
      const comment = symbolComment(decl);
      const printed = [
        declarationFor(name, decl),
        companion === undefined ? null : declarationFor(name, companion),
      ].filter((text): text is string => text !== null);
      symbols.push({
        name,
        kindLabel:
          companion === undefined
            ? kindLabel(
                typeof decl.kind === "number" ? decl.kind : Number(sym.kind),
              )
            : `${kindLabel(Number(decl.kind))} and namespace`,
        summary: firstSentence(commentText(comment)),
        declaration: printed.length === 0 ? null : printed.join("\n\n"),
        experimental: isExperimental(comment),
      });
    });
    modules.push({
      name: child.name,
      summary: commentText(child.comment),
      symbols,
    });
  }
  return modules;
}

/** Collapse whitespace and take the first sentence of a TSDoc blob. */
export function firstSentence(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat === "") return "";
  const m = flat.match(/^.*?[.!?](?=\s|$)/);
  return (m ? m[0] : flat).trim();
}
