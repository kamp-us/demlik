import { describe, expect, it } from "vitest";
import { type Ctx, defineFlags, type Face, flag } from "./row.js";
import type { Opts } from "./table.js";

// A mode is one row, and the compiler refuses the change until the row is complete. These cases are
// the proof: each `@ts-expect-error` is a row that must not compile, and the rows beside them must.
const answer = { phase: "own", run: (_ctx: Ctx): number => 0 } as const;

describe("a row of the table", () => {
  it("compiles when it gives every fact its kind needs", () => {
    const rows = defineFlags({
      hello: flag({ kind: "report", flag: "--hello", help: "say hello", answer }),
      loud: flag({
        kind: "option",
        flag: "--loud",
        help: "say it loud",
        needs: { all: ["hello"] },
      }),
      shout: flag({
        kind: "gate",
        flag: "--shout",
        help: "shout, and fail on a whisper",
        armedBy: ["loud"],
        gate: answer,
      }),
    });
    expect(Object.keys(rows)).toEqual(["hello", "loud", "shout"]);
  });

  it("does not compile a report with no runner", () => {
    // @ts-expect-error a report with no answer
    const row = flag({ kind: "report", flag: "--hello", help: "say hello" });
    expect(row.flag).toBe("--hello");
  });

  it("does not compile a gate that says nothing of what arms it", () => {
    // @ts-expect-error a gate with no armedBy
    const row = flag({ kind: "gate", flag: "--shout", help: "shout", gate: answer });
    expect(row.kind).toBe("gate");
  });

  it("does not compile a row with no help line", () => {
    // @ts-expect-error a row with no help
    const row = flag({ kind: "option", flag: "--loud" });
    expect(row.kind).toBe("option");
  });

  it("does not compile a row with no kind", () => {
    // @ts-expect-error a row that is not a gate, a report, a view or an option
    const row = flag({ flag: "--loud", help: "loud" });
    expect(row.flag).toBe("--loud");
  });

  it("does not compile a pass the table does not know", () => {
    const row = flag({
      kind: "report",
      flag: "--hello",
      help: "h",
      // @ts-expect-error a pass no row of PASS_NEEDS stands on
      implies: ["telepathy"],
      answer,
    });
    expect(row.flag).toBe("--hello");
  });

  it("allows a refusal only on a first gate row", () => {
    const refuse = (_flags: Pick<Ctx, "given">): string | null => null;
    const first = flag({
      kind: "gate",
      flag: "--hello",
      help: "hello",
      armedBy: "always",
      first: true,
      refuse,
      gate: answer,
    });
    // @ts-expect-error a gate with a refusal must declare first: true
    const ordinary = flag({
      kind: "gate",
      flag: "--hello",
      help: "h",
      armedBy: "always",
      refuse,
      gate: answer,
    });
    // @ts-expect-error reports cannot own a first-mode refusal
    const report = flag({ kind: "report", flag: "--hello", help: "h", refuse, answer });
    // @ts-expect-error options cannot own a first-mode refusal
    const option = flag({ kind: "option", flag: "--hello", help: "h", refuse });
    const nested = { ...answer, refuse };
    // @ts-expect-error the refusal belongs to the first row, not its face
    const face: Face = nested;
    expect(first.first).toBe(true);
    expect([ordinary, report, option, face]).toHaveLength(4);
  });
});

describe("the table", () => {
  it("does not compile a key that is not the camelCase of its flag", () => {
    // @ts-expect-error the key helloWorld names --hello-world
    const rows = defineFlags({ helloWorld: flag({ kind: "option", flag: "--hello", help: "h" }) });
    expect(Object.keys(rows)).toEqual(["helloWorld"]);
  });

  it("does not compile a row that needs a flag no row has", () => {
    const rows = defineFlags({
      // @ts-expect-error --nowhere is in no row
      hello: flag({ kind: "option", flag: "--hello", help: "h", needs: { all: ["nowhere"] } }),
    });
    expect(Object.keys(rows)).toEqual(["hello"]);
  });
});

describe("Opts is read from the rows", () => {
  it("types a switch, a value and an optional value as the flag text says", () => {
    const opts: Opts = {
      by: "rot",
      failOn: "high",
      hotspotsDays: "90",
      hotspotsLimit: "20",
      entryPreset: [],
    };
    const given: Opts = { ...opts, hexagon: true, blast: "id", spread: "name", ci: true };
    expect(given.spread).toBe("name");
    // @ts-expect-error a switch holds a boolean
    const wrongSwitch: Opts = { ...opts, hexagon: "yes" };
    // @ts-expect-error a flag that takes a value holds a string
    const wrongValue: Opts = { ...opts, blast: true };
    // @ts-expect-error a flag with a default is always there
    const noDefault: Opts = { hexagon: true };
    expect([wrongSwitch, wrongValue, noDefault]).toHaveLength(3);
  });
});
