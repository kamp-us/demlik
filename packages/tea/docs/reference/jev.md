# @demlik/tea/jev

> ask TypeSafe **Jev** (System One) a map of typed questions and get a typed answer back under each name: the wire contract, the one Cmd that issues the call, and the batching composition over it.

Tier: `battery`

```ts
import { … } from "@demlik/tea/jev";
```

## Exports (62)

| Symbol | Kind | Tier | Summary |
| --- | --- | --- | --- |
| [`Batch`](#Batch) | Interface | battery | One flushed batch, as plain data: the items, the id that is a function of their keys, and the number of its launch. |
| [`ClassifyBatchCmd`](#ClassifyBatchCmd) | Type | battery | The Cmd a flushed batch becomes — `../ask`'s, carrying the native request. |
| [`ClassifyBatchConfig`](#ClassifyBatchConfig) | Interface | battery | The knob. |
| [`ClassifyBatchErrMsg`](#ClassifyBatchErrMsg) | Type | battery | The failure settle Msg — `../ask`'s, with the typed JevAskErr. |
| [`ClassifyBatchKnob`](#ClassifyBatchKnob) | Type | battery | The bound knob createClassifyBatch returns. |
| [`ClassifyBatchOkMsg`](#ClassifyBatchOkMsg) | Type | battery | The success settle Msg — `../ask`'s, with the batch's answers. |
| [`ClassifyBatchState`](#ClassifyBatchState) | Interface | battery | The slice: the open window, the batches waiting for a slot and the ones in flight, the answers kept and the keys whose batch failed. |
| [`ClassifyCriteria`](#ClassifyCriteria) | Type | battery | The rubric every item is classified against: option key → description, or `null` where an option needs no extra detail. |
| [`classifyStatus`](#classifyStatus) | Function | battery | Classify one HTTP status, per the reference page's error table. |
| [`createClassifyBatch`](#createClassifyBatch) | Function | battery | Build a classify-batch knob from `config`. |
| [`createJevAsk`](#createJevAsk) | Function | battery | Build a jev-ask knob from `config`. |
| [`decodeJevReply`](#decodeJevReply) | Function | battery | Turn an HTTP reply into the run Cmd's outcome. |
| [`DEFAULT_CLASSIFY_MAX_ITEMS`](#DEFAULT_CLASSIFY_MAX_ITEMS) | Variable | battery | The default page size — the one the grill settled on for Jev. |
| [`DEFAULT_JEV_MODEL`](#DEFAULT_JEV_MODEL) | Variable | battery | The model the ask uses when config names none. |
| [`isJevErr`](#isJevErr) | Function | battery | Is `value` a JevErr? |
| [`isTransientJevAskErr`](#isTransientJevAskErr) | Function | battery | Does this failure deserve another attempt? |
| [`ItemAnswer`](#ItemAnswer) | Type | battery | The answer one item's question yields. |
| [`ItemQuestion`](#ItemQuestion) | Type | battery | The one `choice` question an item is asked. |
| [`ItemQuestions`](#ItemQuestions) | Type | battery | The `questions` map of one batch: one ItemQuestion per item, keyed by `keyOf(item)`. |
| [`JEV_ENDPOINT`](#JEV_ENDPOINT) | Variable | battery | The evaluation endpoint. |
| [`JevAnswer`](#JevAnswer) | Type | battery | One typed answer. |
| [`JevAnswerFor`](#JevAnswerFor) | Type | battery | The answer a given question type yields, with the choice union carried through. |
| [`JevAnswers`](#JevAnswers) | Type | battery | A questions map turned into its answers map, id for id. |
| [`JevAskCmd`](#JevAskCmd) | Type | battery | The Cmd the verbs emit — `<name>_run` carrying the request. |
| [`jevAskCmdDef`](#jevAskCmdDef) | Function | battery | The one effect this knob emits: run the ask for `key` with the plain-data JevRequest (ADR 0014 — a Cmd is DECLARED, so its input, ok and err channels are types on the constructor rather than a convention). |
| [`JevAskConfig`](#JevAskConfig) | Interface | battery | The jev-ask knob. |
| [`JevAskErr`](#JevAskErr) | Type | battery | Every way an ask can fail, as DATA. |
| [`jevAskErrOf`](#jevAskErrOf) | Function | battery | Read a settled failure back as a JevAskErr. |
| [`jevCallThrew`](#jevCallThrew) | Function | battery | The outcome for a call that threw before Jev answered — a socket error, a DNS failure. |
| [`JevChoiceAnswer`](#JevChoiceAnswer) | Interface | battery | The chosen option and the full distribution over the options. |
| [`JevChoiceCriteria`](#JevChoiceCriteria) | Type | battery | A choice question's rubric: option key → description, or `null` where an option needs no extra detail. |
| [`JevChoiceQuestion`](#JevChoiceQuestion) | Interface | battery | Pick one option from a set you define. |
| [`JevCmd`](#JevCmd) | Type | battery | The Cmd type a host machine declares in `types.cmd` when it splices a createJevAsk knob in — JevAskCmd under the name a `types` block reads well with. |
| [`JevErr`](#JevErr) | Type | battery | Every way a response can fail to be the answers to the questions asked. |
| [`JevFailMsg`](#JevFailMsg) | Type | battery | The failure settle Msg the engine mints. |
| [`JevFallback`](#JevFallback) | Type | battery | The pure decider that answers when the network cannot. |
| [`JevHttpReply`](#JevHttpReply) | Interface | battery | What an HTTP call to Jev came back with: the status and the undecoded body. |
| [`JevHttpStatus`](#JevHttpStatus) | Type | battery | What a caller does next with an HTTP status. |
| [`JevNoulAnswer`](#JevNoulAnswer) | Interface | battery | The yes/no answer, on a scale from 0 (no) to 1 (yes). |
| [`JevNoulQuestion`](#JevNoulQuestion) | Interface | battery | A yes/no question. |
| [`JevOk`](#JevOk) | Interface | battery | The settled answer carried on `resilient_run_ok`. |
| [`JevParse`](#JevParse) | Type | battery | What `parseAnswers` returns: typed answers, or one `JevErr`. |
| [`JevQuestion`](#JevQuestion) | Type | battery | One typed question. |
| [`JevQuestionMap`](#JevQuestionMap) | Type | battery | The `questions` map: an id you choose → the question asked under it. |
| [`jevQuestions`](#jevQuestions) | Function | battery | Identity, with the literal keys kept. |
| [`JevQuestionType`](#JevQuestionType) | Type | battery | The three question types, as the `type` discriminant spells them. |
| [`JevRejected`](#JevRejected) | Type | battery | How a JevAskErr crosses the handler: the run Cmd's declared `port_rejected` tag, with the typed error on `jev`. |
| [`JevRequest`](#JevRequest) | Interface | battery | The request body of `POST /v1/systemone`. |
| [`JevResponse`](#JevResponse) | Interface | battery | The response body of `POST /v1/systemone`. |
| [`JevScoreAnswer`](#JevScoreAnswer) | Interface | battery | The probability-weighted value across the levels — it can land BETWEEN levels, which is why `score` is a `number` and not an index. |
| [`JevScoreCriteria`](#JevScoreCriteria) | Type | battery | A score question's rubric: an ORDERED list of level descriptions, at least two of them. |
| [`JevScoreQuestion`](#JevScoreQuestion) | Interface | battery | Rate the state along an ordered rubric. |
| [`JevSlice`](#JevSlice) | Interface | battery | The slice a jev ask owns in your Model, kept under `resilience`. |
| [`JevState`](#JevState) | Type | battery | The content to evaluate: text, or structured data. |
| [`JevSucceedMsg`](#JevSucceedMsg) | Type | battery | The success settle Msg the engine mints, with `value` narrowed to JevOk. |
| [`JevText`](#JevText) | Type | battery | What every `instructions` and every criterion description accepts. |
| [`JevTimerMsg`](#JevTimerMsg) | Type | battery | The retry timer Msg. |
| [`JevUsage`](#JevUsage) | Interface | battery | Token usage for the request. |
| [`KeyAnswer`](#KeyAnswer) | Type | battery | What ClassifyBatchKnob.answerFor reports about one key. |
| [`liftJevAsk`](#liftJevAsk) | Function | battery | Lift a knob result `[slice, cmds]` into a host `[State, cmds]` where the slice lives at `state.resilience`, so a consumer wires one import. |
| [`offlineJevAnswer`](#offlineJevAnswer) | Function | battery | The outcome with no network at all: the fallback's answer, or its refusal, or `no_answer_path` when there is no fallback. |
| [`parseAnswers`](#parseAnswers) | Function | battery | Turn an `unknown` response body into the typed answers for `questions`, or into one `JevErr`. |

## Declarations

<a id="Batch"></a>

### `Batch`

```ts
interface Batch<I> {
  readonly id: string;
  readonly items: readonly I[];
  readonly launch: number;
}
```

<a id="ClassifyBatchCmd"></a>

### `ClassifyBatchCmd`

```ts
type ClassifyBatchCmd<C extends string> = JevAskCmd<ItemQuestions<C>>
```

<a id="ClassifyBatchConfig"></a>

### `ClassifyBatchConfig`

```ts
interface ClassifyBatchConfig<I, C extends string> {
  /** Max batches in flight at once. Below one reads as one. */
  readonly concurrency: number;
  /** The rubric every item is classified against. Its keys are the answer domain. */
  readonly criteria: ClassifyCriteria<C>;
  /** Period of the tick that drops expired answers. Omit and no eviction Sub is declared. */
  readonly evictEveryMs?: number;
  /** The pure decider `offline` answers with, for a handler with no key. */
  readonly fallback?: JevFallback<Readonly<Record<string, ItemQuestion<C>>>>;
  /**
   * The `instructions` for one item's question. Defaults to a template naming
   * the item's key, which is what tells the model WHICH element of the request
   * `state` the question is about.
   */
  readonly instructions?: (key: string, item: I) => JevText;
  /**
   * The cache key and the question id of an item — e.g. a sanitized merchant
   * string, so two transactions at the same shop share one answer. PURE.
   */
  readonly keyOf: (item: I) => string;
  /** A full window flushes at this many items. Defaults to DEFAULT_CLASSIFY_MAX_ITEMS; below one reads as one. */
  readonly maxItems?: number;
  /** Latency ceiling in ms: the window flushes this long after its first item. */
  readonly maxMs: number;
  /** The model asked for. Forwarded to `../ask`'s default when omitted. */
  readonly model?: string;
  /** How long a settled answer is kept, from the instant its batch settled. */
  readonly ttlMs: number;
}
```

<a id="ClassifyBatchErrMsg"></a>

### `ClassifyBatchErrMsg`

```ts
type ClassifyBatchErrMsg = JevFailMsg
```

<a id="ClassifyBatchKnob"></a>

### `ClassifyBatchKnob`

```ts
type ClassifyBatchKnob<I, C extends string> = ReturnType<typeof createClassifyBatch>
```

<a id="ClassifyBatchOkMsg"></a>

### `ClassifyBatchOkMsg`

```ts
type ClassifyBatchOkMsg<C extends string> = JevSucceedMsg<ItemQuestions<C>>
```

<a id="ClassifyBatchState"></a>

### `ClassifyBatchState`

```ts
interface ClassifyBatchState<I, C extends string> {
  /** The answers, keyed by `keyOf`, each with the instant it expires. */
  readonly answers: Readonly<Record<string, {
    readonly answer: ItemAnswer<C>;
    readonly expiresAtMs: number;
  }>>;
  /** Keys whose batch settled `resilient_run_err`, with the error that settled it. */
  readonly failed: Readonly<Record<string, JevAskErr>>;
  /** How many batches have been flushed, so the next one is launch `launches + 1`. */
  readonly launches: number;
  /** Flushed batches waiting for a free slot, oldest first. */
  readonly pending: readonly Batch<I>[];
  /** Batches whose ask Cmd is out; never more than `concurrency`. */
  readonly running: readonly Batch<I>[];
  /**
   * The open window: items buffered, the instant the first one arrived (`null`
   * when closed), and its `number`. A window takes the number after the last one
   * when its first item arrives, and keeps it until the next window opens, so a
   * closed window still holds the number of the one that closed.
   */
  readonly window: {
    readonly buffer: readonly I[];
    readonly number: number;
    readonly openedAt: number | null;
  };
}
```

<a id="ClassifyCriteria"></a>

### `ClassifyCriteria`

```ts
type ClassifyCriteria<C extends string> = Readonly<Record<C, JevText | null>>
```

<a id="classifyStatus"></a>

### `classifyStatus`

```ts
function classifyStatus(status: number): JevHttpStatus
```

<a id="createClassifyBatch"></a>

### `createClassifyBatch`

```ts
function createClassifyBatch<I, C extends string>(
  config: ClassifyBatchConfig<I, C>,
): {
  /**
   * Offer `item` to the pipeline at `at`. PURE.
   *
   * An item whose key is answered, buffered, or already in a batch is DROPPED:
   * the answered case is the whole point of keeping answers, and the other two
   * are what keeps one key out of two batches at once — which is the property
   * that makes a batch's id a usable identity and an answer's key unambiguous.
   *
   * An item that is NOT dropped loses its standing failure mark, exactly as
   * onBatchOk clears one: from the instant the key is buffered it is in
   * flight again, and a `failed` entry left standing would make `answerFor`
   * report the PREVIOUS attempt's error for the whole of the new one — telling a
   * host that polls it to stop waiting for work that is running.
   */
  add: (state: State, item: I, at: number) => readonly [State, Cmds];
  /**
   * What is known about `key` at `at`. PURE, derived — it stores nothing.
   *
   * `at` is a parameter rather than a clock read because a TTL answer is only
   * an answer relative to an instant, and this module reads no clock anywhere.
   * The host passes the `at` of the Msg it is handling.
   *
   * The precedence is ANSWER_ORDER, not this function's statement
   * order; `absent` is what every step deferring means.
   */
  answerFor: (state: State, key: string, at: number) => KeyAnswer<C>;
  /** The ask Cmd def — list it in the machine's `cmds`. */
  ask: CmdDef<"resilient_run", {
    readonly id?: string;
    readonly input: JevRequest;
    readonly key: string;
  }, JevOk<Readonly<Record<string, ItemQuestion<C>>>>, {
    readonly [detail: string]: unknown;
    readonly _tag: "deadline_exceeded";
  } | {
    readonly [detail: string]: unknown;
    readonly _tag: "port_rejected";
  }>;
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
  boot: (state: State) => readonly [State, Cmds];
  /**
   * Your handler's outcome for Jev's reply to one batch — `../ask`'s
   * `decodeJevReply`, parsing against the questions the batch carried.
   */
  decode: (
    request: JevRequest<Readonly<Record<string, ItemQuestion<C>>>>,
    reply: JevHttpReply,
  ) => Outcome<JevOk<Readonly<Record<string, ItemQuestion<C>>>>, JevRejected>;
  /** The starting slice: an empty window, nothing in flight, nothing answered. */
  init: () => State;
  /**
   * Your handler's outcome with no network, from the configured `fallback`.
   * Answers for unrequested keys cause a `malformed_body` error.
   */
  offline: (
    request: JevRequest<Readonly<Record<string, ItemQuestion<C>>>>,
  ) => Outcome<JevOk<Readonly<Record<string, ItemQuestion<C>>>>, JevRejected>;
  /**
   * A batch settled `resilient_run_err`. PURE.
   *
   * Each of its keys is marked failed with the error that settled it and
   * `answers` is NOT touched: a failure is not an answer, and keeping one for
   * `ttlMs` would poison every later `add` for that key for the whole TTL. The
   * key stays re-addable, because it is neither answered nor in flight once the
   * batch has left `running`. A settle for a launch that is not running changes
   * nothing, as for onBatchOk.
   */
  onBatchErr: (state: State, msg: ClassifyBatchErrMsg) => readonly [State, Cmds];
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
  onBatchOk: (state: State, msg: ClassifyBatchOkMsg<C>) => readonly [State, Cmds];
  /** The eviction tick fired: drop every answer expired at `at`. PURE. */
  onEvict: (state: State, at: number) => readonly [State, Cmds];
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
  onWindow: (
    state: State,
    fired: { readonly id: string },
    id?: string,
  ) => readonly [State, Cmds];
  /** Your handler's outcome when the call threw — `../ask`'s `jevCallThrew`. */
  rejected: (cause: unknown) => Outcome<never, JevRejected>;
  /**
   * The machine's `subs` entries, over a host Model that holds the slice where
   * `select` reads it: the window's built-in `timer`, plus the eviction tick
   * when `evictEveryMs` is configured.
   */
  subEntries: <Model>(
    select: (model: Model) => State,
    id?: string,
  ) => readonly DepKeyedSub<Model, EvictionSub | TimerSub<deadline.Exceeded<undefined>>>[];
  /**
   * The window's flush deadline while a window is open. Nothing else here
   * lists one. Its `id` names the window, so the Msg it fires says which window
   * it is for. PURE.
   */
  subs: (state: State, id?: string) => readonly deadline.Sub<undefined>[];
  /**
   * The runners the `subEntries` Subs need beyond the built-in `timer`, handed
   * to `run` as `subscribe`: the eviction tick.
   */
  subscribers: () => {
    cache: SubscribeHandler<EvictionSub, EvictMsg, unknown>;
  };
}
```

<a id="createJevAsk"></a>

### `createJevAsk`

```ts
function createJevAsk<
  Q extends Readonly<Record<string, JevQuestion>>,
  N extends string = "resilient",
>(
  config: JevAskConfig<Q, N>,
): {
  /**
   * Ask the configured questions about `content` under `key`. PURE — it builds
   * the plain-data request (no closures: `state`, `model` and `questions` are
   * all values), marks the call running and emits its run Cmd.
   */
  attempt: (
    s: State,
    key: string,
    content: JevState,
    at: number,
  ) => readonly [State, readonly JevAskCmd<Q, N>[]];
  /** The retry timers this slice is waiting on, one per call backing off. */
  deadlines: (s: State) => readonly deadline.Sub<DeadlineNameOf<N>>[];
  /** Your handler's outcome for an HTTP reply — decodeJevReply. */
  decode: (request: JevRequest<Q>, reply: JevHttpReply) => Outcome<JevOk<Q>, JevRejected>;
  /**
   * Record a failure. PURE. The backoff itself is the call slice's — nothing
   * here computes a delay, counts an attempt or reads a clock. What this verb
   * adds is the routing the typed error makes possible, and it is two
   * decisions:
   *
   *   1. A TERMINAL error settles the call at once and leaves its retry
   *      counter alone. Handing a 401 or a parse failure to the backoff
   *      instead would re-issue the identical request.
   *   2. When the transient path EXHAUSTS the retry budget and a `fallback` is
   *      configured, the fallback answers instead of the call settling failed.
   *      This is the one place that can be observed — exhaustion is a fact of
   *      the slice, not of the handler, so the handler cannot know it is on the
   *      last attempt.
   *
   * The slice's `failed` phase stores the typed JevAskErr, never the
   * JevRejected carrier.
   *
   * Only the call that is out can fail. A failure that arrives while a retry
   * waits, after the call settled, or for an attempt the call has since retried,
   * answers a call that is no longer the live one, and folding it would end a
   * call that is only backing off, or spend an attempt the next one is owed.
   */
  fail: (s: State, msg: JevFailMsg<N>) => readonly [State, readonly JevAskCmd<Q, N>[]];
  /** The starting slice: nothing in flight. */
  init: () => State;
  name: N;
  /** Your handler's outcome with no network — offlineJevAnswer. */
  offline: (request: JevRequest<Q>) => Outcome<JevOk<Q>, JevRejected>;
  /**
   * A retry timer fired. PURE — the call it was armed for goes back to running
   * and is re-issued. A fire that names another wait, or a call that is not
   * waiting, changes nothing, the instant included: a stale timer is no
   * transition.
   */
  onTimer: (s: State, msg: JevTimerMsg<N>) => readonly [State, readonly JevAskCmd<Q, N>[]];
  /** Your handler's outcome when the call threw — jevCallThrew. */
  rejected: (cause: unknown) => Outcome<never, JevRejected>;
  /** The `Cmd.define`d run Cmd — list it in the machine's `cmds`. */
  run: CmdDef<`${N}_run`, {
    readonly id?: string;
    readonly input: JevRequest;
    readonly key: string;
  }, JevOk<Q>, {
    readonly [detail: string]: unknown;
    readonly _tag: "deadline_exceeded";
  } | {
    readonly [detail: string]: unknown;
    readonly _tag: "port_rejected";
  }>;
  /**
   * Record a settled answer. PURE. A settle that is not for the call out for its
   * key changes nothing.
   */
  succeed: (
    s: State,
    msg: JevSucceedMsg<Q, N>,
  ) => readonly [State, readonly JevAskCmd<Q, N>[]];
  /** The built-in `timer` Sub's deps: the soonest retry, counted down from the slice's `clockMs`. */
  timer: (s: State) => TimerDeps<deadline.Exceeded<DeadlineNameOf<N>>> | null;
}
```

<a id="decodeJevReply"></a>

### `decodeJevReply`

```ts
function decodeJevReply<Q extends Readonly<Record<string, JevQuestion>>>(
  request: JevRequest<Q>,
  reply: JevHttpReply,
): Outcome<JevOk<Q>, JevRejected>
```

<a id="DEFAULT_CLASSIFY_MAX_ITEMS"></a>

### `DEFAULT_CLASSIFY_MAX_ITEMS`

```ts
const DEFAULT_CLASSIFY_MAX_ITEMS: 25
```

<a id="DEFAULT_JEV_MODEL"></a>

### `DEFAULT_JEV_MODEL`

```ts
const DEFAULT_JEV_MODEL: "jev-latest"
```

<a id="isJevErr"></a>

### `isJevErr`

```ts
function isJevErr(value: object): value is JevErr
```

<a id="isTransientJevAskErr"></a>

### `isTransientJevAskErr`

```ts
function isTransientJevAskErr(error: JevAskErr): boolean
```

<a id="ItemAnswer"></a>

### `ItemAnswer`

```ts
type ItemAnswer<C extends string> = JevAnswerFor<ItemQuestion<C>>
```

<a id="ItemQuestion"></a>

### `ItemQuestion`

```ts
type ItemQuestion<C extends string> = JevChoiceQuestion<ClassifyCriteria<C>>
```

<a id="ItemQuestions"></a>

### `ItemQuestions`

```ts
type ItemQuestions<C extends string> = Readonly<Record<string, ItemQuestion<C>>>
```

<a id="JEV_ENDPOINT"></a>

### `JEV_ENDPOINT`

```ts
const JEV_ENDPOINT: "https://api.typesafe.ai/v1/systemone"
```

<a id="JevAnswer"></a>

### `JevAnswer`

```ts
type JevAnswer = JevChoiceAnswer | JevScoreAnswer | JevNoulAnswer
```

<a id="JevAnswerFor"></a>

### `JevAnswerFor`

```ts
type JevAnswerFor<Q> = Q extends {
  readonly criteria: infer C;
  readonly type: "choice";
} ? JevChoiceAnswer<Extract<keyof C, string>> : Q extends { readonly type: "score" } ? JevScoreAnswer : Q extends { readonly type: "noul" } ? JevNoulAnswer : never
```

<a id="JevAnswers"></a>

### `JevAnswers`

```ts
type JevAnswers<Q extends JevQuestionMap> = { readonly [K in keyof Q]: JevAnswerFor<Q[K]> }
```

<a id="JevAskCmd"></a>

### `JevAskCmd`

```ts
type JevAskCmd<Q extends JevQuestionMap, N extends string = DefaultName> = RunCmd<JevRequest<Q>, JevOk<Q>, N>
```

<a id="jevAskCmdDef"></a>

### `jevAskCmdDef`

```ts
function jevAskCmdDef<
  Q extends Readonly<Record<string, JevQuestion>>,
  N extends string = "resilient",
>(
  name?: N,
): CmdDef<`${N}_run`, {
  readonly id?: string;
  readonly input: JevRequest;
  readonly key: string;
}, JevOk<Q>, {
  readonly [detail: string]: unknown;
  readonly _tag: "deadline_exceeded";
} | {
  readonly [detail: string]: unknown;
  readonly _tag: "port_rejected";
}>
```

<a id="JevAskConfig"></a>

### `JevAskConfig`

```ts
interface JevAskConfig<Q extends JevQuestionMap, N extends string = DefaultName> {
  /** The pure decider for the no-key and budget-spent paths. Absent → those settle as an error. */
  readonly fallback?: JevFallback<Q>;
  /** The model id asked for. Defaults to DEFAULT_JEV_MODEL. */
  readonly model?: string;
  /**
   * What this knob's Cmd and Msgs are called: `<name>_run`, `<name>_run_ok`,
   * `<name>_run_err` and the timer Msg `<name>_deadline`. Omit it and they are
   * `resilient_run`, `resilient_run_ok`, `resilient_run_err` and
   * `deadline_exceeded`. Name a knob when a machine holds more than one, so
   * each settles into its own `update` cell with its own answer type.
   */
  readonly name?: N;
  /** The question map every request carries; its keys type the answers. */
  readonly questions: Q;
  /** Backoff policy for a transient failure. Omit → the first one is terminal. */
  readonly retry?: RetryPolicy;
  /**
   * A stable host-supplied seed for retry jitter. Use distinct seeds for
   * independent instances and reuse the original seed when restoring or replaying.
   */
  readonly seed: string;
}
```

<a id="JevAskErr"></a>

### `JevAskErr`

```ts
type JevAskErr =
  | JevErr
  | {
    readonly _tag: "http_retry";
    readonly status: number;
  }
  | {
    readonly _tag: "http_terminal";
    readonly status: number;
  }
  | {
    readonly _tag: "port_threw";
    readonly reason: string;
  }
  | { readonly _tag: "no_answer_path" }
```

<a id="jevAskErrOf"></a>

### `jevAskErrOf`

```ts
function jevAskErrOf(error: unknown): JevAskErr
```

<a id="jevCallThrew"></a>

### `jevCallThrew`

```ts
function jevCallThrew(cause: unknown): Outcome<never, JevRejected>
```

<a id="JevChoiceAnswer"></a>

### `JevChoiceAnswer`

```ts
interface JevChoiceAnswer<K extends string = string> {
  readonly choice: K;
  readonly confidence: number;
  readonly probabilities: Readonly<Record<K, number>>;
  readonly type: "choice";
}
```

<a id="JevChoiceCriteria"></a>

### `JevChoiceCriteria`

```ts
type JevChoiceCriteria = Readonly<Record<string, JevText | null>>
```

<a id="JevChoiceQuestion"></a>

### `JevChoiceQuestion`

```ts
interface JevChoiceQuestion<C extends JevChoiceCriteria = JevChoiceCriteria> {
  readonly criteria: C;
  readonly instructions: JevText;
  readonly type: "choice";
}
```

<a id="JevCmd"></a>

### `JevCmd`

```ts
type JevCmd<Q extends JevQuestionMap, N extends string = DefaultName> = JevAskCmd<Q, N>
```

<a id="JevErr"></a>

### `JevErr`

```ts
type JevErr =
  | {
    readonly _tag: "malformed_body";
    readonly reason: string;
  }
  | {
    readonly _tag: "missing_answer";
    readonly id: string;
  }
  | {
    readonly _tag: "answer_type_mismatch";
    readonly expected: JevQuestionType;
    readonly id: string;
    readonly received: string;
  }
  | {
    readonly _tag: "off_criteria_choice";
    readonly choice: string;
    readonly id: string;
    readonly options: readonly string[];
  }
  | {
    readonly _tag: "off_criteria_probabilities";
    readonly extra: readonly string[];
    readonly id: string;
    readonly missing: readonly string[];
    readonly options: readonly string[];
  }
  | {
    readonly _tag: "malformed_answer";
    readonly id: string;
    readonly reason: string;
  }
```

<a id="JevFailMsg"></a>

### `JevFailMsg`

```ts
type JevFailMsg<N extends string = DefaultName> = {
  readonly _tag: `${N}_run_err`;
  readonly at: number;
  readonly cmd: SettledCmd<N>;
  readonly error: TaggedError<"deadline_exceeded" | "port_rejected"> | MalformedResult;
}
```

<a id="JevFallback"></a>

### `JevFallback`

```ts
type JevFallback<Q extends JevQuestionMap> = (request: JevRequest<Q>) => JevAnswers<Q> | JevErr
```

<a id="JevHttpReply"></a>

### `JevHttpReply`

```ts
interface JevHttpReply {
  readonly body: unknown;
  readonly status: number;
}
```

<a id="JevHttpStatus"></a>

### `JevHttpStatus`

```ts
type JevHttpStatus = "ok" | "retry" | "terminal"
```

<a id="JevNoulAnswer"></a>

### `JevNoulAnswer`

```ts
interface JevNoulAnswer {
  readonly noul: number;
  readonly type: "noul";
}
```

<a id="JevNoulQuestion"></a>

### `JevNoulQuestion`

```ts
interface JevNoulQuestion {
  readonly criteria?: {
    readonly false: JevText;
    readonly true: JevText;
  };
  readonly instructions: JevText;
  readonly type: "noul";
}
```

<a id="JevOk"></a>

### `JevOk`

```ts
interface JevOk<Q extends JevQuestionMap> {
  /** The typed answers, one per question id. */
  readonly answers: JevAnswers<Q>;
  /** The model that answered, as the response reported it (or the requested one, for a fallback). */
  readonly model: string;
  /** Which path produced this answer. */
  readonly source: "fallback" | "port";
  /** Tokens spent. Zero on the fallback path. */
  readonly usage: JevUsage;
}
```

<a id="JevParse"></a>

### `JevParse`

```ts
type JevParse<Q extends JevQuestionMap> =
  | {
    readonly answers: JevAnswers<Q>;
    readonly model: string;
    readonly ok: true;
    readonly usage: JevUsage;
  }
  | { readonly error: JevErr; readonly ok: false }
```

<a id="JevQuestion"></a>

### `JevQuestion`

```ts
type JevQuestion = JevChoiceQuestion | JevScoreQuestion | JevNoulQuestion
```

<a id="JevQuestionMap"></a>

### `JevQuestionMap`

```ts
type JevQuestionMap = Readonly<Record<string, JevQuestion>>
```

<a id="jevQuestions"></a>

### `jevQuestions`

```ts
function jevQuestions<const Q extends Readonly<Record<string, JevQuestion>>>(
  questions: Q,
): Q
```

<a id="JevQuestionType"></a>

### `JevQuestionType`

```ts
type JevQuestionType = "choice" | "noul" | "score"
```

<a id="JevRejected"></a>

### `JevRejected`

```ts
type JevRejected = {
  readonly _tag: "port_rejected";
  readonly jev: JevAskErr;
}
```

<a id="JevRequest"></a>

### `JevRequest`

```ts
interface JevRequest<Q extends JevQuestionMap = JevQuestionMap> {
  readonly model: string;
  readonly questions: Q;
  readonly state: JevState;
}
```

<a id="JevResponse"></a>

### `JevResponse`

```ts
interface JevResponse<Q extends JevQuestionMap = JevQuestionMap> {
  readonly answers: JevAnswers<Q>;
  readonly model: string;
  readonly usage: JevUsage;
}
```

<a id="JevScoreAnswer"></a>

### `JevScoreAnswer`

```ts
interface JevScoreAnswer {
  readonly confidence: number;
  readonly legend: Readonly<Record<string, string>>;
  readonly probabilities: Readonly<Record<string, number>>;
  readonly score: number;
  readonly type: "score";
}
```

<a id="JevScoreCriteria"></a>

### `JevScoreCriteria`

```ts
type JevScoreCriteria = readonly [JevText, JevText, ...JevText[]]
```

<a id="JevScoreQuestion"></a>

### `JevScoreQuestion`

```ts
interface JevScoreQuestion {
  readonly criteria: JevScoreCriteria;
  readonly instructions: JevText;
  readonly type: "score";
}
```

<a id="JevSlice"></a>

### `JevSlice`

```ts
interface JevSlice<Q extends JevQuestionMap> extends CallSlice<JevRequest<Q>, JevOk<Q>> {
  /**
   * How many times each key has been asked. With the key's failure count it
   * names the call that is out, so a settle of an earlier ask of the key is told
   * from the live one. Never reset: a key asked again is a new call.
   */
  readonly asks: Readonly<Record<string, number>>;
  /** The `at` of the latest `attempt`, settle or timer fire. `0` until the first. */
  readonly clockMs: number;
}
```

<a id="JevState"></a>

### `JevState`

```ts
type JevState = string | Readonly<Record<string, unknown>> | readonly unknown[]
```

<a id="JevSucceedMsg"></a>

### `JevSucceedMsg`

```ts
type JevSucceedMsg<Q extends JevQuestionMap, N extends string = DefaultName> = {
  readonly _tag: `${N}_run_ok`;
  readonly at: number;
  readonly cmd: SettledCmd<N>;
  readonly value: JevOk<Q>;
}
```

<a id="JevText"></a>

### `JevText`

```ts
type JevText = string | Readonly<Record<string, unknown>> | readonly unknown[]
```

<a id="JevTimerMsg"></a>

### `JevTimerMsg`

```ts
type JevTimerMsg<N extends string = DefaultName> = deadline.Exceeded<DeadlineNameOf<N>>
```

<a id="JevUsage"></a>

### `JevUsage`

```ts
interface JevUsage {
  readonly input_tokens: number;
  readonly output_tokens: number;
}
```

<a id="KeyAnswer"></a>

### `KeyAnswer`

```ts
type KeyAnswer<C extends string> =
  | {
    readonly answer: ItemAnswer<C>;
    readonly status: "answered";
  }
  | {
    readonly error: JevAskErr;
    readonly status: "failed";
  }
  | { readonly status: "pending" }
  | { readonly status: "absent" }
```

<a id="liftJevAsk"></a>

### `liftJevAsk`

```ts
function liftJevAsk<
  S extends { resilience: JevSlice<Q> },
  Q extends Readonly<Record<string, JevQuestion>>,
  C extends Cmd,
>(
  state: S,
  result: readonly [JevSlice<Q>, readonly C[]],
): readonly [S, readonly C[]]
```

<a id="offlineJevAnswer"></a>

### `offlineJevAnswer`

```ts
function offlineJevAnswer<Q extends Readonly<Record<string, JevQuestion>>>(
  request: JevRequest<Q>,
  fallback: JevFallback<Q> | undefined,
): Outcome<JevOk<Q>, JevRejected>
```

<a id="parseAnswers"></a>

### `parseAnswers`

```ts
function parseAnswers<Q extends Readonly<Record<string, JevQuestion>>>(
  questions: Q,
  body: unknown,
): JevParse<Q>
```
