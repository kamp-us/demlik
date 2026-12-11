/**
 * Compile TypeScript that exists only in memory: a tutorial page's program
 * (#356) or a JSDoc example (#361). The text is served at paths under `dir`,
 * which sits inside the package so bare imports (`zod`, `fast-check`) resolve
 * from its `node_modules`. The options are the test program's
 * (`tsconfig.test.json`) with the caller's overrides on top.
 */

import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

/** packages/tea — this file lives at src/docs/, two levels down. */
export const PKG_ROOT = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
);

/** Where a caller serves its in-memory files from, under the package's `node_modules`. */
export const cacheDir = (name: string): string =>
  join(PKG_ROOT, "node_modules/.cache", name);

/**
 * What a program reads from disk, kept for the next program of the same options: a test file builds
 * many programs over the same `lib`, `@types/node`, `zod`, `effect` and tea sources, and parsing
 * and binding those once instead of per program is most of what a program costs. A parsed file is
 * the same object in every program (the language service shares them the same way), so only paths
 * the caller does not serve from memory are kept, and only for programs with identical options.
 */
type DiskReads = {
  readonly sourceFiles: Map<string, ts.SourceFile | undefined>;
  readonly fileExists: Map<string, boolean>;
  readonly directoryExists: Map<string, boolean>;
  readonly texts: Map<string, string | undefined>;
};
const diskReads = new Map<string, DiskReads>();
const readsFor = (options: ts.CompilerOptions): DiskReads => {
  const key = JSON.stringify(options);
  let reads = diskReads.get(key);
  if (reads === undefined) {
    reads = {
      sourceFiles: new Map(),
      fileExists: new Map(),
      directoryExists: new Map(),
      texts: new Map(),
    };
    diskReads.set(key, reads);
  }
  return reads;
};

const memo = <V>(cache: Map<string, V>, key: string, compute: () => V): V => {
  if (cache.has(key)) return cache.get(key) as V;
  const value = compute();
  cache.set(key, value);
  return value;
};

/** The program that compiles `files` (absolute path → text, every path under `dir`). */
export function inMemoryProgram(
  dir: string,
  files: ReadonlyMap<string, string>,
  overrides: ts.CompilerOptions = {},
): ts.Program {
  const config = ts.getParsedCommandLineOfConfigFile(
    join(PKG_ROOT, "tsconfig.test.json"),
    overrides,
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} },
  );
  if (config === undefined) throw new Error("tsconfig.test.json is unreadable");
  const host = ts.createCompilerHost(config.options);
  const reads = readsFor(config.options);
  const { fileExists, readFile, getSourceFile } = host;
  const directoryExists = host.directoryExists?.bind(host);
  host.fileExists = (path) =>
    files.has(path) || memo(reads.fileExists, path, () => fileExists(path));
  host.directoryExists = (path) =>
    path === dir ||
    memo(reads.directoryExists, path, () => directoryExists?.(path) ?? true);
  host.readFile = (path) =>
    files.get(path) ?? memo(reads.texts, path, () => readFile(path));
  host.getSourceFile = (path, language, ...rest) => {
    const body = files.get(path);
    if (body !== undefined) return ts.createSourceFile(path, body, language);
    const options =
      typeof language === "number" ? { languageVersion: language } : language;
    const key = `${path}\0${options.languageVersion}\0${options.impliedNodeFormat}\0${options.jsDocParsingMode}`;
    return memo(reads.sourceFiles, key, () =>
      getSourceFile(path, language, ...rest),
    );
  };
  return ts.createProgram([...files.keys()], config.options, host);
}

/**
 * The compiler's diagnostics for a program served from `dir` (file name →
 * text), one formatted line each: `<file>:<line> <message>`.
 */
export function programDiagnostics(
  dir: string,
  program: ReadonlyMap<string, string>,
  overrides: ts.CompilerOptions = {},
): string[] {
  const files = new Map(
    [...program].map(([name, body]) => [join(dir, name), body]),
  );
  const compiled = inMemoryProgram(dir, files, overrides);
  return ts.getPreEmitDiagnostics(compiled).map((d) => {
    const text = ts.flattenDiagnosticMessageText(d.messageText, "\n");
    if (d.file === undefined || d.start === undefined) return text;
    const { line } = d.file.getLineAndCharacterOfPosition(d.start);
    return `${d.file.fileName.replace(`${dir}/`, "")}:${line + 1} ${text}`;
  });
}
