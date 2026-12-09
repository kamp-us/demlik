import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import type {
  JevChoiceAnswer,
  JevOk,
  JevQuestionMap,
  JevState,
} from "@demlik/tea/jev";
import type { JevClient } from "../src/jev.js";
import { loadVocabulary } from "../src/vocabulary.js";

export const fixtureVocabulary = () =>
  loadVocabulary(join(import.meta.dirname, "fixtures/saas-audit.config.json"));

export function write(
  root: string,
  files: Readonly<Record<string, string>>,
): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

export function gitIn(root: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd: root, encoding: "utf8" });
}

/** A committed git repository holding `files`, in a fresh temp directory. */
export function repo(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(join(tmpdir(), "structure-sweep-"));
  gitIn(root, "init", "-q", "-b", "main");
  gitIn(root, "config", "user.email", "test@example.com");
  gitIn(root, "config", "user.name", "test");
  gitIn(root, "config", "commit.gpgsign", "false");
  write(root, files);
  commit(root, "init");
  return root;
}

export function commit(root: string, message: string): void {
  gitIn(root, "add", "-A");
  gitIn(root, "commit", "-q", "--allow-empty", "-m", message);
}

/**
 * A committed repository holding `files` plus a git submodule at `at` whose own history holds
 * `inside`. `drift` checks the submodule out at a new commit, leaving the gitlink the parent
 * recorded where it was.
 */
export function withSubmodule(
  files: Readonly<Record<string, string>>,
  at: string,
  inside: Readonly<Record<string, string>>,
): { readonly root: string; readonly drift: () => void } {
  const sub = repo(inside);
  const root = repo(files);
  gitIn(
    root,
    "-c",
    "protocol.file.allow=always",
    "submodule",
    "add",
    "-q",
    sub,
    at,
  );
  commit(root, "add the submodule");
  const drift = () => {
    const checkout = join(root, at);
    write(
      checkout,
      Object.fromEntries(
        Object.entries(inside).map(([path, text]) => [path, `${text}\n// 2`]),
      ),
    );
    gitIn(
      checkout,
      "-c",
      "user.email=test@example.com",
      "-c",
      "user.name=test",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "-qam",
      "drift",
    );
  };
  return { root, drift };
}

export function choice<K extends string>(
  key: K,
  keys: readonly string[],
): JevChoiceAnswer<K> {
  return {
    type: "choice",
    choice: key,
    confidence: 0.9,
    probabilities: Object.fromEntries(
      keys.map((k) => [k, k === key ? 0.9 : 0]),
    ) as Record<K, number>,
  };
}

/** A Jev stand-in that answers with `answer(state)` and records every state it was asked about. */
export function stubJev<Q extends JevQuestionMap>(
  answer: (state: JevState) => JevOk<Q>["answers"],
): JevClient<Q> & { readonly asked: JevState[] } {
  const asked: JevState[] = [];
  const client = async (state: JevState): Promise<JevOk<Q>> => {
    asked.push(state);
    return {
      answers: answer(state),
      model: "jev-stub",
      usage: { input_tokens: 10, output_tokens: 1 },
      source: "port",
    };
  };
  return Object.assign(client, { asked });
}

const INPUTS = new Set([
  "package.json",
  "pnpm-workspace.yaml",
  ".npmrc",
  "pnpm-lock.yaml",
]);
const lockfiles = new Map<string, string>();

/** What `pnpm install --lockfile-only` reads in `root`: every manifest, workspace file and rc, by path. */
function lockfileInputs(root: string): string {
  const found: [string, string][] = [];
  for (const entry of readdirSync(root, {
    recursive: true,
    withFileTypes: true,
  })) {
    const path = join(entry.parentPath, entry.name);
    const parts = path.slice(root.length + 1).split("/");
    if (!entry.isFile() || !INPUTS.has(basename(path))) continue;
    if (parts.includes("node_modules") || parts.includes(".git")) continue;
    found.push([parts.join("/"), readFileSync(path, "utf8")]);
  }
  return JSON.stringify(found.sort(([a], [b]) => (a < b ? -1 : 1)));
}

/**
 * `pnpm install --lockfile-only` in `root`, once per set of manifests in this process. The
 * lockfile pnpm writes follows from the workspace's manifests alone, and a test file builds the
 * same few workspaces again and again, so a workspace whose manifests were seen before is handed
 * the lockfile pnpm wrote the first time instead of starting pnpm (~0.7s) for it.
 */
export function lockfileOnly(root: string): void {
  const key = lockfileInputs(root);
  const file = join(root, "pnpm-lock.yaml");
  const known = lockfiles.get(key);
  if (known !== undefined) {
    writeFileSync(file, known);
    return;
  }
  execFileSync("pnpm", ["install", "--lockfile-only"], {
    cwd: root,
    stdio: "pipe",
  });
  if (existsSync(file)) lockfiles.set(key, readFileSync(file, "utf8"));
}
