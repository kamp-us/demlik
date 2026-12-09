/**
 * Every Cmd the persistence / observability modules and the three agent-side
 * leaves emit is constructor-built (#49, ADR 0014). `recorder` and
 * `trace-replay` live under `src/internal/persistence/`; `journal` and
 * `llm-call` each live under `src/internal/` as their own folder. The scanner
 * and its reasoning live in `./constructor-built-scan`, this file is the
 * folders' expectation.
 *
 * None of them mints a Cmd of its own. `llm-call` emits the `resilient_run` Cmd
 * it inherits from `resilience/resilient-call` (declared and proven there);
 * `recorder`, `trace-replay` and `journal` emit no Cmd at all — so the defined
 * set below is empty, and the two literal checks still cover every file in the
 * four folders.
 */

import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { scan, sourceFiles } from "./constructor-built-scan";

const here = fileURLToPath(new URL(".", import.meta.url));
const FOLDERS = [
  "persistence/recorder",
  "persistence/trace-replay",
  "journal",
  "llm-call",
] as const;

const files = FOLDERS.flatMap((folder) =>
  sourceFiles(`${here}${folder}/`).map(
    ([file, source]) => [`${folder}/${file}`, source] as const,
  ),
);

describe("persistence + agent leaves — every emitted Cmd is constructor-built", () => {
  const result = scan(files);

  it("reads every folder", () => {
    for (const folder of FOLDERS) {
      expect(files.some(([file]) => file.startsWith(`${folder}/`))).toBe(true);
    }
  });

  it("declares each Cmd the folders emit through Cmd.define", () => {
    expect([...result.defined]).toEqual([]);
  });

  it('carries no hand-written Cmd<"…"> type', () => {
    expect(result.handTypes).toEqual([]);
  });

  it("spells no defined Cmd discriminant in an object literal", () => {
    expect(result.literals).toEqual([]);
  });

  it("would catch a literal that drifted back (the scanner is live)", () => {
    const drifted = scan([
      ...files,
      [
        "drifted.ts",
        [
          'return [next, [{ _tag: "trace_write", key, at, payload }]];',
          '/* prose quoting { _tag: "trace_load" } is not a hit */',
          'type Old = Cmd<"trace_load"> & { readonly key: string };',
          'const write = Cmd.define("trace_write", {});',
        ].join("\n"),
      ],
    ]);
    expect(drifted.literals).toEqual([
      { file: "drifted.ts", line: 1, name: "trace_write" },
    ]);
    expect(drifted.handTypes).toEqual([
      { file: "drifted.ts", line: 3, name: "trace_load" },
    ]);
  });
});
