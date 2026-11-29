import fs from "node:fs";
import type { Ctx } from "../modes/row.js";
import type { Key } from "../modes/table.js";
import { stableStringify } from "../render/json.js";
import type { Out } from "../run/out.js";
import { diffPublishedApi } from "./diff.js";
import { apiDocGapLine } from "./docs/gaps.js";
import { judgeApiDocs } from "./docs/judge.js";
import { readApiDocFacts } from "./docs/read.js";
import { apiDocsShape } from "./docs/shape.js";
import { apiDocsJson, renderApiDocs } from "./docs/text.js";
import { API_DOCS_LEDGER, docFindingsOf } from "./ledger/docs.js";
import { type ApiLedgerMode, runApiLedger } from "./ledger/gate.js";
import { API_LEDGER, publishedNamesOf } from "./ledger/names.js";
import { ApiInputError } from "./map.js";
import { readChangesetsSince } from "./ratchet/changesets.js";
import { bumpPolicy } from "./ratchet/policy.js";
import { renderApiRatchet } from "./ratchet/text.js";
import { apiChanges, ratchetApiDiff } from "./ratchet/verdict.js";
import { readMeasuredApi, readPublishedApi } from "./view.js";

const OUTPUT_COMPANIONS: readonly Key[] = ["json", "pretty", "out"];

// The flags `--api` combines with (SPEC §13.6); any other flag given on the command line exits 2.
const API_COMPANIONS: ReadonlySet<Key> = new Set<Key>([
  "api",
  "apiBase",
  "apiPolicy",
  ...OUTPUT_COMPANIONS,
]);

export type ApiRun = Out & {
  readonly rootAbsolute: string;
  readonly mapFile: string;
  // `--api-base`: when set, the run diffs against this rev instead of printing the view.
  readonly base: string | undefined;
  // `--api-policy`: when set, the run judges the diff against this policy instead of printing it.
  readonly policyFile: string | undefined;
  // Every option the command line itself gave, by its attribute name.
  readonly given: readonly Key[];
};

// The mode's flags as the command line gave them.
export type ApiFlags = {
  readonly apiDocs?: string;
  readonly apiBase?: string;
  readonly apiPolicy?: string;
  readonly acceptApi?: boolean;
  readonly acceptApiDocs?: boolean;
  readonly ci?: boolean;
  readonly reason?: string;
};

type ApiHost = Omit<ApiRun, "mapFile" | "base" | "policyFile">;
type ApiOutcome = { readonly payload: string; readonly code: number };

// The flags the API ledger (SPEC §13.6) combines with; a base or a policy is the ratchet's input and
// has no place in it.
const LEDGER_COMPANIONS: ReadonlySet<Key> = new Set<Key>([
  "api",
  "ci",
  "acceptApi",
  "reason",
  ...OUTPUT_COMPANIONS,
]);

function readJsonFile(file: string, what: string): unknown {
  let raw: string;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch {
    throw new ApiInputError(`cannot read ${what} "${file}"`);
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw new ApiInputError(`${what} "${file}" is not valid JSON`);
  }
}

