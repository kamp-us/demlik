/**
 * @packageDocumentation
 * internal/jev/classify-batch — a stream of items turned into Jev calls: the
 * items are coalesced into size- or time-bounded batches, at most `concurrency`
 * batches are asked at once, and every answer is kept for `ttlMs`. It is plain
 * State and Msgs, with no timer, clock, chunker, cache or retry of its own:
 *
 *   - `add(item, at)` buffers an item. A full window (`maxItems`) flushes at
 *     once; `maxMs` after the first buffered item the window timer flushes
 *     whatever is there. An item whose key is already answered, buffered or in
 *     a batch is dropped, so a key is never asked twice at once.
 *   - A flushed batch waits in `pending` until a slot is free, then is `running`
 *     as one `resilient_run` Cmd (`Cmd.define`d; its handler is yours, and hands
 *     the HTTP reply to `decode`) carrying Jev's NATIVE batch form (grill #215,
 *     R1.2) — the item array IS the request `state`, and `questions` holds one
 *     `choice` question per item, keyed by `keyOf(item)`. There is no
 *     `{ transactions }` envelope of any kind.
 *   - A settled answer for a key in its batch is written to `answers` with
 *     the instant it expires.
 *     A key whose batch failed is marked in `failed`; a failure is not an
 *     answer, so nothing is cached and the key stays re-addable. So is a key
 *     the settled answers leave out, which a `fallback` that answers part of a
 *     batch does: it is marked `missing_answer` under its own id. A settle that
 *     does not name a running launch (a copy, or a reply that came after the
 *     batch was refused or asked again) changes nothing.
 *
 * ## A launch and a window each have a number
 *
 * A batch's `id` is its keys, so asking the keys of a refused batch again makes
 * a batch with the same `id`. What tells the two apart is its launch: every
 * flushed batch is numbered from `launches` in the State, and the number is part
 * of the Cmd's `key`, which the settle Msg carries back. A settle is taken only
 * for the running launch it names.
 *
 * A window's timer is armed when its first item arrives, and a window that fills
 * flushes on size with its timer still on its way. Every window is numbered too,
 * and the number is part of its deadline's `id`, which the fired Msg carries
 * back. `onWindow` flushes only the window its timer names.
 *
 * ## The slice is plain data, and time arrives as `at`
 *
 * {@link ClassifyBatchState} serializes into a `Store` and loads back as it was.
 * Every transition is a Msg through the verbs (`add`, `onWindow`, `onBatchOk`,
 * `onBatchErr`, `onEvict`); no verb reads a clock — a settled batch carries the
 * `at` the engine stamped.
 *
 * ## A batch in flight when the process dies
 *
 * What a State holds is not what is running: a batch in `running` has a Cmd out,
 * and the Cmd does not survive the process. What happens next depends on the
 * store.
 *
 *   - A store with a log (`eventSourcedStore`) logs each Cmd before it runs and
 *     hands the ones that never settled to their handler again on a wake. The
 *     batch is asked again with nothing from you, and `init` is not called.
 *   - A store that holds only the State (`fileStore`, `memoryStore`, `doStore`)
 *     loads a State whose `running` batches have no Cmd behind them. Nothing
 *     settles them, so each holds its slot for good, and at `concurrency: 1` the
 *     classifier never answers again. `boot` re-issues
 *     them up to the current cap. Call it from `init` on a loaded State and
 *     the engine runs the returned Cmds after it saves the State.
 *
 * Wire `boot` on the first and it is never called; wire it on the second and a
 * restart picks up where the last process stopped. A host that passes
 * `boot: "restored"` to `run` says the Cmds already ran, and none of `init`'s run.
 *
 * ## What this module deliberately does not decide
 *
 * `answerFor` is a derived READ. It reports `answered` / `failed` / `pending` /
 * `absent` and hands back the choice answer with its own `confidence`; whether
 * a given confidence auto-assigns or goes to triage is the HOST reducer's rule,
 * and putting a threshold here would make one caller's policy everybody's.
 *
 * ## Typical wiring
 *
 *   const classify = createClassifyBatch({
 *     keyOf: (t) => sanitizedMerchant(t),
 *     criteria: { groceries: "Supermarkets", dining: "Restaurants" },
 *     maxItems: 25,
 *     maxMs: 2_000,
 *     concurrency: 4,
 *     ttlMs: 86_400_000,
 *   });
 *
 *   cmds: [classify.ask],
 *   // A store that holds only the State loads batches with no Cmd behind them:
 *   // re-issue them. A store with a log never calls `init` on a wake.
 *   init: (loaded) =>
 *     loaded === null
 *       ? [{ classify: classify.init() }, []]
 *       : lift(loaded, classify.boot(loaded.classify)),
 *   update: {
 *     classify_add: (s, m) => lift(s, classify.add(s.classify, m.item, m.at)),
 *     deadline_exceeded: (s, m) => lift(s, classify.onWindow(s.classify, m)),
 *     resilient_run_ok: (s, m) => lift(s, classify.onBatchOk(s.classify, m)),
 *     resilient_run_err: (s, m) => lift(s, classify.onBatchErr(s.classify, m)),
 *     cache_evict: (s, m) => lift(s, classify.onEvict(s.classify, nowFromMsg)),
 *   },
 *   subs: classify.subEntries((s: Model) => s.classify),
 *
 *   // and where it runs — the HTTP call is your handler:
 *   run(machine, {
 *     interpret: {
 *       resilient_run: async (cmd) => {
 *         try { return classify.decode(cmd.input, await callJev(apiKey, cmd.input)); }
 *         catch (cause) { return classify.rejected(cause); }
 *       },
 *     },
 *     subscribe: classify.subscribers(),
 *   });
 */

