import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  type Expression,
  type FunctionLikeDeclaration,
  isArrayTypeNode,
  isArrowFunction,
  isAsExpression,
  isCallExpression,
  isFunctionExpression,
  isFunctionLikeDeclaration,
  isFunctionTypeNode,
  isIdentifier,
  isObjectLiteralExpression,
  isParameterDeclaration,
  isParenthesizedTypeNode,
  isPropertyAssignment,
  isPropertyDeclaration,
  isPropertySignatureDeclaration,
  isSatisfiesExpression,
  isStringLiteral,
  isTypeAliasDeclaration,
  isTypeReferenceNode,
  isVariableDeclaration,
  type Node,
  SyntaxKind,
  type TypeNode,
} from "@typescript/native-preview/unstable/ast";
import {
  API,
  type Project,
  SignatureKind,
  type Snapshot,
  SymbolFlags,
  type Symbol as TsSymbol,
  type Type,
  TypeFlags,
} from "@typescript/native-preview/unstable/sync";
import {
  cachedDeclarations,
  declaredProperties,
  inputOwners,
  stringLiteralsOf,
} from "./declared-types.js";
import type { TypeProgram } from "./program.js";
import {
  guardSession,
  killServer,
  openProject,
  SessionLost,
  virtualConfigPath,
} from "./tsgo-server.js";
import { namedTypeOwner, resolveTypeOwners } from "./type-owners.js";

// The one module that imports @typescript/native-preview. Its API is `unstable/*` and pinned to an
// exact dev build, so everything that reads the checker goes through here; the AST vocabulary is
// re-exported for the passes that walk tsgo's tree.
export * from "@typescript/native-preview/unstable/ast";
export type { DeclaredProperty, TypeProgram, TypeQueries } from "./program.js";
export { SessionLost, TypeFlags };
export type { API, Project, SignatureKind, Snapshot, TsSymbol, Type };

// A default-library file is a root when the program named it (`compilerOptions.lib`, or the
// target's own default lib when `lib` is unset) and referenced when a root pulled it in through
// `/// <reference lib>`. TypeScript's program lists the referenced ones before every other file
// and the roots after them.
export type LibraryKind = "root" | "referenced";

const DEFAULT_LIB_FOR_TARGET = /^lib\.(d|es6|[a-z0-9]+\.full\.d)\.ts$/;

function rootLibraries(program: Project["program"]): ReadonlySet<string> {
  const named = (program.getCompilerOptions() as { lib?: readonly string[] }).lib;
  if (named !== undefined) return new Set(named.map((name) => name.toLowerCase()));
  const defaults = program
    .getSourceFileNames()
    .map((file) => path.basename(file).toLowerCase())
    .filter((name) => DEFAULT_LIB_FOR_TARGET.test(name));
  return new Set(defaults);
}

export type TypeProgramInput = {
  readonly tsConfigPath: string;
  readonly rootFiles: readonly string[];
  readonly includeConfigFiles: boolean;
  // The text a file reads as instead of what is on disk; undefined leaves that file alone. Module
  // resolution is untouched, because the file keeps its path.
  readonly textOverlay?: TextOverlay;
};

export type TextOverlay = (fileName: string) => string | undefined;

// One tsgo process that opens many programs over one tsconfig. Each program is its own project, so
// it answers exactly what a fresh `openTypeProgram` over the same roots answers; closing it releases
// that project and keeps the process; closing the session ends it.
export type TypeSession = {
  readonly program: (input: SessionProgramInput) => TypeProgram;
  readonly close: () => void;
};

export type SessionProgramInput = Omit<TypeProgramInput, "tsConfigPath" | "textOverlay">;

export function openTypeSession(tsConfigPath: string, textOverlay?: TextOverlay): TypeSession {
  const virtualFiles = new Map<string, string>();
  const api = new API({
    cwd: path.dirname(tsConfigPath),
    fs: { readFile: (fileName) => virtualFiles.get(fileName) ?? textOverlay?.(fileName) },
  });
  const lost = guardSession(api);
  let opened = 0;
  const live = new Set<Snapshot>();
  return {
    program: (input) => {
      const configPath = virtualConfigPath(tsConfigPath, opened++);
      const { project, snapshot } = openProject(
        api,
        { tsConfigPath, ...input },
        configPath,
        virtualFiles,
      );
      live.add(snapshot);
      return typeProgramOf(project, () => {
        live.delete(snapshot);
        virtualFiles.delete(configPath);
        if (lost() !== undefined) return;
        snapshot.dispose();
        api.updateSnapshot({ closeProjects: [configPath] }).dispose();
      });
    },
    // Releasing a snapshot is a request to the server, so every one goes before the kill; after
    // it `api.close` has only its own handles left to drop.
    close: () => {
      for (const snapshot of live) snapshot.dispose();
      live.clear();
      killServer(api);
      api.close();
    },
  };
}

