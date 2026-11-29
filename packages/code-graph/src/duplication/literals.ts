import * as ts from "../engine/tsgo.js";

export const EQUALITY_KINDS = new Set([
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
]);

const CONTENT_VALUE_KINDS = new Set([
  ts.SyntaxKind.StringLiteral,
  ts.SyntaxKind.NoSubstitutionTemplateLiteral,
  ts.SyntaxKind.TemplateExpression,
  ts.SyntaxKind.JsxElement,
  ts.SyntaxKind.JsxSelfClosingElement,
  ts.SyntaxKind.JsxFragment,
  ts.SyntaxKind.ArrowFunction,
  ts.SyntaxKind.FunctionExpression,
]);

export function declaredContent(property: ts.ObjectLiteralElementLike): boolean {
  return (
    ts.isMethodDeclaration(property) ||
    (ts.isPropertyAssignment(property) &&
      CONTENT_VALUE_KINDS.has(ts.skipOuterExpressions(property.initializer).kind))
  );
}

const ARGUMENT_HOLDERS = new Set([
  ts.SyntaxKind.CallExpression,
  ts.SyntaxKind.NewExpression,
  ts.SyntaxKind.JsxAttribute,
  ts.SyntaxKind.JsxExpression,
]);

const ARGUMENT_WRAPPERS = new Set([
  ts.SyntaxKind.ObjectLiteralExpression,
  ts.SyntaxKind.ArrayLiteralExpression,
  ts.SyntaxKind.PropertyAssignment,
  ts.SyntaxKind.ShorthandPropertyAssignment,
  ts.SyntaxKind.SpreadAssignment,
  ts.SyntaxKind.SpreadElement,
  ts.SyntaxKind.ParenthesizedExpression,
  ts.SyntaxKind.AsExpression,
  ts.SyntaxKind.SatisfiesExpression,
  ts.SyntaxKind.ConditionalExpression,
  ts.SyntaxKind.BinaryExpression,
]);

export function isArgument(literal: ts.ObjectLiteralExpression): boolean {
  let node: ts.Node | undefined = literal.parent;
  while (node !== undefined && ARGUMENT_WRAPPERS.has(node.kind)) node = node.parent;
  return node !== undefined && ARGUMENT_HOLDERS.has(node.kind);
}
