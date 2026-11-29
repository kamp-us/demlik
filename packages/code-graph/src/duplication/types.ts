import { matchesGlobs } from "../boundaries/zones/test-role.js";
import { TypeContext } from "../checker/context.js";
import * as ts from "../engine/tsgo.js";
import { findRepoRoot, type LoadedProject } from "../extract/project.js";
import { globToRegExp } from "../kinds/glob.js";
import type { TypeView } from "../modes/table.js";
import { scopeOf } from "../ratchet/scope-count.js";
import { collectSpread } from "../spread/collect.js";
import { mergeSpread, type TypeSpread } from "../spread/model.js";
import { componentInputs } from "./components.js";
import { discriminant } from "./discriminant.js";
import { declaredContent, EQUALITY_KINDS, isArgument } from "./literals.js";
import type { TypeDuplicationSettings } from "./settings.js";
import { ownSource, typeProjects } from "./type-projects.js";

export type TypeSite = { file: string; line: number };
export type TypeDeclaration = TypeSite & { name: string };
export type TypeBuilder = TypeDeclaration & { files: string[]; sites: TypeSite[] };
export type BranchSite = TypeSite & { via: "compare" | "switch" };
export type TypeBranch = TypeDeclaration & {
  files: string[];
  outside: string[];
  sites: BranchSite[];
};
export type ShapeTwin = { shape: string; files: string[]; decls: TypeDeclaration[] };

const FUNCTION_KINDS = new Set([
  ts.SyntaxKind.FunctionDeclaration,
  ts.SyntaxKind.FunctionExpression,
  ts.SyntaxKind.ArrowFunction,
  ts.SyntaxKind.MethodDeclaration,
  ts.SyntaxKind.Constructor,
  ts.SyntaxKind.GetAccessor,
  ts.SyntaxKind.SetAccessor,
]);

const compareLocations = (a: TypeSite, b: TypeSite): number =>
  a.file.localeCompare(b.file) || a.line - b.line;

type RecordDeclaration = ts.InterfaceDeclaration | ts.TypeAliasDeclaration;
type Build = TypeDeclaration & { site: TypeSite; standalone: boolean; owner: string };

const ownerKey = ({ name, file, line }: TypeDeclaration): string => `${file}:${line}:${name}`;

type Branch = TypeDeclaration & { site: BranchSite };
type Shape = TypeDeclaration & { shape: string };
type Views = Partial<Record<TypeView, boolean | string>>;

function recordMembers(node: RecordDeclaration): readonly ts.TypeElement[] | null {
  if (node.typeParameters?.length) return null;
  if (ts.isInterfaceDeclaration(node)) {
    return node.heritageClauses?.length ? null : node.members;
  }
  return ts.isTypeLiteralNode(node.type) ? node.type.members : null;
}

function propertyShape(member: ts.TypeElement, context: TypeContext): string | null {
  if (!ts.isPropertySignatureDeclaration(member) || member.type === undefined) return null;
  const type = context
    .text(member.type)
    .replace(/\s+/g, " ")
    .replace(/^readonly /, "");
  const optional = member.postfixToken?.kind === ts.SyntaxKind.QuestionToken;
  return `${context.text(member.name)}${optional ? "?" : ""}:${type}`;
}

function shapeOf(
  node: RecordDeclaration,
  context: TypeContext,
  settings: TypeDuplicationSettings,
): string | null {
  const members = recordMembers(node);
  if (members === null || members.length < settings.minProperties) return null;
  const properties: string[] = [];
  for (const member of members) {
    const property = propertyShape(member, context);
    if (property === null) return null;
    properties.push(property);
  }
  return properties.sort().join("; ");
}

function propertyValueTypes(
  property: ts.TsSymbol | undefined,
  context: TypeContext,
): readonly ts.Type[] {
  const type = property === undefined ? undefined : context.types.getTypeOfSymbol(property);
  const parts = type === undefined ? [] : type.isUnionType() ? type.getTypes() : [type];
  return parts.filter((part) => !part.isIntrinsicType() || part.intrinsicName !== "undefined");
}

function isOwnerType(type: ts.Type | undefined, symbol: ts.TsSymbol): boolean {
  if (type === undefined) return false;
  return (
    (type.getAliasSymbol() ?? type.getSymbol()) === symbol ||
    (type.isIntersectionType() && type.getTypes().some((part) => isOwnerType(part, symbol)))
  );
}

