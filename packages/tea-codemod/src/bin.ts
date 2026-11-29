#!/usr/bin/env node
import { parseArgs } from "node:util";
import { loadTable } from "./rows.js";
import { type Report, run } from "./run.js";

const USAGE = `tea-codemod [one-export] <path>... [--dry] [--print]

  Move a codebase from tea's old exports to the one export per concept (ADR 0047): every import
  and call the table in renames.json knows is rewritten, and every one it cannot rewrite safely is
  listed for a hand edit with its file and line. Each <path> is a file or a folder; node_modules,
  dist, .worktrees and .claude/worktrees are never read.

  --dry     report what would change and write nothing
  --print   print each changed file to stdout
  --verbose print the whole stack of a file that failed, not its first line
  --help    this text
`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    dry: { type: "boolean", default: false },
    print: { type: "boolean", default: false },
    verbose: { type: "boolean", default: false },
    help: { type: "boolean", default: false },
  },
});

// `one-export` is the only transform, so the name is optional.
const paths =
  positionals[0] === "one-export" ? positionals.slice(1) : positionals;
if (values.help || paths.length === 0) {
  process.stdout.write(USAGE);
  process.exit(values.help ? 0 : 1);
}

let report: Report;
try {
  report = run(loadTable(), {
    paths,
    dry: values.dry === true,
    print: values.print === true,
    cwd: process.cwd(),
  });
} catch (error) {
  // A path that is not there: nothing was read, and nothing is written.
  process.stderr.write(
    `tea-codemod: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exit(2);
}
process.stdout.write(
  render(report, values.dry === true, values.verbose === true),
);
process.exit(report.errors.length > 0 ? 1 : 0);

/** The whole output: hand edits and errors first, one summary last. Sorted, so two runs agree. */
function render(report: Report, dry: boolean, verbose: boolean): string {
  const out: string[] = [];
  for (const { file, source } of report.printed) {
    out.push(`// ${file}`, source);
  }
  for (const { file, edit } of [...report.handEdits].sort(
    (a, b) =>
      a.file.localeCompare(b.file) ||
      a.edit.line - b.edit.line ||
      a.edit.reason.localeCompare(b.edit.reason),
  )) {
    out.push(`hand edit  ${file}:${edit.line}  ${edit.reason}`);
  }
  for (const { file, message, stack } of report.errors) {
    out.push(`error      ${file}  ${verbose ? stack : message.split("\n")[0]}`);
  }
  const names = [...report.unmapped].sort(([a], [b]) => a.localeCompare(b));
  if (names.length > 0) {
    out.push("", "no row in renames.json, left as they are:");
    for (const [name, count] of names) out.push(`  ${name}  x${count}`);
  }
  out.push(
    "",
    `tea-codemod one-export${dry ? " (dry run: nothing written)" : ""}`,
    `files           ${report.files} read, ${report.withTea} with a tea import`,
    `changed files   ${report.changed}${dry ? " would change" : ""}`,
    `imports         ${report.imports} rewritten`,
    `uses            ${report.uses} rewritten`,
    `hand edits      ${report.handEdits.length}`,
    `no row          ${names.length} names`,
    `errors          ${report.errors.length}`,
    "",
  );
  return out.join("\n");
}