export function openTypeProgram(input: TypeProgramInput): TypeProgram {
  const session = openTypeSession(input.tsConfigPath, input.textOverlay);
  try {
    return { ...session.program(input), close: session.close };
  } catch (error) {
    session.close();
    throw error;
  }
}

function declaredTypeSyntax(node: Node | undefined): TypeNode | undefined {
  return node !== undefined &&
    (isVariableDeclaration(node) ||
      isParameterDeclaration(node) ||
      isPropertyDeclaration(node) ||
      isPropertySignatureDeclaration(node) ||
      isFunctionLikeDeclaration(node) ||
      isFunctionTypeNode(node) ||
      isAsExpression(node) ||
      isSatisfiesExpression(node))
    ? node.type
    : undefined;
}

function returnTypeSyntax(node: FunctionLikeDeclaration, project: Project): TypeNode | undefined {
  if (node.type !== undefined) return node.type;
  const type =
    isArrowFunction(node) || isFunctionExpression(node)
      ? project.checker.getContextualType(node)
      : undefined;
  const declaration =
    type === undefined
      ? undefined
      : project.checker
          .getSignaturesOfType(type, SignatureKind.Call)[0]
          ?.declaration?.resolve(project);
  return declaredTypeSyntax(declaration);
}

type SyntaxReader = (
  node: Expression,
  project: Project,
  declarations: TypeProgram["declarations"],
) => TypeNode | undefined;

const outerTypeSyntax: SyntaxReader = (node, project, declarations) =>
  node.parent === undefined ? undefined : contextualTypeSyntax(node.parent, project, declarations);

const returnedTypeSyntax: SyntaxReader = (node, project) => {
  let owner = node.parent?.parent;
  while (owner !== undefined && !isFunctionLikeDeclaration(owner)) owner = owner.parent;
  return owner !== undefined && isFunctionLikeDeclaration(owner)
    ? returnTypeSyntax(owner, project)
    : undefined;
};

const argumentTypeSyntax: SyntaxReader = (node, project, declarations) => {
  const parent = node.parent;
  if (parent === undefined || !isCallExpression(parent)) return undefined;
  const signature = project.checker.getResolvedSignature(parent);
  const parameter = signature?.getParameters()[parent.arguments.indexOf(node)];
  return parameter === undefined ? undefined : declaredTypeSyntax(declarations(parameter)[0]);
};

const propertyTypeSyntax: SyntaxReader = (node, project, declarations) => {
  const parent = node.parent;
  if (parent === undefined || !isPropertyAssignment(parent)) return undefined;
  const object = parent.parent;
  if (object === undefined || !isObjectLiteralExpression(object)) return undefined;
  const type = project.checker.getContextualType(object);
  const name =
    isIdentifier(parent.name) || isStringLiteral(parent.name) ? parent.name.text : undefined;
  const property =
    type === undefined || name === undefined
      ? undefined
      : project.checker.getPropertyOfType(type, name);
  return property === undefined ? undefined : declaredTypeSyntax(declarations(property)[0]);
};

const arrayTypeSyntax: SyntaxReader = (node, project, declarations) => {
  const type = outerTypeSyntax(node, project, declarations);
  return type !== undefined && isArrayTypeNode(type) ? type.elementType : undefined;
};

const functionTypeSyntax: SyntaxReader = (node, project) => {
  const parent = node.parent;
  return parent !== undefined && isFunctionLikeDeclaration(parent)
    ? returnTypeSyntax(parent, project)
    : undefined;
};

const SYNTAX_READERS: Partial<Record<SyntaxKind, SyntaxReader>> = {
  [SyntaxKind.ParenthesizedExpression]: outerTypeSyntax,
  [SyntaxKind.ConditionalExpression]: outerTypeSyntax,
  [SyntaxKind.ReturnStatement]: returnedTypeSyntax,
  [SyntaxKind.CallExpression]: argumentTypeSyntax,
  [SyntaxKind.PropertyAssignment]: propertyTypeSyntax,
  [SyntaxKind.ArrayLiteralExpression]: arrayTypeSyntax,
  [SyntaxKind.ArrowFunction]: functionTypeSyntax,
  [SyntaxKind.FunctionExpression]: functionTypeSyntax,
};

function contextualTypeSyntax(
  node: Node,
  project: Project,
  declarations: TypeProgram["declarations"],
): TypeNode | undefined {
  const parent = node.parent;
  if (parent === undefined) return undefined;
  const read = SYNTAX_READERS[parent.kind];
  return read === undefined
    ? declaredTypeSyntax(parent)
    : read(node as Expression, project, declarations);
}