import { type ReadStep, readInOrder } from "../../../compose";
import {
  type DepKeyedSub,
  Outcome,
  type Sub,
  type TimerSub,
} from "../../../index";
import { fromInterval } from "../../../subs";
import {
  type deadline,
  deadlineExceeded,
  deadlineSub,
} from "../../resilience/deadline";
import {
  DEFAULT_JEV_MODEL,
  decodeJevReply,
  type JevAskCmd,
  type JevAskErr,
  type JevFailMsg,
  type JevFallback,
  type JevHttpReply,
  type JevOk,
  type JevRejected,
  type JevSucceedMsg,
  jevAskCmdDef,
  jevAskErrOf,
  jevCallThrew,
  offlineJevAnswer,
} from "../ask";
import type {
  JevAnswerFor,
  JevChoiceQuestion,
  JevRequest,
  JevText,
} from "../protocol";

// ===========================================================================
// The question shape one item gets.
// ===========================================================================

/**
 * The rubric every item is classified against: option key → description, or
 * `null` where an option needs no extra detail. `C` is the option union, and it
 * is what makes an answer's `choice` narrow at the call site.
 */
export type ClassifyCriteria<C extends string> = Readonly<
  Record<C, JevText | null>
>;

/** The one `choice` question an item is asked. */
export type ItemQuestion<C extends string> = JevChoiceQuestion<
  ClassifyCriteria<C>
>;

/**
 * The `questions` map of one batch: one {@link ItemQuestion} per item, keyed by
 * `keyOf(item)`. This IS Jev's native batch form — the questions map is the
 * fan-out over items, so nothing here wraps the items in an envelope of its own.
 */
export type ItemQuestions<C extends string> = Readonly<
  Record<string, ItemQuestion<C>>
>;

/** The answer one item's question yields. */
export type ItemAnswer<C extends string> = JevAnswerFor<ItemQuestion<C>>;

// ===========================================================================
// Batches, Cmds and Msgs.
// ===========================================================================

/**
 * One flushed batch, as plain data: the items, the id that is a function of
 * their keys, and the number of its launch. `id` is a pure function of the
 * batch's item keys (they are joined with a separator no sanitized key
 * contains), so asking the keys of a refused batch again makes a batch with the
 * same `id`. `launch` is what tells the two apart: it is numbered from the
 * State's `launches` when the batch flushes, and it and the `id` together are
 * the `key` of the Cmd that asks it, which is what lets a settle Msg find its
 * batch again after a rehydrate, and only its own.
 */
