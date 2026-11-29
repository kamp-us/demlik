import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadCheapProject } from "../extract/project.js";
import { nodeField } from "../syntax/file.js";
import {
  BRANCH_FILES,
  BUILDER_FILES,
  CLONE_FILES,
  CLUMP_FILES,
  COMPOSITION_ROOT_FILES,
  POSITIONAL_CALLS,
  TWIN_FILES,
} from "./acceptance.fixture.js";
import { siteOf } from "./scan.js";
import { argumentValues } from "./values.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const PACKAGE_DIR = path.resolve(here, "..", "..");
const CLI = path.join(PACKAGE_DIR, "src", "index.ts");
const roots: string[] = [];

function fixture(files: Readonly<Record<string, string>>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "code-graph-duplication-"));
  roots.push(root);
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  return root;
}

function run(root: string, ...flags: string[]) {
  return spawnSync(process.execPath, ["--import", "tsx", CLI, root, ...flags], {
    cwd: PACKAGE_DIR,
    encoding: "utf8",
    timeout: 20_000,
    maxBuffer: 4 * 1024 * 1024,
  });
}

function report(root: string, ...flags: string[]) {
  const result = run(root, ...flags, "--json");
  expect(result.stderr).toBe("");
  expect(result.status).toBe(0);
  return JSON.parse(result.stdout);
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

it.each([
  "Row",
  "Partial<Row>",
  "OptionalRow",
  "SomeOptional",
  "Row & { a: 1 }",
])("excludes updates spreading %s values", (spreadType) => {
  const root = fixture({
    "tsconfig.json": "{}",
    "model.ts":
      'export type Row = { a: number; b: string; c: number }; export type OptionalRow = Partial<Row>; export type SomeOptional = Omit<Row, "b"> & Partial<Pick<Row, "b">>;',
    "a.ts": `import type { Row } from "./model"; export function update(r: ${spreadType}, a: number): Row { return { ...r, a, b: "b", c: 1 }; }`,
    "b.ts": `import type { Row } from "./model"; export function update(r: ${spreadType}, a: number): Row { return { ...r, a, b: "b", c: 1 }; }`,
  });
  expect(report(root, "--builders").builders).toEqual([]);
  for (const file of ["a.ts", "b.ts"]) {
    fs.writeFileSync(
      path.join(root, file),
      'import type { Row } from "./model"; export function build(a: number, b: string, c: number): Row { return { a, b, c }; }',
    );
  }
  expect(report(root, "--builders").builders).toMatchObject([
    { name: "Row", files: ["a.ts", "b.ts"] },
  ]);
});

it.each([
  "...(cond ? { d: 1 } : {})",
  "...(d === undefined ? {} : { d })",
  "...extra",
  "...partial",
  "...unrelated",
  "...mapped",
])("counts fresh builds with optional or unrelated fields: %s", (spread) => {
  const build = `import type { Trace } from "./model"; export function build(cond: boolean, d?: number): Trace { const extra: { e: number } = { e: 1 }; const partial: Pick<Trace, "a"> = { a: 1 }; const unrelated: { a: number; b: number; c: number; d?: number } = { a: 1, b: 2, c: 3 }; const mapped: { [K in keyof Trace]: K extends "d" ? Trace[K] : string } = { a: "a", b: "b", c: "c" }; return { ${spread}, a: 1, b: 2, c: 3 }; }`;
  expect(
    report(
      fixture({
        "tsconfig.json": '{"compilerOptions":{"strict":true}}',
        "model.ts": "export interface Trace { a: number; b: number; c: number; d?: number }",
        "a.ts": build,
        "b.ts": build,
      }),
      "--builders",
    ).builders,
  ).toMatchObject([{ name: "Trace", files: ["a.ts", "b.ts"] }]);
});

it.each([
  "fixture.ts",
  "test-d.ts",
])("excludes .%s support files from type reports by default", (suffix) => {
  const root = fixture({
    ...BUILDER_FILES,
    "a.ts": BUILDER_FILES["a.ts"],
    "b.ts": "",
    "c.ts": "",
    [`support.${suffix}`]: BUILDER_FILES["a.ts"],
  });
  expect(report(root, "--builders").builders).toEqual([]);
});

describe("type branch reports", () => {
  it("excludes composition-root switches only when boundary rules are supplied", () => {
    const root = fixture({
      ...BRANCH_FILES,
      "a.ts": BRANCH_FILES["b.ts"],
      "boundary-rules.json": JSON.stringify({
        compositionRoots: ["b.ts"],
        testFiles: ["**/*.test.ts"],
      }),
    });
    expect(report(root, "--branches").branches).toMatchObject([
      { name: "Shape", files: ["a.ts", "b.ts"], sites: [{ via: "switch" }, { via: "switch" }] },
    ]);
    expect(
      report(root, "--branches", "--boundary-rules", path.join(root, "boundary-rules.json"))
        .branches,
    ).toEqual([]);
    fs.writeFileSync(path.join(root, "c.ts"), BRANCH_FILES["b.ts"]);
    expect(
      report(root, "--branches", "--boundary-rules", path.join(root, "boundary-rules.json"))
        .branches,
    ).toMatchObject([{ name: "Shape", files: ["a.ts", "c.ts"], outside: ["a.ts", "c.ts"] }]);
  });

  it.each([
    ["string", false],
    ['string | "a"', false],
    ['"a" | (string & {})', false],
    ['"a" | 1', false],
    ['"a" | "b"', true],
    ["Kind", true],
  ])("counts comparisons and switches only for closed string union %s", (type, counted) => {
    const root = fixture({
      "tsconfig.json": '{"compilerOptions":{"strict":true}}',
      "model.ts": `type Kind = "a" | "b"; export interface Value { name: ${type} }`,
      "a.ts":
        'import type { Value } from "./model"; export const a = (v: Value) => v.name === "a";',
      "b.ts":
        'import type { Value } from "./model"; export const b = (v: Value) => v.name !== "a";',
      "c.ts":
        'import type { Value } from "./model"; export function c(v: Value) { switch (v.name) { case "a": return 1; default: return 2; } }',
    });
    expect(report(root, "--branches").branches).toEqual(
      counted ? [expect.objectContaining({ name: "Value", files: ["a.ts", "b.ts", "c.ts"] })] : [],
    );
  });

  it("reports comparisons and switches across files in JSON and human output", () => {
    const root = fixture(BRANCH_FILES);
    expect(report(root, "--branches").branches).toEqual([
      {
        name: "Shape",
        file: "model.ts",
        line: 1,
        files: ["a.ts", "b.ts"],
        outside: ["a.ts", "b.ts"],
        sites: [
          { file: "a.ts", line: 2, via: "compare" },
          { file: "b.ts", line: 2, via: "switch" },
        ],
      },
    ]);
    const human = run(root, "--branches");
    expect(human.status).toBe(0);
    expect(human.stderr).toBe("");
    expect(human.stdout).toContain("type branches: 1");
    expect(human.stdout).toContain("Shape (model.ts:1): 2 files, 2 sites, 2 outside");
    expect(human.stdout).toContain("a.ts:2 compare");
    expect(human.stdout).toContain("b.ts:2 switch");
  });

  it("counts all equality operators, either literal side and no-substitution templates", () => {
    const root = fixture({
      ...BRANCH_FILES,
      "a.ts": [
        'import type { Shape } from "./model";',
        'export const a = (s: Shape) => s.kind !== "a";',
        'export const b = (s: Shape) => "a" === s.kind;',
        'export const c = (s: Shape) => s.kind == "a";',
        'export const d = (s: Shape) => "a" != s.kind;',
        'export const e = (s: Shape) => "a" !== s.kind;',
        "export const f = (s: Shape) => s.kind === `a`;",
      ].join("\n"),
    });
    expect(report(root, "--branches").branches[0].sites).toEqual([
      { file: "a.ts", line: 2, via: "compare" },
      { file: "a.ts", line: 3, via: "compare" },
      { file: "a.ts", line: 4, via: "compare" },
      { file: "a.ts", line: 5, via: "compare" },
      { file: "a.ts", line: 6, via: "compare" },
      { file: "a.ts", line: 7, via: "compare" },
      { file: "b.ts", line: 2, via: "switch" },
    ]);
  });

  it.each([
    ['shape?.kind === "a"', false],
    ['shape && shape.kind === "a"', true],
  ])("resolves a nullable owner only when the property remains closed: %s", (expression, counted) => {
    const root = fixture({
      ...BRANCH_FILES,
      "a.ts": [
        'import type { Shape } from "./model";',
        `export const isA = (shape: Shape | undefined) => ${expression};`,
      ].join("\n"),
    });
    expect(report(root, "--branches").branches).toEqual(
      counted ? [expect.objectContaining({ name: "Shape", files: ["a.ts", "b.ts"] })] : [],
    );
  });

  it.each([
    [
      "the declaring file",
      {
        "a.ts": "",
        "b.ts": "",
        "model.ts": `${BRANCH_FILES["model.ts"]}\nexport const isA = (s: Shape) => s.kind === "a";\nexport const isB = (s: Shape) => s.kind !== "b";`,
      },
    ],
    ["one consumer file", { "b.ts": "" }],
    ["a test file", { "b.ts": "", "b.test.ts": BRANCH_FILES["b.ts"] }],
    ["a generated file", { "b.ts": "", "b.graphql.ts": BRANCH_FILES["b.ts"] }],
    [
      "anonymous object types",
      {
        "model.ts": "",
        "a.ts": 'export const isA = (s: { kind: "a" | "b" }) => s.kind === "a";',
        "b.ts": 'export const isB = (s: { kind: "a" | "b" }) => s.kind !== "b";',
      },
    ],
    [
      "a dependency type",
      {
        "model.ts": 'export type { Shape } from "./node_modules/lib/index";',
        "node_modules/lib/index.ts": BRANCH_FILES["model.ts"],
      },
    ],
    [
      "a declaration-only type",
      {
        "model.ts": 'export type { Shape } from "./contract";',
        "contract.d.ts": BRANCH_FILES["model.ts"],
      },
    ],
    [
      "an ambiguous union",
      {
        "model.ts":
          'export interface Shape { kind: "a" | "b" }\nexport interface Other { kind: "c" }',
        "a.ts":
          'import type { Shape, Other } from "./model"; export const isA = (s: Shape | Other) => s.kind === "a";',
        "b.ts":
          'import type { Shape, Other } from "./model"; export const isB = (s: Shape | Other) => s.kind !== "b";',
      },
    ],
  ])("leaves branches in %s silent", (_label, files) => {
    expect(report(fixture({ ...BRANCH_FILES, ...files }), "--branches").branches).toEqual([]);
  });

  it("excludes dependency owners after resolving source symlinks", () => {
    const root = fixture({
      ...BRANCH_FILES,
      "model.ts": 'export type { Shape } from "./linked";',
      "node_modules/lib/index.ts": BRANCH_FILES["model.ts"],
    });
    fs.symlinkSync(path.join(root, "node_modules/lib/index.ts"), path.join(root, "linked.ts"));
    expect(report(root, "--branches").branches).toEqual([]);
  });

  it("reports an owner outside the scanned folder", () => {
    const root = fixture({
      "contract/model.ts": BRANCH_FILES["model.ts"],
      "app/tsconfig.json": "{}",
      "app/a.ts": BRANCH_FILES["a.ts"].replace('"./model"', '"../contract/model"'),
      "app/b.ts": BRANCH_FILES["b.ts"].replace('"./model"', '"../contract/model"'),
    });
    expect(report(path.join(root, "app"), "--branches").branches).toMatchObject([
      {
        name: "Shape",
        file: "../contract/model.ts",
        files: ["a.ts", "b.ts"],
        outside: ["a.ts", "b.ts"],
      },
    ]);
  });

  it("uses type-view exclusions and permits configured files without restricting property names", () => {
    const root = fixture({
      ...BRANCH_FILES,
      "b.ts": "",
      "b.test.ts": BRANCH_FILES["b.ts"],
      "b.graphql.ts": BRANCH_FILES["b.ts"],
      "settings.json": JSON.stringify({
        testFilePatterns: [],
        generatedFilePatterns: [],
        discriminantKeys: [],
        minProperties: 99,
      }),
    });
    expect(
      report(root, "--branches", "--duplication-config", path.join(root, "settings.json"))
        .branches[0].files,
    ).toEqual(["a.ts", "b.graphql.ts", "b.test.ts"]);
  });

  it("sorts by files then sites and counts each workspace's sites once", () => {
    const config = JSON.stringify({
      compilerOptions: { strict: true, paths: { "@model": ["../shared/model.ts"] } },
    });
    const root = fixture({
      "shared/tsconfig.json": "{}",
      "shared/model.ts": [
        'export interface Wide { tag: "a" | "b" }',
        'export interface Busy { tag: "a" | "b" }',
        'export interface Small { tag: "a" | "b" }',
        'export const local = (s: Wide) => s.tag === "a";',
      ].join("\n"),
      "first/tsconfig.json": config,
      "second/tsconfig.json": config,
      ...Object.fromEntries(
        ["first", "second"].map((workspace) => [
          `${workspace}/use.ts`,
          [
            'import type { Wide, Busy, Small } from "@model";',
            'export const wide = (s: Wide) => s.tag === "a";',
            'export const busy = (s: Busy) => [s.tag === "a", s.tag !== "b"];',
            'export const small = (s: Small) => s.tag === "a";',
          ].join("\n"),
        ]),
      ),
    });
    const result = report(root, "--branches");
    expect(
      result.branches.map(
        ({
          name,
          files,
          outside,
          sites,
        }: {
          name: string;
          files: string[];
          outside: string[];
          sites: unknown[];
        }) => ({ name, files: files.length, outside: outside.length, sites: sites.length }),
      ),
    ).toEqual([
      { name: "Wide", files: 3, outside: 2, sites: 3 },
      { name: "Busy", files: 2, outside: 2, sites: 4 },
      { name: "Small", files: 2, outside: 2, sites: 2 },
    ]);
    expect(run(root, "--branches", "--json").stdout).toBe(run(root, "--branches", "--json").stdout);
  });
});

describe("type builder reports", () => {
  const model = "export interface T { a: number; b: number; c: number }";
  const use = 'import type { T } from "./model"; export const use = (t: T) => t;';

  it.each([
    "Partial<{ a: number; b: number; c: number }>",
    "{ a?: number; b?: number; c?: number }",
  ])("excludes patch owners while reporting full records: %s", (patch) => {
    const root = fixture({
      "tsconfig.json": '{"compilerOptions":{"strict":true}}',
      "settings.json": '{"minProperties":1}',
      "model.ts": [
        `export type Patch = ${patch};`,
        "export type Full = { a: number; b: number; c: number };",
        "export type Mixed = { a: number | undefined; b?: number; c?: number };",
      ].join("\n"),
      "a.ts": [
        'import type { Patch, Full, Mixed } from "./model";',
        "export const patch = (n: number): Patch => ({ a: n });",
        "export const full = (n: number): Full => ({ a: n, b: n, c: n });",
        "export const mixed = (n: number): Mixed => ({ a: n });",
      ].join("\n"),
      "b.ts": [
        'import type { Patch, Full, Mixed } from "./model";',
        "export const patch = (n: number): Patch => ({ b: n, c: n });",
        "export const full = (n: number): Full => ({ a: n + 1, b: n, c: n });",
        "export const mixed = (n: number): Mixed => ({ a: n, b: n });",
      ].join("\n"),
    });
    expect(
      report(root, "--builders", "--duplication-config", path.join(root, "settings.json")).builders,
    ).toEqual([
      expect.objectContaining({ name: "Full", files: ["a.ts", "b.ts"] }),
      expect.objectContaining({ name: "Mixed", files: ["a.ts", "b.ts"] }),
    ]);
  });

  it("leaves standalone builders of component array and property inputs silent", () => {
    const build = [
      'import type { Tile, Empty, Message } from "./ui";',
      "const fmt = (n: number) => String(n);",
      `export const tiles = (n: number): Tile[] => [{ label: "A", value: \`\${n}\`, caption: fmt(n) }];`,
      `export const empty = (n: number): Empty => ({ icon: "add", title: \`\${n}\`, description: fmt(n) });`,
      `export const message = (n: number): Message => ({ icon: "add", title: \`\${n}\`, description: fmt(n) });`,
    ].join("\n");
    const root = fixture({
      "tsconfig.json": '{"compilerOptions":{"strict":true,"jsx":"preserve"}}',
      "ui.tsx": [
        "export interface Tile { label: string; value: string; caption: string }",
        "export interface Empty { icon: string; title: string; description: string }",
        "export interface Message { icon: string; title: string; description: string }",
        "export function Quad({ tiles }: { tiles: readonly Tile[] }) { return <div /> }",
        "export function Register(props: { empty: Empty }) { return props.empty.title ? <p /> : <span /> }",
        "export function describe(props: { empty: Message }) { return props.empty.title; }",
      ].join("\n"),
      "a.tsx": build,
      "b.tsx": build,
    });
    expect(report(root, "--builders").builders).toEqual([
      expect.objectContaining({ name: "Message", files: ["a.tsx", "b.tsx"] }),
    ]);
  });

  it.each([
    ["direct input", "export function View(props: Input) { return <p>Text</p>; }", false],
    ["arrow input", "export const View = (props: Input) => (<p />);", false],
    [
      "function expression input",
      "export const View = function (props: Input) { return (<>Text</>); };",
      false,
    ],
    [
      "conditional arrow",
      "export const View = (props: Input) => props.title ? (<p />) : null;",
      false,
    ],
    [
      "branch return",
      "export function View(props: Input) { if (props.title) return (<p />); return null; }",
      false,
    ],
    [
      "tuple property",
      "export const View = (props: { rows: readonly [number, Input] }) => <p />;",
      false,
    ],
    ["mutable array property", "export const View = (props: { rows: Input[] }) => <p />;", false],
    ["optional property", "export const View = (props: { row?: Input }) => <p />;", false],
    [
      "inherited property",
      "interface Base { row: Input } interface Props extends Base {} export const View = (props: Props) => <p />;",
      false,
    ],
    [
      "mapped property",
      'type Props = Readonly<Pick<{ row: Input; other: number }, "row">>; export const View = (props: Props) => <p />;',
      false,
    ],
    [
      "array alias property",
      "type Rows = ReadonlyArray<Input>; export const View = (props: { rows: Rows }) => <p />;",
      false,
    ],
    [
      "union input properties",
      "export const View = (props: { row: Input } | { title: string }) => <p />;",
      false,
    ],
    [
      "union array and tuple property",
      "export const View = (props: { rows: Input[] | readonly [Input, number] }) => <p />;",
      false,
    ],
    ["string return", "export function View(props: Input) { return props.title; }", true],
    [
      "nested component",
      "export function View(props: Input) { const Inner = () => <p />; return props.title; }",
      true,
    ],
    [
      "nested method",
      "export function View(props: Input) { const inner = { render() { return <p />; } }; return props.title; }",
      true,
    ],
    [
      "JSX in call",
      "declare function text(value: unknown): string; export function View(props: Input) { return text(<p />); }",
      true,
    ],
    [
      "second parameter",
      "export function View(first: number, props: Input) { return <p />; }",
      true,
    ],
    [
      "unannotated parameter",
      'export const View = (props = { icon: "x", title: "T", description: "D" }) => <p />;',
      true,
    ],
    ["method input", "export const views = { render(props: Input) { return <p />; } };", true],
    ["deep property", "export const View = (props: { nested: { row: Input } }) => <p />;", true],
  ])("recognizes component inputs by declared ownership: %s", (_label, component, counted) => {
    const build = `import type { Input } from "./model"; export const build = (n: number): Input => ({ icon: "add", title: \`\${n}\`, description: String(n) });`;
    const root = fixture({
      "tsconfig.json": '{"compilerOptions":{"strict":true,"jsx":"preserve"}}',
      "model.tsx": "export interface Input { icon: string; title: string; description: string }",
      "ui.tsx": `import type { Input } from "./model"; ${component}`,
      "a.tsx": build,
      "b.tsx": build,
    });
    expect(report(root, "--builders").builders).toEqual(
      counted ? [expect.objectContaining({ name: "Input", files: ["a.tsx", "b.tsx"] })] : [],
    );
  });

  it("preserves declared projection ownership when recognizing component inputs", () => {
    const build = [
      'import type { Full, Draft } from "./model";',
      `export const full = (n: number): Full => ({ icon: "add", title: \`\${n}\`, description: String(n) });`,
      `export const draft = (n: number): Draft => ({ icon: "add", title: \`\${n}\`, description: String(n) });`,
    ].join("\n");
    const root = fixture({
      "tsconfig.json": '{"compilerOptions":{"strict":true,"jsx":"preserve"}}',
      "model.tsx":
        "export interface Full { icon: string; title: string; description: string } export type Draft = NonNullable<Full>;",
      "ui.tsx":
        'import type { Draft } from "./model"; export const View = (props: Draft) => <p />;',
      "a.tsx": build,
      "b.tsx": build,
    });
    expect(report(root, "--builders").builders).toEqual([
      expect.objectContaining({ name: "Full", files: ["a.tsx", "b.tsx"] }),
    ]);
  });

  it.each([
    [".", false],
    ["build", true],
  ])("shares component inputs across tsconfigs only within the analyzed source: %s", (scope, counted) => {
    const build = `import type { Input } from "../model"; export const build = (n: number): Input => ({ icon: "add", title: \`\${n}\`, description: String(n) });`;
    const root = fixture({
      "tsconfig.json": '{"compilerOptions":{"strict":true,"jsx":"preserve"}}',
      "model.tsx": "export interface Input { icon: string; title: string; description: string }",
      "ui/tsconfig.json": '{"extends":"../tsconfig.json"}',
      "ui/view.tsx":
        'import type { Input } from "../model"; export const View = (props: Input) => <p />;',
      "build/tsconfig.json": '{"extends":"../tsconfig.json"}',
      "build/a.tsx": build,
      "build/b.tsx": build,
    });
    expect(report(path.join(root, scope), "--builders").builders).toEqual(
      counted ? [expect.objectContaining({ name: "Input", files: ["a.tsx", "b.tsx"] })] : [],
    );
  });

  it.each([
    'Pick<Full, "a" | "b" | "c">',
    'Omit<Full, "d">',
    "Partial<Full>",
    "Readonly<Full>",
    "Required<Full>",
    "NonNullable<Full>",
  ])("credits the named projection Draft = %s to its own declaration", (projection) => {
    const root = fixture({
      "tsconfig.json": '{"compilerOptions":{"strict":true}}',
      "model.ts": [
        "export interface Full { a: number; b: number; c: number }",
        `export type Draft = ${projection};`,
      ].join("\n"),
      "a.ts":
        'import type { Draft } from "./model"; export const a = (n: number): Draft => ({ a: n, b: n, c: n });',
      "b.ts":
        'import type { Full } from "./model"; export const b = (n: number): Full => ({ a: n, b: n, c: n });',
    });
    expect(report(root, "--builders").builders).toEqual([]);
    fs.writeFileSync(
      path.join(root, "c.ts"),
      'import type { Draft } from "./model"; export const c = (n: number): Draft => ({ a: n, b: n, c: n });',
    );
    expect(report(root, "--builders").builders).toEqual(
      projection === "Partial<Full>"
        ? []
        : [
            expect.objectContaining({
              name: "Draft",
              file: "model.ts",
              line: 2,
              files: ["a.ts", "c.ts"],
            }),
          ],
    );
  });

  it.each([
    "export function build(n: number): Draft { return { a: n, b: n, c: n }; }",
    "export const build = (n: number) => { const value: Draft = { a: n, b: n, c: n }; return value; };",
    "export const build = (n: number) => ({ a: n, b: n, c: n } satisfies Draft);",
    "declare function use(value: Draft): Draft; export const build = (n: number) => use({ a: n, b: n, c: n });",
    "export const build = (n: number) => { const box: { value: Draft } = { value: { a: n, b: n, c: n } }; return box; };",
    "export const build = (n: number) => { const values: Draft[] = [{ a: n, b: n, c: n }]; return values; };",
    "export const build: (n: number) => Draft = (n) => ({ a: n, b: n, c: n });",
  ])("preserves a projection erased by the checker in contextual syntax: %s", (build) => {
    const root = fixture({
      "tsconfig.json": "{}",
      "model.ts":
        "export interface Full { a: number; b: number; c: number } export type Draft = NonNullable<Full>;",
      "a.ts": `import type { Draft } from "./model"; ${build}`,
      "b.ts":
        'import type { Full } from "./model"; export const build = (n: number): Full => ({ a: n, b: n, c: n });',
      "c.ts":
        'import type { Draft } from "./model"; export const build = (n: number): Draft => ({ a: n, b: n, c: n });',
    });
    expect(report(root, "--builders").builders).toEqual([
      expect.objectContaining({ name: "Draft", files: ["a.ts", "c.ts"] }),
    ]);
  });

  it.each([
    ['Pick<Full, "a" | "b" | "c" | "d">', "; e: number"],
    ['Omit<Full, "e">', "; e: number"],
    ["Partial<Full>", ""],
    ["Readonly<Full>", ""],
    ["Required<Full>", ""],
    ["NonNullable<Full>", ""],
  ])("keeps the port rule for a named projection Store = %s", (projection, extra) => {
    const build = [
      'import type { Store } from "./model";',
      "const f = () => {};",
      "export const build = (n: number): Store => ({ a: f, b: f, c: n, d: n });",
      "export const contextual = (n: number) => { const value: Store = { a: f, b: f, c: n, d: n }; return value; };",
    ].join("\n");
    const root = fixture({
      "tsconfig.json": '{"compilerOptions":{"strict":true}}',
      "model.ts": [
        `export interface Full { a: () => void; b?: () => void; c: number; d: number${extra} }`,
        `export type Store = ${projection};`,
      ].join("\n"),
      "a.ts": build,
      "b.ts": build,
    });
    expect(report(root, "--builders").builders).toEqual([]);
  });

  it("excludes port owners by declared call signatures while reporting computed rows", () => {
    const root = fixture({
      "tsconfig.json": '{"compilerOptions":{"strict":true}}',
      "model.ts": [
        "export type Store = { a: () => void; b: () => void; c: () => void };",
        "export type HalfStore = { a: () => void; b: () => void; c: number; d: number };",
        "export type Row = { a: number; b: number; c: number };",
        "export type OpaqueRow = { a: unknown; b: unknown; c: number };",
        "export type OptionalStore = { a: () => void; b?: () => void; c: number; d: number };",
      ].join("\n"),
      "a.ts": [
        'import type { Store, HalfStore, Row, OpaqueRow, OptionalStore } from "./model";',
        "const f = () => {};",
        "export const optional = (n: number): OptionalStore => ({ a: f, b: f, c: n, d: n });",
        "export const store = (): Store => ({ a: f, b: f, c: f });",
        "export const half = (n: number): HalfStore => ({ a: f, b: f, c: n, d: n });",
        "export const row = (n: number): Row => ({ a: n, b: n + 1, c: n * 2 });",
        "export const opaque = (n: number): OpaqueRow => ({ a: () => {}, b: () => {}, c: n });",
      ].join("\n"),
      "b.ts": [
        'import type { Store, HalfStore, Row, OpaqueRow, OptionalStore } from "./model";',
        "export const optional = (n: number): OptionalStore => ({ a: () => {}, c: n, d: n * 2 });",
        'const refuse = () => { throw new Error("unavailable"); };',
        "const handler = () => refuse;",
        "export const store = (): Store => ({ a: () => {}, b: () => {}, c: () => {} });",
        "export const half = (n: number): HalfStore => ({ a: refuse, b: refuse, c: n, d: n });",
        "export const fromCalls = (): Store => ({ a: handler(), b: handler(), c: handler() });",
        "export const row = (n: number): Row => ({ a: n * 2, b: n - 1, c: n });",
        "export const opaque = (n: number): OpaqueRow => ({ a: () => {}, b: () => {}, c: n });",
      ].join("\n"),
    });
    expect(report(root, "--builders").builders).toEqual([
      expect.objectContaining({ name: "OpaqueRow", files: ["a.ts", "b.ts"] }),
      expect.objectContaining({ name: "Row", files: ["a.ts", "b.ts"] }),
    ]);
  });

  it.each([
    ['{ key: "k", header: "H", cell: (r: { x: string }) => r.x }', false],
    [`{ key: "k", header: \`H\${n}\`, cell: \`C\` }`, false],
    ['{ key: "k", header: "H", cell: <span>Cell</span> }', false],
    ['{ key: "k", header: "H", cell: <span /> }', false],
    ['{ key: "k", header: "H", cell: (<span />) }', false],
    ['{ key: "k", header: "H", cell: <span /> as unknown }', false],
    ['{ key: "k", header: "H", cell: <span /> satisfies unknown }', false],
    [
      '{ key: ("k" as const), header: "H", cell: ((<span />) as unknown) satisfies unknown }',
      false,
    ],
    ['{ key: "k", header: "H", cell: <>Cell</> }', false],
    ['{ key: "k", header: "H", cell: function () { return n; } }', false],
    ['{ key: "k", header: "H", cell() { return n; } }', false],
    ["{ key: n, header: n, cell: n }", true],
    ['{ key: "k", header: "H", cell: (n as number satisfies number) }', true],
    ['{ key: "k", header: "H", cell: 1 }', true],
    ['{ key: "k", header: "H", cell: true }', true],
    ['{ key: "k", header: "H", cell: String(n) }', true],
    ['{ key: "k", header: "H", cell: Math.PI }', true],
    ['{ ...{ key: n }, header: "H", cell: "C" }', true],
  ])("distinguishes declared content from computed record values: %s", (literal, counted) => {
    const build = `import type { Column } from "./model"; export const build = (n: number): Column => (${literal});`;
    const root = fixture({
      "tsconfig.json": '{"compilerOptions":{"jsx":"preserve"}}',
      "model.ts": "export interface Column { key: unknown; header: unknown; cell: unknown }",
      "a.tsx": build,
      "b.tsx": build,
    });
    expect(report(root, "--builders").builders).toEqual(
      counted ? [expect.objectContaining({ name: "Column", files: ["a.tsx", "b.tsx"] })] : [],
    );
  });

  it("leaves a port built by an adapter and wired in a declared composition root silent", () => {
    const root = fixture(COMPOSITION_ROOT_FILES);
    expect(
      report(root, "--builders", "--boundary-rules", path.join(root, "boundary-rules.json"))
        .builders,
    ).toEqual([]);
  });

  it("reports the same port wiring without boundary rules", () => {
    const root = fixture(COMPOSITION_ROOT_FILES);
    expect(report(root, "--builders").builders).toEqual([
      {
        name: "StoragePort",
        file: "feature/ports.ts",
        line: 1,
        files: ["configurator.ts", "feature/adapters/driven/postgres.ts"],
        sites: [
          { file: "configurator.ts", line: 3 },
          { file: "feature/adapters/driven/postgres.ts", line: 2 },
        ],
      },
    ]);
  });

  it("reports two non-root builds while excluding the composition root's site", () => {
    const root = fixture({
      ...COMPOSITION_ROOT_FILES,
      "feature/adapters/driven/secondary.ts":
        COMPOSITION_ROOT_FILES["feature/adapters/driven/postgres.ts"],
    });
    expect(
      report(root, "--builders", "--boundary-rules", path.join(root, "boundary-rules.json"))
        .builders,
    ).toEqual([
      {
        name: "StoragePort",
        file: "feature/ports.ts",
        line: 1,
        files: ["feature/adapters/driven/postgres.ts", "feature/adapters/driven/secondary.ts"],
        sites: [
          { file: "feature/adapters/driven/postgres.ts", line: 2 },
          { file: "feature/adapters/driven/secondary.ts", line: 2 },
        ],
      },
    ]);
  });

  it("credits an intersection build only to members that hold most of its properties", () => {
    const ports = [
      "export interface P { p1: number; p2: number }",
      "export interface Q { q1: number; q2: number }",
      "export interface R { r1: number; r2: number }",
    ].join("\n");
    const root = fixture({
      "tsconfig.json": "{}",
      "ports.ts": ports,
      "a.ts":
        'import type { P, Q, R } from "./ports"; export const f = (n: number): P & Q & R => ({ p1: n, p2: n, q1: n, q2: n, r1: n, r2: n });',
      "b.ts":
        'import type { P, Q, R } from "./ports"; export const g = (n: number): P & Q & R => ({ p1: n, p2: n, q1: n, q2: n, r1: n, r2: n });',
    });
    expect(report(root, "--builders").builders).toEqual([]);
  });

  it("keeps a projection of one type with an extra field as that type's build", () => {
    const root = fixture({
      "tsconfig.json": "{}",
      "model.ts": "export interface U { a: number; b: number; c: number; d: number }",
      "a.ts":
        'import type { U } from "./model"; export const f = (n: number): U => ({ a: n, b: n, c: n, d: n });',
      "b.ts":
        'import type { U } from "./model"; export const g = (n: number): Pick<U, "a" | "b" | "c"> & { e?: number } => ({ a: n, b: n, c: n, e: n });',
    });
    expect(report(root, "--builders").builders).toMatchObject([
      { name: "U", files: ["a.ts", "b.ts"] },
    ]);
  });

  it("leaves a type silent when every build is a call argument", () => {
    const root = fixture({
      "tsconfig.json": "{}",
      "model.ts": model,
      "use.ts": use,
      "a.ts":
        'import { use } from "./use"; export const f = (x: number) => use({ a: x, b: x, c: x });',
      "b.ts":
        'import { use } from "./use"; export const g = (y: number) => use({ a: y, b: y, c: y });',
    });
    expect(report(root, "--builders").builders).toEqual([]);
  });

  it("treats a literal inside a conditional argument as an argument", () => {
    const root = fixture({
      "tsconfig.json": "{}",
      "model.ts": model,
      "use.ts": 'import type { T } from "./model"; export const use = (t: T | undefined) => t;',
      "a.ts":
        'import { use } from "./use"; export const f = (x: number, on: boolean) => use(on ? undefined : { a: x, b: x, c: x });',
      "b.ts":
        'import { use } from "./use"; export const g = (y: number, on: boolean) => use(on ? undefined : { a: y, b: y, c: y });',
    });
    expect(report(root, "--builders").builders).toEqual([]);
  });

  it("reports a type built standalone in one file and as an argument in another", () => {
    const root = fixture({
      "tsconfig.json": "{}",
      "model.ts": model,
      "use.ts": use,
      "a.ts":
        'import type { T } from "./model"; export const f = (x: number): T => ({ a: x, b: x, c: x });',
      "b.ts":
        'import { use } from "./use"; export const g = (y: number) => use({ a: y, b: y, c: y });',
    });
    expect(report(root, "--builders").builders).toMatchObject([
      { name: "T", files: ["a.ts", "b.ts"] },
    ]);
  });

  it("reports a type declared outside the scanned folder that the folder builds in two files", () => {
    const root = fixture({
      "contract/model.ts": "export interface Shared { a: number; b: number; c: number }",
      "app/tsconfig.json": "{}",
      "app/a.ts":
        'import type { Shared } from "../contract/model"; export const build = (): Shared => ({ a: 1, b: 2, c: 3 });',
      "app/b.ts":
        'import type { Shared } from "../contract/model"; export const build = (): Shared => ({ a: 3, b: 2, c: 1 });',
    });
    const [builder, ...rest] = report(path.join(root, "app"), "--builders").builders;
    expect(rest).toEqual([]);
    expect(builder).toMatchObject({
      name: "Shared",
      files: ["a.ts", "b.ts"],
      sites: [
        { file: "a.ts", line: 1 },
        { file: "b.ts", line: 1 },
      ],
    });
    expect(builder.file).toMatch(/contract\/model\.ts$/);
  });

  it("leaves a type declared under node_modules silent", () => {
    const root = fixture({
      "tsconfig.json": "{}",
      "node_modules/lib/index.ts": "export interface Vendor { a: number; b: number; c: number }",
      "a.ts":
        'import type { Vendor } from "./node_modules/lib/index"; export const build = (): Vendor => ({ a: 1, b: 2, c: 3 });',
      "b.ts":
        'import type { Vendor } from "./node_modules/lib/index"; export const build = (): Vendor => ({ a: 3, b: 2, c: 1 });',
    });
    expect(report(root, "--builders").builders).toEqual([]);
  });

  it.each(["&", "|"])("credits named %s compositions to their declared alias", (operator) => {
    const root = fixture({
      "tsconfig.json": "{}",
      "model.ts": [
        "export interface Left { a: number; b: number; c: number }",
        "export interface Right { d: number; e: number; f: number }",
        `export type Pair = Left ${operator} Right;`,
      ].join("\n"),
      "a.ts":
        'import type { Pair } from "./model"; export const build = (): Pair => ({ a: 1, b: 2, c: 3, d: 4, e: 5, f: 6 });',
      "b.ts":
        'import type { Pair } from "./model"; export const build = (): Pair => ({ a: 6, b: 5, c: 4, d: 3, e: 2, f: 1 });',
    });
    expect(report(root, "--builders").builders).toEqual([
      {
        name: "Pair",
        file: "model.ts",
        line: 3,
        files: ["a.ts", "b.ts"],
        sites: [
          { file: "a.ts", line: 1 },
          { file: "b.ts", line: 1 },
        ],
      },
    ]);
  });

  it("resolves all six utility wrappers to their first type argument's owner", () => {
    const wrappers = [
      'Pick<Value, "a" | "b" | "c">',
      'Omit<Value, "d">',
      "Partial<Value>",
      "Readonly<Value>",
      "Required<Value>",
      "NonNullable<Value>",
    ];
    const builds = [
      'import type { Value } from "./model";',
      ...wrappers.map(
        (type, index) => `export const build${index} = (): ${type} => ({ a: 1, b: 2, c: 3 });`,
      ),
    ].join("\n");
    const root = fixture({
      "tsconfig.json": "{}",
      "model.ts": "export interface Value { a: number; b: number; c: number; d?: string }",
      "a.ts": builds,
      "b.ts": builds,
    });
    const result = report(root, "--builders");
    expect(result.builders).toHaveLength(1);
    expect(result.builders[0]).toMatchObject({ name: "Value", files: ["a.ts", "b.ts"] });
    expect(result.builders[0].sites).toHaveLength(12);
  });

  it("ignores parameter defaults and anonymous contextual records outside function bodies", () => {
    const root = fixture({
      "tsconfig.json": "{}",
      "model.ts": "export interface Value { a: number; b: number; c: number }",
      "a.ts": [
        'import type { Value } from "./model";',
        "export function first(value: Value = { a: 1, b: 2, c: 3 }) { return value; }",
        "export function anonymous(): { a: number; b: number; c: number } { return { a: 1, b: 2, c: 3 }; }",
      ].join("\n"),
      "b.ts": [
        'import type { Value } from "./model";',
        "export function second(value: Value = { a: 4, b: 5, c: 6 }) { return value; }",
        "export const anonymous = (): { a: number; b: number; c: number } => ({ a: 4, b: 5, c: 6 });",
      ].join("\n"),
    });
    expect(report(root, "--builders").builders).toEqual([]);
  });

  it("finds six contextual builds across three files while excluding declarations, ports and test data", () => {
    const root = fixture(BUILDER_FILES);
    const result = report(root, "--builders");
    expect(result.builders).toEqual([
      {
        name: "RecordValue",
        file: "model.ts",
        line: 1,
        files: ["a.ts", "b.ts", "c.ts"],
        sites: [
          { file: "a.ts", line: 2 },
          { file: "a.ts", line: 3 },
          { file: "b.ts", line: 3 },
          { file: "b.ts", line: 4 },
          { file: "c.ts", line: 2 },
          { file: "c.ts", line: 3 },
        ],
      },
    ]);
    expect(run(root, "--builders", "--json").stdout).toBe(run(root, "--builders", "--json").stdout);
    const human = run(root, "--builders");
    expect(human.status).toBe(0);
    expect(human.stdout).toContain("RecordValue (model.ts:1): 3 files, 6 sites");
    expect(human.stdout).toContain("b.ts:3");
  });

  it("separates union discriminants and reports the same member built in two files", () => {
    const root = fixture({
      ...BUILDER_FILES,
      "c.ts": [
        'import type { Message } from "./model";',
        'export const message = (): Message => ({ "kind": "ready", a: 5, b: 6 });',
      ].join("\n"),
    });
    expect(report(root, "--builders").builders).toEqual([
      expect.objectContaining({ name: "RecordValue", files: ["a.ts", "b.ts"] }),
      {
        name: "Message{kind=ready}",
        file: "model.ts",
        line: 2,
        files: ["a.ts", "c.ts"],
        sites: [
          { file: "a.ts", line: 4 },
          { file: "c.ts", line: 2 },
        ],
      },
    ]);
  });

  it.each([
    ["immutable", []],
    [
      "missing",
      [expect.objectContaining({ name: "Refusal{reason=missing}", files: ["a.ts", "b.ts"] })],
    ],
  ])("derives a reason discriminant from the owner when the second reason is %s", (reason, expected) => {
    const root = fixture({
      "tsconfig.json": '{"compilerOptions":{"strict":true}}',
      "model.ts":
        'export type Refusal = { reason: "missing" | "immutable"; at: number; by: string };',
      "a.ts":
        'import type { Refusal } from "./model"; export const build = (n: number): Refusal => ({ reason: "missing", at: n, by: String(n) });',
      "b.ts": `import type { Refusal } from "./model"; export const build = (n: number): Refusal => ({ reason: "${reason}", at: n, by: String(n) });`,
    });
    expect(report(root, "--builders").builders).toEqual(expected);
  });

  it.each([
    [
      'export type Refusal = { reason: "missing" | "immutable"; detail: "first" | "second"; at: number };',
      '{ detail: "first", reason: "missing", at: n }',
      '{ detail: "second", reason: "missing", at: n }',
      "Refusal{reason=missing}",
    ],
    [
      'export type Refusal = { reason: "missing" | "immutable"; kind: string; at: number };',
      '{ reason: "missing", kind: "refused", at: n }',
      '{ reason: "immutable", kind: "refused", at: n }',
      "Refusal{kind=refused}",
    ],
    [
      'interface Base { reason: "missing" | "immutable" } export interface Refusal extends Base { at: number; by: string }',
      '{ reason: "missing", at: n, by: String(n) }',
      '{ reason: "missing", at: n, by: String(n) }',
      "Refusal{reason=missing}",
    ],
    [
      'type Full = { reason: "missing" | "immutable"; at: number; by: string; extra: number }; export type Refusal = Omit<Full, "extra">;',
      '{ reason: "missing", at: n, by: String(n) }',
      '{ reason: "missing", at: n, by: String(n) }',
      "Refusal{reason=missing}",
    ],
    ...["string", '"missing" | number', '"missing" | "immutable" | undefined', '"missing"'].map(
      (type) => [
        `export type Refusal = { reason: ${type}; at: number; by: string };`,
        '{ reason: "missing", at: n, by: String(n) }',
        '{ reason: "missing", at: n, by: String(n) }',
        "Refusal",
      ],
    ),
    [
      'export type Refusal = { reason: "missing" | "immutable"; at: number; by: string };',
      '{ reason: n ? "missing" : "immutable", at: n, by: String(n) }',
      '{ reason: n ? "missing" : "immutable", at: n, by: String(n) }',
      "Refusal",
    ],
  ])("uses declared discriminants and preserves configured precedence: %s", (model, first, second, name) => {
    const root = fixture({
      "tsconfig.json": '{"compilerOptions":{"strict":true}}',
      "model.ts": model,
      "a.ts": `import type { Refusal } from "./model"; export const build = (n: number): Refusal => (${first});`,
      "b.ts": `import type { Refusal } from "./model"; export const build = (n: number): Refusal => (${second});`,
    });
    expect(report(root, "--builders").builders).toEqual([
      expect.objectContaining({ name, files: ["a.ts", "b.ts"] }),
    ]);
  });
});

describe("shape twin reports", () => {
  it.each([
    [2, {}, 0],
    [3, {}, 1],
    [3, { minProperties: 4 }, 0],
    [2, { minProperties: 2 }, 1],
  ])("reports %i-property shapes with settings %j as %i twins", (properties, settings, count) => {
    const members = ["start: number", "end: number", "step: number"]
      .slice(0, properties)
      .join("; ");
    const root = fixture({
      "tsconfig.json": '{"compilerOptions":{"strict":true}}',
      "a.ts": `export interface First { ${members} }`,
      "b.ts": `export type Second = { ${members} };`,
      "settings.json": JSON.stringify(settings),
    });
    expect(
      report(root, "--twins", "--duplication-config", path.join(root, "settings.json")).twins,
    ).toHaveLength(count);
  });

  it("matches interface and alias property shapes across files, ignoring readonly and property order", () => {
    const root = fixture(TWIN_FILES);
    expect(report(root, "--twins").twins).toEqual([
      {
        shape: "x:number; y:number; z:string",
        files: ["a.ts", "b.ts"],
        decls: [
          { name: "P", file: "a.ts", line: 1 },
          { name: "Q", file: "b.ts", line: 1 },
        ],
      },
    ]);
    const human = run(root, "--twins");
    expect(human.status).toBe(0);
    expect(human.stdout).toContain("shape twins: 1");
    expect(human.stdout).toContain("x:number; y:number; z:string");
    expect(human.stdout).toContain("P (a.ts:1)");
    expect(human.stdout).toContain("Q (b.ts:1)");
  });
});

describe("type duplication report boundaries", () => {
  it.each([
    "configurat?r.{ts,tsx}",
    "app/configurat?r.{ts,tsx}",
  ])("matches composition-root glob %s from a nested analysis scope", (glob) => {
    const root = fixture({
      "pnpm-workspace.yaml": "packages: [app]",
      ...Object.fromEntries(
        Object.entries(COMPOSITION_ROOT_FILES).map(([file, text]) => [`app/${file}`, text]),
      ),
      "boundary-rules.json": JSON.stringify({
        compositionRoots: [glob],
        testFiles: ["**/*.test.ts"],
      }),
    });
    expect(
      report(
        path.join(root, "app"),
        "--builders",
        "--boundary-rules",
        path.join(root, "boundary-rules.json"),
      ).builders,
    ).toEqual([]);
  });

  it("keeps shape twins in composition-root files", () => {
    const root = fixture({
      ...TWIN_FILES,
      "boundary-rules.json": JSON.stringify({
        compositionRoots: ["{a,b}.ts"],
        testFiles: ["**/*.test.ts"],
      }),
    });
    const baseline = report(root, "--twins").twins;
    expect(baseline.length).toBeGreaterThan(0);
    expect(
      report(root, "--twins", "--boundary-rules", path.join(root, "boundary-rules.json")).twins,
    ).toEqual(baseline);
  });

  it.each([
    "--builders",
    "--twins",
    "--branches",
  ])("refuses invalid boundary rules for %s through the shared resolver", (flag) => {
    const root = fixture({
      ...COMPOSITION_ROOT_FILES,
      "boundary-rules.json": '{"compositionRoots":["{"]}',
    });
    const result = run(root, flag, "--boundary-rules", path.join(root, "boundary-rules.json"));
    expect(result).toMatchObject({ status: 2, stdout: "" });
    expect(result.stderr).toContain('"compositionRoots" entry "{" is not a valid glob');
  });

  it("excludes every default test and generated file pattern from both type views", () => {
    const excluded = [
      "sample.test.ts",
      "sample.spec.ts",
      "__fixtures__/sample.ts",
      "__tests__/sample.ts",
      "fixtures/sample.ts",
      "test-helpers/sample.ts",
      "fakes/sample.ts",
      "fake-sample.ts",
      "in-memory-sample.ts",
      "stub-sample.ts",
      "sample-test-worker.ts",
      "sample.stories.tsx",
      "mocks.ts",
      "src/testing.ts",
      "__mocks__/sample.ts",
      "test/sample.ts",
      "sample.d.ts",
      "sample.graphql.ts",
      "__generated__/sample.ts",
      ".next/sample.ts",
    ];
    const root = fixture({
      "tsconfig.json": "{}",
      "model.ts":
        "export interface Hidden { a: number; b: number; c: number }\nexport interface Twin { left: number; right: string }",
      "a.ts":
        'import type { Hidden } from "./model"; export const build = (): Hidden => ({ a: 1, b: 2, c: 3 });',
      ...Object.fromEntries(
        excluded.map((file) => [
          file,
          [
            `import type { Hidden } from "${file.includes("/") ? "../" : "./"}model";`,
            "export const build = (): Hidden => ({ a: 4, b: 5, c: 6 });",
            "export type TwinCopy = { left: number; right: string };",
          ].join("\n"),
        ]),
      ),
    });
    expect(report(root, "--builders", "--twins")).toMatchObject({ builders: [], twins: [] });
  });

  it("combines all five reports across tsconfigs without changing syntax findings", () => {
    const root = fixture({
      ...BUILDER_FILES,
      ...Object.fromEntries(
        Object.entries(BRANCH_FILES).map(([file, text]) => [`branches/${file}`, text]),
      ),
      ...Object.fromEntries(
        Object.entries(TWIN_FILES).map(([file, text]) => [`shapes/${file}`, text]),
      ),
      ...Object.fromEntries(
        Object.entries(CLONE_FILES).map(([file, text]) => [`clones/${file}`, text]),
      ),
      ...Object.fromEntries(
        Object.entries(CLUMP_FILES).map(([file, text]) => [`calls/${file}`, text]),
      ),
    });
    const result = report(root, "--builders", "--twins", "--branches", "--clones", "--clumps");
    const syntax = report(root, "--clones", "--clumps");
    expect(result.builders).toHaveLength(1);
    expect(result.twins).toHaveLength(1);
    expect(result.branches).toHaveLength(1);
    expect(result.clones.length).toBeGreaterThan(0);
    expect(result.clumps.length).toBeGreaterThan(0);
    expect(result.clones).toEqual(syntax.clones);
    expect(result.clumps).toEqual(syntax.clumps);
    expect(result.repeatedArguments).toEqual(syntax.repeatedArguments);
    expect(syntax.settings).toEqual({
      cloneMinNodes: 14,
      cloneMinFiles: 3,
      cloneIgnoreIdentifiers: false,
      cloneIgnoreLiterals: false,
      clumpMinValues: 3,
      clumpMinSites: 3,
    });
    expect(run(root, "--builders", "--twins", "--json").stdout).toBe(
      run(root, "--builders", "--twins", "--json").stdout,
    );
  });

  it("resolves each workspace's path aliases and counts each site once", () => {
    const config = JSON.stringify({
      compilerOptions: { paths: { "@model": ["../shared/model.ts"] } },
    });
    const root = fixture({
      "shared/tsconfig.json": "{}",
      "shared/model.ts": "export interface Value { a: number; b: string; c: boolean }",
      "first/tsconfig.json": config,
      "first/build.ts":
        'import type { Value } from "@model"; export const build = (): Value => ({ a: 1, b: "a", c: true });',
      "second/tsconfig.json": config,
      "second/build.ts":
        'import type { Value } from "@model"; export const build = (): Value => ({ a: 2, b: "b", c: false });',
    });
    expect(report(root, "--builders").builders).toEqual([
      {
        name: "Value",
        file: "shared/model.ts",
        line: 1,
        files: ["first/build.ts", "second/build.ts"],
        sites: [
          { file: "first/build.ts", line: 1 },
          { file: "second/build.ts", line: 1 },
        ],
      },
    ]);
  });

  it("uses strict partial settings for property floors and file exclusions", () => {
    const root = fixture({ ...BUILDER_FILES, "settings.json": '{"minProperties":4}' });
    const flags = ["--builders", "--duplication-config", path.join(root, "settings.json")];
    expect(report(root, ...flags).builders).toEqual([]);
    fs.writeFileSync(
      path.join(root, "settings.json"),
      JSON.stringify({
        testFilePatterns: [],
        generatedFilePatterns: [],
        discriminantKeys: [],
      }),
    );
    const result = report(root, ...flags);
    expect(result.settings.minProperties).toBe(3);
    expect(result.builders.map((builder: { name: string }) => builder.name)).toEqual([
      "RecordValue",
      "Ignored",
    ]);
  });

  it.each([
    "--builders",
    "--twins",
    "--branches",
  ])("refuses gates and invalid settings for %s before writing", (flag) => {
    const root = fixture({ ...BUILDER_FILES, "bad.json": '{"minProperty":3}' });
    expect(run(root, flag, "--ci")).toMatchObject({ status: 2, stdout: "" });
    expect(run(root, flag, "--duplication-config", path.join(root, "bad.json"))).toMatchObject({
      status: 2,
      stdout: "",
    });
    fs.writeFileSync(path.join(root, "bad.json"), '{"testFilePatterns":["{"]}');
    const invalid = run(root, flag, "--duplication-config", path.join(root, "bad.json"));
    expect(invalid.status).toBe(2);
    expect(invalid.stderr.trim().split("\n")).toHaveLength(1);
    expect(fs.readdirSync(root).some((file) => file.startsWith(".code-graph"))).toBe(false);
  });
});

describe("expression clone reports", () => {
  it("finds the same expression in three differently named, branchless functions", () => {
    const result = report(fixture(CLONE_FILES), "--clones");
    expect(result.clones).toHaveLength(1);
    expect(result.clones[0]).toMatchObject({
      nodeCount: 14,
      fileCount: 3,
      sites: [
        { file: "a.ts", functionId: "a.ts:first", startLine: 1 },
        { file: "b.ts", functionId: "b.ts:second", startLine: 1 },
        { file: "c.ts", functionId: "c.ts:third", startLine: 1 },
      ],
    });
  });

  it("ignores private identifiers only when configured", () => {
    const files: Record<string, string> = {
      "settings.json": JSON.stringify({ cloneIgnoreIdentifiers: true }),
    };
    for (const name of ["a", "b", "c"]) {
      files[`${name}.ts`] = [
        "export class Sample {",
        `#${name};`,
        `read() { return { kind: "Item", text: this.#${name}, list: this.#${name} }; }`,
        "}",
      ].join("\n");
    }
    const root = fixture(files);
    expect(report(root, "--clones").clones).toEqual([]);
    const result = report(
      root,
      "--clones",
      "--duplication-config",
      path.join(root, "settings.json"),
    );
    expect(result.parseFailures).toEqual([]);
    expect(result.clones).toMatchObject([
      {
        nodeCount: 14,
        fileCount: 3,
        sites: [{ file: "a.ts" }, { file: "b.ts" }, { file: "c.ts" }],
      },
    ]);
  });

  it("ignores JSX identifiers only when configured", () => {
    const root = fixture({
      "a.tsx": "export const first = <Alpha one={x} two={y} three={z} />;",
      "b.tsx": "export const second = <Beta one={x} two={y} three={z} />;",
      "c.tsx": "export const third = <Gamma one={x} two={y} three={z} />;",
      "settings.json": JSON.stringify({ cloneIgnoreIdentifiers: true }),
    });
    expect(report(root, "--clones").clones).toEqual([]);
    const result = report(
      root,
      "--clones",
      "--duplication-config",
      path.join(root, "settings.json"),
    );
    expect(result.clones).toMatchObject([{ nodeCount: 15, fileCount: 3 }]);
  });

  it("normalizes template text by option and decoded template escapes by default", () => {
    for (const [texts, settings] of [
      [["Alpha", "Beta", "Gamma"], { cloneIgnoreLiterals: true }],
      [["Alpha", String.raw`\u0041lpha`, String.raw`\x41lpha`], {}],
    ] as const) {
      const files: Record<string, string> = { "settings.json": JSON.stringify(settings) };
      for (const [index, text] of texts.entries()) {
        files[`${index}.ts`] =
          `export const sample${index} = { kind: \`${text}\`, text: f.text, list: f.list };`;
      }
      const root = fixture(files);
      const result = report(
        root,
        "--clones",
        "--duplication-config",
        path.join(root, "settings.json"),
      );
      expect
        .soft(result.clones, JSON.stringify(settings))
        .toMatchObject([{ nodeCount: 15, fileCount: 3 }]);
    }
  });

  it("keeps overflow numeric literals distinct from null across three files", () => {
    const root = fixture({
      "a.ts": "export const first = { kind: 1e400, text: f.text, list: f.list };",
      "b.ts": "export const second = { kind: null, text: f.text, list: f.list };",
      "c.ts": "export const third = { kind: 1e400, text: f.text, list: f.list };",
    });
    expect(report(root, "--clones").clones).toEqual([]);
    fs.writeFileSync(
      path.join(root, "b.ts"),
      "export const second = { kind: 10e399, text: f.text, list: f.list };",
    );
    expect(report(root, "--clones").clones).toMatchObject([{ nodeCount: 14, fileCount: 3 }]);
  });

  it("ignores tiny expressions and expressions occurring in only two files", () => {
    const root = fixture({
      "a.ts": CLONE_FILES["a.ts"] ?? "",
      "b.ts": CLONE_FILES["b.ts"] ?? "",
      "c.ts": "export function third() { return { ok: true }; }",
      "d.ts": "export function fourth() { return { ok: true }; }",
      "e.ts": "export function fifth() { return { ok: true }; }",
    });
    expect(report(root, "--clones").clones).toEqual([]);
  });
});

describe("duplication column ownership", () => {
  it("uses SyntaxFile columns for sites and argument values with CRLF and UTF-16 text", () => {
    const root = fixture({ "calls.ts": "/* 😀 */ run(\r\n  value,\r\n  value\r\n);" });
    const unit = loadCheapProject(root).sourceFiles[0];
    if (unit === undefined) throw new Error("missing source unit");
    const statement = unit.syntax.children(unit.syntax.program)[0];
    if (statement === undefined) throw new Error("missing statement");
    const call = nodeField(statement, "expression");
    if (call === null) throw new Error("missing call");
    const column = vi.spyOn(unit.syntax, "startColumn");
    try {
      expect(siteOf(unit, call, null)).toMatchObject({ startLine: 1, startColumn: 10 });
      expect.soft(column).toHaveBeenCalledWith(call);
      column.mockClear();
      expect(argumentValues(unit, call)).toEqual([
        { value: "value", kind: "name", index: 0, line: 2, column: 3 },
        { value: "value", kind: "name", index: 1, line: 3, column: 3 },
      ]);
      expect(column.mock.calls.map(([node]) => unit.syntax.textOf(node))).toEqual([
        "value",
        "value",
      ]);
    } finally {
      column.mockRestore();
    }
  });
});

describe("duplication report boundaries", () => {
  it("lists five files and all 144 clump sites in one deterministic report", () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 5; i += 1) {
      files[`part${i}.ts`] =
        `export function sample${i}(f) { return { kind: "Bad", text: f.text, list: f.list }; }\n`;
    }
    files["calls.ts"] = Array.from(
      { length: 144 },
      (_, i) => `run(input${i}, schemaA, tableA, context${i}, "Item.${i}", { outage: O });`,
    ).join("\n");
    const root = fixture(files);
    const result = report(root, "--clones", "--clumps");
    expect(result.clones).toHaveLength(1);
    expect(result.clones[0].fileCount).toBe(5);
    expect(result.clumps).toHaveLength(1);
    expect(result.clumps[0]).toMatchObject({ values: ["O", "schemaA", "tableA"], siteCount: 144 });
    expect(result.clumps[0].sites).toHaveLength(144);
    expect(run(root, "--clones", "--clumps", "--json").stdout).toBe(
      run(root, "--clones", "--clumps", "--json").stdout,
    );
    const human = run(root, "--clones", "--clumps");
    expect(human.status).toBe(0);
    expect(human.stdout).toContain("5 files, 14 nodes");
    expect(human.stdout).toContain("at 144 sites");
  });

  it("retains a smaller clump when it occurs at more sites than a larger clump", () => {
    const root = fixture({
      "calls.ts": [
        "run(a, b, c, d);",
        "run(a, b, c, d);",
        "run(a, b, c, d);",
        "run(a, b, c, e);",
        "run(a, b, c, e);",
      ].join("\n"),
    });
    expect(report(root, "--clumps").clumps).toMatchObject([
      { values: ["a", "b", "c"], siteCount: 5 },
      { values: ["a", "b", "c", "d"], siteCount: 3 },
    ]);
  });

  it("preserves names and literals by default and broadens matching only when configured", () => {
    const root = fixture({
      ...CLONE_FILES,
      "c.ts":
        'export const third = (other) => ({ kind: "Different", text: other.text, list: other.list });',
      "settings.json": JSON.stringify({ cloneIgnoreIdentifiers: true, cloneIgnoreLiterals: true }),
    });
    expect(report(root, "--clones").clones).toEqual([]);
    expect(
      report(root, "--clones", "--duplication-config", path.join(root, "settings.json")).clones,
    ).toHaveLength(1);
  });

  it("keeps test files out and makes parse failures visible", () => {
    const root = fixture({
      ...CLONE_FILES,
      "c.ts": "function broken( {",
      "c.test.ts": CLONE_FILES["c.ts"] ?? "",
    });
    expect(report(root, "--clones")).toMatchObject({ clones: [], parseFailures: ["c.ts"] });
  });

  it("counts argument values, never property keys or repetitions confined to one argument", () => {
    const root = fixture({
      "calls.ts": [
        'run("label", { label: "other" });',
        'run({ a: "same", b: "same" });',
        "run(schemaA, tableA, { O: variable });",
        "run(schemaA, tableA, { O: different });",
        "run(schemaA, tableA, { O: another });",
      ].join("\n"),
    });
    expect(report(root, "--clumps")).toMatchObject({ clumps: [], repeatedArguments: [] });
  });

  it("rejects gate combinations and invalid settings without writing a ledger", () => {
    const root = fixture({ ...CLONE_FILES, "bad.json": '{"cloneMinNode": 5}' });
    const gate = run(root, "--clones", "--ci");
    expect(gate.status).toBe(2);
    expect(gate.stdout).toBe("");
    expect(gate.stderr).toContain("reports; run gates separately");
    const bad = run(root, "--clumps", "--duplication-config", path.join(root, "bad.json"));
    expect(bad.status).toBe(2);
    expect(bad.stdout).toBe("");
    expect(bad.stderr.trim().split("\n")).toHaveLength(1);
    expect(fs.readdirSync(root).sort()).toEqual(["a.ts", "b.ts", "bad.json", "c.ts"]);
  });
});

