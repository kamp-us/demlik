import jscodeshift, {
  type ImportDeclaration,
  type ImportSpecifier,
} from "jscodeshift";
import makeTs from "jscodeshift/parser/ts.js";
import makeTsx from "jscodeshift/parser/tsx.js";
import { applyEdits, type Edit } from "./edits.js";
import {
  findImported,
  importedName,
  isTypeOnly,
  localName,
  restructureImports,
  type Wanted,
} from "./imports.js";
import {
  type Loose,
  positionOf,
  referencesByName,
  resolvesTo,
  shadowedAt,
} from "./references.js";
import { type Row, type Table, teaSpecifier, teaSubpath } from "./rows.js";
import { REWRITERS, type Use } from "./uses.js";

/** A place the codemod left alone, with the line a person starts from. */
export interface HandEdit {
  readonly line: number;
  readonly reason: string;
}

/** A tea name `renames.json` has no row for: it stays as it is. */
export interface Unmapped {
  readonly subpath: string;
  readonly name: string;
}

export interface Result {
  /** The file after the rewrite; the input itself when nothing changed. */
  readonly source: string;
  /** Old import specifiers moved to the new form. */
  readonly imports: number;
  /** Use sites rewritten. */
  readonly uses: number;
  readonly handEdits: readonly HandEdit[];
  readonly unmapped: readonly Unmapped[];
}

/**
 * jscodeshift's own `ts` and `tsx` parsers: the same ones `--parser=ts` and `--parser=tsx` pick.
 * TypeScript without JSX reads `<T>x` as a cast; with JSX it reads it as a tag.
 */
export type Parser = "ts" | "tsx";

const PARSERS = { ts: makeTs(), tsx: makeTsx() } as const;

/** One old import specifier that has a row to act on. */
interface Binding {
  readonly spec: ImportSpecifier;
  readonly row: Row;
  readonly from: string;
  readonly typeOnly: boolean;
  /** The new export it feeds, when its row has one. */
  target: Target | undefined;
  /** Uses rewritten. */
  rewritten: number;
  /** Uses (or the import itself) left for a hand edit. */
  held: boolean;
}

/** The new export one or more bindings feed, and the name the file will use for it. */
interface Target {
  readonly subpath: string;
  readonly export: string;
  readonly local: string;
  readonly bindings: Binding[];
  /** Why no binding can feed it: its name is taken. */
  readonly conflict: string | undefined;
}

/** same name and renamed export move the import itself: no member, no call. */
const moves = (row: Row) =>
  row.kind === "same-name" || row.kind === "renamed-export";

/** A row that leaves everything as it is: the same export from the same subpath. */
const staysPut = (row: Row) =>
  row.kind === "same-name" &&
  row.to.subpath === row.from.subpath &&
  row.to.export === row.from.name;

const lineOf = (node: unknown): number =>
  (node as { loc?: { start: { line: number } } }).loc?.start.line ?? 0;

/** The names a file declares at its top level that the scope walker does not see: types, enums, namespaces. */
function typeDeclarations(program: { body: unknown[] }): Set<string> {
  const names = new Set<string>();
  for (const statement of program.body) {
    const outer = statement as Loose;
    const inner = (outer.declaration ?? outer) as Loose;
    const id = inner.id as { name?: string } | null | undefined;
    if (
      id?.name !== undefined &&
      (inner.type === "TSTypeAliasDeclaration" ||
        inner.type === "TSInterfaceDeclaration" ||
        inner.type === "TSEnumDeclaration" ||
        inner.type === "TSModuleDeclaration" ||
        inner.type === "TSDeclareFunction")
    ) {
      names.add(id.name);
    }
  }
  return names;
}

/**
 * Rewrite one file's old tea imports and their uses to the new member form, as `renames.json`
 * says. It parses once, decides every use before it changes any, and edits the original text where
 * the uses and the imports are, so the rest of the file stays byte for byte as it was. It returns
 * the source unchanged when it has nothing to do. Anything it cannot rewrite safely stays as it is
 * and comes back as a hand edit.
 */
