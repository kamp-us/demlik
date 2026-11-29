import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { extname, join, relative, resolve, sep } from "node:path";
import { type HandEdit, rewrite } from "./rewrite.js";
import type { Table } from "./rows.js";

/** Folders no run reads: installed code, build output, other checkouts of the repository. */
export const IGNORED = [
  "node_modules",
  "dist",
  ".git",
  ".worktrees",
  ".claude/worktrees",
];

const EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
]);

/** TypeScript without JSX reads `<T>x` as a cast; with JSX it reads it as a tag. */
const WITHOUT_JSX = new Set([".ts", ".mts", ".cts"]);

export interface RunOptions {
  readonly paths: readonly string[];
  /** Report what would change and write nothing. */
  readonly dry: boolean;
  /** Print each changed file to stdout. */
  readonly print: boolean;
  readonly cwd: string;
}

export interface Report {
  /** Files read: every source file under the paths. */
  files: number;
  /** Files with a tea import, which is every file the transform looked at. */
  withTea: number;
  /** Files that changed, or would change in a dry run. */
  changed: number;
  imports: number;
  uses: number;
  handEdits: { file: string; edit: HandEdit }[];
  unmapped: Map<string, number>;
  errors: { file: string; message: string; stack: string }[];
  /** The changed files' new source, when the run is asked to print them. */
  printed: { file: string; source: string }[];
}

/** Whether a path below a folder the run was given goes through one of the folders it never reads. */
const ignored = (below: string): boolean =>
  IGNORED.some(
    (entry) =>
      below === entry ||
      below.startsWith(`${entry}/`) ||
      below.endsWith(`/${entry}`) ||
      below.includes(`/${entry}/`),
  );

/** Every source file under `given`, sorted, so two runs read in the same order. */
function sourceFiles(given: string, cwd: string): string[] {
  const root = resolve(cwd, given);
  if (!existsSync(root)) throw new Error(`no such file or folder: ${given}`);
  if (statSync(root).isFile()) return [root];
  const found: string[] = [];
  const walk = (dir: string, below: string) => {
    const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    for (const entry of entries) {
      const next = below === "" ? entry.name : `${below}/${entry.name}`;
      if (entry.isSymbolicLink() || ignored(next)) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full, next);
      else if (EXTENSIONS.has(extname(entry.name))) found.push(full);
    }
  };
  walk(root, "");
  return found;
}

/** Run the transform over every source file under the paths. Reads only; writes unless `dry`. */
export function run(table: Table, options: RunOptions): Report {
  const report: Report = {
    files: 0,
    withTea: 0,
    changed: 0,
    imports: 0,
    uses: 0,
    handEdits: [],
    unmapped: new Map(),
    errors: [],
    printed: [],
  };
  const found = options.paths.flatMap((given) =>
    sourceFiles(given, options.cwd),
  );
  for (const absolute of found) {
    const file = relative(options.cwd, absolute).split(sep).join("/");
    report.files += 1;
    try {
      const source = readFileSync(absolute, "utf8");
      if (!source.includes("@demlik/tea")) continue;
      report.withTea += 1;
      const parser = WITHOUT_JSX.has(extname(file)) ? "ts" : "tsx";
      const result = rewrite(source, table, parser);
      report.imports += result.imports;
      report.uses += result.uses;
      for (const edit of result.handEdits) {
        report.handEdits.push({ file, edit });
      }
      for (const { subpath, name } of result.unmapped) {
        const key = `${subpath} ${name}`;
        report.unmapped.set(key, (report.unmapped.get(key) ?? 0) + 1);
      }
      if (result.source === source) continue;
      report.changed += 1;
      if (options.print) report.printed.push({ file, source: result.source });
      if (!options.dry) writeFileSync(absolute, result.source);
    } catch (error) {
      const failure = error instanceof Error ? error : new Error(String(error));
      report.errors.push({
        file,
        message: failure.message,
        stack: failure.stack ?? failure.message,
      });
    }
  }
  return report;
}
