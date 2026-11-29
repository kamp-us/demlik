import { entryExportPresetNames } from "../kinds/presets.js";
import { flag } from "./row.js";

export const edges = flag({
  kind: "option",
  flag: "--edges",
  help: "run the opt-in edge pass (calls/calledBy/importedBy/chain + edge smells)",
  implies: ["edges"],
});

export const headers = flag({
  kind: "option",
  flag: "--headers",
  help: "give each function node a `header`: its declaration header as written, from where its startLine places it (export and modifiers included) to the last token before its body (an arrow's ends on =>), no leading comment, plus its overload signatures with their start lines (overloads are never nodes); absent without the flag",
  implies: ["headers"],
});

export const deep = flag({
  kind: "option",
  flag: "--deep",
  help: "edge pass over the whole monorepo (cross-package callers; implies --edges)",
  implies: ["deep"],
});

export const thresholds = flag({
  kind: "option",
  flag: "--thresholds <file>",
  help: "JSON file of partial threshold overrides merged over defaults",
});

export const nodeKinds = flag({
  kind: "option",
  flag: "--node-kinds <file>",
  help: "JSON file of node-kind rule overrides merged over defaults",
});

export const entryPreset = flag({
  kind: "option",
  flag: "--entry-preset <name>",
  help: `turn on a built-in entrypoint-export preset (${entryExportPresetNames().join(" | ")}) even where the package does not depend on its framework; repeatable`,
  collect: true,
});

export const reason = flag({
  kind: "option",
  flag: "--reason <text>",
  help: "with --boundaries --accept-crossings: why these crossings stay; with --unreachable --accept-dead: why these unreachable exports stay; with --accept-smells: why these smells stay; with --api --accept-api: why these public names are published; with --api --api-docs --accept-api-docs: why these declarations stay out of shape",
  // The modes that judge a reason themselves: each refuses one it was not asked to record.
  needs: {
    any: ["boundaries", "unreachable", "acceptSmells", "api"],
    // Name the accepting forms, while their owning modes check the acceptance flags.
    says: "--reason only rides --boundaries --accept-crossings, --unreachable --accept-dead, --accept-smells or --api --accept-api; nothing was written.",
  },
});

export const pretty = flag({
  kind: "option",
  flag: "--pretty",
  help: "pretty-print JSON output",
});

export const json = flag({
  kind: "option",
  flag: "--json",
  help: "force JSON output on a view command",
});

export const out = flag({
  kind: "option",
  flag: "--out <file>",
  help: "write the view output to <file> directly (banner-safe); default is stdout",
});
