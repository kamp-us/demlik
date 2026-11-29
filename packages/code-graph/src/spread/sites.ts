import type { TypeContext } from "../checker/context.js";
import * as ts from "../engine/tsgo.js";
import {
  literalType,
  type MemberValue,
  memberValue,
  subjectSyntax,
  subjectType,
} from "./context.js";
import { recordKeys } from "./records.js";
import { type ClosedSet, setsOfSyntax, setsOfType } from "./sets.js";

export type Usage = { set: ClosedSet; enumerators: Set<string>; members: Map<string, Set<string>> };
type Scan = { context: TypeContext; usages: Usage[]; file: string };
type Reader = (node: ts.Node, scan: Scan) => void;

function add(usage: Usage, value: MemberValue, file: string): void {
  for (const name of usage.set.values.get(value) ?? []) usage.members.get(name)?.add(file);
}

function enumerate(
  types: readonly (ts.Type | undefined)[],
  readValues: () => MemberValue[],
  scan: Scan,
  normalize: (value: MemberValue) => MemberValue = (value) => value,
  syntax?: ts.TypeNode,
  complete = true,
): void {
  const { usages, file } = scan;
  const sets = usages.map(({ set }) => set);
  const candidates = new Set([
    ...types.flatMap((type) => setsOfType(type, sets, scan.context)),
    ...setsOfSyntax(syntax, sets, scan.context),
  ]);
  const values = candidates.size === 0 ? [] : readValues();
  const listed = new Set(values.map(normalize));
  for (const usage of usages.filter(({ set }) => candidates.has(set))) {
    if (usage.set.enumMembers.size === 0) {
      for (const value of values) add(usage, value, file);
    }
    if (complete && [...usage.set.values.keys()].every((value) => listed.has(normalize(value)))) {
      usage.enumerators.add(file);
    }
  }
}

const literal: Reader = (node, { context, usages, file }) => {
  const value = node as ts.StringLiteral;
  const available = usages.map(({ set }) => set);
  const { type, syntax } = literalType(value, context);
  const sets = [
    ...setsOfType(type, available, context),
    ...setsOfSyntax(syntax, available, context),
  ];
  for (const usage of usages.filter(
    ({ set }) => set.enumMembers.size === 0 && sets.includes(set),
  )) {
    add(usage, value.text, file);
  }
};

const reference: Reader = (node, { context, usages, file }) => {
  const symbol = context.symbolOf(node);
  for (const usage of usages) {
    const name = symbol === undefined ? undefined : usage.set.enumMembers.get(symbol);
    if (name !== undefined) usage.members.get(name)?.add(file);
  }
};

function propertyValue(property: ts.ObjectLiteralElementLike, context: TypeContext): MemberValue[] {
  const name = "name" in property ? property.name : undefined;
  if (name === undefined) return [];
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name))
    return [name.text];
  const value = ts.isComputedPropertyName(name) ? memberValue(name.expression, context) : undefined;
  return value === undefined ? [] : [value];
}

const object: Reader = (node, scan) => {
  const literal = node as ts.ObjectLiteralExpression;
  for (const { type, complete } of recordKeys(literal, scan.context)) {
    enumerate(
      [type],
      () => literal.properties.flatMap((property) => propertyValue(property, scan.context)),
      scan,
      (value) => (typeof value === "object" ? value : String(value)),
      undefined,
      complete,
    );
  }
};

const array: Reader = (node, scan) => {
  const literal = node as ts.ArrayLiteralExpression;
  const type = scan.context.types.getContextualType(literal);
  const elements =
    type?.isTypeReference() &&
    (scan.context.types.isArrayType(type) || scan.context.types.isTupleType(type))
      ? scan.context.types.getTypeArguments(type)
      : [];
  enumerate(
    elements,
    () =>
      literal.elements.flatMap((element) => {
        const value = memberValue(element, scan.context);
        return value === undefined ? [] : [value];
      }),
    scan,
  );
};

const switchSite: Reader = (node, scan) => {
  const statement = node as ts.SwitchStatement;
  enumerate(
    [subjectType(statement.expression, scan.context)],
    () =>
      statement.caseBlock.clauses.flatMap((clause) => {
        const value = ts.isCaseClause(clause)
          ? memberValue(clause.expression, scan.context)
          : undefined;
        return value === undefined ? [] : [value];
      }),
    scan,
    undefined,
    subjectSyntax(statement.expression, scan.context),
  );
};

const READERS = {
  [ts.SyntaxKind.StringLiteral]: literal,
  [ts.SyntaxKind.NoSubstitutionTemplateLiteral]: literal,
  [ts.SyntaxKind.PropertyAccessExpression]: reference,
  [ts.SyntaxKind.ElementAccessExpression]: reference,
  [ts.SyntaxKind.QualifiedName]: reference,
  [ts.SyntaxKind.ObjectLiteralExpression]: object,
  [ts.SyntaxKind.ArrayLiteralExpression]: array,
  [ts.SyntaxKind.SwitchStatement]: switchSite,
} satisfies Partial<Record<ts.SyntaxKind, Reader>>;

export function collectSite(node: ts.Node, scan: Scan): void {
  const read = (READERS as Partial<Record<ts.SyntaxKind, Reader>>)[node.kind];
  read?.(node, scan);
}
