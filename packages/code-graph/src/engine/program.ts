import type {
  Expression,
  LibraryKind,
  Node,
  Project,
  SourceFile,
  TsSymbol,
  TypeNode,
} from "./tsgo.js";

export type DeclaredProperty = {
  readonly name: string;
  readonly callable: boolean;
  readonly optional: boolean;
  readonly stringLiterals: readonly string[] | null;
};

export type TypeQueries = Pick<
  Project["checker"],
  | "getTypeAtLocation"
  | "getContextualType"
  | "getTypeFromTypeNode"
  | "getDeclaredTypeOfSymbol"
  | "getTypeOfSymbol"
  | "getPropertiesOfType"
  | "getNonNullableType"
  | "getConstraintOfTypeParameter"
  | "getTypeArguments"
  | "isArrayType"
  | "isTupleType"
>;

export type TypeProgram = {
  readonly types: TypeQueries;
  readonly sourceFile: (absolutePath: string) => SourceFile | undefined;
  readonly symbolAt: (node: Node) => TsSymbol | undefined;
  readonly symbolsAt: (nodes: readonly Node[]) => readonly (TsSymbol | undefined)[];
  readonly aliasTarget: (symbol: TsSymbol) => TsSymbol | undefined;
  readonly shorthandValueSymbol: (assignment: Node) => TsSymbol | undefined;
  readonly isClosedStringUnionAt: (node: Expression) => boolean;
  readonly namedOwnerAt: (
    node: Expression,
    inScope: (declaration: Node) => boolean,
  ) => TsSymbol | undefined;
  readonly contextualOwners: (
    node: Expression,
    inScope: (declaration: Node) => boolean,
  ) => readonly TsSymbol[];
  readonly contextualTypeNode: (node: Expression) => TypeNode | undefined;
  readonly declarations: (symbol: TsSymbol) => readonly Node[];
  readonly inputOwners: (
    node: TypeNode,
    inScope: (declaration: Node) => boolean,
  ) => readonly TsSymbol[];
  readonly declaredProperties: (symbol: TsSymbol) => readonly DeclaredProperty[];
  readonly exportsOf: (moduleSymbol: TsSymbol) => ReadonlyMap<string, TsSymbol>;
  readonly syntaxErrors: () => ReadonlyMap<string, number>;
  readonly libraryKind: (sourceFile: SourceFile) => LibraryKind | null;
  readonly close: () => void;
};
