import type { TypeContext } from "../checker/context.js";
import { ownSource } from "../duplication/type-projects.js";
import type { TypeDeclaration } from "../duplication/types.js";
import { stringLiteralsOf } from "../engine/declared-types.js";
import * as ts from "../engine/tsgo.js";
import { type MemberValue, memberValue, operationInput, readNode, siteType } from "./context.js";

export type ClosedSet = TypeDeclaration & {
  symbol: ts.TsSymbol;
  type: ts.Type;
  values: Map<MemberValue, string[]>;
  enumMembers: Map<ts.TsSymbol, string>;
};

type Declaration = ts.TypeAliasDeclaration | ts.EnumDeclaration;
type Reader = (
  node: Declaration,
  symbol: ts.TsSymbol,
  context: TypeContext,
) => Pick<ClosedSet, "values" | "enumMembers"> | null;

const alias: Reader = (_node, symbol, context) => {
  const type = context.types.getDeclaredTypeOfSymbol(symbol);
  const strings = stringLiteralsOf(type);
  return type.isUnionType() && strings !== null
    ? { values: new Map(strings.map((value) => [value, [value]])), enumMembers: new Map() }
    : null;
};

const enumeration: Reader = (_node, symbol, context) => {
  const values = new Map<MemberValue, string[]>();
  const enumMembers = new Map<ts.TsSymbol, string>();
  for (const declaration of context.declarationsOf(symbol)) {
    if (!ts.isEnumDeclaration(declaration)) continue;
    for (const member of declaration.members) {
      const memberSymbol = context.symbolOf(member);
      const name =
        ts.isIdentifier(member.name) || ts.isStringLiteral(member.name)
          ? member.name.text
          : context.text(member.name);
      if (memberSymbol !== undefined) enumMembers.set(memberSymbol, name);
      const key = memberValue(member, context) ?? name;
      values.set(key, [...(values.get(key) ?? []), name]);
    }
  }
  return { values, enumMembers };
};

const READERS: Partial<Record<ts.SyntaxKind, Reader>> = {
  [ts.SyntaxKind.TypeAliasDeclaration]: alias,
  [ts.SyntaxKind.EnumDeclaration]: enumeration,
};

const REFERENCES = new Set([
  ts.SyntaxKind.PropertyAccessExpression,
  ts.SyntaxKind.ElementAccessExpression,
  ts.SyntaxKind.QualifiedName,
]);

function addSet(node: ts.Node, context: TypeContext, sets: Map<ts.TsSymbol, ClosedSet>): void {
  const read = READERS[node.kind];
  if (read === undefined || !ownSource(node)) return;
  const symbol = context.symbolOf(node);
  if (symbol === undefined || sets.has(symbol)) return;
  const members = read(node as Declaration, symbol, context);
  if (members === null) return;
  const declaration = node as Declaration;
  sets.set(symbol, {
    name: declaration.name.text,
    file: context.relativePath(node.getSourceFile()),
    line: context.startLine(node),
    symbol,
    type: context.types.getDeclaredTypeOfSymbol(symbol),
    ...members,
  });
}

function referencedDeclarations(node: ts.Node, context: TypeContext): readonly ts.Node[] {
  const reference = ts.isTypeReferenceNode(node)
    ? node.typeName
    : REFERENCES.has(node.kind)
      ? node
      : undefined;
  if (reference === undefined) return [];
  const symbol = context.symbolOf(reference);
  if (symbol === undefined) return [];
  return context
    .declarationsOf(context.aliasedSymbol(symbol) ?? symbol)
    .map((declaration) =>
      ts.isEnumMember(declaration) ? (declaration.parent as ts.Node) : declaration,
    )
    .filter(
      (declaration) =>
        ts.isTypeAliasDeclaration(declaration) ||
        ts.isEnumDeclaration(declaration) ||
        ts.isInterfaceDeclaration(declaration),
    );
}

function declarationsOfType(
  type: ts.Type | undefined,
  context: TypeContext,
  seen = new Set<ts.Type>(),
): readonly ts.Node[] {
  if (type === undefined || seen.has(type)) return [];
  seen.add(type);
  const symbol = type.getAliasSymbol() ?? type.getSymbol();
  const declarations = symbol === undefined ? [] : context.declarationsOf(symbol);
  const args = type.isTypeReference()
    ? context.types.getTypeArguments(type)
    : type.getAliasTypeArguments();
  return [
    ...declarations,
    ...args.flatMap((argument) => declarationsOfType(argument, context, seen)),
  ];
}

