import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { afterAll, describe, expect, it } from "vitest";
import { rewrite } from "../src/rewrite.js";
import { loadTable } from "../src/rows.js";

// ADR 0047, slice S33: the user's job for `tokenRefresh` on the codemod's side.
// Three files import `createTokenRefresh` and `TokenState` from the old paths,
// one of them mixing the old and the new form. After the codemod all three
// import only `tokenRefresh` from tea, compile against tea's source, run their
// own assertions, and a second run changes nothing.

const here = new URL(".", import.meta.url).pathname;
const tea = join(here, "../../tea");
const out = join(here, ".token-refresh-out");

const FILES: Readonly<Record<string, string>> = {
  "a.ts": `import { createTokenRefresh, type TokenState } from "@demlik/tea/resilience";

const tr = createTokenRefresh({ skewMs: 100 });
const first: TokenState = tr.init();
const held: TokenState = tr.refreshed(first, { value: "t", expiresAt: 1_000 });

export const checks: readonly boolean[] = [
  tr.needsRefresh(first, 0),
  !tr.needsRefresh(held, 899),
  tr.needsRefresh(held, 900),
  tr.on401(held).stale,
];
`,
  "b.ts": `import type { TokenState } from "@demlik/tea/resilience";

export function fresh(): TokenState {
  return { token: null, stale: false };
}

export const checks: readonly boolean[] = [
  fresh().stale === false,
  fresh().token === null,
];
`,
  "c.ts": `import { createTokenRefresh, tokenRefresh } from "@demlik/tea/resilience";

// The old form and the new one in one file.
const old = createTokenRefresh();
const modern = tokenRefresh();

export const checks: readonly boolean[] = [
  old.needsRefresh(old.init(), 0),
  modern.needsRefresh(tokenRefresh.init(), 0),
  JSON.stringify(old.init()) === JSON.stringify(modern.init()),
];
`,
};

const table = loadTable();
const rewritten = Object.fromEntries(
  Object.entries(FILES).map(([name, source]) => [
    name,
    rewrite(source, table, "ts"),
  ]),
);

afterAll(() => rmSync(out, { recursive: true, force: true }));

describe("three files on the old tokenRefresh names", () => {
  it("import only tokenRefresh from tea once the codemod has run", () => {
    for (const [name, result] of Object.entries(rewritten)) {
      expect(result.source, name).not.toContain("createTokenRefresh");
      expect(result.source, name).not.toContain("TokenState");
      expect(result.handEdits, name).toEqual([]);
      const imports = result.source.match(
        /import[^;]*from "@demlik\/tea\/resilience";/g,
      );
      expect(imports, name).toHaveLength(1);
      expect(imports?.[0], name).toMatch(/\btokenRefresh\b/);
    }
    expect(rewritten["a.ts"]?.source).toContain(
      "tokenRefresh({ skewMs: 100 })",
    );
    expect(rewritten["a.ts"]?.source).toContain("tokenRefresh.State");
    expect(rewritten["b.ts"]?.source).toContain("tokenRefresh.State");
    // The mixed file keeps its one `tokenRefresh` import and its own uses.
    expect(rewritten["c.ts"]?.source).toContain("tokenRefresh()");
    expect(rewritten["c.ts"]?.source).toContain("tokenRefresh.init()");
  });

  it("change nothing on a second run", () => {
    for (const [name, result] of Object.entries(rewritten)) {
      const again = rewrite(result.source, table, "ts");
      expect(again.source, name).toBe(result.source);
      expect(again.imports + again.uses, name).toBe(0);
    }
  });

  it("compile against tea's source and pass their own assertions", async () => {
    mkdirSync(out, { recursive: true });
    const paths = Object.keys(rewritten).map((name) => join(out, name));
    for (const [name, result] of Object.entries(rewritten)) {
      writeFileSync(join(out, name), result.source);
    }
    const program = ts.createProgram(paths, {
      strict: true,
      noEmit: true,
      skipLibCheck: true,
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      lib: ["lib.es2022.d.ts", "lib.dom.d.ts"],
      types: [],
      baseUrl: tea,
      paths: {
        "@demlik/tea": ["src/index.ts"],
        "@demlik/tea/*": ["src/*/index.ts"],
      },
    });
    const diagnostics = ts
      .getPreEmitDiagnostics(program)
      .filter((d) => d.file !== undefined && d.file.fileName.startsWith(out))
      .map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"));
    expect(diagnostics).toEqual([]);

    for (const path of paths) {
      const mod = (await import(pathToFileURL(path).href)) as {
        checks: readonly boolean[];
      };
      expect(mod.checks.length, path).toBeGreaterThan(1);
      expect(mod.checks.every(Boolean), path).toBe(true);
    }
  });
});
