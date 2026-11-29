import { type Face, PASS_NEEDS, type Pass, type Prepared, type RowShape } from "./row.js";
import { FLAGS, type Key } from "./table.js";

// The table read as data: one entry per flag, in the order a run answers.
type Row = RowShape<Key> & { readonly flag: string };
export type Entry = { readonly key: Key; readonly row: Row };

export const ENTRIES: readonly Entry[] = (Object.entries(FLAGS) as [Key, Row][]).map(
  ([key, row]) => ({ key, row }),
);

export const flagName = (row: Row): string => row.flag.split(" ")[0] ?? row.flag;

const nameOf = (key: Key, withValue = false): string => {
  const entry = ENTRIES.find((candidate) => candidate.key === key);
  if (entry === undefined) return key;
  return withValue ? entry.row.flag : flagName(entry.row);
};

const join = (words: readonly string[], last: "and" | "or"): string =>
  words.length < 2
    ? words.join("")
    : `${words.slice(0, -1).join(", ")} ${last} ${words[words.length - 1]}`;

type GateEntry = Entry & { readonly row: Extract<Row, { readonly kind: "gate" }> };
type ReportEntry = Entry & { readonly row: Extract<Row, { readonly kind: "report" | "view" }> };
const isGate = (entry: Entry): entry is GateEntry => entry.row.kind === "gate";
const isReport = (entry: Entry): entry is ReportEntry =>
  entry.row.kind === "report" || entry.row.kind === "view";

const firsts = ENTRIES.filter(isGate).filter(({ row }) => row.first === true);
const fallbacks = ENTRIES.filter(isGate).filter(({ row }) => row.fallback === true);
const named = ENTRIES.filter(isGate).filter(
  ({ row }) => row.first !== true && row.fallback !== true,
);
const gateless = ENTRIES.filter(isReport).filter(({ row }) => row.gateless === true);
const familyOf = (family: string): readonly ReportEntry[] =>
  ENTRIES.filter(isReport).filter(({ row }) => row.family === family);

// The flags that arm a named gate: given, they turn every named gate beside them into a gate.
const ARMING: ReadonlySet<Key> = new Set(
  named.flatMap(({ row }) => (row.armedBy === "always" ? [] : row.armedBy)),
);

// Every flag that selects or arms a gate: what a report may not ride beside.
const GATE_FLAGS: ReadonlySet<Key> = new Set([
  ...ARMING,
  ...named.filter(({ row }) => row.armedBy === "always").map(({ key }) => key),
  ...fallbacks.map(({ key }) => key),
]);

// A gate that is given and gates: always, or armed by a flag of the run (a flag arms every named
// gate beside it, so a run that arms two is refused, not run on one).
function armedGates(given: ReadonlySet<Key>): readonly GateEntry[] {
  const armed = [...ARMING].some((key) => given.has(key));
  return named.filter(({ key, row }) => given.has(key) && (row.armedBy === "always" || armed));
}

// The keys a flag needs one of, and the keys it needs all of.
function needed(needs: NonNullable<Row["needs"]>): {
  all: readonly Key[];
  any: readonly Key[] | null;
} {
  const { any } = needs;
  return {
    all: needs.all ?? [],
    any:
      any === undefined ? null : "family" in any ? familyOf(any.family).map(({ key }) => key) : any,
  };
}

function needsText(needs: NonNullable<Row["needs"]>, withValues: boolean): string {
  const { all, any } = needed(needs);
  const required = all.map((key) => nameOf(key, withValues)).join(" ");
  const alternatives = join(
    (any ?? []).map((key) => nameOf(key, withValues)),
    "or",
  );
  const choice = all.length > 0 && (any?.length ?? 0) > 1 ? `(${alternatives})` : alternatives;
  return [required, choice].filter(Boolean).join(" ");
}

