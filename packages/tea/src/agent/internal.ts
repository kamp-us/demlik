/**
 * @demlik/tea/agent — the closure-free PURE reducer helpers.
 *
 * NOT part of the public `./agent` barrel: these are the reducer core's pure
 * conversation / state operations, factored OUT of the `createAgent` closure so
 * the factory module holds only the verbs that genuinely close over the composed
 * bricks (`run` / `config`). Each function here is
 * pure and generic over the same `R` param the closure fixes,
 * so the call sites inside `createAgent` read identically (TS infers the params
 * from the state argument). The barrel `index.ts` never re-exports this file, so
 * everything stays internal.
 */

import type { AgentCompactRunCmd } from "./compaction";
import type { AgentLlmRunCmd } from "./machine";
import type {
  AgentLifecycleNote,
  AgentState,
  AgentTurn,
  Conversation,
  ToolCall,
  TurnUsage,
} from "./types";

// Associate the live Cmd with its note for event projection without writing
// the prompt to State. Logged recovery reads its Cmd directly.
export const startedCommands = new WeakMap<
  Extract<AgentLifecycleNote, { kind: "brain_started" }>,
  AgentLlmRunCmd | AgentCompactRunCmd
>();

/** The running total before any turn has reported usage. */
export const NO_USAGE: TurnUsage = { inputTokens: 0, outputTokens: 0 };

/**
 * A fresh conversation entering the agentic loop — awaiting the first brain
 * call, with no context size yet. The run's usage total is not the
 * conversation's, so a fresh one carries none (#354).
 */
export function freshConversation<R>(): Conversation<R> {
  return {
    turns: [],
    toolRecords: [],
    nudges: [],
    turnCount: 0,
    awaiting: { kind: "llm" },
    contextTokens: null,
  };
}

/**
 * Sum two usage readings field by field. An optional count rides the sum only
 * when at least one side reported it, so a provider that never reports
 * reasoning tokens never grows a `reasoningTokens: 0`. PURE.
 */
export function addUsage(total: TurnUsage, turn: TurnUsage): TurnUsage {
  const optional = (key: "reasoningTokens" | "cachedInputTokens") =>
    total[key] === undefined && turn[key] === undefined
      ? {}
      : { [key]: (total[key] ?? 0) + (turn[key] ?? 0) };
  return {
    inputTokens: total.inputTokens + turn.inputTokens,
    outputTokens: total.outputTokens + turn.outputTokens,
    ...optional("reasoningTokens"),
    ...optional("cachedInputTokens"),
  };
}

/**
 * Fold one settled brain turn's usage into its two readings: add it to the
 * run's total, and make it the conversation's latest context size. A turn that
 * reported none leaves the total alone and CLEARS the context size — the size
 * the previous turn reported no longer describes the transcript, and a stale
 * reading is exactly what must never fire a size-based fold. PURE.
 */
export function withTurnUsage<R>(
  s: AgentState<R>,
  conv: Conversation<R>,
  turn: AgentTurn,
): readonly [TurnUsage, Conversation<R>] {
  const { usage } = turn;
  if (usage === undefined) return [s.usage, { ...conv, contextTokens: null }];
  return [
    addUsage(s.usage, usage),
    { ...conv, contextTokens: usage.inputTokens + usage.outputTokens },
  ];
}

/**
 * A conversation as a Model persisted before #354 may hold it: with the run's
 * total on it.
 */
type PersistedConversation<R> = Omit<
  Conversation<R>,
  "contextTokens" | "nudges"
> & {
  readonly contextTokens?: number | null;
  readonly nudges?: Conversation<R>["nudges"];
  readonly usage?: TurnUsage;
};

/**
 * A run slice persisted before 0.41, when the run kept a stage queue. Under
 * `defineAgent` the one running stage WAS the user's input.
 */
type PersistedRun = {
  readonly stepStates?: readonly {
    readonly status: string;
    readonly input: unknown;
  }[];
};

/**
 * The agent slice as a Model persisted before this release may hold it: with
 * the per-tool timeout / retry ladders and the list of refused `callId`s, both
 * of which it removed.
 */
type PersistedSlice = {
  readonly toolResilience?: unknown;
  readonly refusedCalls?: unknown;
  readonly lifecycle?: readonly object[];
};