export interface Batch<I> {
  readonly id: string;
  readonly launch: number;
  readonly items: readonly I[];
}

/**
 * The Cmd a flushed batch becomes — `../ask`'s, carrying the native request. Its
 * `key` names the batch's launch as well as its keys, so a relaunch of the same
 * keys is a different Cmd.
 */
export type ClassifyBatchCmd<C extends string> = JevAskCmd<ItemQuestions<C>>;

/** The success settle Msg — `../ask`'s, with the batch's answers. */
export type ClassifyBatchOkMsg<C extends string> = JevSucceedMsg<
  ItemQuestions<C>
>;

/** The failure settle Msg — `../ask`'s, with the typed {@link JevAskErr}. */
export type ClassifyBatchErrMsg = JevFailMsg;

// ===========================================================================
// Config and slice.
// ===========================================================================

/** The default page size — the one the grill settled on for Jev. */
export const DEFAULT_CLASSIFY_MAX_ITEMS = 25;

/** The knob. Every field is a policy this module refuses to invent. */
export interface ClassifyBatchConfig<I, C extends string> {
  /**
   * The cache key and the question id of an item — e.g. a sanitized merchant
   * string, so two transactions at the same shop share one answer. PURE.
   */
  readonly keyOf: (item: I) => string;
  /** The rubric every item is classified against. Its keys are the answer domain. */
  readonly criteria: ClassifyCriteria<C>;
  /**
   * The `instructions` for one item's question. Defaults to a template naming
   * the item's key, which is what tells the model WHICH element of the request
   * `state` the question is about.
   */
  readonly instructions?: (key: string, item: I) => JevText;
  /** A full window flushes at this many items. Defaults to {@link DEFAULT_CLASSIFY_MAX_ITEMS}; below one reads as one. */
  readonly maxItems?: number;
  /** Latency ceiling in ms: the window flushes this long after its first item. */
  readonly maxMs: number;
  /** Max batches in flight at once. Below one reads as one. */
  readonly concurrency: number;
  /** How long a settled answer is kept, from the instant its batch settled. */
  readonly ttlMs: number;
  /** Period of the tick that drops expired answers. Omit and no eviction Sub is declared. */
  readonly evictEveryMs?: number;
  /** The model asked for. Forwarded to `../ask`'s default when omitted. */
  readonly model?: string;
  /** The pure decider `offline` answers with, for a handler with no key. */
  readonly fallback?: JevFallback<ItemQuestions<C>>;
}

/**
 * The slice: the open window, the batches waiting for a slot and the ones in
 * flight, the answers kept and the keys whose batch failed. All plain data.
 */
export interface ClassifyBatchState<I, C extends string> {
  /**
   * The open window: items buffered, the instant the first one arrived (`null`
   * when closed), and its `number`. A window takes the number after the last one
   * when its first item arrives, and keeps it until the next window opens, so a
   * closed window still holds the number of the one that closed.
   */
  readonly window: {
    readonly buffer: readonly I[];
    readonly openedAt: number | null;
    readonly number: number;
  };
  /** How many batches have been flushed, so the next one is launch `launches + 1`. */
  readonly launches: number;
  /** Flushed batches waiting for a free slot, oldest first. */
  readonly pending: readonly Batch<I>[];
  /** Batches whose ask Cmd is out; never more than `concurrency`. */
  readonly running: readonly Batch<I>[];
  /** The answers, keyed by `keyOf`, each with the instant it expires. */
  readonly answers: Readonly<
    Record<
      string,
      { readonly answer: ItemAnswer<C>; readonly expiresAtMs: number }
    >
  >;
  /** Keys whose batch settled `resilient_run_err`, with the error that settled it. */
  readonly failed: Readonly<Record<string, JevAskErr>>;
}