function updatesOwner(
  literal: ts.ObjectLiteralExpression,
  symbol: ts.TsSymbol,
  context: TypeContext,
): boolean {
  const declared = context.types.getDeclaredTypeOfSymbol(symbol);
  const ownerProperties = context.types.getPropertiesOfType(declared);
  const ownerDeclarations = new Map(
    ownerProperties.map((property) => [property.name, context.declarationsOf(property)]),
  );
  const contextual = context.types.getContextualType(literal) ?? declared;
  const targetProperties = new Map(
    context.types.getPropertiesOfType(contextual).map((property) => [property.name, property]),
  );
  return literal.properties.filter(ts.isSpreadAssignment).some((spread) => {
    const value = ts.skipOuterExpressions(spread.expression);
    const type = context.types.getTypeAtLocation(value);
    const properties = type === undefined ? [] : context.types.getPropertiesOfType(type);
    return (
      !ts.isObjectLiteralExpression(value) &&
      (isOwnerType(type, symbol) ||
        (properties.length === ownerProperties.length &&
          properties.every((property) => {
            const source = propertyValueTypes(property, context);
            const target = propertyValueTypes(targetProperties.get(property.name), context);
            return (
              source.length > 0 &&
              source.length === target.length &&
              source.every((part) => target.includes(part)) &&
              context
                .declarationsOf(property)
                .some((declaration) => ownerDeclarations.get(property.name)?.includes(declaration))
            );
          })))
    );
  });
}

function buildsAt(
  literal: ts.ObjectLiteralExpression,
  context: TypeContext,
  settings: TypeDuplicationSettings,
): Build[] {
  const type = context.types.getTypeAtLocation(literal);
  const names =
    type === undefined ? [] : context.types.getPropertiesOfType(type).map(({ name }) => name);
  if (names.length < settings.minProperties) return [];
  if (literal.properties.every(declaredContent)) return [];
  const standalone = !isArgument(literal);
  const builds: Build[] = [];
  const owners = context
    .contextualOwners(literal, ownSource)
    .filter((symbol) => !updatesOwner(literal, symbol, context));
  for (const symbol of owners) {
    const declaration = context.declarationsOf(symbol).find(ownSource);
    if (declaration === undefined) continue;
    const properties = context.declaredProperties(symbol);
    if (properties.every(({ optional }) => optional)) continue;
    if (properties.filter(({ callable }) => callable).length * 2 >= properties.length) continue;
    const owned = new Set(properties.map(({ name }) => name));
    if (names.filter((name) => owned.has(name)).length * 2 < names.length) continue;
    const tag = discriminant(literal, new Set(settings.discriminantKeys), properties);
    const owner = {
      name: symbol.name,
      file: context.relativePath(declaration.getSourceFile()),
      line: context.startLine(declaration),
    };
    builds.push({
      ...owner,
      name: tag === "" ? symbol.name : `${symbol.name}{${tag}}`,
      owner: ownerKey(owner),
      site: {
        file: context.relativePath(literal.getSourceFile()),
        line: context.startLine(literal),
      },
      standalone,
    });
  }
  return builds;
}

function branchSubject(
  node: ts.Node,
): { target: ts.PropertyAccessExpression; via: BranchSite["via"] } | null {
  if (ts.isSwitchStatement(node) && ts.isPropertyAccessExpression(node.expression)) {
    return { target: node.expression, via: "switch" };
  }
  if (!ts.isBinaryExpression(node) || !EQUALITY_KINDS.has(node.operatorToken.kind)) return null;
  const stringLiteral = (value: ts.Expression): boolean =>
    ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value);
  const subject = stringLiteral(node.right)
    ? node.left
    : stringLiteral(node.left)
      ? node.right
      : null;
  return subject !== null && ts.isPropertyAccessExpression(subject)
    ? { target: subject, via: "compare" }
    : null;
}

function branchAt(node: ts.Node, context: TypeContext): Branch | null {
  const subject = branchSubject(node);
  if (subject === null || !context.isClosedStringUnionAt(subject.target)) return null;
  const symbol = context.namedOwnerAt(subject.target.expression, ownSource);
  if (symbol === undefined) return null;
  const declaration = context.declarationsOf(symbol).find(ownSource);
  if (declaration === undefined) return null;
  return {
    name: symbol.name,
    file: context.relativePath(declaration.getSourceFile()),
    line: context.startLine(declaration),
    site: {
      file: context.relativePath(node.getSourceFile()),
      line: context.startLine(node),
      via: subject.via,
    },
  };
}

function collectTypes(
  context: TypeContext,
  settings: TypeDuplicationSettings,
  views: Views,
): { builds: Build[]; shapes: Shape[]; branches: Branch[] } {
  const builds: Build[] = [];
  const shapes: Shape[] = [];
  const branches: Branch[] = [];
  const collectors = {
    builders: (node, inFunction) => {
      if (inFunction && ts.isObjectLiteralExpression(node)) {
        builds.push(...buildsAt(node, context, settings));
      }
    },
    twins: (node) => {
      if (!ts.isInterfaceDeclaration(node) && !ts.isTypeAliasDeclaration(node)) return;
      const shape = shapeOf(node, context, settings);
      if (shape !== null) {
        shapes.push({
          shape,
          name: node.name.text,
          file: context.relativePath(node.getSourceFile()),
          line: context.startLine(node),
        });
      }
    },
    branches: (node) => {
      const branch = branchAt(node, context);
      if (branch !== null) branches.push(branch);
    },
  } satisfies Record<Exclude<TypeView, "spread">, (node: ts.Node, inFunction: boolean) => void>;
  const enabled = (Object.keys(collectors) as (keyof typeof collectors)[])
    .filter((view) => views[view] !== undefined)
    .map((view) => collectors[view]);
  for (const { source } of context.files) {
    const walk = (node: ts.Node, inFunction: boolean): void => {
      for (const collect of enabled) collect(node, inFunction);
      if (FUNCTION_KINDS.has(node.kind)) {
        const body = (node as ts.FunctionLikeDeclaration).body;
        node.forEachChild((child) => walk(child, child === body));
      } else {
        node.forEachChild((child) => walk(child, inFunction));
      }
    };
    source.forEachChild((node) => walk(node, false));
  }
  return { builds, shapes, branches };
}

