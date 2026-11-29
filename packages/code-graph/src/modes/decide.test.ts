import { describe, expect, it } from "vitest";
import { defineProgram } from "../cli.js";
import { decide, ENTRIES, flagName, oneGateRule, passesOf, startFaces } from "./decide.js";
import type { Key } from "./table.js";

// What a run of these flags does, decided from the flags alone: no process, no repo, no ledger.
const given = (...keys: Key[]): ReadonlySet<Key> => new Set(keys);
const refusal = (...keys: Key[]): string | null => {
  const decision = decide(given(...keys));
  return decision.kind === "refused" ? decision.message : null;
};
const winner = (...keys: Key[]): Key | null => {
  const decision = decide(given(...keys));
  if (decision.kind === "refused") throw new Error(decision.message);
  return decision.entry === null ? null : decision.entry.key;
};
const flagOf = (key: Key): string =>
  flagName(ENTRIES.find((entry) => entry.key === key)?.row ?? ENTRIES[0].row);

const GATES = [
  "layers",
  "boundaries",
  "comments",
  "collapse",
  "unreachable",
] as const satisfies readonly Key[];
const GATELESS = ["hexagon", "owners", "envKeys"] as const satisfies readonly Key[];
const pairs = GATES.flatMap((first, at) =>
  GATES.slice(at + 1).map((second) => [first, second] as const),
);

// A refused run names each flag it refuses, in the order the table lists them, on one line.
const expectGotRefusal = (message: string | null, named: readonly Key[]): void => {
  expect(message).not.toBeNull();
  expect(message).toContain("a run takes one gate");
  expect(message).toContain(`got ${named.map(flagOf).join(", ")};`);
  expect(message).not.toContain("\n");
};

describe("a command that names several gates is refused", () => {
  it("refuses every one of the ten pairs", () => {
    expect(pairs).toHaveLength(10);
    for (const [first, second] of pairs) {
      expectGotRefusal(refusal(first, second, "ci"), [first, second]);
    }
  });

  it("refuses all five at once, and each pair beside the other flags that arm a gate", () => {
    expectGotRefusal(refusal(...GATES, "ci"), GATES);
    expectGotRefusal(refusal("comments", "collapse", "writeCeilings"), ["comments", "collapse"]);
    expectGotRefusal(refusal("unreachable", "acceptDead", "boundaries", "reason"), [
      "boundaries",
      "unreachable",
    ]);
    expectGotRefusal(refusal("boundaries", "comments", "acceptCrossings", "reason"), [
      "boundaries",
      "comments",
    ]);
  });

  it("counts --layers without any arming flag, and a report beside a gate as no second gate", () => {
    expectGotRefusal(refusal("layers", "boundaries", "ci"), ["layers", "boundaries"]);
    expect(refusal("layers", "comments")).toBeNull();
    expect(winner("layers", "comments")).toBe("layers");
    expect(refusal("cycles", "kinds")).toBeNull();
  });

  it("does not read a --ci riding one named gate as a second gate", () => {
    for (const gate of GATES) expect(winner(gate, "ci")).toBe(gate);
  });

  it("keeps the one-gate refusal before a missing ride", () => {
    expectGotRefusal(refusal("layers", "hexagon", "acceptDead", "reason"), ["hexagon", "layers"]);
  });

  it("declares --write-ceilings as arming --boundaries", () => {
    expect(decide(given("boundaries", "writeCeilings"))).toMatchObject({
      kind: "answer",
      entry: {
        key: "boundaries",
        row: { kind: "gate", armedBy: expect.arrayContaining(["writeCeilings"]) },
      },
    });
  });
});

describe("--hexagon, --owners and --env-keys run without a gate", () => {
  it.each(GATELESS)("%s is refused beside any gate, plain --ci or --accept-smells", (mode) => {
    for (const gate of GATES) expectGotRefusal(refusal(mode, gate, "ci"), [mode, gate]);
    expectGotRefusal(refusal(mode, "ci"), [mode, "ci"]);
    expectGotRefusal(refusal(mode, "acceptSmells", "reason"), [mode, "acceptSmells"]);
  });

  it("refuses --owners beside --hexagon and --env-keys, and says so in table order", () => {
    expectGotRefusal(refusal("owners", "hexagon"), ["hexagon", "owners"]);
    expectGotRefusal(refusal("owners", "envKeys"), ["owners", "envKeys"]);
    expectGotRefusal(refusal("owners", "hexagon", "envKeys"), ["hexagon", "owners", "envKeys"]);
  });

  it("refuses --owners beside the writes that arm --boundaries", () => {
    expectGotRefusal(refusal("owners", "boundaries", "acceptCrossings", "reason"), [
      "owners",
      "boundaries",
    ]);
  });

  it("leaves --hexagon and --env-keys together, each on its own, and beside an unarmed report", () => {
    expect(winner("hexagon", "envKeys")).toBe("hexagon");
    expect(winner("envKeys")).toBe("envKeys");
    expect(winner("owners")).toBe("owners");
    expect(winner("owners", "boundaries")).toBe("owners");
  });

  it("names every one of them in the rule the --ci help states", () => {
    const rule = oneGateRule();
    for (const mode of GATELESS) expect(rule).toContain(flagOf(mode));
    for (const gate of GATES) expect(rule).toContain(flagOf(gate));
    const help = defineProgram().helpInformation().replace(/\s+/g, " ");
    expect(help).toContain(rule);
  });
});

