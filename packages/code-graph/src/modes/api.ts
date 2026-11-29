import { apiGateRefusal, runApiFlags } from "../api/cli.js";
import { type Ctx, type Face, flag } from "./row.js";

const apiFace: Face = {
  phase: "own",
  run: (ctx: Ctx): Promise<number> | number =>
    ctx.opts.api === undefined
      ? 0
      : runApiFlags(ctx.opts.api, ctx.opts, {
          ...ctx.out,
          rootAbsolute: ctx.rootAbsolute,
          given: [...ctx.given],
        }),
};

export const api = flag({
  kind: "gate",
  flag: "--api <map>",
  help: 'published-API view (SPEC §13): emit <path>\'s declarations with the pinned tsgo into a temp folder and print, per export subpath of the JSON map <map> ({ "<subpath>": { "entry": "<source file>", "tier"?: "<string>" } }), every published name with its declaration text and the text of the unpublished declarations it references; combines only with --api-base, --api-policy, --api-docs, --ci, --accept-api, --accept-api-docs, --json, --pretty and --out. With --ci, gates the published names against api-ledger.json at the repo root instead of gating smells, with no git base: fails on a name the ledger does not hold for this scope, and prunes this scope\'s entries whose name is gone',
  // Its own grammar (SPEC §13.6): `--api --ci` gates its ledger, `--api` alone only reads.
  armedBy: ["ci", "acceptApi", "acceptApiDocs"],
  first: true,
  refuse: apiGateRefusal,
  gate: apiFace,
});

export const apiDocs = flag({
  kind: "option",
  flag: "--api-docs <shape>",
  help: "with --api: report public declarations whose docs miss <shape>; with --ci, fail on a declaration with a finding api-docs-ledger.json does not hold for this scope, and prune entries whose declaration has no finding on a read with no gap",
  needs: { all: ["api"] },
});

export const acceptApi = flag({
  kind: "option",
  flag: "--accept-api",
  help: 'with --api: add every published name api-ledger.json does not hold yet for this scope (entries keyed by scope, subpath and name), each carrying --reason "<why>" (required); not with --ci',
  needs: { all: ["api"] },
});

export const acceptApiDocs = flag({
  kind: "option",
  flag: "--accept-api-docs",
  help: 'with --api --api-docs: add every declaration with a finding api-docs-ledger.json does not hold yet for this scope (entries keyed by scope, block, file and name), each carrying --reason "<why>" (required); not with --ci',
  needs: { all: ["api", "apiDocs"] },
});

export const apiPolicy = flag({
  kind: "option",
  flag: "--api-policy <file>",
  help: 'with --api --api-base: gate the diff on the package\'s changesets (SPEC §13.5). <file> is the caller\'s JSON bump policy ({ "callout": "<marker>", "tiers": { "<tier>": { "added" | "changed" | "removed": { "bump": "none" | "patch" | "minor" | "major", "callout"?: true | { "or": "<second marker>" } } } }, "default"?: <one tier\'s row> }); code-graph ships no policy of its own. The changesets that count are the .changeset/*.md files added since <rev> whose frontmatter names the package of <path>/package.json; the highest of their bumps is compared with the bump each changed name\'s tier and change kind needs, and a rule with a callout also needs a marker it accepts in a counted changeset\'s body. Prints one line on a pass, or one block per name that misses (name, subpath, tier, change kind, bump needed and found, before/after text); --json prints the verdict. Exits 0 on a pass, 1 on a miss, 2 on a tier with no policy row and no default',
  // The API grammar checks --api-base; retain the legacy guidance naming both inputs.
  needs: { all: ["api"], says: "--api-policy needs --api <map> --api-base <rev>" },
});

export const apiBase = flag({
  kind: "option",
  flag: "--api-base <rev>",
  help: "with --api: diff the published API against the commit <rev> names (SPEC §13.4) and print, per subpath, the added, removed and changed names with before/after text and tier; the base tree is read from git's objects into a temp folder, never into the checkout",
  // Retain the legacy short error without the acceptance flags' write promise.
  needs: { all: ["api"], says: "--api-base needs --api <map>" },
});
