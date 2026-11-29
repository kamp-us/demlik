import { existsSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const src = resolve(here, "../..");
const pkg = JSON.parse(
  readFileSync(resolve(src, "../package.json"), "utf8"),
) as {
  exports: Record<string, string | { import?: string }>;
};

function localModule(file: string, specifier: string): string | null {
  let base: string;
  if (specifier.startsWith(".")) base = resolve(dirname(file), specifier);
  else if (
    specifier === "@demlik/tea" ||
    specifier.startsWith("@demlik/tea/")
  ) {
    const key =
      specifier === "@demlik/tea"
        ? "."
        : `.${specifier.slice("@demlik/tea".length)}`;
    const entry = pkg.exports[key];
    const target = typeof entry === "string" ? entry : entry?.import;
    if (target === undefined) throw new Error(`No tea export for ${specifier}`);
    base = resolve(src, target.replace(/^\.\/dist\//, "").replace(/\.js$/, ""));
  } else return null;
  const found = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    resolve(base, "index.ts"),
  ].find((path) => /\.tsx?$/.test(path) && existsSync(path));
  if (found === undefined)
    throw new Error(`Cannot resolve ${specifier} from ${file}`);
  return found;
}

it("no boot: reader import closure excludes stores and engines", () => {
  const pending = [resolve(here, "log-reader.ts")];
  const seen = new Set<string>();
  const forbidden = new Set<string>();
  while (pending.length > 0) {
    const file = pending.pop() as string;
    if (seen.has(file)) continue;
    seen.add(file);
    const name = relative(src, file);
    if (
      name === "internal/persistence/log-store.ts" ||
      name.startsWith("internal/engine/")
    )
      forbidden.add(name);
    const source = ts.createSourceFile(
      file,
      readFileSync(file, "utf8"),
      ts.ScriptTarget.Latest,
      true,
    );
    const add = (specifier: ts.Expression | undefined) => {
      if (specifier === undefined || !ts.isStringLiteralLike(specifier)) return;
      const dependency = localModule(file, specifier.text);
      if (dependency !== null) pending.push(dependency);
    };
    const visit = (node: ts.Node): void => {
      if (ts.isImportDeclaration(node)) {
        const clause = node.importClause;
        const bindings = clause?.namedBindings;
        if (
          clause === undefined ||
          (!clause.isTypeOnly &&
            (clause.name !== undefined ||
              bindings === undefined ||
              ts.isNamespaceImport(bindings) ||
              bindings.elements.some((part) => !part.isTypeOnly)))
        )
          add(node.moduleSpecifier);
      } else if (ts.isExportDeclaration(node) && !node.isTypeOnly) {
        if (
          node.exportClause === undefined ||
          !ts.isNamedExports(node.exportClause) ||
          node.exportClause.elements.some((part) => !part.isTypeOnly)
        )
          add(node.moduleSpecifier);
      } else if (
        ts.isCallExpression(node) &&
        (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(node.expression) &&
            node.expression.text === "require"))
      )
        add(node.arguments[0]);
      if (
        (ts.isFunctionDeclaration(node) || ts.isVariableDeclaration(node)) &&
        node.name !== undefined &&
        ts.isIdentifier(node.name) &&
        node.name.text === "eventSourcedStore"
      )
        forbidden.add(`${name}:eventSourcedStore`);
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  expect(seen.size).toBeGreaterThan(1);
  expect(
    [...forbidden],
    "reader import closure must contain no store or engine",
  ).toEqual([]);
});