describe("a report of the duplication family is refused beside a gate flag", () => {
  const REPORTS = ["clones", "clumps"] as const;
  const TYPED = ["builders", "twins", "branches"] as const;

  it("names the reports a run of its kind could have asked for", () => {
    for (const view of REPORTS) {
      expect(refusal(view, "ci")).toBe("--clones and --clumps are reports; run gates separately");
    }
    for (const view of TYPED) {
      expect(refusal(view, "layers")).toBe(
        "--clones, --clumps, --builders, --twins and --branches are reports; run gates separately",
      );
    }
    expect(refusal("spread", "ci")).toBe(
      "--spread is a planning view, never a gate; run gates separately",
    );
  });

  it("lets a report ride a gate that is not armed, and a gate flag ride no report", () => {
    expect(winner("clones", "boundaries")).toBe("boundaries");
    expect(winner("clones")).toBe("clones");
    expect(winner("ci", "cycles")).toBe("ci");
  });

  it("keeps the duplication refusal before a missing ride", () => {
    expect(refusal("clones", "writeCeilings")).toBe(
      "--clones and --clumps are reports; run gates separately",
    );
  });
});

describe("a flag given without the mode it rides is refused, and says so", () => {
  const messages = {
    acceptCrossings: "--accept-crossings only rides --boundaries; nothing was written.",
    writeCeilings: "--write-ceilings only rides --comments or --collapse; nothing was written.",
    reason:
      "--reason only rides --boundaries --accept-crossings, --unreachable --accept-dead, --accept-smells or --api --accept-api; nothing was written.",
  };

  it.each([
    ["--accept-crossings", ["acceptCrossings", "reason"]],
    ["--write-ceilings", ["writeCeilings"]],
    ["--reason", ["reason"]],
  ] as const)("%s alone", (_flag, keys) => {
    const message = refusal(...keys);
    expect(message).toContain(_flag);
    expect(message).toContain("nothing was written");
  });

  it("refuses each of them beside a mode that does not take it", () => {
    for (const other of ["comments", "envKeys", "layers", "hexagon", "smells"] as const) {
      expect(refusal("acceptCrossings", "reason", other), other).toBe(messages.acceptCrossings);
      expect(refusal("reason", other), other).toBe(messages.reason);
    }
    for (const other of ["envKeys", "layers", "hexagon", "smells", "unreachable"] as const) {
      expect(refusal("writeCeilings", other), other).toBe(messages.writeCeilings);
    }
  });

  it("lets each ride the mode it belongs to", () => {
    expect(winner("boundaries", "acceptCrossings", "reason")).toBe("boundaries");
    expect(winner("comments", "writeCeilings")).toBe("comments");
    expect(winner("collapse", "writeCeilings")).toBe("collapse");
    expect(winner("unreachable", "acceptDead", "reason")).toBe("unreachable");
    expect(winner("acceptSmells", "reason")).toBe("acceptSmells");
  });

  it("refuses --ci --reason without an accepting mode", () => {
    expect(refusal("ci", "reason")).toBe(messages.reason);
  });

  it("leaves --boundaries --write-ceilings to the line the boundary gate already gives", () => {
    expect(refusal("boundaries", "writeCeilings")).toBeNull();
  });

  it("keeps the lines of the refusals that were there before", () => {
    expect(refusal("acceptDead", "reason")).toBe(
      "--accept-dead only rides --unreachable; nothing was written.",
    );
    expect(refusal("deadOnly")).toBe(
      "--dead-only only rides --unreachable --ci; nothing was written.",
    );
    expect(refusal("unreachable", "deadOnly")).toBe(
      "--dead-only only rides --unreachable --ci; nothing was written.",
    );
    expect(refusal("acceptApi", "reason")).toBe(
      "--accept-api needs --api <map>; nothing was written.",
    );
    expect(refusal("apiBase")).toBe("--api-base needs --api <map>");
    expect(refusal("duplicationConfig")).toBe(
      "--duplication-config needs --clones, --clumps, --builders, --twins, --branches or --spread",
    );
  });

  it("refuses a flag of a mode with its own grammar before the gate check", () => {
    expect(refusal("apiDocs", "layers", "comments", "ci")).toBe(
      "--api-docs needs --api <map>; nothing was written.",
    );
    expect(winner("api", "layers", "comments")).toBe("api");
  });

  it.each([
    "ci",
    "acceptApi",
  ] as const)("keeps the API's own refusal before --unreachable beside %s", (arming) => {
    expect(decide(given("api", arming, "unreachable", "reason"))).toEqual({
      kind: "refused",
      message:
        "--api --ci and --api --accept-api take only --json, --pretty and --out; got --unreachable; nothing was written.",
    });
    expect(startFaces(given("api", arming, "unreachable", "reason"))).toEqual([]);
  });

  it("states each refusal with the flag it is about and the flags it needs", () => {
    for (const { key, row } of ENTRIES) {
      const { needs } = row;
      if (needs === undefined) continue;
      const says = refusal(key) ?? "";
      expect(says, key).toContain(flagName(row));
      for (const need of needs.all ?? [])
        expect(says, `${key} names ${need}`).toContain(flagOf(need));
      const any = needs.any;
      if (any === undefined) continue;
      const alternatives =
        "family" in any
          ? ENTRIES.filter((entry) => "family" in entry.row && entry.row.family === any.family).map(
              (entry) => entry.key,
            )
          : any;
      for (const need of alternatives) {
        // This retired pair delegates to the boundary gate; the help retains that exception.
        const guidance = key === "writeCeilings" && need === "boundaries" ? row.help : says;
        expect(guidance, `${key} names alternative ${need}`).toContain(flagOf(need));
      }
    }
  });
});