const flagOf = (attribute: string): string =>
  `--${attribute.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;

function strayFlags(given: readonly Key[], companions: ReadonlySet<Key>): string | undefined {
  const stray = given.filter((attribute) => !companions.has(attribute));
  return stray.length === 0 ? undefined : stray.map(flagOf).join(", ");
}

// The ratchet (SPEC §13.5): the diff, the package's changesets since the diff's base, and the
// verdict. The policy is parsed before the diff runs, so a bad one is refused before any emit.
async function ratchet(
  run: ApiRun,
  map: unknown,
  base: string,
  policyFile: string,
): Promise<ApiOutcome> {
  const policy = bumpPolicy(readJsonFile(policyFile, "bump policy"));
  const diff = await diffPublishedApi(run.rootAbsolute, map, base);
  const verdict = ratchetApiDiff(diff, policy, readChangesetsSince(run.rootAbsolute, diff.base));
  const payload = run.json
    ? `${stableStringify(verdict, run.pretty)}\n`
    : renderApiRatchet(verdict, { changes: apiChanges(diff).length, callout: policy.callout });
  return { payload, code: verdict.passed ? 0 : 1 };
}

async function outcomeOf(run: ApiRun): Promise<ApiOutcome> {
  const map = readJsonFile(run.mapFile, "API map");
  if (run.base !== undefined && run.policyFile !== undefined) {
    return ratchet(run, map, run.base, run.policyFile);
  }
  const result =
    run.base === undefined
      ? await readPublishedApi(run.rootAbsolute, map)
      : await diffPublishedApi(run.rootAbsolute, map, run.base);
  return { payload: `${stableStringify(result, run.pretty)}\n`, code: 0 };
}

export const API_CRASH_EXIT = 3;

// One line for whatever was thrown: an error's message can span several.
const crashLine = (error: unknown): string =>
  `unexpected error: ${(error instanceof Error ? error.message : String(error)).replace(/\s+/g, " ").trim()}`;

// Resolves to the exit code: `outcome`'s own, 2 on a refused input, and `API_CRASH_EXIT` on any
// other error, so it never rejects and a crash never reads as Node's exit 1, a gate's miss.
async function settle(
  run: Pick<ApiRun, "emit" | "report">,
  outcome: () => Promise<ApiOutcome>,
): Promise<number> {
  try {
    const { payload, code } = await outcome();
    run.emit(payload);
    return code;
  } catch (error) {
    if (error instanceof ApiInputError) {
      run.report(error.message);
      return 2;
    }
    run.report(crashLine(error));
    return API_CRASH_EXIT;
  }
}

// A base or a policy names the ratchet's run, whose refusal of every other flag stands as it was.
const ownCompanions = (run: ApiRun): string =>
  run.base === undefined && run.policyFile === undefined
    ? "--api-base, --api-policy, --ci, --accept-api, --json, --pretty and --out"
    : "--api-base, --api-policy, --json, --pretty and --out";

// A thin caller of the `@demlik/code-graph/api` exports: it holds no logic of its own beyond
// reading the map and policy files and refusing flags the mode does not take.
export async function runApiView(run: ApiRun): Promise<number> {
  const stray = strayFlags(run.given, API_COMPANIONS);
  if (stray !== undefined) {
    run.report(`--api takes only ${ownCompanions(run)}; got ${stray}`);
    return 2;
  }
  if (run.policyFile !== undefined && run.base === undefined) {
    run.report("--api-policy needs --api-base <rev>");
    return 2;
  }
  return settle(run, () => outcomeOf(run));
}

type LedgerModeRead =
  | { readonly kind: "refused"; readonly message: string }
  | { readonly kind: "mode"; readonly mode: ApiLedgerMode };

const refused = (message: string): LedgerModeRead => ({
  kind: "refused",
  message: `${message}; nothing was written.`,
});

// How one ledger gate is asked for on the command line: the flags its `--ci` rides, its accept
// flag, whether this run gave that flag, and every flag it combines with.
type LedgerRequest = {
  readonly rides: string;
  readonly acceptFlag: string;
  readonly accepting: boolean;
  readonly companions: ReadonlySet<Key>;
};

const API_LEDGER_REQUEST = {
  rides: "--api",
  acceptFlag: API_LEDGER.acceptFlag,
  companions: LEDGER_COMPANIONS,
} satisfies Omit<LedgerRequest, "accepting">;

function ledgerFlagRefusal(
  given: readonly Key[],
  { rides, acceptFlag, companions }: Omit<LedgerRequest, "accepting">,
): string | null {
  const stray = strayFlags(given, companions);
  return stray === undefined
    ? null
    : `${rides} --ci and ${rides} ${acceptFlag} take only --json, --pretty and --out; got ${stray}; nothing was written.`;
}

// What the flags ask of a ledger gate, decided before any file is read.
function ledgerModeOf(
  flags: ApiFlags,
  given: readonly Key[],
  { rides, acceptFlag, accepting, companions }: LedgerRequest,
): LedgerModeRead {
  const refusal = ledgerFlagRefusal(given, { rides, acceptFlag, companions });
  if (refusal !== null) return { kind: "refused", message: refusal };
  if (!accepting) {
    return flags.reason === undefined
      ? { kind: "mode", mode: { kind: "check" } }
      : refused(`--reason only rides \`${rides} ${acceptFlag}\``);
  }
  if (flags.ci === true) return refused(`pass one of --ci, ${acceptFlag} with ${rides}`);
  const reason = flags.reason?.trim() ?? "";
  if (reason === "") return refused(`\`${acceptFlag}\` needs a non-empty \`--reason "<why>"\``);
  return { kind: "mode", mode: { kind: "accept", reason } };
}