/** What {@link ClassifyBatchKnob.answerFor} reports about one key. */
export type KeyAnswer<C extends string> =
  /** Answered and unexpired: the host applies its own confidence rule to this. */
  | { readonly status: "answered"; readonly answer: ItemAnswer<C> }
  /** The batch carrying this key settled `resilient_run_err`. Nothing was cached. */
  | { readonly status: "failed"; readonly error: JevAskErr }
  /** Buffered in the open window, or in a batch that has not settled. */
  | { readonly status: "pending" }
  /** Never seen, or cached and now expired. */
  | { readonly status: "absent" };

// ===========================================================================
// The eviction tick — "eviction is a Msg".
// ===========================================================================

/** The periodic tick that asks for expired answers to be dropped. */
type EvictionSub = Sub<
  "cache",
  { readonly name: string; readonly intervalMs: number }
>;

/** What the tick dispatches: route it to `onEvict` with the instant you read. */
interface EvictMsg {
  readonly _tag: "cache_evict";
  readonly id: string;
}

/** The runner for the eviction tick: dispatch `cache_evict` every `intervalMs`. */
const evictionSubscribe = fromInterval(
  (sub: EvictionSub): EvictMsg => ({ _tag: "cache_evict", id: sub.deps.name }),
);

// ===========================================================================
// A window's deadline names the window.
// ===========================================================================

/** The `id` of window `number`'s deadline: the knob's id, then the window. */
function windowIdOf(id: string, number: number): string {
  return `${id}:window:${number}`;
}

const DEFAULT_WINDOW_NAMESPACE = "jev-classify-batch";

/** Copy own entries into a serializable dictionary safe for arbitrary item keys. */
function dictionary<V>(
  entries?: Readonly<Record<string, V>>,
): Record<string, V> {
  return Object.assign(Object.create(null) as Record<string, V>, entries);
}

// ===========================================================================
// The knob factory.
// ===========================================================================

/**
 * Build a classify-batch knob from `config`.
 *
 * The verbs are pure. What this factory adds to Jev's ask is the native-batch
 * request shape and the bookkeeping that keeps one key out of two batches at
 * once.
 */