describe("data clump reports", () => {
  it("reports this and super callees and their static member argument values", () => {
    const root = fixture({
      "calls.ts": [
        "class Sample extends Base { check() {",
        'this.run("A", "A");',
        'super.run("B", "B");',
        "run(this.a, this.a);",
        "run(super.a, super.a);",
        ...Array.from({ length: 3 }, () => "this.run(this.a, this.b, this.c);"),
        ...Array.from({ length: 3 }, () => "super.run(super.a, super.b, super.c);"),
        "} }",
      ].join("\n"),
    });
    const result = report(root, "--clumps");
    expect(result.parseFailures).toEqual([]);
    expect(result.clumps).toHaveLength(2);
    expect(result.clumps).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          callee: "this.run",
          values: ["this.a", "this.b", "this.c"],
          siteCount: 3,
        }),
        expect.objectContaining({
          callee: "super.run",
          values: ["super.a", "super.b", "super.c"],
          siteCount: 3,
        }),
      ]),
    );
    expect(result.repeatedArguments).toMatchObject([
      { callee: "this.run", value: '"A"', arguments: [{ index: 0 }, { index: 1 }] },
      { callee: "super.run", value: '"B"', arguments: [{ index: 0 }, { index: 1 }] },
      { callee: "run", value: "this.a", arguments: [{ index: 0 }, { index: 1 }] },
      { callee: "run", value: "super.a", arguments: [{ index: 0 }, { index: 1 }] },
    ]);
  });

  it("finds three named values travelling together, including an object property value", () => {
    const result = report(fixture(CLUMP_FILES), "--clumps");
    expect(result.clumps).toHaveLength(1);
    expect(result.clumps[0]).toMatchObject({
      callee: "run",
      values: ["O", "schemaA", "tableA"],
      siteCount: 3,
      sites: [{ file: "a.ts" }, { file: "b.ts" }, { file: "c.ts" }],
    });
  });

  it("reports a value repeated across arguments of one call, but no two-value clump", () => {
    const root = fixture({
      "a.ts": 'run(x, s, t, "A.b", { label: "A.b" });',
      "b.ts": Array.from({ length: 10 }, () => "f(a, b);").join("\n"),
    });
    const result = report(root, "--clumps");
    expect(result.clumps).toEqual([]);
    expect(result.repeatedArguments).toHaveLength(1);
    expect(result.repeatedArguments[0]).toMatchObject({
      callee: "run",
      value: '"A.b"',
      site: { file: "a.ts", startLine: 1 },
      arguments: [{ index: 3 }, { index: 4 }],
    });
  });
});

