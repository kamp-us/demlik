import type { TypeContext } from "../checker/context.js";
import * as ts from "../engine/tsgo.js";

export type TableKeys = { type: ts.Type; complete: boolean };
type Bindings = ReadonlyMap<ts.TsSymbol, ts.Type>;
type Scope = { context: TypeContext; bindings: Bindings; seen: ReadonlySet<ts.TsSymbol> };
type Form = { keys?: boolean; complete?: boolean };
const FORMS: Readonly<Record<string, Form>> = {
  Record: { keys: true, complete: true },
  Readonly: {},
  Required: { complete: true },
  Partial: { complete: false },
};

function boundType(type: ts.Type | undefined, bindings: Bindings): ts.Type | undefined {
  const symbol = type?.getSymbol();
  return symbol === undefined ? type : (bindings.get(symbol) ?? type);
}

function nodeType(node: ts.TypeNode | undefined, scope: Scope): ts.Type | undefined {
  return node === undefined
    ? undefined
    : boundType(scope.context.types.getTypeFromTypeNode(node), scope.bindings);
}

function declarationKeys(node: ts.Node, args: readonly ts.Type[], scope: Scope): TableKeys[] {
  if (ts.isMappedTypeNode(node)) return syntaxKeys(node, scope);
  if (!ts.isTypeAliasDeclaration(node)) return [];
  const bindings = new Map(scope.bindings);
  node.typeParameters?.forEach((parameter, index) => {
    const symbol = scope.context.symbolOf(parameter);
    const value = args[index];
    if (symbol !== undefined && value !== undefined) bindings.set(symbol, value);
  });
  return syntaxKeys(node.type, { ...scope, bindings });
}

function aliasKeys(symbol: ts.TsSymbol, args: readonly ts.Type[], scope: Scope): TableKeys[] {
  if (scope.seen.has(symbol)) return [];
  const declarations = scope.context.declarationsOf(symbol);
  const form = declarations.some((node) => scope.context.libraryKind(node.getSourceFile()) !== null)
    ? FORMS[symbol.name]
    : undefined;
  if (form !== undefined) {
    const type = boundType(args[0], scope.bindings);
    if (type === undefined) return [];
    return form.keys
      ? [{ type, complete: true }]
      : typeKeys(type, scope).map((keys) => ({
          ...keys,
          complete: form.complete ?? keys.complete,
        }));
  }
  const seen = new Set(scope.seen).add(symbol);
  return declarations.flatMap((node) => declarationKeys(node, args, { ...scope, seen }));
}

function typeKeys(type: ts.Type | undefined, scope: Scope): TableKeys[] {
  if (type === undefined) return [];
  if (type.isIntersectionType()) return type.getTypes().flatMap((part) => typeKeys(part, scope));
  const symbol = type.getAliasSymbol() ?? type.getSymbol();
  return symbol === undefined ? [] : aliasKeys(symbol, type.getAliasTypeArguments(), scope);
}

type Reader = (node: ts.TypeNode, scope: Scope) => TableKeys[];
const READERS = {
  [ts.SyntaxKind.ParenthesizedType]: (node, scope) =>
    syntaxKeys((node as ts.ParenthesizedTypeNode).type, scope),
  [ts.SyntaxKind.IntersectionType]: (node, scope) =>
    (node as ts.IntersectionTypeNode).types.flatMap((part) => syntaxKeys(part, scope)),
  [ts.SyntaxKind.MappedType]: (node, scope) => {
    const mapped = node as ts.MappedTypeNode;
    const type = nodeType(mapped.typeParameter.constraint, scope);
    const complete =
      mapped.questionToken === undefined || mapped.questionToken.kind === ts.SyntaxKind.MinusToken;
    return type === undefined ? [] : [{ type, complete }];
  },
  [ts.SyntaxKind.TypeReference]: (node, scope) => {
    const reference = node as ts.TypeReferenceNode;
    const symbol = scope.context.symbolOf(reference.typeName);
    if (symbol === undefined) return [];
    const bound = scope.bindings.get(symbol);
    if (bound !== undefined) return typeKeys(bound, scope);
    const target = scope.context.aliasedSymbol(symbol) ?? symbol;
    const args = (reference.typeArguments ?? []).flatMap((arg) => {
      const type = nodeType(arg, scope);
      return type === undefined ? [] : [type];
    });
    return aliasKeys(target, args, scope);
  },
} satisfies Partial<Record<ts.SyntaxKind, Reader>>;

function syntaxKeys(node: ts.TypeNode | undefined, scope: Scope): TableKeys[] {
  const read =
    node === undefined ? undefined : (READERS as Partial<Record<ts.SyntaxKind, Reader>>)[node.kind];
  return node === undefined ? [] : (read?.(node, scope) ?? []);
}

const WRAPPERS = new Set([
  ts.SyntaxKind.ParenthesizedExpression,
  ts.SyntaxKind.AsExpression,
  ts.SyntaxKind.SatisfiesExpression,
]);

export function recordKeys(literal: ts.ObjectLiteralExpression, context: TypeContext): TableKeys[] {
  const scope: Scope = { context, bindings: new Map(), seen: new Set() };
  const keys = [
    ...typeKeys(context.types.getContextualType(literal), scope),
    ...syntaxKeys(context.contextualTypeNode(literal), scope),
  ];
  let node = literal.parent;
  while (node !== undefined && WRAPPERS.has(node.kind)) {
    if (ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) {
      keys.push(...syntaxKeys(node.type, scope));
    }
    node = node.parent;
  }
  return keys;
}
