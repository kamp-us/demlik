import { describe, expect, it } from "vitest";
import { rewrite } from "../src/rewrite.js";
import { loadTable } from "../src/rows.js";

const table = loadTable();

describe("the file's own style", () => {
  it("writes a new import after the last one, with the file's line endings", () => {
    const source = [
      'import { appliedEffects, createAgentHost } from "@demlik/tea/do";',
      "",
      "export const a = appliedEffects();",
      "export const b = createAgentHost({});",
      "",
    ].join("\r\n");
    const out = rewrite(source, table).source;
    expect(out).toBe(
      [
        'import { idempotentEffect } from "@demlik/tea";',
        'import { agentHost } from "@demlik/tea/do";',
        "",
        "export const a = idempotentEffect.guard();",
        "export const b = agentHost({});",
        "",
      ].join("\r\n"),
    );
  });

  it("keeps a trailing comment and the text around an import it removes", () => {
    const source = [
      'import { applyCell } from "@demlik/tea"; // the verb',
      'import { machine } from "./machine.js";',
      "",
      "export const x = applyCell(machine, 1, 2);",
      "",
    ].join("\n");
    expect(rewrite(source, table).source).toBe(
      [
        " // the verb",
        'import { machine } from "./machine.js";',
        "",
        "export const x = machine.apply(1, 2);",
        "",
      ].join("\n"),
    );
  });

  it("leaves a call with a comment among its arguments for a hand edit", () => {
    const source = [
      'import { applyCell } from "@demlik/tea";',
      "declare const m: unknown;",
      "export const x = applyCell(m, /* the state */ 1, 2);",
      "",
    ].join("\n");
    const result = rewrite(source, table);
    expect(result.source).toBe(source);
    expect(result.handEdits).toEqual([
      { line: 3, reason: "`applyCell` has a comment among its arguments" },
    ]);
  });

  it("keeps the parentheses a sequence expression needs", () => {
    const source = [
      'import { foldMsgs } from "@demlik/tea";',
      "declare const m: unknown;",
      "declare let n: number;",
      "export const x = foldMsgs(m, (n++, n), []);",
      "",
    ].join("\n");
    expect(rewrite(source, table).source).toContain("m.fold((n++, n), [])");
  });
});