export function closedSets(context: TypeContext): ClosedSet[] {
  const sets = new Map<ts.TsSymbol, ClosedSet>();
  const seen = new Set<ts.Node>();
  const visit = (node: ts.Node): void => {
    if (seen.has(node)) return;
    seen.add(node);
    const declarations =
      readNode(node, context, () => {
        addSet(node, context, sets);
        return [
          ...referencedDeclarations(node, context),
          ...declarationsOfType(siteType(node, context), context),
        ];
      }) ?? [];
    for (const declaration of declarations) {
      if (ownSource(declaration)) visit(declaration);
    }
    node.forEachChild(visit);
  };
  for (const { source } of context.files) source.forEachChild(visit);
  return [...sets.values()];
}

type SyntaxReader = (
  node: ts.TypeNode,
  sets: readonly ClosedSet[],
  context: TypeContext,
  seen: Set<ts.Type>,
) => ClosedSet[];

const SYNTAX_READERS = {
  [ts.SyntaxKind.ParenthesizedType]: (node, sets, context, seen) =>
    setsOfSyntax((node as ts.ParenthesizedTypeNode).type, sets, context, seen),
  [ts.SyntaxKind.UnionType]: (node, sets, context, seen) =>
    (node as ts.UnionTypeNode).types.flatMap((part) => setsOfSyntax(part, sets, context, seen)),
  [ts.SyntaxKind.TypeReference]: (node, sets, context, seen) => [
    ...setsOfSyntax(operationInput(node, context), sets, context, seen),
    ...setsOfType(context.types.getTypeFromTypeNode(node), sets, context, seen),
  ],
} satisfies Partial<Record<ts.SyntaxKind, SyntaxReader>>;

export function setsOfSyntax(
  node: ts.TypeNode | undefined,
  sets: readonly ClosedSet[],
  context: TypeContext,
  seen = new Set<ts.Type>(),
): ClosedSet[] {
  if (node === undefined) return [];
  const read = (SYNTAX_READERS as Partial<Record<ts.SyntaxKind, SyntaxReader>>)[node.kind];
  return read?.(node, sets, context, seen) ?? [];
}

function matchesSet(type: ts.Type, set: ClosedSet): boolean {
  const symbol = type.getAliasSymbol() ?? type.getSymbol();
  return (
    set.symbol === symbol ||
    (symbol !== undefined && set.enumMembers.has(symbol)) ||
    (set.type.getAliasSymbol() === undefined && set.type === type)
  );
}

const NULLISH = ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.Void;

// TypeScript's own `getNonNullableTypeIfNeeded` asks `isNullableType` first. Without it each call
// makes a new type for a type parameter whose constraint is an error type (`NonNullable<C>`, then
// `NonNullable<NonNullable<C>>`, ...), so `seen` never repeats and the walk never ends. After the
// strip no member is nullish, so a type is stripped at most once.
function isNullableUnion(type: ts.Type): boolean {
  return type.isUnionType() && type.getTypes().some((member) => (member.flags & NULLISH) !== 0);
}

export function setsOfType(
  type: ts.Type | undefined,
  sets: readonly ClosedSet[],
  context: TypeContext,
  seen = new Set<ts.Type>(),
): ClosedSet[] {
  if (type === undefined || type.isErrorType()) return [];
  if (seen.has(type)) return [];
  seen.add(type);
  const symbol = type.getAliasSymbol() ?? type.getSymbol();
  const named = sets.filter((set) => matchesSet(type, set));
  const declarations = symbol === undefined ? [] : context.declarationsOf(symbol);
  const aliases = declarations.flatMap((declaration) =>
    ts.isTypeAliasDeclaration(declaration)
      ? setsOfSyntax(declaration.type, sets, context, seen)
      : [],
  );
  if (named.length > 0) return [...named, ...aliases];
  const nonNullable = isNullableUnion(type) ? context.types.getNonNullableType(type) : undefined;
  const constraint = type.isTypeParameter()
    ? context.types.getConstraintOfTypeParameter(type)
    : undefined;
  return [
    ...aliases,
    ...setsOfType(constraint, sets, context, seen),
    ...setsOfType(nonNullable, sets, context, seen),
  ];
}
