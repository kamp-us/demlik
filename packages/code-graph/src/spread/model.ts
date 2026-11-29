import type { TypeDeclaration } from "../duplication/types.js";

export type TypeSpread = TypeDeclaration & {
  enumerators: string[];
  members: { name: string; files: string[] }[];
  spreadMedian: number;
  spreadMax: number;
  addCost: number;
};

export function summarize(
  row: Pick<TypeSpread, "name" | "file" | "line" | "enumerators" | "members">,
): TypeSpread {
  const enumerators = [...new Set(row.enumerators)].sort();
  const members = row.members
    .map(({ name, files }) => ({ name, files: [...new Set(files)].sort() }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const ranked = [...members].sort(
    (a, b) => a.files.length - b.files.length || a.name.localeCompare(b.name),
  );
  const median = ranked[Math.floor((ranked.length - 1) / 2)];
  return {
    ...row,
    enumerators,
    members,
    spreadMedian: median?.files.length ?? 0,
    spreadMax: ranked.at(-1)?.files.length ?? 0,
    addCost: new Set([...enumerators, ...(median?.files ?? [])]).size,
  };
}

export function mergeSpread(rows: TypeSpread[]): TypeSpread[] {
  const groups = new Map<string, TypeSpread>();
  for (const row of rows) {
    const key = JSON.stringify([row.file, row.line, row.name]);
    const previous = groups.get(key);
    const members = new Map<string, string[]>();
    for (const member of [...(previous?.members ?? []), ...row.members]) {
      members.set(member.name, [...(members.get(member.name) ?? []), ...member.files]);
    }
    groups.set(
      key,
      summarize({
        ...row,
        enumerators: [...(previous?.enumerators ?? []), ...row.enumerators],
        members: [...members].map(([name, files]) => ({ name, files })),
      }),
    );
  }
  return [...groups.values()].sort(
    (a, b) =>
      b.addCost - a.addCost ||
      a.name.localeCompare(b.name) ||
      a.file.localeCompare(b.file) ||
      a.line - b.line,
  );
}