// One ledger gate's run: its mode from the flags, then `gated` with that mode, settled.
function runGateFlags(
  request: LedgerRequest,
  flags: ApiFlags,
  host: ApiHost,
  gated: (mode: ApiLedgerMode) => Promise<ApiOutcome>,
): Promise<number> {
  const read = ledgerModeOf(flags, host.given, request);
  if (read.kind === "refused") {
    host.report(read.message);
    return Promise.resolve(2);
  }
  return settle(host, () => gated(read.mode));
}

function runLedgerFlags(mapFile: string, flags: ApiFlags, host: ApiHost): Promise<number> {
  const request: LedgerRequest = {
    ...API_LEDGER_REQUEST,
    accepting: flags.acceptApi === true,
  };
  return runGateFlags(request, flags, host, (mode) => {
    const map = readJsonFile(mapFile, "API map");
    return runApiLedger(API_LEDGER, { ...host, mode }, async (scope, repoRoot) =>
      publishedNamesOf(scope, await readMeasuredApi(host.rootAbsolute, map, { repoRoot })),
    );
  });
}

const asksForLedger = (given: ReadonlySet<Key>): boolean =>
  (given.has("ci") || given.has("acceptApi")) && !given.has("apiBase") && !given.has("apiPolicy");

export function apiGateRefusal({ given }: Pick<Ctx, "given">): string | null {
  return !given.has("apiDocs") && asksForLedger(given)
    ? ledgerFlagRefusal([...given], API_LEDGER_REQUEST)
    : null;
}

const DOCS_COMPANIONS: ReadonlySet<Key> = new Set<Key>([
  "api",
  "apiDocs",
  "ci",
  "acceptApiDocs",
  ...OUTPUT_COMPANIONS,
]);

const DOCS_LEDGER_COMPANIONS: ReadonlySet<Key> = new Set<Key>([...DOCS_COMPANIONS, "reason"]);

// The doc report of the package with the caller's shape, each gap of its read warned about on
// stderr. The shape is read first, so a bad one is refused before a ledger or the map is.
function docsReader(mapFile: string, shapeFile: string, host: ApiHost) {
  const shape = apiDocsShape(readJsonFile(shapeFile, "API docs shape"));
  return (options: { readonly repoRoot?: string } = {}) => {
    const map = readJsonFile(mapFile, "API map");
    const { facts, gaps } = readApiDocFacts(host.rootAbsolute, map, options);
    for (const gap of gaps) process.stderr.write(`${apiDocGapLine(gap)}\n`);
    return { report: judgeApiDocs(facts, shape), gaps };
  };
}

function runDocsFlags(
  mapFile: string,
  shapeFile: string,
  flags: ApiFlags,
  host: ApiHost,
): Promise<number> {
  if (flags.ci === true || flags.acceptApiDocs === true) {
    const request: LedgerRequest = {
      rides: "--api --api-docs",
      acceptFlag: API_DOCS_LEDGER.acceptFlag,
      accepting: flags.acceptApiDocs === true,
      companions: DOCS_LEDGER_COMPANIONS,
    };
    return runGateFlags(request, flags, host, (mode) => {
      const read = docsReader(mapFile, shapeFile, host);
      return runApiLedger(API_DOCS_LEDGER, { ...host, mode }, (scope, repoRoot) => {
        const { report, gaps } = read({ repoRoot });
        return docFindingsOf(scope, report, gaps);
      });
    });
  }
  const stray = strayFlags(host.given, DOCS_COMPANIONS);
  if (stray !== undefined) {
    host.report(
      `--api --api-docs take only --ci, --accept-api-docs, --json, --pretty and --out; got ${stray}`,
    );
    return Promise.resolve(2);
  }
  return settle(host, async () => {
    const { report, gaps } = docsReader(mapFile, shapeFile, host)();
    const payload = host.json ? apiDocsJson(report, gaps, host.pretty) : renderApiDocs(report);
    return { payload, code: 0 };
  });
}

// The command line's entry to the mode, once `--api <map>` is given: the run's exit code. The flags
// the mode's own flags ride are refused before this, by the rows that name them (modes/table.ts).
export function runApiFlags(mapFile: string, flags: ApiFlags, host: ApiHost): Promise<number> {
  if (flags.apiDocs !== undefined) {
    return runDocsFlags(mapFile, flags.apiDocs, flags, host);
  }
  if (asksForLedger(new Set(host.given))) return runLedgerFlags(mapFile, flags, host);
  return runApiView({
    ...host,
    mapFile,
    base: flags.apiBase,
    policyFile: flags.apiPolicy,
  });
}
