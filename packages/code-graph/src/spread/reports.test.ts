import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it, vi } from "vitest";
import { TypeContext } from "../checker/context.js";
import { SessionLost, type TypeQueries } from "../engine/tsgo.js";
import { loadCheapProject } from "../extract/project.js";
import { collectSpread } from "./collect.js";

const packageDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const roots: string[] = [];

function fixture(files: Record<string, string>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "code-graph-spread-"));
  roots.push(root);
  for (const [file, text] of Object.entries({ "tsconfig.json": "{}", ...files })) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  return root;
}

function run(root: string, ...flags: string[]) {
  return spawnSync(
    process.execPath,
    ["--import", "tsx", path.join(packageDir, "src/index.ts"), root, "--spread", ...flags],
    { cwd: packageDir, encoding: "utf8", timeout: 20_000 },
  );
}

function report(root: string, ...flags: string[]) {
  const result = run(root, ...flags, "--json");
  expect(result.stderr).toBe("");
  expect(result.status).toBe(0);
  return JSON.parse(result.stdout).spread;
}

function spreadWithChecker(root: string, inject: (types: TypeQueries) => void) {
  const context = TypeContext.open({
    rootAbsolute: root,
    tsConfigPath: path.join(root, "tsconfig.json"),
    sourceFiles: loadCheapProject(root).sourceFiles,
    functions: [],
  });
  try {
    inject(context.types);
    return collectSpread(context, () => true);
  } finally {
    context.close();
  }
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

it("counts named set uses without borrowing literals from unrelated types", () => {
  const rows = report(
    fixture({
      "tsconfig.json": '{"compilerOptions":{"strict":true}}',
      "model.ts": 'export type Mode = "none" | "warn" | "high";',
      "discriminant.ts":
        'export type Result = { kind: "none" } | { kind: "some" }; const r: Result = { kind: "none" };',
      "inline.ts": 'const level: "warn" | "other" = "warn";',
      "type-value.ts": 'import type { Mode } from "./model"; type Values = Record<Mode, "warn">;',
      "type-shadow.ts":
        'import type { Mode } from "./model"; type Extract<T, U> = U; type Value = Extract<Mode, "warn">;',
      "identical.ts": 'const level: "none" | "warn" | "high" | undefined = "warn";',
      "other.ts": 'type Other = "none" | "warn"; const level: Other = "warn";',
      "identical-other.ts": 'type Other = "none" | "warn" | "high"; const level: Other = "warn";',
      "direct.ts": 'import type { Mode } from "./model"; const m: Mode = "warn";',
      "alias.ts":
        'import type { Mode } from "./model"; type Alias = Mode; const m: Alias = "high";',
      "wrapper.ts": 'import type { Mode } from "./model"; const m: Mode | 1 = "none";',
      "switch.ts":
        'import type { Mode } from "./model"; export function f(m: Mode) { switch(m) { case "none": return 0; case "warn": return 1; case "high": return 2; } }',
      "table.ts":
        'import type { Mode } from "./model"; const t: Record<Mode, number> = { none: 0, warn: 1, high: 2 };',
    }),
    "Mode",
  );
  expect(rows).toMatchObject([
    {
      name: "Mode",
      enumerators: ["switch.ts", "table.ts"],
      members: [
        { name: "high", files: ["alias.ts", "switch.ts", "table.ts"] },
        { name: "none", files: ["switch.ts", "table.ts", "wrapper.ts"] },
        { name: "warn", files: ["direct.ts", "switch.ts", "table.ts"] },
      ],
    },
  ]);
});

it("counts named set uses inside nullable declared types", () => {
  expect(
    report(
      fixture({
        "tsconfig.json": '{"compilerOptions":{"strict":true}}',
        "model.ts": 'export type Rule = "up" | "side" | "down";',
        "return.ts":
          'import type { Rule } from "./model"; export function f(): Rule | null { return "up"; }',
        "variable.ts": 'import type { Rule } from "./model"; let k: Rule | undefined = "side";',
      }),
      "Rule",
    ),
  ).toMatchObject([
    {
      name: "Rule",
      members: [
        { name: "down", files: [] },
        { name: "side", files: ["variable.ts"] },
        { name: "up", files: ["return.ts"] },
      ],
    },
  ]);
});

it("counts member comparisons from nullable Map lookups and indexed values", () => {
  expect(
    report(
      fixture({
        "tsconfig.json": '{"compilerOptions":{"strict":true,"target":"ESNext"}}',
        "model.ts": 'export type Family = "a" | "b" | "c";',
        "use.ts": [
          'import type { Family } from "./model";',
          "const m = new Map<string, Family>();",
          'export function f(k: string) { const v = m.get(k); if (v === "a") return 1; return 0; }',
        ].join("\n"),
        "use3.ts": [
          'import type { Family } from "./model";',
          'export function g(r: Record<string, Family | null>, k: string) { return r[k] === "b"; }',
        ].join("\n"),
      }),
    ),
  ).toMatchObject([
    {
      name: "Family",
      members: [
        { name: "a", files: ["use.ts"] },
        { name: "b", files: ["use3.ts"] },
        { name: "c", files: [] },
      ],
    },
  ]);
});

it.each([
  [
    "Derived",
    'type Infer<T> = T extends { values: readonly (infer V)[] } ? V : never; const Schema = { values: ["info", "warn"] as const }; export type Derived = Infer<typeof Schema>;',
  ],
  ["K", "const OBJ = { info: 1, warn: 2 }; export type K = keyof typeof OBJ;"],
  ["Element", 'const ARR = ["info", "warn"] as const; export type Element = (typeof ARR)[number];'],
  ["Status", 'interface Parent { status: "info" | "warn" } export type Status = Parent["status"];'],
])("counts checker-owned %s uses and enumerators without borrowing other unions", (name, model) => {
  expect(
    report(
      fixture({
        "tsconfig.json": '{"compilerOptions":{"strict":true}}',
        "model.ts": model,
        "table.ts": `import type { ${name} } from "./model"; const table: Record<${name}, number> = { info: 0, warn: 1 };`,
        "switch.ts": `import type { ${name} } from "./model"; export function f(t: ${name}) { switch(t) { case "info": return 0; case "warn": return 1; } }`,
        "return.ts": `import type { ${name} } from "./model"; export function r(): ${name} | null { return "info"; }`,
        "property.ts": `import type { ${name} } from "./model"; const value: { status: ${name} | undefined } = { status: "warn" };`,
        "generic.ts": `import type { ${name} } from "./model"; function g<T extends ${name}>(t: T) { return t === "warn"; } g("info");`,
        "other.ts": 'type Other = "info" | "warn"; const t: Other = "info";',
        "inline.ts": 'const t: "warn" | "other" = "warn";',
        "discriminant.ts": 'const t: { kind: "warn" } = { kind: "warn" };',
      }),
      name,
    ),
  ).toMatchObject([
    {
      name,
      enumerators: ["switch.ts", "table.ts"],
      members: [
        { name: "info", files: ["generic.ts", "return.ts", "switch.ts", "table.ts"] },
        { name: "warn", files: ["generic.ts", "property.ts", "switch.ts", "table.ts"] },
      ],
    },
  ]);
});

it("counts constrained arguments and comparisons for their closed set", () => {
  expect(
    report(
      fixture({
        "tsconfig.json": '{"compilerOptions":{"strict":true}}',
        "model.ts": 'export type Severity = "info" | "warn";',
        "use.ts":
          'import type { Severity } from "./model"; function g<T extends Severity>(t: T) { return t === "warn"; } g("info");',
        "other.ts":
          'type Other = "info" | "warn"; function g<T extends Other>(t: T) { return t === "warn"; } g("info");',
      }),
      "Severity",
    ),
  ).toMatchObject([
    {
      name: "Severity",
      members: [
        { name: "info", files: ["use.ts"] },
        { name: "warn", files: ["use.ts"] },
      ],
    },
  ]);
});

it("preserves the named set inside wrapped comparison and switch subjects", () => {
  expect(
    report(
      fixture({
        "tsconfig.json": '{"compilerOptions":{"strict":true}}',
        "model.ts": 'export type Rule = "up" | "side" | "down";',
        "compare.ts":
          'import type { Rule } from "./model"; export function f(k: Rule | 1) { return k === "up"; }',
        "switch.ts":
          'import type { Rule } from "./model"; export function f(k: Rule | 1) { switch(k) { case "side": return 0; } }',
        "alias.ts":
          'import type { Rule } from "./model"; type Wrapped = Rule | null; export function f(k: Wrapped) { return k === "down"; }',
      }),
      "Rule",
    ),
  ).toMatchObject([
    {
      name: "Rule",
      members: [
        { name: "down", files: ["alias.ts"] },
        { name: "side", files: ["switch.ts"] },
        { name: "up", files: ["compare.ts"] },
      ],
    },
  ]);
});

it.each([
  ["mutable array", 'Tag[] = ["a", "b"]', true],
  ["readonly array", 'readonly Tag[] = ["a", "b"]', true],
  ["Array reference", 'Array<Tag> = ["a", "b"]', true],
  ["tuple", '[Tag, Tag] = ["a", "b"]', true],
  ["nested tuple", '[Tag, Tag][] = [["a", "b"]]', true],
  ["nested Set reference", 'Set<Tag>[] = [new Set<Tag>(["a", "b"])]', false],
  ["nested Record values", "Record<Tag, number>[] = [{ a: 1, b: 2 }]", true],
  ["generic Record values", "Record<Tag, T>[] = [{ a: value, b: value }]", true],
])("counts %s without confusing references with tuples", (_name, declaration, enumerates) => {
  expect(
    report(
      fixture({
        "tsconfig.json": '{"compilerOptions":{"target":"ESNext","strict":true}}',
        "model.ts": 'export type Tag = "a" | "b";',
        "use.ts": `import type { Tag } from "./model"; export function collect<T>(value: T) { const values: ${declaration}; return values; }`,
      }),
    ),
  ).toEqual([
    {
      name: "Tag",
      file: "model.ts",
      line: 1,
      enumerators: enumerates ? ["use.ts"] : [],
      members: [
        { name: "a", files: ["use.ts"] },
        { name: "b", files: ["use.ts"] },
      ],
      spreadMedian: 1,
      spreadMax: 1,
      addCost: 1,
    },
  ]);
});

it("reads nested constructs without asking the checker for composite member values", () => {
  const root = fixture({
    "tsconfig.json": '{"compilerOptions":{"target":"ESNext","strict":true}}',
    "model.ts": 'export type Tag = "a" | "b";',
    "tuple.ts": 'import type { Tag } from "./model"; const x: [Tag, Tag][] = [["a", "b"]];',
    "set.ts":
      'import type { Tag } from "./model"; const x: Set<Tag>[] = [new Set<Tag>(["a", "b"])];',
    "record.ts":
      'import type { Tag } from "./model"; const x: Record<Tag, number>[] = [{ a: 1, b: 2 }];',
  });
  const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
  expect(
    spreadWithChecker(root, (types) => {
      vi.spyOn(types, "getTypeAtLocation").mockImplementation(() => {
        throw new Error(
          "panic: interface conversion: checker.TypeData is *checker.TypeReference, not *checker.TupleType",
        );
      });
    }),
  ).toEqual([
    {
      name: "Tag",
      file: "model.ts",
      line: 1,
      enumerators: ["record.ts", "tuple.ts"],
      members: [
        { name: "a", files: ["record.ts", "set.ts", "tuple.ts"] },
        { name: "b", files: ["record.ts", "set.ts", "tuple.ts"] },
      ],
      spreadMedian: 3,
      spreadMax: 3,
      addCost: 3,
    },
  ]);
  expect(warning).not.toHaveBeenCalled();
});

it.each([
  {
    method: "getContextualType",
    inject: (types: TypeQueries) => {
      const original = types.getContextualType.bind(types);
      vi.spyOn(types, "getContextualType").mockImplementation((node) => {
        if (node.getText(node.getSourceFile()) === '[bad, "b"]') throw new Error("checker failure");
        return original(node);
      });
    },
  },
  {
    method: "getTypeAtLocation",
    inject: (types: TypeQueries) => {
      vi.spyOn(types, "getTypeAtLocation").mockImplementation(() => {
        throw new Error("checker failure");
      });
    },
  },
])("skips one expression when $method fails and continues within the file", ({ inject }) => {
  const root = fixture({
    "model.ts": 'export type Tag = "a" | "b";',
    "use.ts": [
      'import type { Tag } from "./model";',
      'const before: Tag = "a";',
      'const bad = "a" as const;',
      'const list: Tag[] = [bad, "b"];',
      'const after: Tag = "b";',
    ].join("\n"),
    "nested.ts": 'import type { Tag } from "./model"; const nested: Tag[][] = [["a", "b"]];',
  });
  const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
  expect(spreadWithChecker(root, inject)).toEqual([
    {
      name: "Tag",
      file: "model.ts",
      line: 1,
      enumerators: ["nested.ts"],
      members: [
        { name: "a", files: ["nested.ts", "use.ts"] },
        { name: "b", files: ["nested.ts", "use.ts"] },
      ],
      spreadMedian: 2,
      spreadMax: 2,
      addCost: 2,
    },
  ]);
  expect(warning).toHaveBeenCalledWith(
    expect.stringMatching(/spread: skipped use\.ts:4.*checker failure/),
  );
});

it("stops at a lost tsgo session instead of skipping every expression after it", () => {
  const root = fixture({
    "model.ts": 'export type Tag = "a" | "b";',
    "use.ts": 'import type { Tag } from "./model"; export const all: Tag[] = ["a", "b"];',
  });
  const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
  expect(() =>
    spreadWithChecker(root, (types) => {
      vi.spyOn(types, "getContextualType").mockImplementation(() => {
        throw new SessionLost("the tsgo session lost step with its server: first failure");
      });
    }),
  ).toThrow("first failure");
  expect(warning).not.toHaveBeenCalled();
});

it("finishes on a type parameter whose constraint does not resolve", () => {
  const root = fixture({
    "tsconfig.json": '{"compilerOptions":{"strict":true,"target":"ESNext"}}',
    "model.ts": 'export type Tag = "a" | "b";',
    // ./missing has no module, so Cmd is an error type and so is C's constraint.
    "generic.ts": [
      'import type { Cmd } from "./missing";',
      "export const one = <C extends Cmd>(c: C): readonly C[] => [c];",
    ].join("\n"),
    "use.ts": 'import type { Tag } from "./model"; export const all: Tag[] = ["a", "b"];',
  });
  expect(report(root)).toEqual([
    {
      name: "Tag",
      file: "model.ts",
      line: 1,
      enumerators: ["use.ts"],
      members: [
        { name: "a", files: ["use.ts"] },
        { name: "b", files: ["use.ts"] },
      ],
      spreadMedian: 1,
      spreadMax: 1,
      addCost: 1,
    },
  ]);
});

it.each([".", "apps/core"])("reads the parity fixture at %s to the same report twice", (target) => {
  const root = path.join(packageDir, "test", "parity", "fixture", target);
  const first = report(root);
  expect(first.length).toBeGreaterThan(0);
  expect(report(root)).toEqual(first);
});

const TAG_FILES = {
  "model.ts": 'export type Tag = "a" | "b" | "c";',
  "table.ts":
    'import type { Tag } from "./model"; const T = {a: 1, b: 2, c: 3} satisfies Record<Tag, number>;',
  "one.ts":
    'import type { Tag } from "./model"; export function one(t: Tag) { if (t === "a") return 1; }',
  "two.ts":
    'import type { Tag } from "./model"; export function two(t: Tag) { switch(t) { case "a": return 1; case "b": return 2; case "c": return 3; } }',
  "three.test.ts": 'import type { Tag } from "./model"; export const t: Tag = "b";',
  "unrelated.ts": 'export const unrelated = "a";',
  "small.ts": 'type Small = "x" | "y"; const T: Record<Small, number> = { x: 1, y: 2 };',
};

it("ranks the distinct files needed to add a case without counting unrelated strings or tests", () => {
  expect(report(fixture(TAG_FILES))).toEqual([
    {
      name: "Tag",
      file: "model.ts",
      line: 1,
      enumerators: ["table.ts", "two.ts"],
      members: [
        { name: "a", files: ["one.ts", "table.ts", "two.ts"] },
        { name: "b", files: ["table.ts", "two.ts"] },
        { name: "c", files: ["table.ts", "two.ts"] },
      ],
      spreadMedian: 2,
      spreadMax: 3,
      addCost: 2,
    },
    {
      name: "Small",
      file: "small.ts",
      line: 1,
      enumerators: ["small.ts"],
      members: [
        { name: "x", files: ["small.ts"] },
        { name: "y", files: ["small.ts"] },
      ],
      spreadMedian: 1,
      spreadMax: 1,
      addCost: 1,
    },
  ]);
});

it("counts complete typed arrays and enum tables, but keeps partial lists and switches as member uses", () => {
  const rows = report(
    fixture({
      "model.ts": 'export type Tag = "a" | "b" | "c"; export enum Mode { On = "on", Off = "off" }',
      "array.ts":
        'import type { Tag } from "./model"; const all: readonly Tag[] = ["a", "b", "c"];',
      "partial.ts":
        'import type { Tag } from "./model"; const some = ["a"] satisfies Tag[]; export function f(t: Tag) { switch(t) { case "a": return 1; default: return 0; } }',
      "enum-table.ts":
        'import { Mode } from "./model"; const all = { [Mode.On]: 1, [Mode.Off]: 2 } satisfies Record<Mode, number>;',
      "enum-use.ts": 'import { Mode as M } from "./model"; const on = M.On; type Off = M.Off;',
      "literal-type.ts":
        'import type { Tag } from "./model"; type A = Extract<Tag, "a">; export function f(t: A) { return t === "a"; }',
      "wrong.ts": 'export const text: string = "a"; const raw = ["a", "b", "c"];',
    }),
  );
  expect(rows).toEqual(
    [
      {
        name: "Tag",
        file: "model.ts",
        line: 1,
        enumerators: ["array.ts"],
        members: [
          { name: "a", files: ["array.ts", "literal-type.ts", "partial.ts"] },
          { name: "b", files: ["array.ts"] },
          { name: "c", files: ["array.ts"] },
        ],
        spreadMedian: 1,
        spreadMax: 3,
        addCost: 1,
      },
      {
        name: "Mode",
        file: "model.ts",
        line: 1,
        enumerators: ["enum-table.ts"],
        members: [
          { name: "Off", files: ["enum-table.ts", "enum-use.ts"] },
          { name: "On", files: ["enum-table.ts", "enum-use.ts"] },
        ],
        spreadMedian: 2,
        spreadMax: 2,
        addCost: 2,
      },
    ].sort((a, b) => b.addCost - a.addCost),
  );
});

it("preserves every numeric enum member and deduplicates repeated references", () => {
  const rows = report(
    fixture({
      "model.ts": "export enum Code { Zero, One, Alias = 1 }",
      "table.ts":
        'import { Code } from "./model"; const T: Record<Code, number> = { [Code.Zero]: 0, [Code.One]: 1 };',
      "use.ts":
        'import { Code } from "./model"; const a = Code["Alias"]; const b = Code.Alias; const c = Code.Alias;',
      "switch.ts":
        'import { Code } from "./model"; export function f(t: Code) { switch(t) { case Code.Zero: return 0; case Code.One: return 1; } }',
    }),
  );
  expect(rows).toEqual([
    {
      name: "Code",
      file: "model.ts",
      line: 1,
      enumerators: ["switch.ts", "table.ts"],
      members: [
        { name: "Alias", files: ["use.ts"] },
        { name: "One", files: ["switch.ts", "table.ts"] },
        { name: "Zero", files: ["switch.ts", "table.ts"] },
      ],
      spreadMedian: 2,
      spreadMax: 2,
      addCost: 2,
    },
  ]);
});

it("scopes composition roots and file exclusions through the existing report settings", () => {
  const root = fixture({
    ...Object.fromEntries(Object.entries(TAG_FILES).map(([file, text]) => [`app/${file}`, text])),
    "boundary-rules.json": JSON.stringify({
      compositionRoots: ["app/table.ts"],
      testFiles: ["**/*.test.ts"],
    }),
    "settings.json": JSON.stringify({
      testFilePatterns: ["**/*.test.ts", "one.ts"],
      generatedFilePatterns: ["small.ts"],
    }),
  });
  fs.mkdirSync(path.join(root, ".git"));
  expect(
    report(
      path.join(root, "app"),
      "--boundary-rules",
      path.join(root, "boundary-rules.json"),
      "--duplication-config",
      path.join(root, "settings.json"),
    ),
  ).toEqual([
    {
      name: "Tag",
      file: "model.ts",
      line: 1,
      enumerators: ["two.ts"],
      members: [
        { name: "a", files: ["two.ts"] },
        { name: "b", files: ["two.ts"] },
        { name: "c", files: ["two.ts"] },
      ],
      spreadMedian: 1,
      spreadMax: 1,
      addCost: 1,
    },
  ]);
});

it("shows a ranked human table and named member files, with deterministic JSON and a useful missing-name error", () => {
  const root = fixture(TAG_FILES);
  const human = run(root);
  expect(human).toMatchObject({ status: 0, stderr: "" });
  expect(human.stdout).toMatch(/addCost\s+enumerators\s+median\s+max\s+union/);
  expect(human.stdout.indexOf("Tag (model.ts:1)")).toBeLessThan(
    human.stdout.indexOf("Small (small.ts:1)"),
  );
  const detail = run(root, "Tag");
  expect(detail).toMatchObject({ status: 0, stderr: "" });
  expect(detail.stdout).toContain("enumerators: table.ts, two.ts");
  expect(detail.stdout).toContain("a: one.ts, table.ts, two.ts");
  expect(detail.stdout).not.toContain("Small");
  expect(report(root, "Tag")).toMatchObject([{ name: "Tag", addCost: 2 }]);
  expect(run(root, "--json").stdout).toBe(run(root, "--json").stdout);
  const missing = run(root, "Absent");
  expect(missing).toMatchObject({ status: 2, stdout: "" });
  expect(missing.stderr).toContain('no closed set named "Absent"');
});

it("refuses gate flags and invalid boundary settings without writing files", () => {
  const root = fixture({ ...TAG_FILES, "bad.json": '{"compositionRoots":["{"]}' });
  const before = fs.readdirSync(root).sort();
  const gate = run(root, "--ci");
  expect(gate).toMatchObject({ status: 2, stdout: "" });
  expect(gate.stderr).toContain("--spread is a planning view");
  expect(run(root, "--boundary-rules", path.join(root, "bad.json"))).toMatchObject({
    status: 2,
    stdout: "",
  });
  expect(fs.readdirSync(root).sort()).toEqual(before);
});

it("counts literal types used to derive a subset without treating definitions as usage", () => {
  const rows = report(
    fixture({
      "model.ts":
        'export type Tag = "a" | "b" | "c"; type Unused = "x" | "y"; type Open = "a" | string; type Mixed = "a" | 1;',
      "subset.ts": 'import type { Tag } from "./model"; export type Rest = Exclude<Tag, "a">;',
    }),
  );
  expect(rows).toEqual([
    {
      name: "Rest",
      file: "subset.ts",
      line: 1,
      enumerators: [],
      members: [
        { name: "b", files: [] },
        { name: "c", files: [] },
      ],
      spreadMedian: 0,
      spreadMax: 0,
      addCost: 0,
    },
    {
      name: "Tag",
      file: "model.ts",
      line: 1,
      enumerators: [],
      members: [
        { name: "a", files: ["subset.ts"] },
        { name: "b", files: [] },
        { name: "c", files: [] },
      ],
      spreadMedian: 0,
      spreadMax: 1,
      addCost: 0,
    },
    {
      name: "Unused",
      file: "model.ts",
      line: 1,
      enumerators: [],
      members: [
        { name: "x", files: [] },
        { name: "y", files: [] },
      ],
      spreadMedian: 0,
      spreadMax: 0,
      addCost: 0,
    },
  ]);
});

it("recognizes Record aliases and narrowed comparisons while keeping other unions separate", () => {
  const rows = report(
    fixture({
      "model.ts": 'export type Tag = "a" | "b" | "c"; export type Other = "a" | "z";',
      "alias-table.ts":
        'import type { Tag } from "./model"; type Table = Record<Tag, number>; const T: Table = { a: 1, b: 2, c: 3 };',
      "narrow.ts":
        'import type { Tag } from "./model"; export function f(t: Tag) { if (t !== "c") { if (t === "a") { return t === "a"; } } }',
      "other.ts":
        'import type { Other } from "./model"; export function f(t: Other) { return t === "a"; }',
      "plain.ts": 'const a = "a" as const; const b = "b"; const c: string = "c";',
    }),
  );
  expect(rows).toMatchObject([
    {
      name: "Tag",
      enumerators: ["alias-table.ts"],
      spreadMedian: 2,
      spreadMax: 2,
      addCost: 2,
      members: [
        { name: "a", files: ["alias-table.ts", "narrow.ts"] },
        { name: "b", files: ["alias-table.ts"] },
        { name: "c", files: ["alias-table.ts", "narrow.ts"] },
      ],
    },
    {
      name: "Other",
      enumerators: [],
      spreadMedian: 0,
      spreadMax: 1,
      addCost: 0,
      members: [
        { name: "a", files: ["other.ts"] },
        { name: "z", files: [] },
      ],
    },
  ]);
});

it("joins uses across tsconfig projects without duplicate rows or imported-file counts", () => {
  expect(
    report(
      fixture({
        "model.ts": 'export type Tag = "a" | "b";',
        "table.ts":
          'import type { Tag } from "./model"; const T: Record<Tag, number> = { a: 1, b: 2 };',
        "app/tsconfig.json": "{}",
        "app/use.ts":
          'import type { Tag } from "../model"; export function f(t: Tag) { return t === "a"; }',
      }),
    ),
  ).toEqual([
    {
      name: "Tag",
      file: "model.ts",
      line: 1,
      enumerators: ["table.ts"],
      members: [
        { name: "a", files: ["app/use.ts", "table.ts"] },
        { name: "b", files: ["table.ts"] },
      ],
      spreadMedian: 1,
      spreadMax: 2,
      addCost: 1,
    },
  ]);
});

it("discovers closed generic aliases and instantiated Record aliases", () => {
  expect(
    report(
      fixture({
        "model.ts": 'export type Tag<T> = "a" | "b";',
        "table.ts":
          'import type { Tag } from "./model"; type Table<K extends string> = Record<K, number>; const T: Table<Tag<void>> = { a: 1, b: 2 };',
      }),
    ),
  ).toEqual([
    {
      name: "Tag",
      file: "model.ts",
      line: 1,
      enumerators: ["table.ts"],
      members: [
        { name: "a", files: ["table.ts"] },
        { name: "b", files: ["table.ts"] },
      ],
      spreadMedian: 1,
      spreadMax: 1,
      addCost: 1,
    },
  ]);
});

it("discovers an imported union through inferred comparison and argument types", () => {
  const root = fixture({
    "model.ts":
      'export type Tag = "a" | "b"; export declare function getTag(): Tag; export declare function accept(t: Tag): void;',
    "app/scan.ts":
      'import { getTag, accept } from "../model"; const a = getTag() === "a"; accept("b");',
    "app/recursive.ts": "type Loop = Loop[]; const loop: Loop = [];",
  });
  expect(report(path.join(root, "app"))).toEqual([
    {
      name: "Tag",
      file: "../model.ts",
      line: 1,
      enumerators: [],
      members: [
        { name: "a", files: ["scan.ts"] },
        { name: "b", files: ["scan.ts"] },
      ],
      spreadMedian: 1,
      spreadMax: 1,
      addCost: 1,
    },
  ]);
});

it("recognizes complete constructs for enums with computed values", () => {
  expect(
    report(
      fixture({
        "model.ts":
          "declare function next(): number; export enum Code { First = next(), Second = next() }",
        "table.ts":
          'import { Code } from "./model"; const T: Record<Code, number> = { [Code.First]: 1, [Code.Second]: 2 };',
        "switch.ts":
          'import { Code } from "./model"; export function f(t: Code) { switch(t) { case Code.First: return 1; case Code.Second: return 2; } }',
      }),
    ),
  ).toEqual([
    {
      name: "Code",
      file: "model.ts",
      line: 1,
      enumerators: ["switch.ts", "table.ts"],
      members: [
        { name: "First", files: ["switch.ts", "table.ts"] },
        { name: "Second", files: ["switch.ts", "table.ts"] },
      ],
      spreadMedian: 2,
      spreadMax: 2,
      addCost: 2,
    },
  ]);
});

it("distinguishes numeric and string enum values in switches and counts enumerator-only files in addCost", () => {
  expect(
    report(
      fixture({
        "model.ts": 'export enum Code { Numeric = 1, Textual = "1" }',
        "table.ts": 'import { Code } from "./model"; const T: Record<Code, number> = { 1: 1 };',
        "switch.ts":
          'import { Code } from "./model"; export function f(t: Code) { switch(t) { case Code.Numeric: return 1; default: return 2; } }',
        "use.ts": 'import { Code } from "./model"; const t = Code.Textual;',
      }),
    ),
  ).toEqual([
    {
      name: "Code",
      file: "model.ts",
      line: 1,
      enumerators: ["table.ts"],
      members: [
        { name: "Numeric", files: ["switch.ts"] },
        { name: "Textual", files: ["use.ts"] },
      ],
      spreadMedian: 1,
      spreadMax: 1,
      addCost: 2,
    },
  ]);
});

const REVIEW_FIXTURES = {
  fx1: {
    "a-alias.ts": 'import type { Severity } from "./sets";\nexport const s: Severity = "warn";\n',
    "b-derived-record.ts":
      'import type { Derived } from "./sets";\nexport const t: Record<Derived, number> = { red: 1, green: 2, blue: 3 };\n',
    "c-derived-switch.ts":
      'import type { Derived } from "./sets";\nexport function f(d: Derived) { switch (d) { case "red": return 1; case "green": return 2; default: return 0; } }\n',
    "d-derived-return.ts":
      'import type { Derived } from "./sets";\nexport function r(): Derived { return "blue"; }\n',
    "e-derived-prop.ts":
      'import type { Derived } from "./sets";\nexport const o: { c: Derived } = { c: "green" };\n',
    "f-keyof.ts":
      'import type { K } from "./sets";\nexport const t: Record<K, string> = { north: "n", south: "s", east: "e" };\n',
    "g-elem.ts": 'import type { Elem } from "./sets";\nexport const e: Elem = "beta";\n',
    "h-status.ts": 'import type { Status } from "./sets";\nexport const e: Status = "stale";\n',
    "i-tparam.ts":
      'import type { Severity } from "./sets";\nexport function g<T extends Severity>(t: T): boolean { return t === "error"; }\ng("info");\n',
    "j-nullable.ts":
      'import type { Severity } from "./sets";\nexport function n(): Severity | null { return "error"; }\nexport let u: Severity | undefined = "info";\nexport const p: { sev?: Severity | null } = { sev: "warn" };\n',
    "k-other-named.ts": 'import type { Other } from "./sets";\nexport const s: Other = "error";\n',
    "l-inline.ts": 'export const s: "warn" | "other" = "warn";\n',
    "m-unrelated.ts":
      'export const x = { kind: "none" };\nexport function f(v: { kind: string }) { return v.kind === "none"; }\n',
    "n-colors.ts":
      'import { Color, type StrColor } from "./sets";\nexport const c: Color = Color.Red;\nexport const sc: StrColor = "red";\n',
    "sets.ts":
      'export type Severity = "info" | "warn" | "error";\nexport type Other = "info" | "warn" | "error";\nexport type Mode = "none" | "warn" | "high";\n\nconst Schema = { parse: (_x: unknown) => "red" as "red" | "green" | "blue" };\ntype Infer<T> = T extends { parse: (x: any) => infer R } ? R : never;\nexport type Derived = Infer<typeof Schema>;\n\nexport const OBJ = { north: 1, south: 2, east: 3 } as const;\nexport type K = keyof typeof OBJ;\n\nexport const ARR = ["alpha", "beta", "gamma"] as const;\nexport type Elem = (typeof ARR)[number];\n\nexport interface Parent { status: "open" | "closed" | "stale"; }\nexport type Status = Parent["status"];\n\nexport enum Color { Red = "red", Blue = "blue" }\nexport type StrColor = "red" | "blue";\n',
    "tsconfig.json":
      '{"compilerOptions":{"strict":true,"target":"es2022","module":"esnext","moduleResolution":"bundler","noEmit":true,"skipLibCheck":true},"include":["*.ts"]}\n',
  },
  fx2: {
    "a-const-assert.ts":
      'import type { Severity } from "./sets";\nexport const LEVELS = ["info", "warn", "error"] as const satisfies readonly Severity[];\n',
    "b-annot-array.ts":
      'import type { Severity } from "./sets";\nexport const L2: readonly Severity[] = ["info", "warn"];\n',
    "c-includes.ts":
      'import type { Severity } from "./sets";\nconst ALL: readonly string[] = ["x"];\nexport function ok(v: string): v is Severity { return v === "info" || v === "warn"; }\n',
    "d-mapped.ts":
      'import type { Severity } from "./sets";\ntype Table = { [K in Severity]: number };\nexport const t: Table = { info: 1, warn: 2, error: 3 };\n',
    "e-overload.ts":
      'import type { Severity } from "./sets";\ndeclare function pick(x: "warn"): 1;\ndeclare function pick(x: Severity): 2;\npick("warn");\ndeclare function pick2(x: number): void;\ndeclare function pick2(x: Severity): void;\npick2("info");\n',
    "f-extract.ts":
      'import type { Severity } from "./sets";\nexport function h(x: Extract<Severity, "warn" | "error">): void {}\nh("error");\nexport function ex(x: Exclude<Severity, "info">): void {}\nex("warn");\n',
    "g-satisfies.ts":
      'import type { Severity } from "./sets";\nexport const t = { info: 1, warn: 2, error: 3 } satisfies Record<Severity, number>;\n',
    "h-generics.ts":
      'import type { Severity } from "./sets";\nexport const m = new Map<Severity, number>([["info", 1]]);\nexport const p: Partial<Record<Severity, number>> = { warn: 1 };\n',
    "i-reexport.ts":
      'import type { Severity as Sev } from "./sets";\nexport const x: Sev = "info";\n',
    "j-member.ts":
      'import type { Severity } from "./sets";\ninterface Row { level: Severity }\nexport const r: Row = { level: "warn" };\nexport function cmp(x: Row) { return x.level === "error"; }\n',
    "k-union-two.ts":
      'import type { Severity, Other } from "./sets";\nexport const u: Severity | Other = "error";\n',
    "l-enums.ts":
      'import { Level, Dir, type DirStr } from "./sets";\nexport const l: Level = 1;\nexport const d: Dir = Dir.Up;\nexport const ds: DirStr = "up";\nexport function sw(l: Level) { switch (l) { case Level.Low: return 0; case Level.Mid: return 1; case Level.High: return 2; } }\n',
    "m-sev-const.ts":
      'import { Sev, type SevValue } from "./sets";\nexport const v: SevValue = Sev.warn;\nexport const w: SevValue = "error";\n',
    "n-fn.ts":
      'import type { Severity } from "./sets";\nexport const fn: () => Severity = () => "info";\nexport class C { level: Severity = "warn"; constructor(public readonly s: Severity = "error") {} }\n',
    "o-tpl.ts": `import type { Severity } from "./sets";
export type Key = \`\${Severity}-x\`;
export const k: Key = "info-x";`,
    "sets.ts":
      'export type Severity = "info" | "warn" | "error";\nexport type Other = "info" | "warn" | "error";\nexport enum Level { Low, Mid, High }\nexport enum Dir { Up = "up", Down = "down" }\nexport type DirStr = "up" | "down";\nexport const Sev = { info: "info", warn: "warn", error: "error" } as const;\nexport type SevValue = (typeof Sev)[keyof typeof Sev];\n',
    "tsconfig.json":
      '{"compilerOptions":{"strict":true,"target":"es2022","module":"esnext","moduleResolution":"bundler","noEmit":true,"skipLibCheck":true},"include":["*.ts"]}\n',
  },
  fx3: {
    "a-k2.ts": 'import type { K2 } from "./sets";\nexport const k: K2 = "north";\n',
    "b-inline.ts": 'export const k: "north" | "south" | "east" = "south";\n',
    "c-mapped.ts":
      'import type { Tag } from "./sets";\ntype Table = { [K in Tag]: number };\nexport const t: Table = { a: 1, b: 2, c: 3 };\n',
    "d-double-satisfies.ts":
      'import type { Tag } from "./sets";\nexport const t = { a: 1, b: 2, c: 3 } satisfies { [K in Tag]: number } satisfies Record<Tag, number>;\n',
    "e-direct-mapped-annot.ts":
      'import type { Tag } from "./sets";\nexport const t: { [K in Tag]: string } = { a: "1", b: "2", c: "3" };\n',
    "f-tparam-tag.ts":
      'import type { Tag } from "./sets";\nexport function f<K extends Tag>(k: K): K { return k; }\nf("a");\nexport function g(t: Tag) { return t === "b"; }\n',
    "sets.ts":
      'export const OBJ = { north: 1, south: 2, east: 3 } as const;\nexport type K = keyof typeof OBJ;\nexport type K2 = keyof typeof OBJ;\nexport type Tag = Op["_tag"];\nexport type Op = { _tag: "a"; x: 1 } | { _tag: "b"; y: 2 } | { _tag: "c"; z: 3 };\n',
    "tsconfig.json":
      '{"compilerOptions":{"strict":true,"target":"es2022","module":"esnext","moduleResolution":"bundler","noEmit":true,"skipLibCheck":true},"include":["*.ts"]}\n',
  },
  fx4: {
    "f1.ts":
      'import type { Row, Rec, Qow, Pow, Mow, Sow, Xow } from "./types";\nexport function u1(r: Row): Row { return { ...r, a: "x", b: 1, c: true }; }\nexport function b2(cond: boolean): Rec { return { a: "x", b: 1, c: true, ...(cond ? { d: "d" } : {}) }; }\nexport function b3(n: number, p: Partial<Qow>): Qow { return { ...p, a: "x", b: n, c: true } as Qow; }\nexport function b4(other: { x: number }): Pow { return { ...other, a: "x", b: 1, c: true } as Pow; }\nexport function m5(n: number): Mow { return { ...{ key: n }, a: "H", b: 1, c: true }; }\nexport function m6(s: Sow & { extra: 1 }): Sow { return { ...s, a: "x", b: 1, c: true }; }\nexport function x7(e: import("./types").Ext): Xow { return { ...e, a: "x", b: 1, c: true } as Xow; }\n',
    "f2.ts":
      'import type { Row, Rec, Qow, Pow, Mow, Sow, Xow } from "./types";\nexport function u1(r: Row): Row { return { ...r, a: "y", b: 2, c: false }; }\nexport function b2(cond: boolean): Rec { return { a: "z", b: 2, c: false, ...(cond ? { d: "e" } : {}) }; }\nexport function b3(n: number, p: Partial<Qow>): Qow { return { ...p, a: "y", b: n, c: false } as Qow; }\nexport function b4(other: { x: number }): Pow { return { ...other, a: "y", b: 2, c: false } as Pow; }\nexport function m5(n: number): Mow { return { ...{ key: n }, a: "H", b: 1, c: true }; }\nexport function m6(s: Sow & { extra: 1 }): Sow { return { ...s, a: "y", b: 2, c: false }; }\nexport function x7(e: import("./types").Ext): Xow { return { ...e, a: "y", b: 2, c: false } as Xow; }\n',
    "tsconfig.json":
      '{"compilerOptions":{"strict":true,"target":"es2022","module":"esnext","moduleResolution":"bundler","noEmit":true,"skipLibCheck":true},"include":["*.ts"]}\n',
    "types.ts":
      "export interface Row { a: string; b: number; c: boolean; d?: string }\nexport interface Rec { a: string; b: number; c: boolean; d?: string }\nexport interface Qow { a: string; b: number; c: boolean; d?: string; e?: number }\nexport interface Pow { a: string; b: number; c: boolean }\nexport interface Mow { a: string; b: number; c: boolean }\nexport interface Sow { a: string; b: number; c: boolean }\nexport interface Ext extends Pow { z: number }\nexport interface Xow { a: string; b: number; c: boolean }\n",
  },
  fx5: {
    "a-readonly-annot.ts":
      'import type { Severity } from "./sets";\nexport const T2: Readonly<Record<Severity, number>> = { info: 1, warn: 2, error: 3 };\n',
    "b-readonly-alias.ts":
      'import type { Reg } from "./sets";\nexport const T3: Reg = { info: 1, warn: 2, error: 3 };\n',
    "c-as-const-satisfies.ts":
      'import type { Severity } from "./sets";\nexport const T4 = { info: 1, warn: 2, error: 3 } as const satisfies Record<Severity, number>;\n',
    "d-as-const-satisfies-readonly.ts":
      'import type { Severity } from "./sets";\nexport const T = { info: 1, warn: 2, error: 3 } as const satisfies Readonly<Record<Severity, number>>;\n',
    "e-mapped-readonly.ts":
      'import type { Severity } from "./sets";\nexport const T5: { readonly [K in Severity]: number } = { info: 1, warn: 2, error: 3 };\n',
    "f-intersection.ts":
      'import type { Severity } from "./sets";\nexport const T6: Record<Severity, number> & { extra: number } = { info: 1, warn: 2, error: 3, extra: 0 };\n',
    "g-partial.ts":
      'import type { Severity } from "./sets";\nexport const T7: Partial<Record<Severity, number>> = { info: 1, warn: 2, error: 3 };\n',
    "sets.ts":
      'export type Severity = "info" | "warn" | "error";\nexport type Reg = Readonly<Record<Severity, number>>;\n',
    "tsconfig.json":
      '{"compilerOptions":{"strict":true,"target":"es2022","module":"esnext","moduleResolution":"bundler","noEmit":true,"skipLibCheck":true},"include":["*.ts"]}\n',
    "h-required.ts":
      'import type { Severity } from "./sets"; export const t: Required<Record<Severity, number>> = { info: 1, warn: 2, error: 3 };',
    "i-partial-some.ts":
      'import type { Severity } from "./sets"; export const t: Partial<Record<Severity, number>> = { warn: 1 };',
    "j-required-alias.ts":
      'import type { Severity } from "./sets"; type Table = Required<Partial<Record<Severity, number>>>; export const t = { info: 1, warn: 2, error: 3 } satisfies Table;',
  },
};

it("recognizes wrapped, mapped and intersected tables from the reviewer fixtures", () => {
  const rows = report(fixture(REVIEW_FIXTURES.fx5), "Severity");
  const full = [
    "a-readonly-annot.ts",
    "b-readonly-alias.ts",
    "c-as-const-satisfies.ts",
    "d-as-const-satisfies-readonly.ts",
    "e-mapped-readonly.ts",
    "f-intersection.ts",
    "h-required.ts",
    "j-required-alias.ts",
  ];
  const uses = [...full, "g-partial.ts"].sort();
  expect(rows).toMatchObject([
    {
      name: "Severity",
      enumerators: full,
      members: [
        { name: "error", files: uses },
        { name: "info", files: uses },
        { name: "warn", files: [...uses, "i-partial-some.ts"].sort() },
      ],
    },
  ]);
});

it("recognizes mapped aliases and chained satisfies without separating identical derived types", () => {
  const rows = report(fixture(REVIEW_FIXTURES.fx3));
  const files = ["c-mapped.ts", "d-double-satisfies.ts", "e-direct-mapped-annot.ts"];
  expect(rows.find((row: { name: string }) => row.name === "Tag")).toMatchObject({
    enumerators: files,
    members: [
      { name: "a", files: [...files, "f-tparam-tag.ts"] },
      { name: "b", files: [...files, "f-tparam-tag.ts"] },
      { name: "c", files },
    ],
  });
  for (const name of ["K", "K2"]) {
    expect(rows.find((row: { name: string }) => row.name === name)).toMatchObject({
      members: [
        { name: "east", files: [] },
        { name: "north", files: ["a-k2.ts"] },
        { name: "south", files: ["b-inline.ts"] },
      ],
    });
  }
});

it("counts reviewer utility-typed parameter calls against their original set", () => {
  const files = {
    ...REVIEW_FIXTURES.fx2,
    "f-extract.ts": `${REVIEW_FIXTURES.fx2["f-extract.ts"].replace('h("error");', "").replace('ex("warn");', "")}export type Remaining = Exclude<Severity, "info">; export function alias(x: Remaining): void {}`,
    "utility-alias-calls.ts": 'import { alias } from "./f-extract"; alias("error");',
    "utility-calls.ts": 'import { h, ex } from "./f-extract"; h("error"); ex("warn");',
    "utility-values.ts":
      'import type { Severity } from "./sets"; const a: Exclude<Severity, "info"> = "error"; const b: Extract<Severity, "warn"> = "warn";',
  };
  const row = report(fixture(files), "Severity")[0];
  expect(
    row.members.map((member: { name: string; files: string[] }) => ({
      name: member.name,
      files: member.files.filter((file) => file.startsWith("utility-") || file === "f-extract.ts"),
    })),
  ).toEqual([
    {
      name: "error",
      files: ["f-extract.ts", "utility-alias-calls.ts", "utility-calls.ts", "utility-values.ts"],
    },
    { name: "info", files: ["f-extract.ts", "utility-values.ts"] },
    { name: "warn", files: ["f-extract.ts", "utility-calls.ts", "utility-values.ts"] },
  ]);
});

it("keeps the reviewer derived-set, constraint and unrelated-union controls", () => {
  const rows = report(fixture(REVIEW_FIXTURES.fx1));
  expect(rows.find((row: { name: string }) => row.name === "Severity")).toMatchObject({
    members: [
      { name: "error", files: ["i-tparam.ts", "j-nullable.ts"] },
      { name: "info", files: ["i-tparam.ts", "j-nullable.ts"] },
      { name: "warn", files: ["a-alias.ts", "j-nullable.ts"] },
    ],
  });
  expect(rows.find((row: { name: string }) => row.name === "Derived")).toMatchObject({
    enumerators: ["b-derived-record.ts"],
    members: [
      { name: "blue", files: ["b-derived-record.ts", "d-derived-return.ts"] },
      { name: "green", files: ["b-derived-record.ts", "c-derived-switch.ts", "e-derived-prop.ts"] },
      { name: "red", files: ["b-derived-record.ts", "c-derived-switch.ts", "sets.ts"] },
    ],
  });
});

it("combines spread with the reviewer builder-update controls", () => {
  const result = run(fixture(REVIEW_FIXTURES.fx4), "--builders", "--json");
  expect(result).toMatchObject({ status: 0, stderr: "" });
  const data = JSON.parse(result.stdout);
  expect(data.spread).toEqual([]);
  expect(data.builders.map((row: { name: string }) => row.name)).toEqual([
    "Mow",
    "Pow",
    "Rec",
    "Xow",
  ]);
});
