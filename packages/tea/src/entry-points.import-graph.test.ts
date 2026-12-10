// ═══════════════════════════════════════════════════════════════════════════
// ONE NEUTRAL CORE, TWO ENGINES, AND NO PATH BETWEEN THEM (#274 R2.1, #275).
//
// The package has three engine entry points: the core at `@demlik/tea`, the
// Promise engine at `@demlik/tea/promise`, and the Effect engine at
// `@demlik/tea/effect`. A Promise user must install and bundle no Effect code,
// and the core must stay usable by either engine. Three rules hold that:
//
//   1. the core's import graph reaches neither engine;
//   2. `./promise` and `./effect` never reach each other;
//   3. no module outside `src/effect/` and `src/testing/effect/` imports the
//      `effect` package.
//
// The testing entries are split by the one optional peer each needs (#321,
// #749): `./testing` needs `vitest`, `./testing/effect` needs `effect`, and
// `./testing/pbt` needs `fast-check`. They share the laws and the fold, which
// live in `./testing` and import none of the three. So:
//
//   4. `./testing` reaches neither `src/effect/` nor `src/testing/effect/`;
//   5. nothing reachable from `./testing` or `./testing/effect` imports
//      `fast-check`;
//   6. nothing reachable from `./testing/pbt` imports `effect` or reaches
//      `src/effect/` or `src/testing/effect/`;
//   7. nothing reachable from `./testing/pbt` imports `vitest`;
//   8. nothing reachable from `./testing/effect` imports `vitest`.
//
// A test of an Effect machine runs under whatever test runner its author chose,
// and `vitest` is an optional peer: `./testing/effect` needs `effect` and nothing
// else, so rule 8 holds the same line as rule 7 does for `./testing/pbt`.
//
// The walk is the one `src/pure/import-graph.test.ts` uses: every `from "…"`
// and bare `import "…"` specifier, relative ones followed. Type-only imports
// count too, so the rule reads the same whether or not a line is erased.
// ═══════════════════════════════════════════════════════════════════════════
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, posix, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/** Source files keyed by their path relative to `src/`, POSIX-separated. */
type Tree = ReadonlyMap<string, string>;

type Violation =
  | { readonly rule: "core-imports-engine"; readonly file: string }
  | { readonly rule: "engine-imports-engine"; readonly file: string }
  | {
      readonly rule: "testing-reaches-effect";
      readonly entry: string;
      readonly file: string;
    }
  | {
      readonly rule: "effect-outside-effect";
      readonly file: string;
      readonly specifier: string;
    }
  | {
      readonly rule: "testing-imports-fast-check";
      readonly entry: string;
      readonly file: string;
      readonly specifier: string;
    }
  | {
      readonly rule: "pbt-reaches-effect";
      readonly file: string;
      readonly specifier: string | null;
    }
  | {
      readonly rule: "pbt-imports-vitest";
      readonly file: string;
      readonly specifier: string;
    }
  | {
      readonly rule: "testing-effect-imports-vitest";
      readonly file: string;
      readonly specifier: string;
    };

const ENGINES = ["promise", "effect"] as const;
type Engine = (typeof ENGINES)[number];

const FROM = /from\s*["']([^"']+)["']/g;
const BARE = /\bimport\s*["']([^"']+)["']/g;

function specifiers(src: string): Set<string> {
  const specs = new Set<string>();
  for (const m of src.matchAll(FROM)) if (m[1]) specs.add(m[1]);
  for (const m of src.matchAll(BARE)) if (m[1]) specs.add(m[1]);
  return specs;
}

function resolveIn(tree: Tree, fromFile: string, spec: string): string | null {
  if (!spec.startsWith(".")) return null; // a package — outside our graph
  const base = posix.normalize(posix.join(posix.dirname(fromFile), spec));
  for (const c of [
    `${base}.ts`,
    `${base}.tsx`,
    `${base}/index.ts`,
    `${base}/index.tsx`,
    base,
  ]) {
    if (tree.has(c)) return c;
  }
  return null;
}

function graphOf(tree: Tree, entry: string): Set<string> {
  const seen = new Set<string>();
  const stack = [entry];
  while (stack.length > 0) {
    const file = stack.pop();
    if (file === undefined || seen.has(file)) continue;
    const src = tree.get(file);
    if (src === undefined) continue;
    seen.add(file);
    for (const spec of specifiers(src)) {
      const next = resolveIn(tree, file, spec);
      if (next !== null) stack.push(next);
    }
  }
  return seen;
}

