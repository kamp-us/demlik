import type { TypeSpread } from "./model.js";

const COLUMNS = [
  { label: "addCost", read: (row: TypeSpread) => row.addCost },
  { label: "enumerators", read: (row: TypeSpread) => row.enumerators.length },
  { label: "median", read: (row: TypeSpread) => row.spreadMedian },
  { label: "max", read: (row: TypeSpread) => row.spreadMax },
];

export function spreadLines(rows: readonly TypeSpread[], detail: boolean): string[] {
  const lines = [
    "spread: planning view, never a gate",
    `  ${COLUMNS.map(({ label }) => label).join("  ")}  union (declaration)`,
  ];
  for (const row of rows) {
    const values = COLUMNS.map(({ label, read }) => String(read(row)).padStart(label.length));
    lines.push(`  ${values.join("  ")}  ${row.name} (${row.file}:${row.line})`);
    if (detail) {
      lines.push(`    enumerators: ${row.enumerators.join(", ") || "none"}`);
      for (const member of row.members) {
        lines.push(`    ${member.name}: ${member.files.join(", ") || "none"}`);
      }
    }
  }
  return lines;
}
