// Render the rename table of ADR 0047 from renames.json, between the two markers in the ADR.
// A generator and not a gate: it writes the table, and nothing fails when the table drifts.
//
//   pnpm --filter @demlik/tea-codemod run table
//
// The markers are HTML comments on lines of their own, so a Markdown reader shows only the table.
import { readFileSync, writeFileSync } from "node:fs";

const START = "<!-- tea-codemod:rename-table:start -->";
const END = "<!-- tea-codemod:rename-table:end -->";

const adrPath = new URL(
  "../../../.decisions/0047-one-concept-one-export.md",
  import.meta.url,
);
const { kinds, rows } = JSON.parse(
  readFileSync(new URL("../renames.json", import.meta.url), "utf8"),
);

/** The new form as the ADR prints it: the row's own words, or its export and member. */
const newForm = (to) =>
  to.text ??
  `\`${to.call ?? [to.export, to.member].filter(Boolean).join(".")}\``;

const table = [
  "| Old import | New import and member | Rewrite | Goal row |",
  "|---|---|---|---|",
  ...rows.map(
    (row) =>
      `| \`${row.from.subpath}\` \`${row.from.name}\` | \`${row.to.subpath}\` ${newForm(row.to)} | ${kinds[row.kind]} | ${row.goal} |`,
  ),
].join("\n");

const adr = readFileSync(adrPath, "utf8");
const from = adr.indexOf(START);
const to = adr.indexOf(END);
if (from < 0 || to < from) {
  console.error(`render-table: ${START} and ${END} are not both in the ADR`);
  process.exit(1);
}
writeFileSync(
  adrPath,
  `${adr.slice(0, from + START.length)}\n${table}\n${adr.slice(to)}`,
);
console.log(`render-table: wrote ${rows.length} rows between the markers`);