const inEngine = (file: string, engine: Engine): boolean =>
  file.startsWith(`${engine}/`);

/** The two directories allowed to import the `effect` package. */
const EFFECT_HOMES = ["effect/", "testing/effect/"] as const;

const inEffectHome = (file: string): boolean =>
  EFFECT_HOMES.some((home) => file.startsWith(home));

/** The three testing entries, one per optional peer. */
const TESTING = "testing/index.ts";
const TESTING_EFFECT = "testing/effect/index.ts";
const TESTING_PBT = "testing/pbt/index.ts";

const isEffectPackage = (spec: string): boolean =>
  spec === "effect" ||
  spec.startsWith("effect/") ||
  spec.startsWith("@effect/");

const isFastCheck = (spec: string): boolean =>
  spec === "fast-check" || spec.startsWith("fast-check/");

const isVitest = (spec: string): boolean =>
  spec === "vitest" ||
  spec.startsWith("vitest/") ||
  spec.startsWith("@vitest/");

/** Every way `tree` breaks the eight entry-point rules. Empty means clean. */
function entryPointViolations(tree: Tree): Violation[] {
  const out: Violation[] = [];

  for (const file of graphOf(tree, "index.ts")) {
    if (ENGINES.some((e) => inEngine(file, e))) {
      out.push({ rule: "core-imports-engine", file });
    }
  }

  for (const engine of ENGINES) {
    const other = engine === "promise" ? "effect" : "promise";
    for (const file of graphOf(tree, `${engine}/index.ts`)) {
      if (inEngine(file, other)) {
        out.push({ rule: "engine-imports-engine", file });
      }
    }
  }

  for (const file of graphOf(tree, TESTING)) {
    if (inEffectHome(file)) {
      out.push({ rule: "testing-reaches-effect", entry: TESTING, file });
    }
  }

  for (const [file, src] of tree) {
    if (inEffectHome(file)) continue;
    for (const specifier of specifiers(src)) {
      if (isEffectPackage(specifier)) {
        out.push({ rule: "effect-outside-effect", file, specifier });
      }
    }
  }

  for (const entry of [TESTING, TESTING_EFFECT]) {
    for (const file of graphOf(tree, entry)) {
      for (const specifier of specifiers(tree.get(file) ?? "")) {
        if (isFastCheck(specifier)) {
          out.push({
            rule: "testing-imports-fast-check",
            entry,
            file,
            specifier,
          });
        }
      }
    }
  }

  for (const file of graphOf(tree, TESTING_PBT)) {
    if (inEffectHome(file)) {
      out.push({ rule: "pbt-reaches-effect", file, specifier: null });
    }
    for (const specifier of specifiers(tree.get(file) ?? "")) {
      if (isEffectPackage(specifier)) {
        out.push({ rule: "pbt-reaches-effect", file, specifier });
      }
      if (isVitest(specifier)) {
        out.push({ rule: "pbt-imports-vitest", file, specifier });
      }
    }
  }

  for (const file of graphOf(tree, TESTING_EFFECT)) {
    for (const specifier of specifiers(tree.get(file) ?? "")) {
      if (isVitest(specifier)) {
        out.push({ rule: "testing-effect-imports-vitest", file, specifier });
      }
    }
  }

  return out;
}

const SRC = dirname(fileURLToPath(import.meta.url));

function readSrcTree(): Tree {
  const tree = new Map<string, string>();
  const walk = (dir: string): void => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, ent.name);
      if (ent.isDirectory()) walk(abs);
      else if (/\.tsx?$/.test(ent.name)) {
        tree.set(
          relative(SRC, abs).split("\\").join("/"),
          readFileSync(abs, "utf8"),
        );
      }
    }
  };
  walk(resolve(SRC));
  return tree;
}

// Spelled through a variable so this file's own fixture text never reads as an
// `effect` import when the real-tree scan below walks it.
const EFFECT_PACKAGE = "effect";
const FAST_CHECK = "fast-check";
const VITEST = "vitest";

/** A tree that obeys every rule — each case below breaks exactly one. */
const clean = (): Map<string, string> =>
  new Map([
    ["index.ts", 'export * from "./pure";'],
    ["pure/index.ts", "export const defineMachine = () => {};"],
    [
      "promise/index.ts",
      'export * from "./run";\nimport { defineMachine } from "../index";',
    ],
    ["promise/run.ts", 'import type { Machine } from "../pure";'],
    [
      "effect/index.ts",
      `import { Effect } from "${EFFECT_PACKAGE}";\nexport {};`,
    ],
    [TESTING, 'export * from "./assertions";\nexport * from "./laws";'],
    [
      "testing/assertions.ts",
      `import { expect } from "${VITEST}";\nimport type { Machine } from "../pure";`,
    ],
    ["testing/laws.ts", 'import type { Machine } from "../pure";'],
    [
      TESTING_EFFECT,
      `import { Effect } from "${EFFECT_PACKAGE}";\nimport "../../effect";`,
    ],
    [
      TESTING_PBT,
      `import * as fc from "${FAST_CHECK}";\nimport { lawTrace } from "../laws";`,
    ],
  ]);

