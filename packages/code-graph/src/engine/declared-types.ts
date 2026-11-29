import type {
  DeclaredProperty,
  Node,
  Project,
  SignatureKind,
  TsSymbol,
  Type,
  TypeNode,
  TypeProgram,
} from "./tsgo.js";
import { resolveTypeOwners } from "./type-owners.js";

export function cachedDeclarations(project: Project): TypeProgram["declarations"] {
  const cache = new Map<TsSymbol, readonly Node[]>();
  return (symbol) => {
    const cached = cache.get(symbol);
    if (cached !== undefined) return cached;
    const nodes = symbol.declarations
      .map((handle) => handle.resolve(project))
      .filter((node): node is Node => node !== undefined);
    cache.set(symbol, nodes);
    return nodes;
  };
}

function membersOf(type: Type | undefined): readonly Type[] {
  return type === undefined ? [] : type.isUnionType() ? type.getTypes() : [type];
}

export function stringLiteralsOf(type: Type | undefined): readonly string[] | null {
  const parts = membersOf(type);
  return parts.length > 0 && parts.every((part) => part.isStringLiteralType())
    ? parts.map((part) => part.value)
    : null;
}

function declaredMembers(
  type: Type,
  checker: Project["checker"],
): readonly {
  property: TsSymbol;
  value: Type | undefined;
  declared: Type | undefined;
}[] {
  return membersOf(type).flatMap((member) =>
    checker.getPropertiesOfType(member).map((property) => {
      const declared = checker.getTypeOfSymbol(property);
      return {
        property,
        value: declared === undefined ? undefined : checker.getNonNullableType(declared),
        declared,
      };
    }),
  );
}

export function declaredProperties(
  symbol: TsSymbol,
  checker: Project["checker"],
  callKind: SignatureKind,
  optionalFlag: number,
): readonly DeclaredProperty[] {
  const type = checker.getDeclaredTypeOfSymbol(symbol);
  const properties = new Map<string, DeclaredProperty>();
  for (const { property, value, declared } of declaredMembers(type, checker)) {
    const name = property.name;
    const optional = (property.flags & optionalFlag) !== 0;
    const stringLiterals = stringLiteralsOf(declared);
    const callable = value !== undefined && checker.getSignaturesOfType(value, callKind).length > 0;
    const previous = properties.get(name);
    properties.set(name, {
      name,
      callable: (previous?.callable ?? true) && callable,
      optional: (previous?.optional ?? true) && optional,
      stringLiterals:
        stringLiterals === null || previous?.stringLiterals === null
          ? null
          : [...new Set([...(previous?.stringLiterals ?? []), ...stringLiterals])],
    });
  }
  return [...properties.values()];
}

export function inputOwners(
  node: TypeNode,
  checker: Project["checker"],
  declarations: TypeProgram["declarations"],
  inScope: (declaration: Node) => boolean,
  alias: TsSymbol | undefined,
): readonly TsSymbol[] {
  const type = checker.getTypeFromTypeNode(node);
  if (type === undefined) return [];
  const owners = (value: Type | undefined): readonly TsSymbol[] =>
    resolveTypeOwners(value, declarations, inScope);
  const properties = declaredMembers(type, checker);
  return [
    ...new Set([
      ...(alias === undefined ? owners(type) : [alias]),
      ...properties.flatMap(({ value }) => {
        const elements = membersOf(value).flatMap((member) =>
          member.isTypeReference() && (checker.isArrayType(member) || checker.isTupleType(member))
            ? checker.getTypeArguments(member)
            : [],
        );
        return [...owners(value), ...elements.flatMap(owners)];
      }),
    ]),
  ];
}
