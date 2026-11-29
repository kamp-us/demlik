import type { ASTPath, JSCodeshift } from "jscodeshift";

/** A node as the parent of a reference: its type and any field. */
export type Loose = { readonly type: string } & Record<string, unknown>;

/** Where a reference sits decides what replaces it. */
export type Position =
  /** In a type: `x: Dispose`, `implements Dispose`. Its name is read in the type namespace. */
  | "type"
  /** In a type query: `typeof timeout`. The type is written in a type, the name is read as a value. */
  | "query"
  /** The name of a JSX element: `<MsgLog />`. */
  | "jsx-name"
  /** The object of a JSX member name: `<MsgLog.Row />`. */
  | "jsx-object"
  /** The callee of a call: `applyCell(...)`. */
  | "callee"
  /** The local of an export specifier: `export { timeout }`. */
  | "export"
  /** Anywhere else a value goes. */
  | "value";

/** The fields that name a member or a key, not a binding: `a.b`, `{ b: 1 }`, `class { b() {} }`. */
const KEYED = new Set([
  "ObjectProperty",
  "Property",
  "ObjectMethod",
  "ClassMethod",
  "ClassProperty",
  "ClassPrivateProperty",
  "ClassAccessorProperty",
  "PropertyDefinition",
  "MethodDefinition",
  "TSPropertySignature",
  "TSMethodSignature",
  "TSDeclareMethod",
  "TSEnumMember",
]);

const LABELLED = new Set([
  "LabeledStatement",
  "BreakStatement",
  "ContinueStatement",
]);

const DECLARES_IMPORT = new Set([
  "ImportSpecifier",
  "ImportDefaultSpecifier",
  "ImportNamespaceSpecifier",
]);

const TYPE_PARENTS = new Set([
  "TSTypeReference",
  "TSExpressionWithTypeArguments",
  "TSInterfaceHeritage",
  "TSClassImplements",
]);

const parentOf = (path: ASTPath): Loose => path.parent.node as Loose;

/**
 * Whether an Identifier or JSXIdentifier names a binding, as against naming a property, a key, a
 * label or an import's own specifier. A declaration with the same name is not told apart here: the
 * scope check in `resolvesTo` does that.
 */
export function isReference(path: ASTPath): boolean {
  const node = path.node as Loose;
  const parent = parentOf(path);
  if (node.type === "JSXIdentifier") {
    return (
      parent.type === "JSXOpeningElement" ||
      parent.type === "JSXClosingElement" ||
      (parent.type === "JSXMemberExpression" && parent.object === node)
    );
  }
  if (DECLARES_IMPORT.has(parent.type)) return false;
  if (
    (parent.type === "MemberExpression" ||
      parent.type === "OptionalMemberExpression") &&
    parent.property === node
  ) {
    return parent.computed === true;
  }
  if (KEYED.has(parent.type) && parent.key === node) {
    return parent.computed === true;
  }
  if (parent.type === "TSQualifiedName" && parent.right === node) return false;
  if (parent.type === "ExportSpecifier") {
    // `export { x } from "m"` names no binding of this file; `export { x }` names one.
    const declaration = path.parent.parent.node as Loose;
    return declaration.source == null && parent.local === node;
  }
  if (LABELLED.has(parent.type)) return false;
  return true;
}

export function positionOf(path: ASTPath): Position {
  const node = path.node as Loose;
  const parent = parentOf(path);
  if (parent.type === "ExportSpecifier") return "export";
  if (node.type === "JSXIdentifier") {
    return parent.type === "JSXMemberExpression" ? "jsx-object" : "jsx-name";
  }
  // `a.b.c` in a type is a chain of qualified names; the chain's parent says what it is.
  let up = path.parent;
  while ((up.node as Loose).type === "TSQualifiedName") up = up.parent;
  const holder = up.node as Loose;
  if (holder.type === "TSTypeQuery") return "query";
  if (TYPE_PARENTS.has(holder.type) || parent.type === "TSQualifiedName") {
    return "type";
  }
  if (parent.type === "CallExpression" && parent.callee === node) {
    return "callee";
  }
  return "value";
}

/**
 * The scope that declares `name` as seen from `path`, or null. A type reads the type namespace, where
 * a parameter or a variable of the same name is no shadow; anything else reads the values.
 */
export function declaredFor(
  path: ASTPath,
  name: string,
  position: Position,
): unknown {
  const scope = path.scope;
  return position === "type" ? scope?.lookupType(name) : scope?.lookup(name);
}

/** Whether the name at `path` is the file's own top-level one, with nothing between that shadows it. */
export function resolvesTo(
  path: ASTPath,
  name: string,
  position: Position,
  top: unknown,
): boolean {
  const declared = declaredFor(path, name, position);
  // A type import is no entry in the scope's type table, so an undeclared type name is the import.
  return position === "type"
    ? declared == null || declared === top
    : declared === top;
}

/** Whether something nearer than the file's top level declares `name` where `path` is. */
export function shadowedAt(
  path: ASTPath,
  name: string,
  position: Position,
  top: unknown,
): boolean {
  const declared = declaredFor(path, name, position);
  return declared != null && declared !== top;
}

/** Every reference to one of `names` in the file, in document order, bucketed by name. */
export function referencesByName(
  j: JSCodeshift,
  root: ReturnType<JSCodeshift>,
  names: ReadonlySet<string>,
): Map<string, ASTPath[]> {
  const found = new Map<string, ASTPath[]>();
  const add = (path: ASTPath) => {
    const name = (path.node as { name: string }).name;
    if (!names.has(name) || !isReference(path)) return;
    const list = found.get(name) ?? [];
    list.push(path);
    found.set(name, list);
  };
  root.find(j.Identifier).forEach(add);
  root.find(j.JSXIdentifier).forEach(add);
  return found;
}
