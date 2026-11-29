import type { TypeContext } from "../checker/context.js";
import { EQUALITY_KINDS } from "../duplication/literals.js";
import * as ts from "../engine/tsgo.js";

export type MemberValue = string | number | ts.TsSymbol;

export function readNode<T>(node: ts.Node, context: TypeContext, read: () => T): T | undefined {
  try {
    return read();
  } catch (error) {
    // The server's error for one node leaves the session usable, so the next node can go on. A
    // lost session answers nothing true again, and skipping on would hide the first failure.
    if (error instanceof ts.SessionLost) throw error;
    const file = context.relativePath(node.getSourceFile());
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`spread: skipped ${file}:${context.startLine(node)}: ${message}`);
    return undefined;
  }
}

export function memberValue(node: ts.Node, context: TypeContext): MemberValue | undefined {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  const type = context.types.getTypeAtLocation(node);
  if (type?.isStringLiteralType() || type?.isNumberLiteralType()) return type.value;
  const symbol = context.symbolOf(node);
  return symbol !== undefined && context.declarationsOf(symbol).some(ts.isEnumMember)
    ? symbol
    : undefined;
}

type TypeUse = { type: ts.Type | undefined; syntax?: ts.TypeNode };
type Reader = (node: ts.Expression, context: TypeContext) => TypeUse | undefined;
const MEMBER_OPERATIONS = new Set(["Exclude", "Extract"]);
const OPERATION_WRAPPERS = new Set([ts.SyntaxKind.UnionType, ts.SyntaxKind.ParenthesizedType]);

export function operationInput(
  node: ts.Node | undefined,
  context: TypeContext,
): ts.TypeNode | undefined {
  while (node !== undefined && OPERATION_WRAPPERS.has(node.kind)) {
    node = node.parent;
  }
  if (node === undefined || !ts.isTypeReferenceNode(node)) return undefined;
  const reference = context.symbolOf(node.typeName);
  const symbol =
    reference === undefined ? undefined : (context.aliasedSymbol(reference) ?? reference);
  const builtIn =
    symbol !== undefined &&
    MEMBER_OPERATIONS.has(symbol.name) &&
    context
      .declarationsOf(symbol)
      .some((declaration) => context.libraryKind(declaration.getSourceFile()) !== null);
  return builtIn ? node.typeArguments?.[0] : undefined;
}

export function subjectSyntax(node: ts.Expression, context: TypeContext): ts.TypeNode | undefined {
  const symbol = context.symbolOf(node);
  const declarations = symbol === undefined ? [] : context.declarationsOf(symbol);
  return declarations.flatMap((declaration) =>
    "type" in declaration && declaration.type !== undefined
      ? [declaration.type as ts.TypeNode]
      : [],
  )[0];
}

function subjectUse(node: ts.Expression, context: TypeContext): TypeUse {
  return { type: subjectType(node, context), syntax: subjectSyntax(node, context) };
}

export function subjectType(node: ts.Expression, context: TypeContext): ts.Type | undefined {
  const symbol = context.symbolOf(node);
  const declared = symbol === undefined ? undefined : context.types.getTypeOfSymbol(symbol);
  return declared?.getAliasSymbol() !== undefined
    ? declared
    : context.types.getTypeAtLocation(node);
}

const PARENTS: Partial<Record<ts.SyntaxKind, Reader>> = {
  [ts.SyntaxKind.LiteralType]: (node, context) => {
    return {
      type: context.types.getTypeFromTypeNode(node.parent as ts.LiteralTypeNode),
      syntax: operationInput(node.parent?.parent, context),
    };
  },
  [ts.SyntaxKind.BinaryExpression]: (node, context) => {
    const binary = node.parent as ts.BinaryExpression;
    return EQUALITY_KINDS.has(binary.operatorToken.kind)
      ? subjectUse(binary.left === node ? binary.right : binary.left, context)
      : undefined;
  },
  [ts.SyntaxKind.CaseClause]: (node, context) => {
    const statement = node.parent?.parent?.parent;
    return statement !== undefined && ts.isSwitchStatement(statement)
      ? subjectUse(statement.expression, context)
      : undefined;
  },
};

export function literalType(node: ts.Expression, context: TypeContext): TypeUse {
  const read = node.parent === undefined ? undefined : PARENTS[node.parent.kind];
  return (
    read?.(node, context) ?? {
      type: context.types.getContextualType(node),
      syntax: context.contextualTypeNode(node),
    }
  );
}

const SITES: Partial<
  Record<ts.SyntaxKind, (node: ts.Node, context: TypeContext) => ts.Type | undefined>
> = {
  [ts.SyntaxKind.StringLiteral]: (node, context) =>
    literalType(node as ts.Expression, context).type,
  [ts.SyntaxKind.NoSubstitutionTemplateLiteral]: (node, context) =>
    literalType(node as ts.Expression, context).type,
  [ts.SyntaxKind.SwitchStatement]: (node, context) =>
    subjectType((node as ts.SwitchStatement).expression, context),
  [ts.SyntaxKind.ObjectLiteralExpression]: (node, context) =>
    context.types.getContextualType(node as ts.Expression),
  [ts.SyntaxKind.ArrayLiteralExpression]: (node, context) =>
    context.types.getContextualType(node as ts.Expression),
};

export function siteType(node: ts.Node, context: TypeContext): ts.Type | undefined {
  return SITES[node.kind]?.(node, context);
}
