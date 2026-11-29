import { existsSync, readdirSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { applyTransform } from "jscodeshift/src/testUtils";
import { describe, expect, it } from "vitest";
import * as oneExport from "../src/one-export.js";
import { rewrite } from "../src/rewrite.js";
import { loadTable } from "../src/rows.js";

// One folder per case under fixtures/: `input.ts` (or `.tsx`), the `expected` file the transform
// must write, and `hand-edits.txt`, one `line: reason` per place it must leave for a person.
// The folders are named for the rewrite kind they show.
const root = new URL("../fixtures/", import.meta.url).pathname;
const table = loadTable();

const cases = readdirSync(root, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => {
    const dir = join(root, entry.name);
    const input = readdirSync(dir).find((file) => file.startsWith("input."));
    if (input === undefined) throw new Error(`${entry.name}: no input file`);
    const extension = extname(input);
    const read = (name: string) => readFileSync(join(dir, name), "utf8");
    const edits = join(dir, "hand-edits.txt");
    return {
      name: entry.name,
      extension,
      input: read(input),
      expected: read(`expected${extension}`),
      handEdits: existsSync(edits) ? read("hand-edits.txt").trimEnd() : "",
    };
  });

const parserOf = (extension: string) => (extension === ".tsx" ? "tsx" : "ts");

describe("the one-export transform on fixtures", () => {
  for (const fixture of cases) {
    describe(fixture.name, () => {
      const parser = parserOf(fixture.extension);

      it("writes the expected file", () => {
        expect(rewrite(fixture.input, table, parser).source).toBe(
          fixture.expected,
        );
      });

      it("lists what it leaves for a hand edit", () => {
        const { handEdits } = rewrite(fixture.input, table, parser);
        expect(
          handEdits.map((edit) => `${edit.line}: ${edit.reason}`).join("\n"),
        ).toBe(fixture.handEdits);
      });

      it("changes nothing on a second run", () => {
        const again = rewrite(fixture.expected, table, parser);
        expect(again.source).toBe(fixture.expected);
        expect(again.imports + again.uses).toBe(0);
      });
    });
  }
});

describe("the transform as jscodeshift runs it", () => {
  it("is the default export of a module that names the tsx parser", () => {
    expect(oneExport.parser).toBe("tsx");
    const fixture = cases.find((one) => one.name === "member");
    if (fixture === undefined) throw new Error("no member fixture");
    const out = applyTransform(
      oneExport,
      {},
      { path: "input.ts", source: fixture.input },
      { parser: "tsx" },
    );
    expect(out).toBe(fixture.expected.trim());
  });
});