describe("the entry-point rules fire on each break", () => {
  it("passes a tree that obeys them", () => {
    expect(entryPointViolations(clean())).toEqual([]);
  });

  it("fails when the core reaches the Promise engine", () => {
    const tree = clean();
    tree.set("pure/index.ts", 'export { run } from "../promise/run";');
    expect(entryPointViolations(tree)).toContainEqual({
      rule: "core-imports-engine",
      file: "promise/run.ts",
    });
  });

  it("fails when the core reaches the Effect engine, type-only included", () => {
    const tree = clean();
    tree.set("index.ts", 'export type * from "./effect";');
    expect(entryPointViolations(tree)).toContainEqual({
      rule: "core-imports-engine",
      file: "effect/index.ts",
    });
  });

  it("fails when ./promise imports ./effect", () => {
    const tree = clean();
    tree.set("promise/run.ts", 'import "../effect";');
    expect(entryPointViolations(tree)).toContainEqual({
      rule: "engine-imports-engine",
      file: "effect/index.ts",
    });
  });

  it("fails when ./effect imports ./promise", () => {
    const tree = clean();
    tree.set("effect/index.ts", 'import { run } from "../promise";');
    expect(entryPointViolations(tree)).toContainEqual({
      rule: "engine-imports-engine",
      file: "promise/index.ts",
    });
  });

  it.each([
    "effect",
    "effect/Stream",
    "@effect/platform",
  ])("fails when a module outside ./effect imports %s", (specifier) => {
    const tree = clean();
    tree.set("promise/run.ts", `import { x } from "${specifier}";`);
    expect(entryPointViolations(tree)).toEqual([
      { rule: "effect-outside-effect", file: "promise/run.ts", specifier },
    ]);
  });
});

describe("the testing entries keep Effect out of a Promise test (#321)", () => {
  it("lets ./testing/effect import effect and the Effect engine", () => {
    expect(entryPointViolations(clean())).toEqual([]);
  });

  it("fails when ./testing reaches ./testing/effect", () => {
    const tree = clean();
    tree.set(TESTING, 'export * from "./effect";');
    expect(entryPointViolations(tree)).toContainEqual({
      rule: "testing-reaches-effect",
      entry: TESTING,
      file: TESTING_EFFECT,
    });
  });

  it("fails when ./testing reaches the Effect engine", () => {
    const tree = clean();
    tree.set(TESTING, 'import "../effect";');
    expect(entryPointViolations(tree)).toContainEqual({
      rule: "testing-reaches-effect",
      entry: TESTING,
      file: "effect/index.ts",
    });
  });

  it("fails when a neutral testing module imports effect", () => {
    const tree = clean();
    tree.set(
      "testing/assertions.ts",
      `import { Effect } from "${EFFECT_PACKAGE}";`,
    );
    expect(entryPointViolations(tree)).toEqual([
      {
        rule: "effect-outside-effect",
        file: "testing/assertions.ts",
        specifier: EFFECT_PACKAGE,
      },
    ]);
  });
});