function groupSites<S extends TypeSite>(
  facts: readonly (TypeDeclaration & { site: S })[],
): (TypeDeclaration & { files: string[]; sites: S[] })[] {
  const groups = new Map<string, TypeDeclaration & { files: string[]; sites: S[] }>();
  for (const { site, ...owner } of facts) {
    const key = JSON.stringify(owner);
    const entry = groups.get(key) ?? { ...owner, files: [], sites: [] };
    entry.sites.push(site);
    groups.set(key, entry);
  }
  return [...groups.values()]
    .map((group) => ({
      ...group,
      files: [...new Set(group.sites.map((site) => site.file))].sort(),
      sites: group.sites.sort(compareLocations),
    }))
    .filter((group) => group.files.length >= 2)
    .sort(
      (a, b) =>
        b.files.length - a.files.length ||
        b.sites.length - a.sites.length ||
        a.name.localeCompare(b.name) ||
        compareLocations(a, b),
    );
}

function groupTwins(shapes: readonly Shape[]): ShapeTwin[] {
  const twins = new Map<string, TypeDeclaration[]>();
  for (const { shape, ...declaration } of shapes) {
    const decls = twins.get(shape) ?? [];
    decls.push(declaration);
    twins.set(shape, decls);
  }
  return [...twins.entries()]
    .map(([shape, decls]) => ({
      shape,
      files: [...new Set(decls.map((declaration) => declaration.file))].sort(),
      decls: decls.sort((a, b) => compareLocations(a, b) || a.name.localeCompare(b.name)),
    }))
    .filter((twin) => twin.files.length >= 2)
    .sort((a, b) => b.files.length - a.files.length || a.shape.localeCompare(b.shape));
}

export function findTypeDuplication(
  loaded: LoadedProject,
  settings: TypeDuplicationSettings,
  views: Views,
  compositionRoots: readonly string[] = [],
): { builders: TypeBuilder[]; twins: ShapeTwin[]; branches: TypeBranch[]; spread: TypeSpread[] } {
  const roots = compositionRoots.map(globToRegExp);
  const scope = scopeOf(findRepoRoot(loaded.rootAbsolute), loaded.rootAbsolute);
  const included = (file: string): boolean => !matchesGlobs(roots, scope, file);
  const outsideCompositionRoots = ({ site }: { site: TypeSite }): boolean => included(site.file);
  const exclusions = [...settings.generatedFilePatterns, ...settings.testFilePatterns].map(
    globToRegExp,
  );
  const units = loaded.sourceFiles.filter(
    (unit) => !exclusions.some((pattern) => pattern.test(unit.file)),
  );
  const builds: Build[] = [];
  const shapes: Shape[] = [];
  const branches: Branch[] = [];
  const inputs = new Set<string>();
  const spread: TypeSpread[] = [];
  for (const [tsConfigPath, sourceFiles] of typeProjects(units)) {
    const context = TypeContext.open({
      rootAbsolute: loaded.rootAbsolute,
      tsConfigPath,
      sourceFiles,
      functions: [],
    });
    try {
      if (views.builders !== undefined) {
        for (const input of componentInputs(context, ownSource)) inputs.add(ownerKey(input));
      }
      if (views.spread !== undefined) {
        spread.push(...collectSpread(context, included));
      }
      const facts = collectTypes(context, settings, views);
      builds.push(...facts.builds.filter(outsideCompositionRoots));
      shapes.push(...facts.shapes);
      branches.push(...facts.branches.filter(outsideCompositionRoots));
    } finally {
      context.close();
    }
  }
  const standalone = new Set(builds.filter((build) => build.standalone).map(ownerKey));
  return {
    spread: mergeSpread(spread),
    builders: groupSites(
      builds
        .filter((build) => !inputs.has(build.owner))
        .map(({ standalone: _, owner: __, ...build }) => build),
    ).filter((builder) => standalone.has(ownerKey(builder))),
    twins: groupTwins(shapes),
    branches: groupSites(branches).map((branch) => ({
      ...branch,
      outside: branch.files.filter((file) => file !== branch.file),
    })),
  };
}