function needRefusal(row: Row, needs: NonNullable<Row["needs"]>, ridesFirst: boolean): string {
  if (needs.says !== undefined) return needs.says;
  const family = needs.any !== undefined && "family" in needs.any;
  const verb = ridesFirst || family ? "needs" : "only rides";
  const suffix = family ? "" : "; nothing was written.";
  return `${flagName(row)} ${verb} ${needsText(needs, ridesFirst)}${suffix}`;
}

// A flag given without what it needs, in the table's order. A flag that rides a mode with a grammar
// of its own (--api) is refused before the gate check, like the rest of that grammar; every other is
// refused after the checks a run that gives it would meet first.
function unmetNeed(given: ReadonlySet<Key>, ridesFirst: boolean): string | null {
  const firstKeys = new Set(firsts.map(({ key }) => key));
  for (const { key, row } of ENTRIES) {
    const { needs } = row;
    if (!given.has(key) || needs === undefined) continue;
    const { all, any } = needed(needs);
    if (all.some((need) => firstKeys.has(need)) !== ridesFirst) continue;
    const met =
      all.every((need) => given.has(need)) && (any === null || any.some((need) => given.has(need)));
    if (met) continue;
    return needRefusal(row, needs, ridesFirst);
  }
  return null;
}

// The run answers with the first mode its flags reach, so a second gate would never run and the
// exit code would say nothing about it. Decided from the flags alone, before any ledger is read.
function oneGateRefusal(given: ReadonlySet<Key>): string | null {
  const gates = armedGates(given);
  const fallback = fallbacks.find(({ key }) => given.has(key));
  const gating = gates.length > 0 ? gates : fallback === undefined ? [] : [fallback];
  const without = gateless.filter(({ key }) => given.has(key));
  const clashes =
    gating.length > 1 ||
    (gating.length === 1 && without.length > 0) ||
    (without.some(({ row }) => row.exclusive === true) && without.length > 1);
  if (!clashes) return null;
  const got = [...without, ...gating].map(({ row }) => flagName(row)).join(", ");
  return `a run takes one gate, and ${join(
    gateless.map(({ row }) => flagName(row)),
    "and",
  )} run without one; got ${got}; no ledger was read or written.`;
}

// A duplication report is a report, never a gate: a gate flag beside it is refused, not run.
function duplicationRefusal(given: ReadonlySet<Key>): string | null {
  const requested = familyOf("duplication").filter(({ key }) => given.has(key));
  if (requested.length === 0 || ![...GATE_FLAGS].some((key) => given.has(key))) return null;
  const view = requested.find(({ row }) => row.kind === "view");
  if (view !== undefined) {
    return `${flagName(view.row)} is a planning view, never a gate; run gates separately`;
  }
  const needsTypes = (entry: Entry): boolean => entry.row.implies?.includes("typeChecker") === true;
  const typed = requested.some(needsTypes);
  const listed = familyOf("duplication").filter(
    (entry) => entry.row.kind === "report" && (typed || !needsTypes(entry)),
  );
  return `${join(
    listed.map(({ row }) => flagName(row)),
    "and",
  )} are reports; run gates separately`;
}

// A gate that takes no other named gate beside it, whether or not that one is armed.
function aloneRefusal(given: ReadonlySet<Key>): string | null {
  for (const { key, row } of fallbacks) {
    if (given.has(key) && row.alone !== undefined && named.some((entry) => given.has(entry.key))) {
      return row.alone.says;
    }
  }
  return null;
}

export type Decision =
  | { readonly kind: "refused"; readonly message: string }
  // `entry` is the mode that answers (none: the summary) and `face` how it answers. A standalone
  // mode reads no ledger, so it answers before any gate starts.
  | {
      readonly kind: "answer";
      readonly entry: Entry | null;
      readonly face: Face | null;
      readonly standalone: boolean;
    };

const answer = (entry: Entry | null, face: Face | null): Decision => ({
  kind: "answer",
  entry,
  face,
  standalone: entry !== null && isReport(entry) && entry.row.standalone === true,
});

// The face an ungated mode answers with.
function ungatedFace({ row }: Entry): Face | null {
  if (row.kind === "option") return null;
  return row.kind === "gate" ? (row.answer ?? row.gate) : row.answer;
}