describe("positional data clumps", () => {
  it("ranks nine sites across three name tuples above the unchanged exact-name groups", () => {
    const root = fixture({ "calls.ts": POSITIONAL_CALLS });
    const result = report(root, "--clumps");
    expect(result.clumps[0]).toMatchObject({
      kind: "positional",
      callee: "run",
      slots: [1, 2, "5.outage"],
      siteCount: 9,
      distinctTupleCount: 3,
    });
    expect(result.clumps[0].sites).toHaveLength(9);
    expect(
      result.clumps
        .slice(1)
        .map(({ values, siteCount }: { values: string[]; siteCount: number }) => ({
          values,
          siteCount,
        })),
    ).toEqual([
      { values: ["OA", "c", "ctx", "sA", "tA"], siteCount: 3 },
      { values: ["OB", "c", "ctx", "sB", "tB"], siteCount: 3 },
      { values: ["OC", "c", "ctx", "sC", "tC"], siteCount: 3 },
    ]);
    expect(
      result.clumps.filter((clump: { kind?: string }) => clump.kind === "positional"),
    ).toHaveLength(1);
    expect(run(root, "--clumps").stdout).toContain(
      "run: slots [1, 2, 5.outage] at 9 sites, 3 distinct tuples",
    );
    fs.writeFileSync(path.join(root, "settings.json"), JSON.stringify({ clumpMinSites: 10 }));
    expect(
      report(root, "--clumps", "--duplication-config", path.join(root, "settings.json")).clumps,
    ).toEqual([]);
  });

  it("combines 144 sites across ten member-reference tuples despite options-key order", () => {
    const source = Array.from({ length: 144 }, (_, i) => {
      const tuple = `bundle${i % 10}`;
      const entries = [`outage: ${tuple}.outage`, "presentation: render()"];
      return `run(c, ${tuple}.schema, ${tuple}.table, ctx, "Item.${i}", { ${(i % 2 ? entries.reverse() : entries).join(", ")} });`;
    }).join("\n");
    const root = fixture({ "calls.ts": source });
    const result = report(root, "--clumps");
    expect(result.clumps[0]).toMatchObject({
      kind: "positional",
      callee: "run",
      slots: [1, 2, "5.outage"],
      siteCount: 144,
      distinctTupleCount: 10,
    });
    expect(result.clumps[0].sites).toHaveLength(144);
    expect(result.clumps[0].sites[143]).toMatchObject({ file: "calls.ts", startLine: 144 });
    expect(run(root, "--clumps").stdout).toContain("at 144 sites, 10 distinct tuples");
    fs.writeFileSync(path.join(root, "settings.json"), JSON.stringify({ clumpMinValues: 4 }));
    const configured = report(
      root,
      "--clumps",
      "--duplication-config",
      path.join(root, "settings.json"),
    );
    expect(
      configured.clumps.filter((clump: { kind?: string }) => clump.kind === "positional"),
    ).toEqual([]);
  });

  it.each([
    ["a numeric options key", (t: number) => `{ 0: o${t} }`],
    ["the same key as a string", (t: number) => `{ "0": o${t} }`],
    ["a wrapped options object", (t: number) => `({ 0: o${t} } satisfies Opts)`],
    ["the same key as a bigint", (t: number) => `{ 0n: o${t} }`],
  ])("groups nine sites by slot for %s", (_name, options) => {
    const source = Array.from(
      { length: 9 },
      (_, i) => `run(c, s${i % 3}, t${i % 3}, ${i % 2 ? options(i % 3) : `{ "0": o${i % 3} }`});`,
    ).join("\n");
    const result = report(fixture({ "calls.ts": source }), "--clumps");
    expect(
      result.clumps.filter((clump: { kind?: string }) => clump.kind === "positional"),
    ).toMatchObject([{ slots: [1, 2, "3.0"], siteCount: 9, distinctTupleCount: 3 }]);
  });

  it.each([
    [
      "different options keys",
      ["outage", "failure", "fallback"]
        .flatMap((key, i) =>
          Array.from({ length: 3 }, () => `run(a${i}, b${i}, { ${key}: c${i} });`),
        )
        .join("\n"),
    ],
    [
      "different keys inside wrapped options objects",
      ["outage", "failure", "fallback"]
        .flatMap((key, i) =>
          Array.from({ length: 3 }, () => `run(a${i}, b${i}, c${i}, ({ ${key}: d${i} } as Opts));`),
        )
        .join("\n"),
    ],
    [
      "calls whose spread arguments move the reference slots",
      ["...[10, 20], ", "...rest, ", "...[], "]
        .flatMap((prefix, i) =>
          Array.from({ length: 3 }, (_, j) => `run(${prefix}a${i}${j}, b${i}${j}, c${i}${j});`),
        )
        .join("\n"),
    ],
    [
      "derived expressions",
      Array.from({ length: 9 }, (_, i) => `run(a${i}, b${i}, derive(c${i}));`).join("\n"),
    ],
    ["two slots", Array.from({ length: 10 }, (_, i) => `f(a${i}, b${i});`).join("\n")],
    ["one exact tuple", Array.from({ length: 9 }, () => "g(x, y, z);").join("\n")],
    [
      "different callees",
      Array.from({ length: 9 }, (_, i) => `h${i}(a${i}, b${i}, c${i});`).join("\n"),
    ],
  ])("does not add positional findings for %s", (_name, source) => {
    const result = report(fixture({ "calls.ts": source }), "--clumps");
    expect(result.clumps.filter((clump: { kind?: string }) => clump.kind === "positional")).toEqual(
      [],
    );
  });
});
