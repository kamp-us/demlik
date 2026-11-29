import { describe, expect, it } from "vitest";
import { loadTable, teaSpecifier, teaSubpath } from "../src/rows.js";

describe("the table", () => {
  it("loads, one row per old import", () => {
    const table = loadTable();
    expect(table.rows.length).toBeGreaterThan(0);
    expect(table.lookup(".", "fromTimeout")?.to).toMatchObject({
      export: "Sub",
      member: "timeout",
    });
    expect(table.lookup(".", "notATeaName")).toBeUndefined();
  });

  it("has no row for the subpaths it never touches", () => {
    const table = loadTable();
    for (const row of table.rows) {
      expect(table.outOfScope.has(row.from.subpath)).toBe(false);
    }
  });

  it("refuses a row it cannot read, and two rows for one import", () => {
    const row = {
      from: { subpath: ".", name: "a" },
      to: { subpath: ".", export: "B" },
      goal: 1,
    };
    const file = (rows: unknown[]) => ({ outOfScope: [], kinds: {}, rows });
    expect(() => loadTable(file([{ ...row, kind: "sideways" }]))).toThrow(
      "unknown kind",
    );
    expect(() => loadTable(file([{ ...row, kind: "verb" }]))).toThrow(
      "to.call",
    );
    expect(() =>
      loadTable(
        file([
          { ...row, kind: "member" },
          { ...row, kind: "member" },
        ]),
      ),
    ).toThrow("two rows");
  });

  it("reads a tea specifier as a subpath, and back", () => {
    expect(teaSubpath("@demlik/tea")).toBe(".");
    expect(teaSubpath("@demlik/tea/flow")).toBe("./flow");
    expect(teaSubpath("@demlik/teapot")).toBeNull();
    expect(teaSpecifier("./testing/promise")).toBe(
      "@demlik/tea/testing/promise",
    );
    expect(teaSpecifier(".")).toBe("@demlik/tea");
  });
});
