import type { TypeContext } from "../checker/context.js";
import * as ts from "../engine/tsgo.js";
import { readNode } from "./context.js";
import { summarize, type TypeSpread } from "./model.js";
import { closedSets } from "./sets.js";
import { collectSite, type Usage } from "./sites.js";

function definesMember(node: ts.Node): boolean {
  if (!ts.isStringLiteral(node) && !ts.isNoSubstitutionTemplateLiteral(node)) return false;
  let parent = node.parent;
  if (parent !== undefined && ts.isEnumMember(parent)) return true;
  while (
    parent !== undefined &&
    (ts.isLiteralTypeNode(parent) ||
      ts.isUnionTypeNode(parent) ||
      ts.isParenthesizedTypeNode(parent))
  ) {
    parent = parent.parent;
  }
  return parent !== undefined && ts.isTypeAliasDeclaration(parent);
}

export function collectSpread(
  context: TypeContext,
  included: (file: string) => boolean,
): TypeSpread[] {
  const sets = closedSets(context);
  const usages: Usage[] = sets.map((set) => ({
    set,
    enumerators: new Set<string>(),
    members: new Map([...set.values.values()].flat().map((name) => [name, new Set<string>()])),
  }));
  for (const { source, unit } of context.files) {
    if (!included(unit.file)) continue;
    const visit = (node: ts.Node): void => {
      if (definesMember(node)) return;
      readNode(node, context, () => collectSite(node, { context, usages, file: unit.file }));
      node.forEachChild(visit);
    };
    source.forEachChild(visit);
  }
  return usages.map(({ set: { name, file, line }, enumerators, members }) =>
    summarize({
      name,
      file,
      line,
      enumerators: [...enumerators],
      members: [...members].map(([name, files]) => ({ name, files: [...files] })),
    }),
  );
}
