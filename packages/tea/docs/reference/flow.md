# @demlik/tea/flow

> the multi-step control-flow batteries: fan a batch out, coalesce items into batches, run ordered stages under a no-progress deadline, and await a machine's terminal state.

Tier: `battery`

```ts
import { … } from "@demlik/tea/flow";
```

## Exports (39)

| Symbol | Kind | Tier | Summary |
| --- | --- | --- | --- |
| [`addItem`](#addItem) | Function | battery | Buffer `item` and decide whether the size trigger fires. |
| [`awaitTerminal`](#awaitTerminal) | Function | battery | Attach to an ALREADY-RUNNING `Runtime<S, M, E>` and resolve with the terminal `S` on the first transition for which `isTerminal(state)` is true. |
| [`AwaitTerminalOptions`](#AwaitTerminalOptions) | Interface | battery | Options shared by `awaitTerminal` and `runToTerminal`. |
| [`BatchWindow`](#BatchWindow) | Interface | battery | The Model slice a batch window owns. |
| [`BatchWindowConfig`](#BatchWindowConfig) | Interface | battery | Configuration for a batch window — the knob. |
| [`batchWindowExpired`](#batchWindowExpired) | Function | battery | Construct the window-expired Msg for the window identified by `id`, flushing by `atMs`. |
| [`BatchWindowExpired`](#BatchWindowExpired) | Type | battery | The Msg a closed-by-time window dispatches. |
| [`BatchWindowKnob`](#BatchWindowKnob) | Interface | battery | The bound knob returned by `createBatchWindow`. |
| [`BatchWindowSub`](#BatchWindowSub) | Type | battery | The deadline a batch window's open timer lists: it IS `../deadline`'s `deadline.Sub`, not a re-tagged copy. |
| [`createBatchWindow`](#createBatchWindow) | Function | battery | Build a batch window knob from a config. |
| [`createFanOut`](#createFanOut) | Function | battery | Build the fan-out knob from `config`. |
| [`createMonitoredRun`](#createMonitoredRun) | Function | battery | Build a monitored-run knob from `config`. |
| [`debounce`](#debounce) | Function | battery | Wrap `fn` so a BURST of calls collapses to a single invocation. |
| [`Debounced`](#Debounced) | Interface | battery | A debounced wrapper around `fn`. |
| [`EndedRun`](#EndedRun) | Type | battery | The ENDED phases — a run that finished (`done`) or was stopped from outside (`cancelled`). |
| [`EnqueueInput`](#EnqueueInput) | Type | battery | Caller-facing enqueue payload. |
| [`FanOutConfig`](#FanOutConfig) | Interface | battery | The knob. |
| [`FanOutDone`](#FanOutDone) | Interface | battery | One settled-OK item: the original `input` and the `result` its effect produced. |
| [`FanOutFailed`](#FanOutFailed) | Interface | battery | One settled-error item: the original `input` and the `error` its effect surfaced. |
| [`FanOutPorts`](#FanOutPorts) | Interface | battery | Optional Port for observing batch completion out-of-band. |
| [`FanOutState`](#FanOutState) | Interface | battery | The slice this knob owns — four partitions over the work-queue item lifecycle, plus the work-queue records the verbs thread the lifecycle through. |
| [`initBatchWindow`](#initBatchWindow) | Function | battery | The starting slice: closed window, empty buffer. |
| [`initFanOut`](#initFanOut) | Function | battery | The starting slice: nothing scattered yet. |
| [`isComplete`](#isComplete) | Function | battery | Whether every scattered item has settled (no `pending`, no `running`). |
| [`liftRun`](#liftRun) | Function | battery | Lift a knob result `[slice, cmds]` into a host `[State, cmds]` where the slice lives at `state.run`. |
| [`MonitoredRunCmd`](#MonitoredRunCmd) | Type | battery | The checkpoint-write Cmd, generic over the consumer's checkpoint value `V`. |
| [`MonitoredRunConfig`](#MonitoredRunConfig) | Interface | battery | The monitored-run knob. |
| [`MonitoredRunState`](#MonitoredRunState) | Type | battery | The slice — a discriminated union on `phase` so each phase carries ONLY its own data and impossible combinations are unrepresentable (pattern 11), the same idiom the sibling `circuitBreaker.State` / `PaginatorState` / `RunFailure` follow: - `idle` — created but never started. |
| [`MonitoredRunTimerMsg`](#MonitoredRunTimerMsg) | Type | battery | The deadline Msg the safety alarm dispatches when the watchdog fires. |
| [`onWindow`](#onWindow) | Function | battery | Flush the open window because its time bound was reached. |
| [`RunFailure`](#RunFailure) | Type | battery | Why a run terminated as `failed`. |
| [`runToTerminal`](#runToTerminal) | Function | battery | Fire-and-await convenience: `run()` the machine, dispatch the seed `msgs`, and resolve with the terminal state — then tear the runtime down (`runtime.stop()`) on BOTH the resolve and reject paths. |
| [`SnapshotSavedMsg`](#SnapshotSavedMsg) | Type | battery | The Msg the engine mints when a write lands. |
| [`SnapshotWriteCmd`](#SnapshotWriteCmd) | Type | battery | The Cmd a snapshot decision emits to write a checkpoint: `payload` under `key`, at sequence `seq`. |
| [`StageResult`](#StageResult) | Type | battery | The outcome a consumer reports to `advance`: the current stage either succeeded (retire it, claim the next) or failed (terminate the run). |
| [`subscribeBatchWindow`](#subscribeBatchWindow) | Variable | battery | The `deadline` runner for a batch window's absolute timer — the exact `../deadline` runner. |
| [`subsFor`](#subsFor) | Function | battery | The window timer deadline, derived from the slice. |
| [`TerminalTimeoutError`](#TerminalTimeoutError) | Class | battery | Raised when `awaitTerminal` / `runToTerminal` is wired with a `timeoutMs` and the deadline elapses before any terminal state is reached. |
| [`timerFor`](#timerFor) | Function | battery | The built-in `timer` Sub's deps for a batch window. |

## Declarations

<a id="addItem"></a>

### `addItem`

```ts
function addItem<I, C extends Cmd>(
  config: BatchWindowConfig<I, C>,
  state: BatchWindow<I>,
  item: I,
  at: number,
): readonly [BatchWindow<I>, readonly C[]]
```

<a id="awaitTerminal"></a>

### `awaitTerminal`

```ts
function awaitTerminal<
  S,
  M extends { _tag: string },
  E extends { _tag: string } = never,
>(
  runtime: Runtime<S, M, E>,
  isTerminal: (state: S) => boolean,
  opts?: AwaitTerminalOptions,
): Promise<S>
```

<a id="AwaitTerminalOptions"></a>

### `AwaitTerminalOptions`

```ts
interface AwaitTerminalOptions {
  /**
   * Optional bounded deadline in milliseconds. When set, the returned promise
   * REJECTS with TerminalTimeoutError if no terminal state is reached
   * within the window; the timer is cleared on the resolve path so a resolved
   * await never later rejects or leaves a dangling timer. Omit for an unbounded
   * await (never rejects for time).
   */
  readonly timeoutMs?: number;
}
```

<a id="BatchWindow"></a>

### `BatchWindow`

```ts
interface BatchWindow<I> {
  readonly buffer: readonly I[];
  readonly openedAt: number | null;
}
```

<a id="BatchWindowConfig"></a>

### `BatchWindowConfig`

```ts
interface BatchWindowConfig<I, C extends Cmd> {
  /**
   * Map a flushed batch to the single Cmd the runtime performs. Called with the
   * buffered items in arrival order; the returned Cmd is what `add` / `onWindow`
   * emit when a window closes. PURE constructor — no I/O, no clock; the I/O
   * happens later in the consumer's interpret handler for the returned Cmd.
   */
  readonly flush: (items: readonly I[]) => C;
  /**
   * Size trigger. A batch flushes the instant its buffer reaches `maxItems`,
   * WITHOUT waiting for the time window — the classic "send as soon as the
   * page is full" cutoff. Must be `>= 1`; a config of `maxItems: 0` would flush
   * an empty batch on every `add`, which is never useful, so callers treat `1`
   * as the floor (the verb still behaves: with `maxItems <= 1` every item
   * flushes on arrival, a degenerate but legal "no batching" window).
   */
  readonly maxItems: number;
  /**
   * Time trigger, in milliseconds. A batch flushes no later than `openedAt +
   * maxMs` — `openedAt` being the `at` of the item that opened the window. This
   * is the latency ceiling: an item never waits longer than `maxMs` to ship,
   * even if the buffer never reaches `maxItems`.
   */
  readonly maxMs: number;
}
```

<a id="batchWindowExpired"></a>

### `batchWindowExpired`

```ts
function batchWindowExpired(id: string, atMs: number): BatchWindowExpired
```

<a id="BatchWindowExpired"></a>

### `BatchWindowExpired`

```ts
type BatchWindowExpired = deadline.Exceeded
```

<a id="BatchWindowKnob"></a>

### `BatchWindowKnob`

```ts
interface BatchWindowKnob<I, C extends Cmd> {
  /**
   * Buffer `item` (arrival-stamped `at`), flushing immediately if that brings
   * the buffer to `maxItems`. See `addItem`.
   */
  add(
    state: BatchWindow<I>,
    item: I,
    at: number,
  ): readonly [BatchWindow<I>, readonly C[]];
  /** The starting slice — `initBatchWindow()`. */
  init(): BatchWindow<I>;
  /** Flush whatever is buffered because the time window closed. See `onWindow`. */
  onWindow(state: BatchWindow<I>, at: number): readonly [BatchWindow<I>, readonly C[]];
  /**
   * The window timer as an absolute deadline, listed only while a window is
   * open — for `deadline.subs` + `subscribeBatchWindow`. See `subsFor`.
   */
  subs(state: BatchWindow<I>, id?: string): readonly BatchWindowSub[];
  /**
   * The built-in `timer` Sub's deps while a window is open, `null` while it is
   * closed. See `timerFor`. `id` keys the Msg so several windows on one
   * machine route distinctly.
   */
  timer(state: BatchWindow<I>, id?: string): TimerDeps<BatchWindowExpired> | null;
}
```

<a id="BatchWindowSub"></a>

### `BatchWindowSub`

```ts
type BatchWindowSub = deadline.Sub
```

<a id="createBatchWindow"></a>

### `createBatchWindow`

```ts
function createBatchWindow<I, C extends Cmd>(
  config: BatchWindowConfig<I, C>,
): BatchWindowKnob<I, C>
```

<a id="createFanOut"></a>

### `createFanOut`

```ts
function createFanOut<I, R, C extends Cmd = Cmd, J extends Cmd = Cmd>(
  config: FanOutConfig<I, R, C, J>,
): {
  /**
   * The out-of-band completion splice. Returns an observer-shaped function the
   * consumer calls after every settle: when the batch has just completed it
   * emits the gathered results onto `ports.complete`. This is the Port-side
   * analogue of the `join` Cmd — use it when completion should leave the
   * runtime as a typed signal rather than re-enter `update`.
   *
   * Returns the emit-on-complete callback so the consumer wires it into its own
   * runtime `observe` (e.g. `runtime.observe((_, s) => emit(s.fanOut))`); fan-out
   * stays out of the dispatch loop, matching `historyTracker`'s discipline.
   */
  completion: (
    ports: FanOutPorts<R>,
  ) => {
    /**
     * Emit the gathered done-results onto `ports.complete` iff `state` is a
     * just-completed batch. Idempotency is the caller's concern (call it once
     * per transition via `observe`); emitting to a Port with no subscribers
     * is a no-op at the runtime, so an extra call is harmless.
     */
    emitOnComplete(emit: <T>(port: Port<T>, value: T) => void, state: FanOutState<I, R>): void;
  };
  /** The starting slice: nothing scattered yet. */
  init: () => FanOutState<I, R>;
  /**
   * Whether every scattered item has settled (no `pending`, no `running`).
   * Derived — reads the slice, never mutates. The verbs use it to decide when to
   * fire `join`; consumers can read it directly to branch their own phase.
   *
   * An empty fan-out (nothing ever scattered) is NOT complete: completion is "a
   * non-empty batch fully drained," so `isComplete(initFanOut())` is `false` and
   * a `scatter([])` of zero items also reads `false` (there was no batch to
   * complete). This keeps `join` from firing on a degenerate empty scatter.
   */
  isComplete: <I, R>(state: FanOutState<I, R>) => boolean;
  /**
   * Record `id`'s effect as failed with `error`, then launch the next pending
   * item to backfill the freed slot. PURE.
   *
   * Symmetric to `itemOk`: moves the item out of `running` into `failed`
   * (carrying the original input + the error), flips its ledger record
   * `running → failed`, backfills via `launchUpTo`, and fires `join` at the
   * completion edge if configured. A failed item still counts toward completion
   * — the batch is "done" when every item has settled, success or failure;
   * `join` receives only the OK results (failures are read off `failed`).
   *
   * Same unknown-`id` no-op contract as `itemOk`.
   */
  itemErr: (
    state: FanOutState<I, R>,
    id: string,
    error: unknown,
  ) => readonly [FanOutState<I, R>, readonly (C | J)[]];
  /**
   * Record `id`'s effect as succeeded with `result`, then launch the next
   * pending item to backfill the freed slot. PURE.
   *
   * Moves the item out of `running` into `done` (carrying the original input +
   * its result), flips its ledger record `running → done`, and runs
   * `launchUpTo` to keep the pipeline full. If this transition empties both
   * `pending` and `running` AND a `join` is configured, the returned Cmds also
   * include the single `join(results)` Cmd — fired exactly once at the
   * completion edge.
   *
   * A settle for an unknown / already-settled `id` is a no-op (returns the
   * slice unchanged, no Cmds): the runtime's serial dispatch makes a true
   * double-settle impossible, but a stale Msg after a boot/replay is real, and
   * swallowing it is the safe direction (the result is already recorded).
   */
  itemOk: (
    state: FanOutState<I, R>,
    id: string,
    result: R,
  ) => readonly [FanOutState<I, R>, readonly (C | J)[]];
  /**
   * Enqueue `items` and launch up to `concurrency` of them. PURE.
   *
   * Each item gets a ledger record (`status: "pending"`, its `idOf` id) and is
   * appended to `pending`; `launchUpTo` then promotes as many as the free
   * concurrency budget allows, emitting `of(item)` per launch. The returned
   * Cmds are exactly the launch effects — `scatter` never fires `join` (a batch
   * can't complete on the same transition it starts unless it launches zero
   * effects, which `isComplete`'s empty-batch rule already declines to treat as
   * completion).
   *
   * Each pending ledger record is minted by the `QueueAdapter`'s `enqueue` — the
   * same `pending` append `src/internal/work-queue/` owns — rather than re-rolled
   * inline, so the `status: "pending"` literal lives in exactly one place (no
   * `as QueueItemStatus` cast here).
   *
   * `enqueuedAt` is stamped `0` rather than read from a clock: fan-out's verbs
   * are pure, and fan-out does not use the timestamp for any decision (ordering
   * is positional via the arrays). A consumer that needs real enqueue times
   * threads them through its own Msg `at` and stores them alongside.
   */
  scatter: (
    state: FanOutState<I, R>,
    items: readonly I[],
  ) => readonly [FanOutState<I, R>, readonly C[]];
}
```

<a id="createMonitoredRun"></a>

### `createMonitoredRun`

```ts
function createMonitoredRun<Stage, V = unknown>(
  config?: MonitoredRunConfig<Stage>,
): {
  /**
   * Advance the pipeline on a stage outcome:
   *
   *   - `result.kind === "fail"` → terminate `failed { reason: "stage" }`,
   *     carrying the failing stage index + error. No further stages run.
   *   - `result.kind === "ok"`:
   *       - single-shot run → finish to `done` (and force a final checkpoint
   *         when checkpointing, so the last durable snapshot is the terminal
   *         state).
   *       - pipeline → retire the current stage (`markDoneOp`) and claim the
   *         next (`claimNextOp`). If none remain, finish to `done`. The new
   *         position survives eviction.
   *
   * An advance is itself a progress event, so it bumps the watchdog (re-arming
   * the alarm at the new stage) and accounts a snapshot unit. A no-op on a
   * settled (`done` / `failed` / `cancelled`) or never-started (`idle`) run. PURE — `at` is the
   * only clock, ids are positional.
   */
  advance: (
    s: MonitoredRunState<Stage>,
    payload: V,
    result: StageResult,
    at: number,
  ) => readonly [MonitoredRunState<Stage>, readonly MonitoredRunCmd<V>[]];
  /**
   * Resume after a reload (cold wake). Re-seeds the watchdog clock to `at` so
   * the safety alarm re-arms from NOW (the pre-crash `lastProgressAt` would
   * immediately fire a deadline that already elapsed during downtime — a cold
   * wake is not a no-progress wedge). Bumps `progressSeq` so the alarm gets a
   * fresh id, and resets the snapshot cadence counter (un-checkpointed
   * pre-crash progress is moot — recovery resumes from the last durable
   * checkpoint). The pipeline POSITION (`stepStates`) is preserved untouched —
   * that is the whole point of staging: resume at the same stage.
   *
   * A no-op on a settled (`done` / `failed` / `cancelled`) or never-started (`idle`) run. Emits
   * NO Cmd — re-emitting the current stage's outstanding effect is the CONSUMER's
   * job (it knows the per-stage Cmd), the audit machine's `outstandingEffect(stage)`
   * pattern. PURE.
   */
  boot: (
    s: MonitoredRunState<Stage>,
    at: number,
  ) => readonly [MonitoredRunState<Stage>, readonly MonitoredRunCmd<V>[]];
  /**
   * Stop the run from outside and settle it `cancelled` at `at`. The durable half
   * of an `AbortSignal`: the outcome is a phase in the slice, so a reload reads a
   * run that ended rather than one to resume.
   *
   * Legal from `idle` too, not just the live phases — a signal already aborted
   * when the run is asked for has to end it BEFORE `start`, and leaving it `idle`
   * would let the next boot start the very run the caller stopped. That is the
   * one arm where `runId` is `null`, built explicitly rather than spread so no
   * stale `failure` or absent `runId` rides along.
   *
   * A no-op on a settled run (`done` / `failed` / `cancelled`): a terminal outcome
   * is already the answer, and an abort landing after it must not overwrite it.
   * That also makes a second abort idempotent. Emits no Cmd — cancelling issues no
   * effect, and the in-flight ones it cannot recall are the consumer's to drain.
   * PURE.
   */
  cancel: (
    s: MonitoredRunState<Stage>,
    at: number,
  ) => readonly [MonitoredRunState<Stage>, readonly MonitoredRunCmd<V>[]];
  /** The `snapshot_write` Cmd def — list it in `cmds` when checkpointing. */
  checkpoint: CmdDef<"snapshot_write", {
    readonly at: number;
    readonly key: string;
    readonly payload: V;
    readonly seq: number;
  }, undefined, {
    readonly [detail: string]: unknown;
    readonly _tag: "snapshot_write_failed";
  }>;
  /**
   * Fold a confirmed checkpoint write into the slice — advances the snapshot
   * watermark (forward-only). A no-op pass-through when checkpointing is
   * disabled. PURE. Fold the `snapshot_write_ok` Msg here.
   */
  confirmSnapshot: (
    s: MonitoredRunState<Stage>,
    msg: SnapshotSavedMsg<V>,
  ) => MonitoredRunState<Stage>;
  /**
   * The no-progress safety deadline, listed only while the run is live
   * (`running` / `stale`) AND a `deadlineMs` is configured. Its id is keyed on
   * `progressSeq`, so every progress event retires the old alarm and arms a
   * fresh one at the new `lastProgressAt + deadlineMs` — a self-rearming
   * watchdog with no manual `clearTimeout`. A settled run lists none.
   *
   * A NEVER-STARTED slice (`init()`) is its OWN `idle` phase, not a `running` run
   * with an empty `runId`. The `phase !== "running" && phase !== "stale"` narrow
   * therefore excludes it structurally — no separate `runId === ""` sentinel gate
   * is needed. Were `idle` armed, it would fire a deadline at `0 + deadlineMs`
   * (already in the past) and auto-fail a run that never began — the "born live"
   * defect. `start` is the only transition out of `idle`, so the watchdog exists
   * exactly once a real run is in flight.
   */
  deadlines: (s: MonitoredRunState<Stage>) => readonly deadline.Sub<undefined>[];
  /** The starting slice for a never-started run: the `idle` phase, no `runId`. */
  init: () => MonitoredRunState<Stage>;
  /**
   * Mark the run `stale` — a soft "no progress observed" signal the consumer
   * raises WITHOUT the deadline having fired (e.g. an upstream heartbeat gap).
   * Recoverable: the next `progress` flips it back to `running`. A no-op unless
   * the run is currently `running` (a settled run cannot go stale). Does NOT
   * touch `progressSeq` — going stale is not progress, so the armed deadline
   * keeps counting toward the hard terminal. PURE.
   */
  markStale: (
    s: MonitoredRunState<Stage>,
  ) => readonly [MonitoredRunState<Stage>, readonly MonitoredRunCmd<V>[]];
  /**
   * The safety alarm fired. Two outcomes by deadline-id match:
   *
   *   - the alarm matches the CURRENT `progressSeq` (no progress since it was
   *     armed) → the run is wedged → terminate `failed { reason: "deadline" }`.
   *   - the alarm matches an OLDER seq → a stale fire racing a progress event
   *     that already re-armed the alarm → no-op (the engine retired this id;
   *     tolerate a fire still in flight defensively).
   *
   * A no-op on a settled run (its alarm was reconciled away; tolerate a stale
   * fire) and on a NEVER-STARTED (`idle`) run (`subs` armed nothing for it, so
   * any alarm reaching it is a rogue fire that must not un-start it). PURE —
   * `msg.atMs` stamps the failure.
   */
  onDeadline: (
    s: MonitoredRunState<Stage>,
    msg: MonitoredRunTimerMsg,
  ) => readonly [MonitoredRunState<Stage>, readonly MonitoredRunCmd<V>[]];
  /**
   * Record forward progress: bump the watchdog (re-arming the safety alarm),
   * clear any `stale` mark back to `running`, and account a snapshot unit
   * (emitting a checkpoint Cmd on a cadence hit). A no-op unless the run is live
   * (`running` / `stale`) — a late progress event on a settled (`done` /
   * `failed`) or never-started (`idle`) run is ignored. PURE.
   */
  progress: (
    s: MonitoredRunState<Stage>,
    payload: V,
    at: number,
  ) => readonly [MonitoredRunState<Stage>, readonly MonitoredRunCmd<V>[]];
  /**
   * Start (or restart) the run for `runId` at time `at`. Seeds the stage queue
   * (if a pipeline) and enters `running` with the watchdog clock primed. Stamps
   * `runId` from the host — the machine never mints (invariant: identity is
   * host-minted, parsed at the boundary). PURE.
   */
  start: (
    s: MonitoredRunState<Stage>,
    runId: string,
    at: number,
  ) => readonly [MonitoredRunState<Stage>, readonly MonitoredRunCmd<V>[]];
  /**
   * The built-in `timer` Sub's deps for the watchdog: `deadlineMs` counted from
   * `lastProgressAt`, the instant the current alarm was armed. Its fire is a
   * `deadline_exceeded` Msg; route it to `onDeadline`. Declare
   * `{ _tag: "timer", deps: (s) => run.timer(s.run) }`. PURE.
   */
  timer: (s: MonitoredRunState<Stage>) => TimerDeps<MonitoredRunTimerMsg> | null;
}
```

<a id="debounce"></a>

### `debounce`

```ts
function debounce<A extends readonly unknown[]>(
  fn: (...args: A) => void,
  ms: number,
  opts?: {
    /**
     * Fire on the FIRST call of a burst (the leading edge),
     *             with that first call's args. Default `false`.
     */
    leading?: boolean;
    /**
     * Fire on the trailing edge with the LAST call's args.
     *             Default `true`.
     *
     * Edge combinations (matching lodash's settled semantics, the de-facto
     * standard the ecosystem rediscovered):
     *
     *   - `{ trailing: true }` (default): one fire, after the burst, last args.
     *   - `{ leading: true, trailing: false }`: one fire, at the burst START,
     *     first args. Subsequent calls within the window are swallowed; the timer
     *     only re-opens the "can lead again" latch after `ms` of quiet.
     *   - `{ leading: true, trailing: true }`: fires at the start AND end of a
     *     burst — BUT the trailing fire is SUPPRESSED for a burst of exactly ONE
     *     call (the leading fire already covered it, so a lone call doesn't
     *     double-fire). This matches lodash and is the behavior tests pin.
     *   - `{ leading: false, trailing: false }`: never fires. Degenerate but legal;
     *     we don't throw — the caller asked for a no-op transformer.
     *
     * WHY a default of trailing-only: a debounce's whole job is "act after the
     * activity settles." The trailing edge IS that semantic — fire with the final
     * state of the burst (the last keystroke, the final scroll position). Leading
     * is the opt-in for "respond instantly, then go quiet."
     */
    trailing?: boolean;
  },
): Debounced<A>
```

<a id="Debounced"></a>

### `Debounced`

```ts
interface Debounced<A extends readonly unknown[]> {
  (...args: A): void;
  /**
   * Drop any pending trailing fire WITHOUT invoking `fn`. Clears the timer and
   * forgets the captured args. Idempotent — calling it with nothing pending is
   * a no-op. The leading-edge latch (if `leading` is enabled) also resets, so
   * the next call after `cancel` is treated as a fresh burst.
   *
   * The host-cleanup partner of `removeEventListener`: cancel the pending fire
   * when the component unmounts / the listener detaches, so a queued
   * `dispatch` can't land after teardown.
   */
  cancel(): void;
  /**
   * Fire any pending trailing call IMMEDIATELY with its captured args, then
   * clear the timer. No-op when nothing is pending. Use to force the last
   * coalesced call out early — e.g. flush a debounced save on `beforeunload`,
   * or flush a debounced search when the user presses Enter.
   */
  flush(): void;
}
```

<a id="EndedRun"></a>

### `EndedRun`

```ts
type EndedRun<Stage> = Extract<MonitoredRunState<Stage>, { readonly phase: "cancelled" | "done" }>
```

<a id="EnqueueInput"></a>

### `EnqueueInput`

```ts
type EnqueueInput<I> = I
```

<a id="FanOutConfig"></a>

### `FanOutConfig`

```ts
interface FanOutConfig<I, R, C extends Cmd, J extends Cmd> {
  /** Max in-flight `of(item)` effects. Clamped to `>= 1` (a 0/negative cap would deadlock). */
  readonly concurrency: number;
  /**
   * Stable, deterministic identity for an item. PURE — no clock, no RNG. The
   * id is what `itemOk` / `itemErr` address, so it must survive a round-trip
   * through the durable slice and match across the launch → settle gap. For
   * value-unique inputs (URLs, ids) this is often the identity function; for
   * structural inputs, a content hash or a caller-assigned key.
   */
  readonly idOf: (item: I) => string;
  /**
   * Optional: fold the gathered done-results into a single completion Cmd,
   * fired exactly once at the transition that empties `pending` + `running`.
   * Omit to drive completion off `isComplete` (or the `completion` Port) instead.
   */
  readonly join?: (results: readonly R[]) => J;
  /** The per-item effect, as data. Performed by the consumer's own `interpret`. */
  readonly of: (item: I) => C;
}
```

<a id="FanOutDone"></a>

### `FanOutDone`

```ts
interface FanOutDone<I, R> {
  /** The original scattered input value. */
  readonly item: I;
  /** The result the item's effect produced, routed in via `itemOk`. */
  readonly result: R;
}
```

<a id="FanOutFailed"></a>

### `FanOutFailed`

```ts
interface FanOutFailed<I> {
  /** The error the item's effect surfaced, routed in via `itemErr`. Carried, never interpreted. */
  readonly error: unknown;
  /** The original scattered input value. */
  readonly item: I;
}
```

<a id="FanOutPorts"></a>

### `FanOutPorts`

```ts
interface FanOutPorts<R> {
  /** Fires once with every gathered done-result when the batch completes. */
  readonly complete: Port<readonly R[]>;
}
```

<a id="FanOutState"></a>

### `FanOutState`

```ts
interface FanOutState<I, R> {
  /** Items whose effect resolved OK, with the result it produced. */
  readonly done: readonly FanOutDone<I, R>[];
  /** Items whose effect failed, with the error it surfaced. */
  readonly failed: readonly FanOutFailed<I>[];
  /**
   * The work-queue ledger: one record per scattered item, keyed by the
   * caller's `idOf`. The single source of truth the four arrays project from.
   */
  readonly items: readonly QueueItem<I>[];
  /**
   * Whether the current wave has already fired its `join`. `join` fires at most
   * once per wave — set `true` at the completion edge so a stale settle that
   * re-reaches `isComplete` cannot re-fire it. A new `scatter` that opens a wave
   * resets it to `false`.
   */
  readonly joined: boolean;
  /** Items accepted but not yet launched (queue back-pressure beyond `concurrency`). */
  readonly pending: readonly I[];
  /** Items whose `of(item)` effect is in flight (size never exceeds `concurrency`). */
  readonly running: readonly I[];
  /**
   * Index into `done` where the CURRENT wave's OK results begin. `done` is
   * append-only and accumulates across every wave (so a consumer reading
   * `done` sees the full history), but `join` must fold only the wave that
   * just drained — not the cumulative total. A wave opens when `scatter`
   * enqueues into a slice with nothing in flight; this marks `done.length` at
   * that moment so `join` receives exactly `done.slice(waveDoneFrom)`.
   */
  readonly waveDoneFrom: number;
  /**
   * Index into `failed` where the current wave's failures begin. Symmetric to
   * `waveDoneFrom` — the wave boundary over the failure partition. Carried for
   * a consumer that wants to read only the current wave's failures; `join`
   * itself folds only OK results.
   */
  readonly waveFailedFrom: number;
}
```

<a id="initBatchWindow"></a>

### `initBatchWindow`

```ts
function initBatchWindow<I>(): BatchWindow<I>
```

<a id="initFanOut"></a>

### `initFanOut`

```ts
function initFanOut<I, R>(): FanOutState<I, R>
```

<a id="isComplete"></a>

### `isComplete`

```ts
function isComplete<I, R>(state: FanOutState<I, R>): boolean
```

<a id="liftRun"></a>

### `liftRun`

```ts
function liftRun<
  S extends { run: MonitoredRunState<Stage> },
  Stage,
  C extends Cmd,
>(
  state: S,
  __namedParameters: readonly [MonitoredRunState<Stage>, readonly C[]],
): readonly [S, readonly C[]]
```

<a id="MonitoredRunCmd"></a>

### `MonitoredRunCmd`

```ts
type MonitoredRunCmd<V> = SnapshotWriteCmd<V>
```

<a id="MonitoredRunConfig"></a>

### `MonitoredRunConfig`

```ts
interface MonitoredRunConfig<Stage> {
  /**
   * No-progress watchdog budget, in ms. The safety deadline is armed at
   * `lastProgressAt + deadlineMs` and re-armed on every progress event. Omit
   * for no watchdog.
   */
  readonly deadlineMs?: number;
  /**
   * Checkpoint cadence — write a durable snapshot once this many progress
   * units have accumulated. Threaded straight into `../snapshot`'s `every`.
   * Omit for no checkpointing.
   */
  readonly snapshotEvery?: number;
  /**
   * Store key the rolling checkpoint is written under. Forwarded to
   * `../snapshot`'s `key`; defaults to that module's `@@snapshot`. Ignored
   * when `snapshotEvery` is omitted.
   */
  readonly snapshotKey?: string;
  /**
   * The ordered stages of the pipeline. Position survives eviction (lives in
   * the Model's stage queue). Omit for a single-shot run. An empty array is
   * treated as single-shot too — there is nothing to pipeline through.
   */
  readonly stages?: readonly Stage[];
}
```

<a id="MonitoredRunState"></a>

### `MonitoredRunState`

```ts
type MonitoredRunState<Stage> =
  | RunCore<Stage> & { readonly phase: "idle" }
  | RunCore<Stage> & {
    readonly phase: "running";
    readonly runId: string;
  }
  | RunCore<Stage> & {
    readonly phase: "stale";
    readonly runId: string;
  }
  | RunCore<Stage> & {
    readonly phase: "done";
    readonly runId: string;
  }
  | RunCore<Stage> & {
    readonly failure: RunFailure<Stage>;
    readonly phase: "failed";
    readonly runId: string;
  }
  | RunCore<Stage> & {
    readonly at: number;
    readonly phase: "cancelled";
    readonly runId: string | null;
  }
```

<a id="MonitoredRunTimerMsg"></a>

### `MonitoredRunTimerMsg`

```ts
type MonitoredRunTimerMsg = deadline.Exceeded
```

<a id="onWindow"></a>

### `onWindow`

```ts
function onWindow<I, C extends Cmd>(
  config: BatchWindowConfig<I, C>,
  state: BatchWindow<I>,
  _at: number,
): readonly [BatchWindow<I>, readonly C[]]
```

<a id="RunFailure"></a>

### `RunFailure`

```ts
type RunFailure<Stage> =
  | {
    readonly at: number;
    readonly reason: "deadline";
  }
  | {
    readonly error: unknown;
    readonly reason: "stage";
    readonly stage: Stage | undefined;
  }
```

<a id="runToTerminal"></a>

### `runToTerminal`

```ts
function runToTerminal<
  S,
  M extends { _tag: string },
  C extends Cmd,
  U extends Sub,
  Ctx,
>(
  machine: Machine<S, M, C, U, Ctx>,
  seed: CtxArg<Ctx> & NoInfer<RunHandlers<M, C, U, Ctx>> & NoInfer<Pick<PromiseRunOptions<S, M, C, U, Ctx, never>, "cancellation" | "onError">> & { readonly msgs: readonly M[] },
  isTerminal: (state: S) => boolean,
  opts?: AwaitTerminalOptions,
): Promise<S>
```

<a id="SnapshotSavedMsg"></a>

### `SnapshotSavedMsg`

```ts
type SnapshotSavedMsg<V = unknown> = SettledOk<"snapshot_write", SnapshotWriteCmd<V>, undefined>
```

<a id="SnapshotWriteCmd"></a>

### `SnapshotWriteCmd`

```ts
type SnapshotWriteCmd<V> = CmdOf<ReturnType<typeof snapshotWriteDef>>
```

<a id="StageResult"></a>

### `StageResult`

```ts
type StageResult =
  | { readonly kind: "ok" }
  | {
    readonly error: unknown;
    readonly kind: "fail";
  }
```

<a id="subscribeBatchWindow"></a>

### `subscribeBatchWindow`

```ts
const subscribeBatchWindow: Subscribe<BatchWindowExpired, deadline.Subs, unknown>["deadline"]
```

<a id="subsFor"></a>

### `subsFor`

```ts
function subsFor<I, C extends Cmd>(
  config: BatchWindowConfig<I, C>,
  state: BatchWindow<I>,
  id?: string,
): readonly BatchWindowSub[]
```

<a id="TerminalTimeoutError"></a>

### `TerminalTimeoutError`

```ts
class TerminalTimeoutError extends Error {
  constructor(timeoutMs: number);
  readonly _tag: "TerminalTimeoutError";
  readonly name: "TerminalTimeoutError";
  readonly timeoutMs: number;
}
```

<a id="timerFor"></a>

### `timerFor`

```ts
function timerFor<I, C extends Cmd>(
  config: BatchWindowConfig<I, C>,
  state: BatchWindow<I>,
  id?: string,
): TimerDeps<BatchWindowExpired> | null
```
