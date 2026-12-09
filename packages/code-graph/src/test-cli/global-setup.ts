import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "tsup";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    /** The CLI's entry file as built for this run: what `cliArgs` puts in front of the arguments. */
    codeGraphCli: string;
  }
}

const PACKAGE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const CACHE = path.join(PACKAGE_DIR, "node_modules", ".cache", "code-graph-cli");

// What `pnpm build` leaves external: the package's own dependencies. tsup reads that list from the
// working directory's `package.json`, which is the repository root's when the whole workspace
// runs at once, so it is named here.
const dependencies = (): string[] => {
  const manifest = JSON.parse(fs.readFileSync(path.join(PACKAGE_DIR, "package.json"), "utf8"));
  return Object.keys(manifest.dependencies ?? {});
};

// Every test that runs the CLI starts a fresh node process, and `node --import tsx src/index.ts`
// transpiles the CLI's whole module graph again in each one. Building it once per run turns a
// ~0.7s start into a ~0.25s one, and the same file is what every spawn then runs.
async function buildCli(): Promise<string> {
  fs.mkdirSync(CACHE, { recursive: true });
  // Inside the package, so the bundle's bare imports resolve from its own `node_modules`.
  const outDir = fs.mkdtempSync(path.join(CACHE, "run-"));
  await build({
    config: false,
    entry: { index: path.join(PACKAGE_DIR, "src", "index.ts") },
    format: ["esm"],
    external: dependencies(),
    tsconfig: path.join(PACKAGE_DIR, "tsconfig.json"),
    outDir,
    dts: false,
    sourcemap: false,
    silent: true,
  });
  return outDir;
}

export default async function setup(project: TestProject): Promise<() => void> {
  let outDir = await buildCli();
  project.provide("codeGraphCli", path.join(outDir, "index.js"));
  // Watch mode reruns tests against edited source, so the bundle follows it.
  project.onTestsRerun(async () => {
    const stale = outDir;
    outDir = await buildCli();
    project.provide("codeGraphCli", path.join(outDir, "index.js"));
    fs.rmSync(stale, { recursive: true, force: true });
  });
  return () => fs.rmSync(outDir, { recursive: true, force: true });
}