describe("each testing entry loads only its own peer (#749)", () => {
  it("lets ./testing/pbt run the laws ./testing holds", () => {
    expect(entryPointViolations(clean())).toEqual([]);
  });

  it("fails when a law imports fast-check", () => {
    const tree = clean();
    tree.set("testing/laws.ts", `import * as fc from "${FAST_CHECK}";`);
    expect(entryPointViolations(tree)).toEqual([
      {
        rule: "testing-imports-fast-check",
        entry: TESTING,
        file: "testing/laws.ts",
        specifier: FAST_CHECK,
      },
    ]);
  });

  it.each([
    [TESTING, 'export * from "./pbt";'],
    [
      TESTING_EFFECT,
      `import { Effect } from "${EFFECT_PACKAGE}";\nexport * from "../pbt";`,
    ],
  ])("fails when %s reaches ./testing/pbt", (entry, source) => {
    const tree = clean();
    tree.set(entry, source);
    expect(entryPointViolations(tree)).toContainEqual({
      rule: "testing-imports-fast-check",
      entry,
      file: TESTING_PBT,
      specifier: FAST_CHECK,
    });
  });

  it("fails when ./testing/pbt reaches ./testing/effect", () => {
    const tree = clean();
    tree.set(TESTING_PBT, 'export * from "../effect";');
    expect(entryPointViolations(tree)).toContainEqual({
      rule: "pbt-reaches-effect",
      file: TESTING_EFFECT,
      specifier: null,
    });
  });

  it("fails when a ./testing/pbt module imports effect", () => {
    const tree = clean();
    tree.set(TESTING_PBT, `import { Arbitrary } from "${EFFECT_PACKAGE}";`);
    expect(entryPointViolations(tree)).toContainEqual({
      rule: "pbt-reaches-effect",
      file: TESTING_PBT,
      specifier: EFFECT_PACKAGE,
    });
  });

  it.each([
    [TESTING_PBT, "pbt-imports-vitest"],
    [TESTING_EFFECT, "testing-effect-imports-vitest"],
  ])("fails when %s re-exports laws through the Vitest entry", (entry, rule) => {
    const tree = clean();
    tree.set(entry, 'export { lawTrace } from "../index";');
    expect(entryPointViolations(tree)).toEqual([
      {
        rule,
        file: "testing/assertions.ts",
        specifier: VITEST,
      },
    ]);
  });
});

describe("./testing/effect needs `effect` and no test runner", () => {
  it("lets ./testing/effect reach the engine-neutral modules ./testing shares", () => {
    const tree = clean();
    tree.set("testing/drive-loop.ts", 'import { x } from "../pure/core";');
    tree.set(TESTING_EFFECT, `import "../../effect";\nimport "./drive-loop";`);
    tree.set("pure/core.ts", "export const x = 1;");
    expect(entryPointViolations(tree)).toEqual([]);
  });

  it("fails when ./testing/effect reaches a module that imports vitest", () => {
    const tree = clean();
    tree.set(TESTING_EFFECT, `import "../../effect";\nimport "../assertions";`);
    expect(entryPointViolations(tree)).toEqual([
      {
        rule: "testing-effect-imports-vitest",
        file: "testing/assertions.ts",
        specifier: VITEST,
      },
    ]);
  });

  it("fails when ./testing/effect imports vitest itself", () => {
    const tree = clean();
    tree.set(
      TESTING_EFFECT,
      `import { Effect } from "${EFFECT_PACKAGE}";\nimport { expect } from "${VITEST}";`,
    );
    expect(entryPointViolations(tree)).toEqual([
      {
        rule: "testing-effect-imports-vitest",
        file: TESTING_EFFECT,
        specifier: VITEST,
      },
    ]);
  });
});

describe("src/ obeys the entry-point rules", () => {
  const tree = readSrcTree();

  it("reads the entries it guards", () => {
    for (const entry of [
      "index.ts",
      "promise/index.ts",
      "effect/index.ts",
      TESTING,
      TESTING_EFFECT,
      TESTING_PBT,
      "testing/laws.ts",
    ]) {
      expect(tree.has(entry)).toBe(true);
    }
  });

  it("has no violations", () => {
    expect(entryPointViolations(tree)).toEqual([]);
  });

  it("exports `run` from ./promise and not from the core", async () => {
    const core = (await import("./index")) as Record<string, unknown>;
    const promise = (await import("./promise")) as Record<string, unknown>;
    expect("run" in core).toBe(false);
    expect(typeof promise.run).toBe("function");
  });

  it("shares the fold and laws across testing entries while keeping the runners in ./testing/pbt", async () => {
    const testing = (await import("./testing")) as Record<string, unknown>;
    const effect = (await import("./testing/effect")) as Record<
      string,
      unknown
    >;
    const pbt = (await import("./testing/pbt")) as Record<string, unknown>;
    for (const law of [
      "lawInvariant",
      "lawTerminates",
      "lawTrace",
      "foldEvents",
    ]) {
      expect(typeof testing[law]).toBe("function");
      expect(effect[law]).toBe(testing[law]);
      expect(pbt[law]).toBe(testing[law]);
    }
    for (const runner of [
      "propertyTerminates",
      "propertyInvariant",
      "propertyTrace",
      "journalConformance",
    ]) {
      expect(typeof pbt[runner]).toBe("function");
      expect(runner in testing).toBe(false);
      expect(runner in effect).toBe(false);
    }
    expect(typeof testing.drive).toBe("function");
    expect(effect.drive).not.toBe(testing.drive);
  });
});
