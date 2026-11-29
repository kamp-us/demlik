import type { TypeContext } from "../checker/context.js";
import * as ts from "../engine/tsgo.js";
import type { TypeDeclaration } from "./types.js";

const JSX_RETURNS: Partial<Record<ts.SyntaxKind, (node: ts.Expression) => boolean>> = {
  [ts.SyntaxKind.JsxElement]: () => true,
  [ts.SyntaxKind.JsxSelfClosingElement]: () => true,
  [ts.SyntaxKind.JsxFragment]: () => true,
  [ts.SyntaxKind.ParenthesizedExpression]: (node) =>
    returnsJsx((node as ts.ParenthesizedExpression).expression),
  [ts.SyntaxKind.ConditionalExpression]: (node) => {
    const conditional = node as ts.ConditionalExpression;
    return returnsJsx(conditional.whenTrue) || returnsJsx(conditional.whenFalse);
  },
};

function returnsJsx(node: ts.Expression): boolean {
  return JSX_RETURNS[node.kind]?.(node) ?? false;
}

function componentBody(node: ts.Node): boolean {
  if (ts.isFunctionLikeDeclaration(node)) return false;
  if (ts.isReturnStatement(node))
    return node.expression !== undefined && returnsJsx(node.expression);
  return node.forEachChild(componentBody) ?? false;
}

export function componentInputs(
  context: TypeContext,
  inScope: (declaration: ts.Node) => boolean,
): TypeDeclaration[] {
  const inputs: TypeDeclaration[] = [];
  const walk = (node: ts.Node): void => {
    if (
      ts.isFunctionDeclaration(node) ||
      ts.isArrowFunction(node) ||
      ts.isFunctionExpression(node)
    ) {
      const input = node.parameters[0]?.type;
      const body = node.body;
      if (
        input !== undefined &&
        body !== undefined &&
        (ts.isBlock(body) ? componentBody(body) : returnsJsx(body))
      ) {
        for (const symbol of context.inputOwners(input, inScope)) {
          const declaration = context.declarationsOf(symbol).find(inScope);
          if (declaration !== undefined)
            inputs.push({
              name: symbol.name,
              file: context.relativePath(declaration.getSourceFile()),
              line: context.startLine(declaration),
            });
        }
      }
    }
    node.forEachChild(walk);
  };
  for (const { source } of context.files) source.forEachChild(walk);
  return inputs;
}