/**
 * A call slice as a Model persisted before the agent owned its call slice may
 * hold it. Its calls carried the resilient-call's unused bricks (`circuit`,
 * `bucket`, `cache`, `clockMs` on the slice, `budget` on a running or waiting
 * call), and an in-flight call's input carried a `model` field that was always
 * `null` under `defineAgent`.
 */
type PersistedCalls = {
  readonly calls?: Readonly<Record<string, object | undefined>>;
};

const RETIRED_SLICE_KEYS = ["circuit", "bucket", "cache", "clockMs"] as const;

/** The call's input when it has one: only a running or waiting call does. */
function inputOf(call: object | undefined): object | null {
  const input = (call as { input?: unknown } | undefined)?.input;
  return typeof input === "object" ? input : null;
}

function holdsOldCall(call: object | undefined): boolean {
  const input = inputOf(call);
  return (
    (call !== undefined && "budget" in call) ||
    (input !== null && "model" in input)
  );
}

function holdsOldSlice(slice: PersistedCalls | undefined): boolean {
  return (
    slice !== undefined &&
    (RETIRED_SLICE_KEYS.some((key) => key in slice) ||
      Object.values(slice.calls ?? {}).some(holdsOldCall))
  );
}

/** The call without its `budget`, and its input without the `model` id. PURE. */
function currentCall(call: object | undefined): object | undefined {
  if (call === undefined || !holdsOldCall(call)) return call;
  const { budget: _budget, ...rest } = call as { budget?: unknown };
  const input = inputOf(rest);
  if (input === null || !("model" in input)) return rest;
  const { model: _model, ...kept } = input as { model?: unknown };
  return { ...rest, input: kept };
}

/** The slice with the retired bricks and the `model` id dropped. PURE. */
function currentSlice<S extends PersistedCalls>(slice: S): S {
  if (!holdsOldSlice(slice)) return slice;
  const {
    circuit: _circuit,
    bucket: _bucket,
    cache: _cache,
    clockMs: _clock,
    ...kept
  } = slice as S & Record<(typeof RETIRED_SLICE_KEYS)[number], unknown>;
  return {
    ...kept,
    calls: Object.fromEntries(
      Object.entries(slice.calls ?? {}).map(([key, call]) => [
        key,
        currentCall(call),
      ]),
    ),
  } as unknown as S;
}

/**
 * The tool ledger as a Model persisted before the agent owned it may hold it:
 * with the work-queue records and the wave bookkeeping of the fan-out it was
 * built on, none of which a one-batch ledger reads.
 */
const RETIRED_LEDGER_KEYS = [
  "items",
  "waveDoneFrom",
  "waveFailedFrom",
  "joined",
] as const;

function holdsOldLedger(ledger: object): boolean {
  return RETIRED_LEDGER_KEYS.some((key) => key in ledger);
}

/** The ledger without its retired keys. PURE. */
function currentLedger<L extends object>(ledger: L): L {
  if (!holdsOldLedger(ledger)) return ledger;
  const kept = { ...ledger } as Record<string, unknown>;
  for (const key of RETIRED_LEDGER_KEYS) delete kept[key];
  return kept as L;
}

function noteHoldsModelId(note: object): boolean {
  return "model" in note;
}

/** The note with the `model` field dropped. PURE. */
function dropNoteModelId<N extends object>(note: N): N {
  if (!noteHoldsModelId(note)) return note;
  const { model: _model, ...rest } = note as N & { model?: unknown };
  return rest as unknown as N;
}

/** The input an old Model kept as its running stage, or `null`. PURE. */
function legacyInput(run: PersistedRun): string | null {
  const stage = run.stepStates?.find((i) => i.status === "running")?.input;
  return typeof stage === "string" ? stage : null;
}

/**
 * The state rehydration guard, run on entry to every transition. The run's
 * total lives on `state.usage` and nowhere else; a Model persisted before that
 * held it on `conversation.usage`, and one persisted by 0.17.x held no usage at
 * all. This lifts an old conversation's total onto the run and drops the
 * conversation's copy, starts a total that was never kept from zero, and fills
 * in a missing context size as `null` and missing nudges as `[]`. A Model
 * persisted before 0.41 kept the user's input as its running stage; that moves
 * to `state.input` and the stage queue is dropped. The same Model carried a
 * `toolResilience` slice for per-tool timeouts and retries; it is dropped, and
 * a call that was waiting on one of those retries is simply re-fired by the
 * next `boot`, like any other call still in flight. A `refusedCalls` list an
 * older Model kept is dropped too, and so is the `model` id an older Model kept
 * on each in-flight call's input and on each `brain_started` note. Identity on a
 * Model that needs none of it.
 * PURE.
 */
