import type { Node, TsSymbol, Type, TypeProgram } from "./tsgo.js";

const TYPE_WRAPPERS = new Set(["Pick", "Omit", "Partial", "Readonly", "Required", "NonNullable"]);

export function resolveTypeOwners(
  contextualType: Type | undefined,
  declarations: TypeProgram["declarations"],
  inScope: (declaration: Node) => boolean,
): readonly TsSymbol[] {
  const seen = new Set<Type>();
  const isOwner = (symbol: TsSymbol | undefined): symbol is TsSymbol =>
    symbol !== undefined && declarations(symbol).some(inScope);
  const symbolOwners = (type: Type): readonly TsSymbol[] => {
    const symbol = type.getSymbol();
    return isOwner(symbol) && !symbol.name.startsWith("__") ? [symbol] : [];
  };
  const owners = (type: Type | undefined): readonly TsSymbol[] => {
    if (type === undefined || seen.has(type)) return [];
    seen.add(type);
    const alias = type.getAliasSymbol();
    if (alias !== undefined && declarations(alias).some(inScope)) return [alias];
    if (alias !== undefined && TYPE_WRAPPERS.has(alias.name)) {
      return owners(type.getAliasTypeArguments()[0]);
    }
    if (type.isIntersectionType() || type.isUnionType()) {
      const members = type.getTypes().flatMap(owners);
      if (members.length > 0) return members;
    }
    return symbolOwners(type);
  };
  return [...new Set(owners(contextualType))];
}

export function namedTypeOwner(
  type: Type | undefined,
  declarations: TypeProgram["declarations"],
  inScope: (declaration: Node) => boolean,
): TsSymbol | undefined {
  if (type === undefined) return undefined;
  const ownerOf = (part: Type): TsSymbol | undefined => {
    const symbol = part.getAliasSymbol() ?? part.getSymbol();
    return symbol !== undefined &&
      !symbol.name.startsWith("__") &&
      declarations(symbol).some(inScope)
      ? symbol
      : undefined;
  };
  const owner = ownerOf(type);
  if (owner !== undefined) return owner;
  if (!type.isUnionType() || type.getAliasSymbol() !== undefined) return undefined;
  const owners = new Set(
    type
      .getTypes()
      .map(ownerOf)
      .filter((symbol) => symbol !== undefined),
  );
  return owners.size === 1 ? [...owners][0] : undefined;
}
