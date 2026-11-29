import { acceptApi, acceptApiDocs, api, apiBase, apiDocs, apiPolicy } from "./api.js";
import {
  branches,
  builders,
  clones,
  clumps,
  duplicationConfig,
  spread,
  twins,
} from "./duplication.js";
import {
  acceptCrossings,
  acceptDead,
  acceptSmells,
  boundaries,
  boundaryRules,
  ci,
  collapse,
  collapseConfig,
  comments,
  deadOnly,
  failOn,
  layerRules,
  layers,
  max,
  unreachable,
  writeCeilings,
} from "./gates.js";
import {
  deep,
  edges,
  entryPreset,
  headers,
  json,
  nodeKinds,
  out,
  pretty,
  reason,
  thresholds,
} from "./options.js";
import {
  clusters,
  crossRuntime,
  cycles,
  data,
  envKeys,
  hexagon,
  hotspots,
  hotspotsDays,
  hotspotsLimit,
  hotspotsSince,
  interfaceWidth,
  kinds,
  owners,
  unguarded,
} from "./reports.js";
import { defineFlags } from "./row.js";
import { blast, by, file, find, graph, html, plan, smells, tree } from "./views.js";

// Every flag of the CLI, one row each, in the order a run answers: the first mode given wins, except
// that an armed gate answers before any report or view. The order is also the order `--help` lists.
export const FLAGS = defineFlags({
  api,
  acceptApiDocs,
  apiDocs,
  acceptApi,
  apiBase,
  apiPolicy,
  hexagon,
  owners,
  layers,
  layerRules,
  boundaries,
  acceptCrossings,
  boundaryRules,
  envKeys,
  comments,
  writeCeilings,
  html,
  graph,
  collapse,
  collapseConfig,
  clones,
  clumps,
  builders,
  twins,
  branches,
  spread,
  duplicationConfig,
  unreachable,
  acceptDead,
  deadOnly,
  unguarded,
  clusters,
  interfaceWidth,
  cycles,
  kinds,
  crossRuntime,
  data,
  hotspots,
  hotspotsDays,
  hotspotsSince,
  hotspotsLimit,
  blast,
  find,
  file,
  plan,
  by,
  smells,
  tree,
  ci,
  failOn,
  max,
  acceptSmells,
  edges,
  headers,
  deep,
  thresholds,
  nodeKinds,
  entryPreset,
  reason,
  pretty,
  json,
  out,
});

export type Key = keyof typeof FLAGS;

// What Commander reads from a flag's text: `<x>` takes a value, `[x]` may, none is a switch.
type ValueOf<F extends string> = F extends `${string}<${string}>`
  ? string
  : F extends `${string}[${string}]`
    ? string | boolean
    : boolean;

type Value<K extends Key> = (typeof FLAGS)[K] extends { readonly collect: true }
  ? string[]
  : ValueOf<(typeof FLAGS)[K]["flag"]>;

// A flag with a default is always there; the others are there when the command line gave them.
type Defaulted = {
  [K in Key]: (typeof FLAGS)[K] extends { readonly default: string } | { readonly collect: true }
    ? K
    : never;
}[Key];

export type Opts = { -readonly [K in Exclude<Key, Defaulted>]?: Value<K> } & {
  -readonly [K in Defaulted]: Value<K>;
};

// The flags of one family, and those of them that need the type checker.
type OfFamily<F extends string> = {
  [K in Key]: (typeof FLAGS)[K] extends { readonly family: F } ? K : never;
}[Key];
export type DuplicationView = OfFamily<"duplication">;
export type TypeView = {
  [K in DuplicationView]: (typeof FLAGS)[K] extends { readonly implies: readonly (infer P)[] }
    ? "typeChecker" extends P
      ? K
      : never
    : never;
}[DuplicationView];