export function withStateDefaults<R, S extends AgentState<R>>(s: S): S {
  const persisted: Partial<AgentState<R>> = s;
  const conv = s.conversation as PersistedConversation<R> | null;
  const current =
    !("toolResilience" in s) &&
    !("refusedCalls" in s) &&
    !holdsOldSlice(s.resilience) &&
    !holdsOldSlice(s.compaction) &&
    !holdsOldLedger(s.tools) &&
    !((s as S & PersistedSlice).lifecycle ?? []).some(noteHoldsModelId) &&
    persisted.input !== undefined &&
    persisted.usage !== undefined &&
    (conv === null ||
      (conv.usage === undefined &&
        conv.contextTokens !== undefined &&
        conv.nudges !== undefined));
  if (current) return s;
  let conversation: Conversation<R> | null = null;
  if (conv !== null) {
    const { usage: _lifted, ...rest } = conv;
    conversation = {
      ...rest,
      contextTokens: rest.contextTokens ?? null,
      nudges: rest.nudges ?? [],
    };
  }
  const { stepStates: _queue, ...run } = s.run as AgentState<R>["run"] &
    PersistedRun;
  const {
    toolResilience: _ladders,
    refusedCalls: _refused,
    ...slice
  } = s as S & PersistedSlice;
  return {
    ...(slice as S),
    resilience: currentSlice(s.resilience),
    compaction: currentSlice(s.compaction),
    tools: currentLedger(s.tools),
    ...(slice.lifecycle === undefined
      ? {}
      : { lifecycle: slice.lifecycle.map(dropNoteModelId) }),
    run,
    input: persisted.input ?? legacyInput(s.run as PersistedRun),
    usage: persisted.usage ?? conv?.usage ?? NO_USAGE,
    conversation,
  };
}

/**
 * Collapse a turn's tool calls to one per `callId` (first occurrence wins).
 * `callId` is the ledger's identity for a call; duplicates in one batch are a
 * model defect that, un-deduped, would double-execute the tool and wedge the
 * batch (one settle Msg cannot close two same-id `running` entries). PURE —
 * preserves order, allocates no Error.
 */
export function dedupeByCallId(
  calls: readonly ToolCall[],
): readonly ToolCall[] {
  const seen = new Set<string>();
  const out: ToolCall[] = [];
  for (const call of calls) {
    if (seen.has(call.callId)) continue;
    seen.add(call.callId);
    out.push(call);
  }
  return out;
}

/**
 * Fold the oldest `folding` turns of a conversation into a single synthetic
 * `summaryTurn` (#85, design A1) — PURE. The summary becomes the new head turn
 * (index 0); the surviving turns (`turns.slice(folding)`) follow. Every tool
 * record whose producing turn was folded (`turn < folding`) is DROPPED; each
 * survivor's `turn` is RE-INDEXED by `-folding + 1` so it still equals the new
 * index in `turns` of its producing turn (the summary occupies one slot where
 * `folding` turns stood, so survivors shift left by `folding` then right by 1).
 * `turnCount` is UNCHANGED — compaction is not a model round-trip (decision C).
 *
 * The run's usage total is not the conversation's, so a fold cannot touch it:
 * the folded turns were still paid for. The context size is CLEARED, because
 * it measured the transcript before the fold; left standing it would fire a
 * size-based fold again before the next brain turn could report what the
 * shrunk transcript costs (#332).
 *
 * Caller guarantees `2 <= folding <= turns.length` (the trigger clamps + skips
 * `< 2`), so the result is strictly shorter (`length - folding + 1`).
 */
export function foldSummary<R>(
  conv: Conversation<R>,
  folding: number,
  summaryTurn: AgentTurn,
): Conversation<R> {
  const shift = folding - 1; // survivors move left by this many slots.
  const survivingTurns = conv.turns.slice(folding);
  const survivingRecords = conv.toolRecords
    .filter((rec) => rec.turn >= folding)
    .map((rec) => ({ ...rec, turn: rec.turn - shift }));
  return {
    ...conv,
    turns: [summaryTurn, ...survivingTurns],
    toolRecords: survivingRecords,
    nudges: conv.nudges
      .filter((n) => n.turn >= folding)
      .map((n) => ({ ...n, turn: n.turn - shift })),
    awaiting: { kind: "llm" },
    contextTokens: null,
  };
}
