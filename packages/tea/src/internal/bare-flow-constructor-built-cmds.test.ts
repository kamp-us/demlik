/**
 * Every Cmd the bare-flow knobs emit is constructor-built (#48, ADR 0014).
 * `fan-out`, `monitored-run`, `await-terminal` and `batch-window` live under
 * `src/internal/flow/`; the scanner and its reasoning live in
 * `./constructor-built-scan`, this file is the folder's expectation.
 *
 * None of them mints a Cmd of its own. `monitored-run` emits the snapshot Cmds
 * it inherits from `persistence/snapshot` (declared and proven there, #49), and
 * the rest emit only what the consumer's own hook builds — so the defined set
 * below is empty, and the two literal checks still cover every file in the
 * folder.
 */

import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { scan, sourceFiles } from "./constructor-built-scan";

const here = fileURLToPath(new URL(".", import.meta.url));
const KNOBS = [
  "fan-out",
  "monitored-run",
  "await-terminal",
  "batch-window",
] as const;

const files = sourceFiles(`${here}flow/`);

describe("bare-flow knobs — every emitted Cmd is constructor-built", () => {
  const result = scan(files);

  it("reads every knob folder", () => {
    for (const knob of KNOBS) {
      expect(files.some(([file]) => file.startsWith(`${knob}/`))).toBe(true);
    }
  });

  it("declares each Cmd the knobs emit through Cmd.define", () => {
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
          'return { _tag: "flush_batch", batch };',
          '/* prose quoting { _tag: "flush_batch" } is not a hit */',
          'interface Old extends Cmd<"flush_batch"> {}',
          'const flush = Cmd.define("flush_batch", { input: batchSchema });',
        ].join("\n"),
      ],
    ]);
    expect(drifted.literals).toEqual([
      { file: "drifted.ts", line: 1, name: "flush_batch" },
    ]);
    expect(drifted.handTypes).toEqual([
      { file: "drifted.ts", line: 3, name: "flush_batch" },
    ]);
  });
});