function syntaxAliasOwner(
  node: TypeNode | undefined,
  checker: Project["checker"],
  declarations: TypeProgram["declarations"],
  inScope: (declaration: Node) => boolean,
): TsSymbol | undefined {
  let syntax = node;
  while (syntax !== undefined && isParenthesizedTypeNode(syntax)) syntax = syntax.type;
  if (syntax === undefined || !isTypeReferenceNode(syntax)) return undefined;
  const reference = checker.getSymbolAtLocation(syntax.typeName);
  const symbol =
    reference !== undefined && (reference.flags & SymbolFlags.Alias) !== 0
      ? checker.getAliasedSymbol(reference)
      : reference;
  return symbol !== undefined &&
    declarations(symbol).some(
      (declaration) => inScope(declaration) && isTypeAliasDeclaration(declaration),
    )
    ? symbol
    : undefined;
}

function contextualOwners(
  node: Expression,
  project: Project,
  declarations: TypeProgram["declarations"],
  inScope: (declaration: Node) => boolean,
): readonly TsSymbol[] {
  const type = project.checker.getContextualType(node);
  const alias =
    type === undefined
      ? undefined
      : syntaxAliasOwner(
          contextualTypeSyntax(node, project, declarations),
          project.checker,
          declarations,
          inScope,
        );
  return alias === undefined ? resolveTypeOwners(type, declarations, inScope) : [alias];
}

function typeProgramOf(project: Project, close: () => void): TypeProgram {
  const { checker, program } = project;
  const roots = rootLibraries(program);
  const declarations = cachedDeclarations(project);

  return {
    types: checker,
    sourceFile: (absolutePath) => program.getSourceFile(absolutePath),
    symbolAt: (node) => checker.getSymbolAtLocation(node),
    symbolsAt: (nodes) => (nodes.length === 0 ? [] : checker.getSymbolAtLocation(nodes)),
    aliasTarget: (symbol) =>
      (symbol.flags & SymbolFlags.Alias) === 0 ? undefined : checker.getAliasedSymbol(symbol),
    shorthandValueSymbol: (assignment) => checker.getShorthandAssignmentValueSymbol(assignment),
    isClosedStringUnionAt: (node) => {
      const type = checker.getTypeAtLocation(node);
      return type?.isUnionType() === true && stringLiteralsOf(type) !== null;
    },
    namedOwnerAt: (node, inScope) => {
      const type = checker.getTypeAtLocation(node);
      const named =
        type?.isUnionType() && type.getAliasSymbol() === undefined
          ? checker.getNonNullableType(type)
          : type;
      return namedTypeOwner(named, declarations, inScope);
    },
    contextualOwners: (node, inScope) => contextualOwners(node, project, declarations, inScope),
    contextualTypeNode: (node) => contextualTypeSyntax(node, project, declarations),
    declarations,
    inputOwners: (node, inScope) =>
      inputOwners(
        node,
        checker,
        declarations,
        inScope,
        syntaxAliasOwner(node, checker, declarations, inScope),
      ),
    declaredProperties: (symbol) =>
      declaredProperties(symbol, checker, SignatureKind.Call, SymbolFlags.Optional),
    exportsOf: (moduleSymbol) => {
      const out = new Map<string, TsSymbol>();
      for (const symbol of checker.getExportsOfModule(moduleSymbol)) out.set(symbol.name, symbol);
      return out;
    },
    syntaxErrors: () => {
      const counts = new Map<string, number>();
      for (const { fileName } of program.getSyntacticDiagnostics()) {
        if (fileName !== undefined) counts.set(fileName, (counts.get(fileName) ?? 0) + 1);
      }
      return counts;
    },
    libraryKind: (sourceFile) => {
      if (!program.isSourceFileDefaultLibrary(sourceFile)) return null;
      return roots.has(path.basename(sourceFile.fileName).toLowerCase()) ? "root" : "referenced";
    },
    close,
  };
}

export type TsgoBinary = { readonly path: string; readonly version: string };

// The `tsgo` executable this pin ships, for a caller that runs the compiler itself (the bench's
// full-check row) rather than through the API.
export async function tsgoBinary(): Promise<TsgoBinary> {
  const manifest = createRequire(import.meta.url).resolve(
    "@typescript/native-preview/package.json",
  );
  const root = path.dirname(manifest);
  const exe = (await import(pathToFileURL(path.join(root, "lib", "getExePath.js")).href)) as {
    default: () => string;
  };
  const version = (JSON.parse(fs.readFileSync(manifest, "utf8")) as { version: string }).version;
  return { path: exe.default(), version };
}