describe("a gate that runs on its own is refused beside any other gate", () => {
  it("states every named gate in the line", () => {
    const row = ENTRIES.find((entry) => entry.key === "acceptSmells")?.row;
    const says = row?.kind === "gate" ? (row.alone?.says ?? "") : "";
    for (const gate of GATES) expect(says).toContain(flagOf(gate));
  });

  it("refuses --accept-smells beside a gate that is not armed", () => {
    for (const gate of GATES) {
      expect(refusal("acceptSmells", "reason", gate), gate).toContain(
        "--accept-smells runs on its own",
      );
    }
  });
});

describe("the mode that answers", () => {
  it.each([
    [["layers", "comments"], "layers"],
    [["boundaries", "comments"], "boundaries"],
    [["envKeys", "boundaries"], "boundaries"],
    [["envKeys", "comments"], "envKeys"],
    [["hexagon", "boundaries"], "hexagon"],
    [["html", "graph"], "html"],
    [["collapse", "html"], "html"],
    [["unreachable", "html"], "html"],
    [["unreachable", "ci", "html"], "unreachable"],
    [["ci", "html"], "ci"],
    [["cycles", "kinds"], "cycles"],
    [["kinds", "crossRuntime"], "kinds"],
    [["hotspots", "blast"], "hotspots"],
    [["plan", "smells", "tree"], "plan"],
    [["edges"], null],
    [[], null],
  ] as [Key[], Key | null][])("%j answers %s", (keys, expected) => {
    expect(winner(...keys)).toBe(expected);
  });

  it("answers an armed gate with its gate face and an unarmed one with its report face", () => {
    const face = (...keys: Key[]) => {
      const decision = decide(given(...keys));
      return decision.kind === "answer" ? decision.face?.phase : null;
    };
    expect(face("collapse", "ci")).toBe("own");
    expect(face("collapse")).toBe("graph");
    expect(face("unreachable", "ci")).toBe("prepared");
    expect(face("unreachable")).toBe("graph");
  });

  it("starts the gates that read a ledger once each, whether or not they answer", () => {
    expect(startFaces(given("ci", "acceptSmells", "reason"))).toHaveLength(1);
    expect(startFaces(given("unreachable", "ci", "cycles"))).toHaveLength(2);
    expect(startFaces(given("cycles"))).toHaveLength(0);
  });
});

describe("what a run asks of the analysis", () => {
  const passes = (...keys: Key[]): string[] => [...passesOf(given(...keys))].sort();

  it("names the pass a mode asks for and the passes it stands on", () => {
    expect(passes("cycles")).toEqual(["edges"]);
    expect(passes("kinds")).toEqual(["crossRuntime", "edges", "kinds"]);
    expect(passes("unreachable")).toEqual(["crossRuntime", "edges", "kinds", "reach"]);
    expect(passes("clusters")).toEqual(["clusters", "crossRuntime", "edges"]);
    expect(passes("deep")).toEqual(["deep", "edges"]);
    expect(passes("data", "headers")).toEqual(["data", "headers"]);
    expect(passes("graph")).toEqual([]);
  });

  it("adds up what every flag given asks, whichever of them answers", () => {
    expect(passes("graph", "kinds")).toEqual(["crossRuntime", "edges", "kinds"]);
    expect(passes("builders")).toEqual(["typeChecker"]);
    expect(passes("collapse")).toEqual(["crossRuntime", "edges", "kinds"]);
  });
});

describe("the program Commander parses is the table", () => {
  const program = defineProgram();

  it("declares one option per row, under the key the row has", () => {
    expect(program.options.map((option) => option.attributeName())).toEqual(
      ENTRIES.map((entry) => entry.key),
    );
  });

  it("prints each row's help line", () => {
    const help = program.helpInformation().replace(/\s+/g, " ");
    for (const { row } of ENTRIES) {
      const line = row.help.replace("{one-gate rule}", oneGateRule()).replace(/\s+/g, " ");
      expect(help, row.flag).toContain(line);
    }
  });

  it("warns of a flag that has no effect without its mode, once", () => {
    expect(
      ENTRIES.filter((entry) => entry.row.ignoredWithout !== undefined).map((e) => e.key),
    ).toEqual(["by"]);
  });
});