export function createClassifyBatch<I, C extends string>(
  config: ClassifyBatchConfig<I, C>,
) {
  type State = ClassifyBatchState<I, C>;
  type Cmds = readonly ClassifyBatchCmd<C>[];

  const maxItems = Math.max(1, config.maxItems ?? DEFAULT_CLASSIFY_MAX_ITEMS);
  const slots = config.concurrency < 1 ? 1 : Math.floor(config.concurrency);
  const askCmd = jevAskCmdDef<ItemQuestions<C>>();
  const instructionsFor =
    config.instructions ??
    ((key: string): JevText =>
      `Classify the element of \`state\` whose key is "${key}".`);

  /** One batch's `questions` map — one choice question per item, keyed by `keyOf`. */
  function questionsFor(items: readonly I[]): ItemQuestions<C> {
    const questions = dictionary<ItemQuestion<C>>();
    for (const item of items) {
      const key = config.keyOf(item);
      questions[key] = {
        type: "choice",
        instructions: instructionsFor(key, item),
        criteria: config.criteria,
      };
    }
    return questions;
  }

  /**
   * The native Jev request for a batch: the item array IS the `state`, and the
   * questions map is the per-item fan-out. No envelope.
   */
  function requestFor(batch: Batch<I>): JevRequest<ItemQuestions<C>> {
    return {
      state: batch.items,
      model: config.model ?? DEFAULT_JEV_MODEL,
      questions: questionsFor(batch.items),
    };
  }

  /** The starting slice: an empty window, nothing in flight, nothing answered. */
  function init(): State {
    return {
      window: { buffer: [], openedAt: null, number: 0 },
      launches: 0,
      pending: [],
      running: [],
      answers: dictionary(),
      failed: dictionary(),
    };
  }

  /** The answer kept for `key` at `at`, unless it has expired. PURE. */
  function answerAt(state: State, key: string, at: number) {
    const kept = Object.hasOwn(state.answers, key)
      ? state.answers[key]
      : undefined;
    return kept === undefined || at >= kept.expiresAtMs ? undefined : kept;
  }

  /** Every key currently buffered or in flight. PURE. */
  function keysInFlight(state: State): ReadonlySet<string> {
    const keys = new Set<string>();
    for (const item of state.window.buffer) keys.add(config.keyOf(item));
    for (const batch of [...state.pending, ...state.running]) {
      for (const item of batch.items) keys.add(config.keyOf(item));
    }
    return keys;
  }

  /**
   * Launch pending batches until `concurrency` are running: the returned Cmds
   * are their asks. A window that flushes while every slot is taken parks its
   * batch in `pending` and launches nothing. PURE.
   */
  function launch(state: State): readonly [State, Cmds] {
    const free = slots - state.running.length;
    if (free <= 0 || state.pending.length === 0) return [state, []];
    const launched = state.pending.slice(0, free);
    return [
      {
        ...state,
        pending: state.pending.slice(free),
        running: [...state.running, ...launched],
      },
      launched.map(askFor),
    ];
  }

  /**
   * Resume a State loaded from a store that holds only the State: ask again for
   * saved work up to the current concurrency cap.
   * PURE.
   *
   * A loaded State's `running` batches have no Cmd behind them: it died with the
   * process, and no settle will come to free the slot. Each batch is asked under
   * the launch number it already has, so its answer is taken as the first one
   * would have been. Excess running batches go back to the front of the queue
   * in their original order. Free slots take previously pending batches.
   *
   * Call it from `init` on a loaded State. A store with a log re-issues what it
   * owes on its own and never calls `init` on a wake, so there it is not called,
   * and a host that also called it from a Msg after boot would ask twice.
   */
  function boot(state: State): readonly [State, Cmds] {
    const resumable =
      state.running.length <= slots
        ? state
        : {
            ...state,
            running: state.running.slice(0, slots),
            pending: [...state.running.slice(slots), ...state.pending],
          };
    const [launched, started] = launch(resumable);
    return [launched, [...resumable.running.map(askFor), ...started]];
  }

  /** The `key` of the Cmd that asks `batch`: its launch and its keys. PURE. */
  function cmdKeyOf(batch: Batch<I>): string {
    return `${batch.launch}:${batch.id}`;
  }

  /** The Cmd that asks `batch`, under the launch number it was flushed with. PURE. */
  function askFor(batch: Batch<I>): ClassifyBatchCmd<C> {
    return askCmd({ key: cmdKeyOf(batch), input: requestFor(batch) });
  }

  /**
   * Close the window around `items` as one batch, number its launch, and launch
   * what the slots allow. The window keeps its number until the next one opens.
   */
  function flush(state: State, items: readonly I[]): readonly [State, Cmds] {
    const batch: Batch<I> = {
      id: items.map(config.keyOf).join("\u0000"),
      launch: state.launches + 1,
      items,
    };
    return launch({
      ...state,
      launches: batch.launch,
      window: { ...state.window, buffer: [], openedAt: null },
      pending: [...state.pending, batch],
    });
  }

  /**
   * The running batch a settle's Cmd `key` names, or `undefined` when it names
   * none.
   *
   * A batch is running from the flush that launched its Cmd until the first
   * settle that answers it; a batch still waiting for a slot has no Cmd out, so
   * it is not running either. The key names a launch, not only its keys, so a
   * copy of an earlier launch's settle does not find a relaunch of the same
   * keys. Past that, a settle for a launch that is not running is a copy of one
   * already taken in, or a reply that came after the batch was given up on, and
   * it is no news.
   *
   * PURE.
   */
  function runningBatch(state: State, key: string): Batch<I> | undefined {
    return state.running.find((batch) => cmdKeyOf(batch) === key);
  }

  /**
   * A batch has settled: take it out of `running` and backfill the freed slot.
   * The caller found the batch in `running` with {@link runningBatch}. PURE.
   */
  function settle(state: State, batch: Batch<I>): readonly [State, Cmds] {
    return launch({
      ...state,
      running: state.running.filter((b) => b !== batch),
    });
  }

  /**
   * Offer `item` to the pipeline at `at`. PURE.
   *
   * An item whose key is answered, buffered, or already in a batch is DROPPED:
   * the answered case is the whole point of keeping answers, and the other two
   * are what keeps one key out of two batches at once — which is the property
   * that makes a batch's id a usable identity and an answer's key unambiguous.
   *
   * An item that is NOT dropped loses its standing failure mark, exactly as
   * {@link onBatchOk} clears one: from the instant the key is buffered it is in
   * flight again, and a `failed` entry left standing would make `answerFor`
   * report the PREVIOUS attempt's error for the whole of the new one — telling a
   * host that polls it to stop waiting for work that is running.
   */
  function add(state: State, item: I, at: number): readonly [State, Cmds] {
    const key = config.keyOf(item);
    if (answerAt(state, key, at) !== undefined) return [state, []];
    if (keysInFlight(state).has(key)) return [state, []];

    const failed = dictionary(state.failed);
    delete failed[key];
    const buffer = [...state.window.buffer, item];
    // The window opens at THIS item's `at` and takes the next number, or keeps
    // the instant and number its first item gave it (the latency clock).
    const window = {
      buffer,
      openedAt: state.window.openedAt ?? at,
      number:
        state.window.openedAt === null
          ? state.window.number + 1
          : state.window.number,
    };
    // A full window ships now.
    if (buffer.length >= maxItems) {
      return flush({ ...state, failed, window }, buffer);
    }
    return [{ ...state, failed, window }, []];
  }

  /**
   * A window's timer fired: flush whatever is buffered, if the open window is
   * the one the timer was armed for. Pass the same namespace used by
   * `subs` or `subEntries` when it differs from the default. PURE.
   *
   * `fired` is the Msg the timer sent, whose `id` names its window. A timer that
   * names another window changes nothing: it is the timer of a window that
   * already flushed on size, or a second copy of one that flushed on its timer,
   * and flushing now would send the next window's items before their own timer
   * ran out. A timer whose `id` names no window changes nothing either.
   */
  function onWindow(
    state: State,
    fired: { readonly id: string },
    id = DEFAULT_WINDOW_NAMESPACE,
  ): readonly [State, Cmds] {
    if (fired.id !== windowIdOf(id, state.window.number)) return [state, []];
    // An empty buffer means the window it names already flushed.
    if (state.window.buffer.length === 0) return [state, []];
    return flush(state, state.window.buffer);
  }

  /**
   * A batch settled OK. PURE.
   *
   * Answers for the matched batch are kept until `msg.at + ttlMs` and clear
   * their keys' failure marks. Foreign keys are ignored. The freed slot is
   * backfilled, so the returned Cmds are the next batches' asks.
   *
   * A settle for a launch that is not running changes nothing: it is a second
   * copy of an answer already taken (which would keep the answers longer), or
   * an answer that came after the batch was refused (which would overturn the
   * refusal), or one for keys that a relaunch is asking now (which would take
   * the relaunch's place, and leave its own answer to be dropped as a repeat).
   *
   * An answer arrives under the question id it was asked under, which is the
   * item's own key, so the write-back needs no positional matching between the
   * request `state` array and the answers map.
   *
   * A key of the batch the answers do not name is marked failed with
   * `missing_answer` and its own id, as a reply that left a question out is. A
   * reply decoded from Jev's response always names every question, so this is a
   * `fallback` that answered some of a batch: its map is keyed by the caller's
   * own item keys, which no type can hold it to. The key is neither answered nor
   * in flight once the batch settles, so unmarked it would read as never seen,
   * and a host polling it would wait for work that is not coming.
   */
  function onBatchOk(
    state: State,
    msg: ClassifyBatchOkMsg<C>,
  ): readonly [State, Cmds] {
    const batch = runningBatch(state, msg.cmd.key);
    if (batch === undefined) return [state, []];
    const answers = dictionary(state.answers);
    const failed = dictionary(state.failed);
    const batchKeys = new Set(batch.items.map(config.keyOf));
    for (const [key, answer] of Object.entries(msg.value.answers)) {
      if (!batchKeys.has(key)) continue;
      answers[key] = { answer, expiresAtMs: msg.at + config.ttlMs };
      delete failed[key];
    }
    for (const key of batchKeys) {
      if (!Object.hasOwn(msg.value.answers, key)) {
        failed[key] = { _tag: "missing_answer", id: key };
      }
    }
    return settle({ ...state, answers, failed }, batch);
  }

  /**
   * A batch settled `resilient_run_err`. PURE.
   *
   * Each of its keys is marked failed with the error that settled it and
   * `answers` is NOT touched: a failure is not an answer, and keeping one for
   * `ttlMs` would poison every later `add` for that key for the whole TTL. The
   * key stays re-addable, because it is neither answered nor in flight once the
   * batch has left `running`. A settle for a launch that is not running changes
   * nothing, as for {@link onBatchOk}.
   */
  function onBatchErr(
    state: State,
    msg: ClassifyBatchErrMsg,
  ): readonly [State, Cmds] {
    const batch = runningBatch(state, msg.cmd.key);
    if (batch === undefined) return [state, []];
    const error = jevAskErrOf(msg.error);
    const failed = dictionary(state.failed);
    for (const item of batch.items) failed[config.keyOf(item)] = error;
    return settle({ ...state, failed }, batch);
  }

  /** The eviction tick fired: drop every answer expired at `at`. PURE. */
  function onEvict(state: State, at: number): readonly [State, Cmds] {
    const answers = dictionary<(typeof state.answers)[string]>();
    for (const [key, kept] of Object.entries(state.answers)) {
      if (at < kept.expiresAtMs) answers[key] = kept;
    }
    return [{ ...state, answers }, []];
  }

  /**
   * The precedence of {@link answerFor}'s composed read, as DATA — the order
   * the slice's facts are consulted in, answers first.
   *
   * Written as a value rather than as three `if` statements because this read
   * is where the composition's one escaped defect lived: a key whose batch
   * failed and which the host then re-added is IN FLIGHT, and reading `failed`
   * before the in-flight batches told a polling host to stop waiting for work
   * that was running (`bec6545`, criterion 7 of #214). As a value the order is
   * nameable and directly assertable.
   *
   * `answers` first: an unexpired answer is the strongest fact any slice holds.
   * `failed` next: a standing mark means the last attempt ended and none has
   * started since, because every path that starts one clears the mark. The
   * in-flight batches last, and only then is the key genuinely `absent`.
   */
  const ANSWER_ORDER: readonly ReadStep<
    { readonly state: State; readonly key: string; readonly at: number },
    KeyAnswer<C>
  >[] = [
    {
      name: "answers",
      read: ({ state, key, at }) => {
        const kept = answerAt(state, key, at);
        return kept === undefined
          ? undefined
          : { status: "answered", answer: kept.answer };
      },
    },
    {
      name: "failed",
      read: ({ state, key }) => {
        const error = Object.hasOwn(state.failed, key)
          ? state.failed[key]
          : undefined;
        return error === undefined ? undefined : { status: "failed", error };
      },
    },
    {
      name: "inFlight",
      read: ({ state, key }) =>
        keysInFlight(state).has(key) ? { status: "pending" } : undefined,
    },
  ];

  /**
   * What is known about `key` at `at`. PURE, derived — it stores nothing.
   *
   * `at` is a parameter rather than a clock read because a TTL answer is only
   * an answer relative to an instant, and this module reads no clock anywhere.
   * The host passes the `at` of the Msg it is handling.
   *
   * The precedence is {@link ANSWER_ORDER}, not this function's statement
   * order; `absent` is what every step deferring means.
   */
  function answerFor(state: State, key: string, at: number): KeyAnswer<C> {
    return readInOrder({ state, key, at }, ANSWER_ORDER, { status: "absent" });
  }

  /**
   * The window's flush deadline while a window is open. Nothing else here
   * lists one. Its `id` names the window, so the Msg it fires says which window
   * it is for. PURE.
   */
  function subs(
    state: State,
    id = DEFAULT_WINDOW_NAMESPACE,
  ): readonly deadline.Sub[] {
    const { openedAt, number } = state.window;
    return openedAt === null
      ? []
      : [deadlineSub(windowIdOf(id, number), openedAt + config.maxMs)];
  }

  /** The window's built-in `timer` deps: its flush deadline, or `null` while closed. */
  function windowTimer(
    state: State,
    id = DEFAULT_WINDOW_NAMESPACE,
  ):
    | (TimerSub<deadline.Exceeded>["deps"] & { readonly deadlineAtMs: number })
    | null {
    const { openedAt, number } = state.window;
    if (openedAt === null) return null;
    const atMs = openedAt + config.maxMs;
    return {
      ms: config.maxMs,
      deadlineAtMs: atMs,
      msg: deadlineExceeded(windowIdOf(id, number), atMs),
    };
  }

  /**
   * The machine's `subs` entries, over a host Model that holds the slice where
   * `select` reads it: the window's built-in `timer`, plus the eviction tick
   * when `evictEveryMs` is configured.
   */
  function subEntries<Model>(
    select: (model: Model) => State,
    id = DEFAULT_WINDOW_NAMESPACE,
  ): readonly DepKeyedSub<Model, TimerSub<deadline.Exceeded> | EvictionSub>[] {
    const flushTimer: DepKeyedSub<Model, TimerSub<deadline.Exceeded>> = {
      _tag: "timer",
      deps: (model: Model) => windowTimer(select(model), id),
    };
    const everyMs = config.evictEveryMs;
    if (everyMs === undefined) return [flushTimer];
    const evictTick: DepKeyedSub<Model, EvictionSub> = {
      _tag: "cache",
      deps: () => ({ name: id, intervalMs: everyMs }),
    };
    return [flushTimer, evictTick];
  }

  /**
   * The runners the `subEntries` Subs need beyond the built-in `timer`, handed
   * to `run` as `subscribe`: the eviction tick.
   */
  function subscribers() {
    return { cache: evictionSubscribe };
  }

  return {
    /** The ask Cmd def — list it in the machine's `cmds`. */
    ask: askCmd,
    init,
    add,
    onWindow,
    onBatchOk,
    onBatchErr,
    onEvict,
    boot,
    answerFor,
    subs,
    subEntries,
    subscribers,
    /**
     * Your handler's outcome for Jev's reply to one batch — `../ask`'s
     * `decodeJevReply`, parsing against the questions the batch carried.
     */
    decode: (request: JevRequest<ItemQuestions<C>>, reply: JevHttpReply) =>
      decodeJevReply(request, reply),
    /** Your handler's outcome when the call threw — `../ask`'s `jevCallThrew`. */
    rejected: jevCallThrew,
    /**
     * Your handler's outcome with no network, from the configured `fallback`.
     * Answers for unrequested keys cause a `malformed_body` error.
     */
    offline: (
      request: JevRequest<ItemQuestions<C>>,
    ): Outcome<JevOk<ItemQuestions<C>>, JevRejected> => {
      const outcome = offlineJevAnswer<ItemQuestions<C>>(
        request,
        config.fallback,
      );
      if (outcome._tag === "Err") return outcome;
      const foreignKeys = Object.keys(outcome.value.answers).filter(
        (key) => !Object.hasOwn(request.questions, key),
      );
      if (foreignKeys.length === 0) return outcome;
      return Outcome.err({
        _tag: "port_rejected",
        jev: {
          _tag: "malformed_body",
          reason: `Fallback returned answers for unrequested keys: ${JSON.stringify(foreignKeys)}`,
        },
      });
    },
  };
}

/** The bound knob {@link createClassifyBatch} returns. */
export type ClassifyBatchKnob<I, C extends string> = ReturnType<
  typeof createClassifyBatch<I, C>
>;
