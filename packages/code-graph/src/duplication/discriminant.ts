import * as ts from "../engine/tsgo.js";

function declaredDiscriminant(
  values: ReadonlyMap<string, string>,
  properties: readonly ts.DeclaredProperty[],
): string {
  for (const { name, stringLiterals } of properties) {
    const value = values.get(name);
    if (
      value !== undefined &&
      stringLiterals !== null &&
      stringLiterals.length > 1 &&
      stringLiterals.includes(value)
    ) {
      return `${name}=${value}`;
    }
  }
  return "";
}

export function discriminant(
  literal: ts.ObjectLiteralExpression,
  keys: ReadonlySet<string>,
  properties: readonly ts.DeclaredProperty[],
): string {
  const values = new Map<string, string>();
  for (const property of literal.properties) {
    if (!ts.isPropertyAssignment(property)) continue;
    const name = property.name;
    if (!ts.isIdentifier(name) && !ts.isStringLiteral(name)) continue;
    const value = property.initializer;
    if (ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value)) {
      if (keys.has(name.text)) return `${name.text}=${value.text}`;
      values.set(name.text, value.text);
    }
  }
  return declaredDiscriminant(values, properties);
}
