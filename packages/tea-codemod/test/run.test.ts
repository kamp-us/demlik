import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadTable } from "../src/rows.js";
import { type RunOptions, run } from "../src/run.js";

const OLD = `import { fromTimeout } from "@demlik/tea";\nexport const t = fromTimeout(1, () => undefined);\n`;
const NEW = `import { Sub } from "@demlik/tea";\nexport const t = Sub.timeout(1, () => undefined);\n`;

let cwd = "";
const write = (file: string, text: string) => {
  mkdirSync(dirname(join(cwd, file)), { recursive: true });
  writeFileSync(join(cwd, file), text);
};
const read = (file: string) => readFileSync(join(cwd, file), "utf8");

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), "tea-codemod-"));
  write("src/old.ts", OLD);
  write("src/old.tsx", OLD);
  write("src/plain.ts", "export const x = 1;\n");
  write(
    "src/namespace.ts",
    `import * as tea from "@demlik/tea";\nexport { tea };\n`,
  );
  write(
    "src/broken.ts",
    `import { fromTimeout } from "@demlik/tea";\nconst = ;\n`,
  );
  // Folders no run reads.
  for (const folder of [
    "node_modules/x",
    "dist",
    ".worktrees/w",
    ".claude/worktrees/w",
  ]) {
    write(`${folder}/skipped.ts`, OLD);
  }
});

afterEach(() => rmSync(cwd, { recursive: true, force: true }));

const options = (over: Partial<RunOptions> = {}): RunOptions => ({
  paths: ["."],
  dry: false,
  print: false,
  cwd,
  ...over,
});

describe("run", () => {
  it("reads every source file but the folders it never reads, and counts what it finds", () => {
    const report = run(loadTable(), options({ dry: true }));
    expect(report.files).toBe(5);
    expect(report.withTea).toBe(4);
    expect(report.changed).toBe(2);
    expect(report.imports).toBe(2);
    expect(report.uses).toBe(2);
    expect(report.errors.map((error) => error.file)).toEqual(["src/broken.ts"]);
    expect(
      report.handEdits.map((one) => `${one.file}:${one.edit.line}`),
    ).toEqual(["src/namespace.ts:1"]);
  });

  it("writes nothing under --dry, and says the same thing twice", () => {
    const before = ["src/old.ts", "src/old.tsx", "dist/skipped.ts"].map(read);
    const first = run(loadTable(), options({ dry: true }));
    const second = run(loadTable(), options({ dry: true }));
    expect(["src/old.ts", "src/old.tsx", "dist/skipped.ts"].map(read)).toEqual(
      before,
    );
    expect(second).toEqual(first);
  });

  it("writes the changed files, and only those, without --dry", () => {
    run(loadTable(), options());
    expect(read("src/old.ts")).toBe(NEW);
    expect(read("src/old.tsx")).toBe(NEW);
    expect(read("src/plain.ts")).toBe("export const x = 1;\n");
    expect(read("node_modules/x/skipped.ts")).toBe(OLD);
    expect(read("dist/skipped.ts")).toBe(OLD);
    expect(run(loadTable(), options()).changed).toBe(0);
  });

  it("prints the changed files when asked", () => {
    const report = run(loadTable(), options({ dry: true, print: true }));
    expect(report.printed).toEqual([
      { file: "src/old.ts", source: NEW },
      { file: "src/old.tsx", source: NEW },
    ]);
  });

  it("refuses a path that is not there", () => {
    expect(() => run(loadTable(), options({ paths: ["nowhere"] }))).toThrow(
      "no such file or folder: nowhere",
    );
  });
});