// The refusals of a run that no mode with a grammar of its own answers, in the order they are met: the
// one-gate rule, a report beside a gate, a flag without what it needs, a gate that runs alone.
const refusalOf = (given: ReadonlySet<Key>): string | null =>
  oneGateRefusal(given) ??
  duplicationRefusal(given) ??
  unmetNeed(given, false) ??
  aloneRefusal(given);

// The mode a run answers with once nothing refuses it: an armed gate, the gate a plain --ci stands
// for, and last the first report or view given, in table order.
function answerOf(given: ReadonlySet<Key>): Decision {
  const gate = armedGates(given)[0] ?? fallbacks.find(({ key }) => given.has(key));
  if (gate !== undefined) return answer(gate, gate.row.gate);
  for (const entry of ENTRIES) {
    const face = given.has(entry.key) ? ungatedFace(entry) : null;
    if (face !== null) return answer(entry, face);
  }
  return answer(null, null);
}

// What a run of these flags does, decided from the flags alone: a refusal, or the mode that answers.
// A flag of a mode with a grammar of its own that is given without that mode is refused first, and that
// mode answers before any check.
export function decide(given: ReadonlySet<Key>): Decision {
  const stray = unmetNeed(given, true);
  if (stray !== null) return { kind: "refused", message: stray };
  const first = firsts.find(({ key }) => given.has(key));
  if (first !== undefined) {
    const face = first.row.gate;
    const refusal = first.row.refuse?.({ given });
    return refusal == null ? answer(first, face) : { kind: "refused", message: refusal };
  }
  const refusal = refusalOf(given);
  return refusal === null ? answerOf(given) : { kind: "refused", message: refusal };
}

// Every pass the flags given ask for, with the passes those stand on.
export function passesOf(given: ReadonlySet<Key>): ReadonlySet<Pass> {
  const wanted = new Set<Pass>();
  const add = (pass: Pass): void => {
    if (wanted.has(pass)) return;
    wanted.add(pass);
    for (const need of PASS_NEEDS[pass]) add(need);
  };
  for (const { key, row } of ENTRIES) {
    if (given.has(key)) for (const pass of row.implies ?? []) add(pass);
  }
  return wanted;
}

// The gates that read a ledger before the analysis, once each, in table order: a given gate starts
// whether or not it answers. A first mode owns its grammar and starts only its own face.
export function startFaces(given: ReadonlySet<Key>): readonly Prepared[] {
  const first = firsts.find(({ key }) => given.has(key));
  const entries = first === undefined ? ENTRIES.filter(({ key }) => given.has(key)) : [first];
  const faces = entries
    .filter(isGate)
    .map(({ row }) => row.gate)
    .filter((face): face is Prepared => face.phase === "prepared");
  return [...new Set(faces)];
}

// A flag that has no effect without the mode it rides, as a warning line, one per such flag.
export function ignoredWarnings(
  value: (key: Key) => unknown,
  given: ReadonlySet<Key>,
): readonly string[] {
  const lines: string[] = [];
  for (const { key, row } of ENTRIES) {
    const set = value(key);
    if (row.ignoredWithout === undefined || set === undefined || set === row.default) continue;
    if (row.ignoredWithout.some((mode) => given.has(mode))) continue;
    const modes = join(
      row.ignoredWithout.map((mode) => nameOf(mode)),
      "or",
    );
    lines.push(`warning: ${flagName(row)} ${String(set)} has no effect without ${modes}.`);
  }
  return lines;
}

// The sentence the --ci help ends on, read from the rows: which flags are gates, which arm them, and
// which modes run without one.
export function oneGateRule(): string {
  const names = (entries: readonly Entry[]): string[] => entries.map(({ row }) => flagName(row));
  const armingNames = [...ARMING].map((key) => nameOf(key));
  return `A run takes one gate: two of ${join(names(named), "and")} with ${join(armingNames, "or")}, or ${join(names(gateless), "or")} beside a gate, ${join(names(fallbacks), "or")}, exit 2`;
}