export function rewrite(
  source: string,
  table: Table,
  parser: Parser = "tsx",
): Result {
  const none: Result = {
    source,
    imports: 0,
    uses: 0,
    handEdits: [],
    unmapped: [],
  };
  if (!source.includes("@demlik/tea")) return none;

  const j = jscodeshift;
  const read = (code: string) => j(PARSERS[parser].parse(code) as never);
  const root = read(source);
  // `catch { ... }` has no binding, and ast-types' scope walker asserts that a catch clause's param
  // is a pattern, so any scope lookup inside one throws "null does not match type Pattern". Give
  // each one a binding no source uses. The tree is read, never printed, so nothing has to undo it.
  root
    .find(j.CatchClause)
    .filter((path) => path.node.param == null)
    .forEach((path) => {
      path.node.param = j.identifier("__teaCodemodNoBinding");
    });
  const program = root.find(j.Program).get();
  const top = program.scope;
  const handEdits: HandEdit[] = [];
  const unmapped: Unmapped[] = [];
  const hand = (node: unknown, reason: string) => {
    const line = lineOf(node);
    // Two specifiers on one line can fail for the same reason; one line says it.
    if (
      !handEdits.some((edit) => edit.line === line && edit.reason === reason)
    ) {
      handEdits.push({ line, reason });
    }
  };

  // 1. Every place the file reads tea by module name.
  const scoped = (specifier: unknown): string | undefined => {
    const subpath = teaSubpath(specifier);
    return subpath === null || table.outOfScope.has(subpath)
      ? undefined
      : subpath;
  };

  const decls: ImportDeclaration[] = [];
  root.find(j.ImportDeclaration).forEach((path) => {
    if ((path.parent.node as Loose).type !== "Program") return;
    if (scoped(path.node.source.value) !== undefined) decls.push(path.node);
  });

  root.find(j.ExportAllDeclaration).forEach((path) => {
    const subpath = scoped(path.node.source.value);
    if (subpath !== undefined) {
      hand(
        path.node,
        `re-export of everything from \`${teaSpecifier(subpath)}\`: its names change, rewrite the export by hand`,
      );
    }
  });
  root.find(j.ExportNamedDeclaration).forEach((path) => {
    const subpath = scoped(path.node.source?.value);
    if (subpath === undefined) return;
    for (const spec of path.node.specifiers ?? []) {
      const local = (spec as { local?: { name?: string } }).local?.name ?? "";
      const row = table.lookup(subpath, local);
      if (row !== undefined && !staysPut(row)) {
        hand(
          spec,
          `re-export of \`${local}\` from \`${teaSpecifier(subpath)}\`: it moves, rewrite the export by hand`,
        );
      }
    }
  });
  root.find(j.CallExpression).forEach((path) => {
    const callee = path.node.callee as Loose;
    const first = path.node.arguments[0] as Loose | undefined;
    const dynamic =
      callee.type === "Import" ||
      (callee.type === "Identifier" && callee.name === "require");
    const subpath = dynamic ? scoped(first?.value) : undefined;
    if (subpath !== undefined) {
      hand(
        path.node,
        `\`${callee.type === "Import" ? "import()" : "require()"}\` of \`${teaSpecifier(subpath)}\`: the names it reads cannot be rewritten`,
      );
    }
  });
  root.find(j.TSImportType).forEach((path) => {
    const subpath = scoped(
      (path.node.argument as unknown as Loose | undefined)?.value,
    );
    if (subpath !== undefined) {
      hand(
        path.node,
        `import type of \`${teaSpecifier(subpath)}\`: the names it reads cannot be rewritten`,
      );
    }
  });

  // 2. Every named import with a row, and the forms that have no static name list.
  const bindings: Binding[] = [];
  for (const decl of decls) {
    const subpath = scoped(decl.source.value) as string;
    for (const spec of decl.specifiers ?? []) {
      if (spec.type !== "ImportSpecifier") {
        hand(
          spec,
          `${spec.type === "ImportNamespaceSpecifier" ? "namespace" : "default"} import of \`${teaSpecifier(subpath)}\`: it has no static member list, rewrite its uses by hand`,
        );
        continue;
      }
      const name = importedName(spec);
      const row = table.lookup(subpath, name);
      if (row === undefined) {
        if (!table.isNew(subpath, name)) unmapped.push({ subpath, name });
        continue;
      }
      if (staysPut(row)) continue;
      bindings.push({
        spec,
        row,
        from: localName(spec),
        typeOnly: isTypeOnly(decl, spec),
        target: undefined,
        rewritten: 0,
        held: false,
      });
    }
  }
  if (bindings.length === 0) {
    return { ...none, handEdits: sorted(handEdits), unmapped };
  }

  // 3. The new exports the bindings feed, and whether the file can take their names.
  const taken = typeDeclarations(program.node);
  const owned = new Set(bindings.map((binding) => binding.from));
  const targets = new Map<string, Target>();
  for (const binding of bindings) {
    const { row } = binding;
    if (row.to.export === undefined) continue; // a verb on its first argument, or manual
    const key = `${row.to.subpath} ${row.to.export}`;
    const known = targets.get(key);
    if (known !== undefined) {
      binding.target = known;
      known.bindings.push(binding);
      continue;
    }
    const held = findImported(decls, row.to.subpath, row.to.export);
    const aliased =
      moves(row) && binding.from !== importedName(binding.spec)
        ? binding.from
        : undefined;
    const local = held ? localName(held) : (aliased ?? row.to.export);
    const takenBySomethingElse =
      held === undefined &&
      !owned.has(local) &&
      (top.declares(local) || taken.has(local));
    const created: Target = {
      subpath: row.to.subpath,
      export: row.to.export,
      local,
      bindings: [binding],
      conflict: takenBySomethingElse
        ? `\`${local}\` is already declared in this file, so the import \`${row.to.export}\` cannot be added`
        : undefined,
    };
    targets.set(key, created);
    binding.target = created;
  }

  // 4. Decide every use before changing any.
  const names = new Set(bindings.map((binding) => binding.from));
  const references = referencesByName(j, root, names);
  const edits: Edit[] = [];
  for (const binding of bindings) {
    const { row, target } = binding;
    if (target?.conflict !== undefined) {
      binding.held = true;
      hand(binding.spec, target.conflict);
      continue;
    }
    const found = (references.get(binding.from) ?? []).map((path) => ({
      path,
      position: positionOf(path),
    }));
    const paths = found.filter(({ path, position }) =>
      resolvesTo(path, binding.from, position, top),
    );
    for (const { path, position } of paths) {
      if (
        target !== undefined &&
        target.local !== binding.from &&
        shadowedAt(path, target.local, position, top)
      ) {
        binding.held = true;
        hand(
          path.node,
          `\`${row.from.name}\` cannot become \`${target.local}.…\` here: \`${target.local}\` is shadowed`,
        );
        continue;
      }
      const use: Use = {
        j,
        source,
        read,
        path,
        position,
        row,
        from: binding.from,
        to: target?.local,
      };
      const outcome = REWRITERS[row.kind](use);
      if ("edit" in outcome) {
        edits.push(outcome.edit);
        binding.rewritten += 1;
      } else if ("blocked" in outcome) {
        binding.held = true;
        hand(path.node, outcome.blocked);
      }
    }
    if (row.kind === "manual") {
      binding.held = true;
      if (paths.length === 0) {
        hand(
          binding.spec,
          `\`${row.from.name}\` has no mechanical rewrite: ${row.to.text}`,
        );
      }
    }
  }

  // 5. Move the imports. A target is wanted when a settled move or a rewritten use needs its name.
  const feeds = (binding: Binding) =>
    (moves(binding.row) && !binding.held) || binding.rewritten > 0;
  const settled = bindings.filter((binding) => !binding.held);
  const wanted: Wanted[] = [];
  for (const target of targets.values()) {
    const feeding = target.bindings.filter(feeds);
    if (feeding.length === 0) continue;
    wanted.push({
      subpath: target.subpath,
      export: target.export,
      local: target.local,
      typeOnly: feeding.every((binding) => binding.typeOnly),
    });
  }
  const removed = new Set(settled.map((binding) => binding.spec));
  edits.push(...restructureImports(source, decls, removed, wanted));

  if (edits.length === 0) {
    return { ...none, handEdits: sorted(handEdits), unmapped };
  }
  return {
    source: applyEdits(source, edits),
    imports: settled.length,
    uses: bindings.reduce((total, binding) => total + binding.rewritten, 0),
    handEdits: sorted(handEdits),
    unmapped,
  };
}

const sorted = (edits: HandEdit[]): HandEdit[] =>
  [...edits].sort(
    (a, b) => a.line - b.line || a.reason.localeCompare(b.reason),
  );
