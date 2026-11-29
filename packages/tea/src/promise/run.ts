/**
 * @demlik/tea runtime — `run`: boot a machine and drive its serial dispatch loop
 * on Promises; `driveToDone`: run one to its terminal State.
 *
 * `run` is assembly. The loop itself is `src/internal/engine/loop.ts` — a small
 * core with no special case for any built-in, shared with the Effect engine —
 * and every built-in is an extension of it (`src/internal/engine/builtins.ts`),
 * built from `run`'s options in the order both engines share.
 */

import { builtinRunners } from "../internal/engine/builtin-runners";
import {
  builtinExtensions,
  refuseFencedRunWithoutSink,
} from "../internal/engine/builtins";
import {
  type DriveFailureProbe,
  type DriveWatch,
  driveFailure,
  type LiveWorkProbe,
  type LoopHandler,
  type LoopRunner,
  liveWork,
  type Postable,
  startLoop,
} from "../internal/engine/loop";
import { subGateOf } from "../internal/engine/sub-gate";
import type {
  Dispose,
  Interpret,
  Machine,
  RunHandlers,
  Sub,
} from "../pure/core";
import { applyCell, type Cmd, subEntriesOf } from "../pure/core";
import type {
  BootingRuntime,
  CtxArg,
  Runtime,
  StoreAndOnError,
  Supervision,
  TelemetrySink,
} from "../runtime-types";
import { DriveFailedError, DriveStalledError } from "../runtime-types";

// `ctx` is a plain object (ADR 0020): tea does no dependency injection, so
// a handler's services are whatever the host put on it. The Cmd handlers
// arrive here, beside the machine and never on it (#251 R1.1). `NoInfer`
// keeps them a check against the machine's `M` / `C` rather than a second
// inference site that could widen either.
//
// It is a named alias because the reference is generated from it: written inline
// on `run`, the union in `StoreAndOnError` makes typedoc give up on the source
// and hand back the compiler's printed type, with no comments and cut off.
/** The options of the Promise engine's `run`. */
export type PromiseRunOptions<
  S,
  M extends { _tag: string },
  C extends Cmd,
  U extends Sub,
  Ctx,
  E extends { _tag: string },
> = CtxArg<Ctx> &
  NoInfer<RunHandlers<M, C, U, Ctx>> &
  StoreAndOnError<S> & {
    /**
     * The clock that stamps `at` on a `Cmd.define`d effect's settled Msg at
     * the interpret edge, and on each `telemetry` event. Defaults to
     * `Date.now`. Inject a fixed one for a deterministic run; a `replay` log
     * carries its own `at`s and never reads this.
     */
    clock?: () => number;
    /**
     * The SEMANTIC event projector. Maps one APPLIED transition `(msg, state)`
     * to zero-or-more public events of `E`; `[]` skips the transition. Maps the
     * machine's PRIVATE Msg vocabulary to NAMED events — the private names never
     * reach `on`'s `E` surface. Omit → `E = never` and `on` is uncallable. PURE.
     */
    events?: (msg: M, state: S) => readonly E[];
    /**
     * Declared policy for a reducer (`update`) throw. Always surfaced via
     * `onError` (`phase: "reduce"`); the strategy decides what the runtime does
     * next. Defaults to `"stop"`. See `Supervision`.
     */
    supervision?: Supervision<S, M>;
    /**
     * The run-terminality predicate — makes the run's outcome first-class. Fed to
     * `Runtime.result()` and `Runtime.done()`. PURE. Omit → never terminal.
     *
     * `done()` resolves with a saved terminal State. When a failure closes the
     * run short of one, it rejects with that failure, for waiting and later
     * callers: the save's own error, a `SubFailedError`, or what a reducer threw
     * under the `stop` strategy. A `stop()` with no failure leaves it pending.
     */
    terminal?: (state: S) => boolean;
    /**
     * A sink handed `{ seq, msgType, at }` for every applied transition —
     * the observe-only telemetry `withTelemetry` used to add by wrapping the
     * machine (#268). Fire-and-forget; see {@link TelemetrySink}.
     */
    telemetry?: TelemetrySink;
    /**
     * How long `stop()` waits for work it cannot interrupt before giving up
     * on it. Defaults to 5_000ms. It bounds two waits, one after the other:
     * the queue, where a Cmd handler may still be running, and then the
     * teardown work that returned a Promise (an async `release` in
     * `defineManagedResource`, an async Sub cleanup).
     *
     * `stop()` awaits those disposals so a host doing
     * `await runtime.stop(); env.evict()` cannot drop the isolate mid-release —
     * the leak the managed-resource battery exists to prevent, relocated to
     * shutdown. The bound is what keeps a handler that never returns, or a
     * release that never settles, from hanging the host: on expiry `stop()`
     * reports a `DrainTimeoutNotice` or a `DisposeTimeoutNotice` (warn-only,
     * like every `RuntimeDiscardNotice`) and resolves anyway, because `stop()`
     * resolving is a contract (ADR 0025). The Subs are still stopped and the
     * final save still runs, except that a run started with `boot: "restored"`
     * skips it while the State is the one the store is known to hold. A
     * handler `stop()` gave up on keeps running; what it returns later is
     * dropped.
     *
     * tea starts no store call after `stop()` has returned. A store call
     * already under way when `stop()` gave up is not cancelled and can
     * finish after `stop()` has returned. A fenced store refuses that late
     * save with `StoreConflictError`, and so does `doEventSourcedStore` once
     * a newer run has loaded its log. A custom plain store that waits before
     * it writes takes it over what a newer run saved, unless it checks at
     * its own write point. So a host that starts a new run on the same store
     * after a `stop()` that gave up needs one of the first two. A run
     * stopped while its `store.load()` was pending saves nothing when the
     * load returns: `ready` resolves with the loaded State, unsaved.
     */
    disposeTimeoutMs?: number;
    /**
     * Stop the run from outside, for a host that holds the runtime itself. Once
     * `signal` aborts the runtime queues `cancel`'s Msg, starts no further Cmd and
     * stops waiting on the handler in flight, which a promise cannot recall; what
     * that handler returns later reaches no one. A signal that is already aborted,
     * or aborts while the store is loading, settles the cancel before `ready`
     * resolves, so a host reading `ready` sees a run that ended and resumes
     * nothing. `cancel` is chosen off the State, and PURE; it must land a State
     * the run does not resume from. A `cancel` that throws is reported to
     * `onError`. A pair, so a signal with no `cancel` cannot be written. Not
     * available with a store that keeps a log: `run` throws.
     *
     * `driveToDone` takes the same pair to stop a run it drives.
     */
    cancellation?: {
      readonly signal: AbortSignal;
      readonly cancel: (state: S) => M;
    };
    /**
     * How the run starts. Omit it and nothing changes: `init` folds the loaded
     * State, the engine saves what `init` returned, runs `init`'s Cmds, and
     * `stop()` saves the last State once more (ADR 0028).
     *
     * `"restored"` is for a host that already knows this start is a wake, not
     * a new process: a Durable Object woken by its next Msg, a request handler.
     * With a loaded State, `init` still folds it, but its Cmds are not run and
     * nothing is written at boot while `init` returns the loaded State itself.
     * A transition still saves before its Cmds run. `stop()` skips its save
     * only while the State is the one the store is known to hold (the loaded
     * State or the last one a save accepted), and a refused save clears that,
     * because the store may have written before it failed. So a start that
     * changed nothing writes nothing and, on a fenced store, takes no turn at
     * the fence. With nothing saved, `init(null)` runs, its Cmds run and its
     * State is saved. A store with a durable log, or no store, is not changed
     * by it (ADR 0039).
     */
    boot?: "restored";
    /**
     * Iteration cap for `idle()`'s quiescence wait. Defaults to 100_000. Test
     * seam only. Production code must not set it.
     *
     * @internal test-only
     */
    __idleCap?: number;
  };

/**
 * The handle `run` returns: a {@link BootingRuntime} whose `ready` resolves to a
 * {@link Run}. It does not compile as `tell`'s argument: wait for `ready`.
 */
export interface BootingRun<
  S,
  M extends { _tag: string },
  E extends { _tag: string } = never,
> extends BootingRuntime<S, M, E> {
  ready: Promise<Run<S, M, E>>;
}

/**
 * What a {@link BootingRun}'s `ready` resolves to: a booted {@link Runtime} that
 * also carries the run's line, which is what `tell` asks for. A spread keeps the
 * line. An object built by hand cannot have one, because tea does not export its
 * key, so a {@link Runtime} that is not one of these does not compile as `tell`'s
 * argument. It fits anywhere a `Runtime` is asked for.
 */
export interface Run<
  S,
  M extends { _tag: string },
  E extends { _tag: string } = never,
> extends Runtime<S, M, E>,
    Postable<S, M> {
  ready: Promise<Run<S, M, E>>;
}

// === run ===
//
// Boot runs as the FIRST entry on the serial dispatch tail, which is how every
// public method of the returned `BootingRuntime<S, M>` waits for it.
//
// Save-then-effects ordering is structural: every transition mutates state,
// awaits `store.save(newState)`, then reconciles subscriptions, then tells
// `subscribe` listeners, then runs `interpret` for emitted cmds, then fires
// observers, `on` handlers and `done()` waiters. Those fire even when a Cmd
// handler throws: the dispatch rejects with the handler's error, and each of
// them still hears the State that was installed and saved (#311), as the
// listeners already have. A throw in any effect
// phase leaves the persisted state ahead of the host's belief about what
// executed — the Railway discipline (`tryInterpret` in handlers) makes that
// safe in practice.
/**
 * Start a machine on the Promise engine and return its runtime. Pass the Cmd
 * handlers, the Sub runners, `ctx` and an optional `Store`; the runtime is
 * returned at once and every method waits for boot.
 *
 * Throws at once, before anything is loaded, when the store is fenced at runtime
 * and no `onError` was passed, even when the store is typed plain `Store<S>`
 * (ADR 0031).
 */
export function run<
  S,
  M extends { _tag: string },
  C extends Cmd,
  U extends Sub,
  Ctx,
  E extends { _tag: string } = never,
>(
  machine: Machine<S, M, C, U, Ctx>,
  opts: PromiseRunOptions<S, M, C, U, Ctx, E>,
): BootingRun<S, M, E> {
  // Thrown here, before the loop starts, so nothing is loaded or saved.
  refuseFencedRunWithoutSink(opts.store, opts.onError);

  // `interpret` is optional when `C extends Cmd<never>`; default a missing map
  // to `{}` — a Cmd with no handler is skipped, invariant 6's forward progress
  // for a miswired consumer.
  const interpretMap = ((opts as { interpret?: Interpret<M, C, Ctx> })
    .interpret ?? {}) as Readonly<Record<string, LoopHandler<M> | undefined>>;

  // The runner for a Sub type: the one handed to `run` in `subscribe`, else
  // the engine's built-in of that name (#270 — a user entry overrides a
  // built-in). Looked up per start rather than merged once, so a handler table
  // that resolves its cells lazily (`/react` reads the latest render's) is
  // honoured.
  const subscribeTable = (opts as { subscribe?: unknown }).subscribe as
    | Readonly<Record<string, UserRunner<Ctx, M> | undefined>>
    | undefined;
  const builtins = builtinRunners as Readonly<
    Record<string, UserRunner<Ctx, M> | undefined>
  >;

  // A Promise runner has no failure channel of its own: the one failure the
  // engine sees is a throw while it starts, which the loop turns into a stopped
  // run (#309). So the runner is called with the three arguments it declares.
  function runnerFor(type: string): LoopRunner<Ctx, M> | undefined {
    const runner = subscribeTable?.[type] ?? builtins[type];
    if (runner === undefined) return undefined;
    return (sub, ctx, dispatch) => runner(sub, ctx, dispatch);
  }

  const handle = startLoop<S, M, C, Ctx>({
    init: machine.init,
    reduce: (state, msg) => applyCell<S, M, C>(machine, state, msg),
    subs: subEntriesOf<S>(machine),
    runnerFor,
    gate: subGateOf(opts),
    handlerFor: (type) => interpretMap[type],
    store: opts.store,
    boot: opts.boot,
    // `ctx` is conditionally optional (see `CtxArg`); default the nullish case
    // to `{}` so the handler ctx and `init(loaded, ctx)` get a value.
    ctx: (opts.ctx ?? {}) as Ctx,
    onError: opts.onError,
    disposeTimeoutMs: opts.disposeTimeoutMs ?? 5_000,
    idleCap: opts.__idleCap ?? 100_000,
    cancellation: opts.cancellation,
    extensions: builtinExtensions<S, M, C, E>(machine, opts),
    // A Sub failure and a halting reducer throw stop the run the same way
    // (ADR 0033). Deferred: a runner that throws during a storeless boot fails
    // before `startLoop` has returned the handle.
    stopOnFailure: () => {
      queueMicrotask(() => void handle.stop());
    },
  });
  return handle as unknown as BootingRun<S, M, E> & LiveWorkProbe;
}

/** A runner as a caller hands it to `run` in `subscribe`. */
type UserRunner<Ctx, M> = (
  sub: Sub,
  ctx: Ctx,
  dispatch: (msg: M) => void,
) => Dispose;

/**
 * Is the runtime provably out of ways to transition on its own? True only when
 * the handle carries the `liveWork` read and it counts zero live Subs and zero
 * in-flight Cmds. A handle without the read (a wrapper that rebuilt the object
 * without spreading it) cannot be proven stalled, so the drive keeps waiting —
 * the pre-#68 contract, never a false stall.
 */
function isStalled(runtime: object): boolean {
  const probe = (runtime as Partial<LiveWorkProbe>)[liveWork];
  if (probe === undefined) return false;
  const live = probe();
  return live.subs === 0 && live.cmds === 0;
}

/**
 * The outside-in stop, as a PAIR. A signal is only cancellation if something can
 * turn "aborted" into a transition this machine understands, and the kernel has
 * no built-in cancel Msg any more than it has a built-in terminal set — so the
 * `signal` and the `cancel` that reads it are one option, present together or
 * absent together. A discriminated union rather than two optional fields, on the
 * same reasoning as `AgentCompactionConfig`: a signal with no `cancel` is a stop
 * button wired to nothing, and that is a state worth making unrepresentable
 * rather than checking for.
 */
type DriveCancellation<S, M> =
  | {
      readonly signal?: undefined;
      readonly cancel?: undefined;
    }
  | {
      /**
       * Abort the run through this signal. On abort the drive dispatches
       * `cancel`'s Msg and resolves on the State that lands — it does NOT reject,
       * and a cancellation is never a `DriveFailedError`. Already aborted when
       * the drive is called → the cancel Msg goes in place of `start`, so the
       * run ends without the start's effects ever firing.
       */
      readonly signal: AbortSignal;
      /**
       * The Msg that settles this machine as cancelled, chosen off the current
       * State exactly as `start` is. PURE. It must land a State `isTerminal`
       * holds for — the drive resolves on the terminal predicate, not on the
       * abort — and that State should be DURABLE, or a reload resumes the run
       * its caller stopped.
       */
      readonly cancel: (state: S) => M;
    };

/** Options for `driveToDone`. */
export type DriveToDoneOptions<
  S,
  M extends { _tag: string } = never,
> = DriveCancellation<S, M> & {
  /**
   * Marks a terminal State as a FAILURE. A State this holds for ends the drive
   * like any terminal one — the runtime is stopped — but the drive REJECTS with
   * `DriveFailedError` carrying it instead of resolving. A failed State is
   * terminal by definition; it need not also satisfy `isTerminal`. Omit → the
   * drive never rejects on State, only on a runtime error.
   */
  readonly failed?: (state: S) => boolean;
};

/**
 * Drive a machine from `start` to its terminal State in one call, then tear the
 * runtime down. The one-shot shape every "run this machine to done" test and
 * caller boundary otherwise hand-wires as six steps — `await ready`, `observe`,
 * park a promise, `dispatch(start)`, `getState()`, `stop()` — with the observer
 * leak and the forgotten `stop` those six steps invite.
 *
 * Takes the handle `run()` returns (a `Runtime` extends it, so a booted one is
 * accepted too), awaits `ready`, dispatches `start`, and resolves with the first
 * State for which `isTerminal` holds. A machine that boots already terminal (a
 * rehydrated finished run) resolves on its boot State and `start` is never
 * dispatched — a finished run has nothing to set in motion. `start` may be a
 * function of the boot State instead of a Msg: a machine rehydrated MID-run
 * needs its resume Msg, not its start Msg, and only the boot State says which
 * (the agent's `agent_boot` vs `agent_start` is the case in point). The
 * observer is detached and `stop()` awaited on EVERY exit: resolve, `failed`,
 * a stall, a boot or dispatch throw, the quiescence cap.
 *
 * Use this for a deliberate host `start` Msg after boot. Subs have already
 * opened by then. A machine whose restored first move must precede their Msgs
 * returns its resume Cmds and in-flight State from init instead; do not also
 * use `start` to resume that same work.
 *
 * Rejections are typed, never silent:
 *   - `DriveFailedError<S>` when `opts.failed` marks the final State — the State
 *     rides on `error.state`.
 *   - `DriveStalledError<S>` when `start`'s follow-up chain quiesces on a State
 *     that is neither terminal nor `failed` and the runtime has no live Sub and
 *     no Cmd in flight — nothing inside it can deliver another transition, so
 *     waiting would be a hang with the runtime leaked. The stalled State rides
 *     on `error.state`. A machine that CAN still move is not stalled: a live Sub
 *     that delivers the terminal Msg after the dispatch
 *     quiesces keeps the drive waiting, and it resolves on that State. What the
 *     runtime cannot see — a dispatch from outside it after quiescence — does
 *     not count as live; a machine that depends on one declares it as a Sub. A
 *     stall that a Cmd handler's failure left rejects with that failure instead
 *     (the bullet after next).
 *   - `QuiescenceTimeoutError` when `start`'s follow-up chain never settles —
 *     the SAME cap `dispatch` and `idle()` already reject on (invariant 6), not a
 *     second clock. A livelocking machine surfaces as its own failure class.
 *   - the Cmd handler failure that left the drive stalled, as the handler threw
 *     it (the same object), in place of `DriveStalledError`. A failure with no
 *     caller to reject at (a throw on a later hop, or any throw or contract
 *     breach of a `Cmd.define`d handler) goes to `onError` by itself, and the
 *     drive would then find nothing live and stall with the cause gone. So while
 *     `dispatch(start)` runs, the drive holds such a failure, and decides it at
 *     its one stall check, when that dispatch quiesces. A stall rejects with the
 *     first held failure, and every other held failure goes to `onError`, in
 *     order. A drive that resolves, or keeps waiting on a live Sub or Cmd, sends
 *     every held failure to `onError` at once. After that check nothing is held:
 *     a failure goes to `onError` as it happens, so each is heard once, under
 *     its own phase, as soon as its outcome is known. A hand-written Cmd's throw
 *     on the first hop rejects the drive at once, as `dispatch(start)` does; if
 *     it lands after the drive resolved, `onError` hears it. A failure that is
 *     not a handler's, such as a store that refuses a later hop's save, goes to
 *     `onError` and the drive stalls as before. A run no one drives is
 *     unchanged.
 *   - the boot error, or whatever `dispatch(start)` rejects with, otherwise.
 *
 * `isTerminal` is caller-supplied, exactly as `run()`'s `terminal` option is —
 * the kernel has no built-in terminal-set concept and this does not add one.
 *
 * Cancellation is the same story: `{ signal, cancel }` stops the drive from
 * outside, and it settles the run rather than escaping it. On abort the drive
 * dispatches `cancel`'s Msg and RESOLVES on the terminal State that transition
 * lands — no rejection, no `DriveFailedError`, no `AbortError`. That is the whole
 * point of routing a stop through the Model: the outcome is durable, so a killed
 * process resumes reading a run that ended instead of restarting one someone
 * stopped. A cancel that THROWS is the one abort that rejects: it lands
 * no State, so its error is what the drive has to report — and that holds
 * whether the `cancel` function throws synchronously or the fold it produced
 * throws later, since both leave the run with no State to settle on. A State the
 * caller's `failed` predicate marks rejects on an abort exit exactly as it does
 * anywhere else. In-flight effects are not recalled — a promise cannot be cancelled —
 * so they settle to their own end and `stop()` drains them, up to
 * `disposeTimeoutMs`;
 * keeping their results off the public channels is the machine's own business.
 * Omit the pair and every path here behaves exactly as it did before.
 *
 * @param handle     the handle `run(machine, opts)` returned.
 * @param start      the Msg that sets the run in motion, or a function choosing
 *                   it off the boot State. PURE.
 * @param isTerminal the terminal predicate over the machine's State. PURE.
 * @param opts       an optional `failed` predicate and an optional
 *                   `{ signal, cancel }` pair (see {@link DriveToDoneOptions}).
 */
export async function driveToDone<
  S,
  M extends { _tag: string },
  E extends { _tag: string } = never,
  // Infer the builder's return with its literals, then check it against M.
  // Typed directly as (booted: S) => M, it widens while M is inferred.
  B extends (booted: S) => M = (booted: S) => M,
>(
  handle: BootingRuntime<S, M, E>,
  start: M | B,
  isTerminal: (state: S) => boolean,
  opts: DriveToDoneOptions<S, M> = {},
): Promise<S> {
  const failed = opts.failed ?? (() => false);
  const settles = (state: S): boolean => isTerminal(state) || failed(state);
  let detach: (() => void) | undefined;
  let unlisten: (() => void) | undefined;
  let watch: DriveWatch | undefined;
  // What the drive rejected with, and what `dispatch(start)` rejected with. A
  // dispatch failure the drive did not reject with has no caller left; once the
  // drive is over it goes to the sink, so each failure is heard once.
  let rejection: { readonly error: unknown } | undefined;
  let dispatchFailure: { readonly error: unknown } | undefined;
  let over = false;
  const hearLateDispatchFailure = (): void => {
    if (!over || dispatchFailure === undefined) return;
    const { error } = dispatchFailure;
    dispatchFailure = undefined;
    if (rejection === undefined || !Object.is(rejection.error, error)) {
      watch?.late(error);
    }
  };
  try {
    const runtime = await handle.ready;
    // A run that rehydrated already terminal has nothing to start: resolve on
    // the boot State without dispatching, so `start`'s Cmds are never left in
    // flight for `stop()` to discard. Read BEFORE the signal so a run that
    // already ended keeps the outcome it ended on — an abort arriving after the
    // fact does not restate a finished run as cancelled.
    const booted = runtime.getState();
    // The one exit check every branch below shares: a State the caller's
    // `failed` predicate marks rejects, wherever the drive reached it.
    const outcome = (state: S): S => {
      if (failed(state)) throw new DriveFailedError(state);
      return state;
    };
    if (settles(booted)) return outcome(booted);
    // Attach BEFORE dispatching so a terminal transition landing inside the
    // start dispatch is caught.
    const terminal = new Promise<S>((resolve) => {
      detach = runtime.observe((_msg, state) => {
        if (settles(state)) resolve(state);
      });
    });
    // An abort mid-run enqueues the cancel Msg on the SAME serial tail every
    // other dispatch uses, so it lands between transitions rather than inside
    // one. Work already enqueued when the abort arrives still folds; work the
    // machine would have enqueued after it does not, because the cancelled State
    // is terminal and its verbs stop emitting. `dispatchOnce` (not `dispatch`)
    // because the cancel has no follow-up chain to drain. Its rejection is NOT
    // swallowed: only the cancel fold can land the terminal State on an abort,
    // so a cancel that throws leaves `terminal` with nothing to resolve it and
    // the drive would park forever (#170). `cancelFailed` carries that rejection
    // into whichever race the branch below awaits.
    let cancelFailed: Promise<never> | undefined;
    if (opts.signal !== undefined) {
      const { signal, cancel } = opts;
      let onCancelError!: (error: unknown) => void;
      cancelFailed = new Promise<never>((_resolve, reject) => {
        onCancelError = reject;
      });
      // The try covers the SYNCHRONOUS call site too, not just the dispatch it
      // returns: a caller-supplied `cancel` that throws before it ever produces
      // a Msg would otherwise escape this listener, and a listener's throw goes
      // nowhere — no caller frame to catch it, `terminal` still unresolved, the
      // drive parked exactly as #170 described (#174). Both throws are the same
      // fact — the cancel fold could not land a State — so both take the one
      // route out through `onCancelError`.
      const onAbort = () => {
        try {
          runtime.dispatchOnce(cancel(runtime.getState())).catch(onCancelError);
        } catch (error) {
          onCancelError(error);
        }
      };
      // Already aborted → cancel INSTEAD of starting, so `start`'s effects (a
      // model call, for the agent) never fire at all.
      if (signal.aborted) {
        onAbort();
        return outcome(await Promise.race([terminal, cancelFailed]));
      }
      signal.addEventListener("abort", onAbort, { once: true });
      unlisten = () => signal.removeEventListener("abort", onAbort);
    }
    // A Cmd handler's failure with no caller to reject at would go to `onError`
    // and leave this drive to find nothing live and stall, its cause gone. Watch
    // the run instead: the loop holds such a failure until the stall check
    // below, which rejects with the first one if the drive stalls. Whatever way
    // the drive ends first, the held failures go to the sink, so none is lost or
    // heard twice. A handle that lost the probe (a wrapper that rebuilt the
    // object without spreading it) holds nothing and behaves as it did before.
    watch = (runtime as Partial<DriveFailureProbe>)[driveFailure]?.();
    // The race lets a dispatch rejection (reducer / interpret throw, the
    // quiescence cap) surface here instead of floating as an unhandled rejection
    // while the terminal await parks forever.
    const msg = typeof start === "function" ? start(booted) : start;
    const dispatched = runtime.dispatch(msg);
    dispatched.catch((error: unknown) => {
      dispatchFailure = { error };
      hearLateDispatchFailure();
    });
    const started = dispatched.then(() => {
      // Quiesced. A settling State already went through the observer, so
      // `terminal` is resolved; otherwise the wait is legitimate only while the
      // runtime itself can still transition. With no live Sub and no Cmd in
      // flight nothing is coming, and the wait becomes the hang #68 names. This
      // is the one check, and it decides every Cmd handler failure held on the
      // way: a stall rejects with the first, and anything else sends them all
      // to `onError`.
      const parked = runtime.getState();
      const stalled = !settles(parked) && isStalled(runtime);
      const cause = watch?.release(stalled);
      if (stalled) {
        throw cause === undefined ? new DriveStalledError(parked) : cause.error;
      }
      return terminal;
    });
    // `cancelFailed` rides the race for the mid-run abort: `started` cannot
    // carry the cancel's rejection, having usually resolved long before the
    // abort arrives.
    const racers: Promise<S>[] = [terminal, started];
    if (cancelFailed !== undefined) racers.push(cancelFailed);
    return outcome(await Promise.race(racers));
  } catch (error) {
    rejection = { error };
    throw error;
  } finally {
    detach?.();
    // The abort listener outlives this call unless it is removed: a signal a
    // caller reuses across runs would otherwise accumulate one dispatch per run
    // it has already finished.
    unlisten?.();
    over = true;
    watch?.release(false);
    hearLateDispatchFailure();
    // `stop()` resolves by contract, so awaiting it here cannot mask the error
    // a rejecting branch above is carrying. It can delay it, by up to
    // `disposeTimeoutMs` per wait, while a Cmd handler has not returned.
    await handle.stop();
  }
}

/**
 * One request against a stored machine: boot the run, apply one Msg, wait for
 * that dispatch to settle (the Cmds it started and their answers included),
 * stop the run, and resolve with the State it left.
 *
 * It rejects with:
 *   - the boot error, such as `StoreRefusedError` for a save `migrate` refuses;
 *   - a throw from `msg` when it is a function of the booted State;
 *   - what the dispatch rejects with: `NoCellError` for a Msg the stored State
 *     does not take, `StoreConflictError` when another writer saved first, a
 *     reducer throw;
 *   - the first Cmd handler failure the dispatch met, as the handler threw it.
 *     `onError` hears every later one and not that one, so each failure is
 *     heard once, as in {@link driveToDone}.
 *
 * A declared failure (`err(...)` from a `Cmd.define` handler) is a Msg the
 * machine folds, not a rejection. The run is stopped on every path.
 *
 * @param handle the handle `run(machine, opts)` returned.
 * @param msg    the Msg to apply, or a function choosing it off the booted
 *               State. PURE.
 */
export async function driveOne<
  S,
  M extends { _tag: string },
  E extends { _tag: string } = never,
  // See driveToDone's builder type parameter for why inference stays separate.
  B extends (booted: S) => M = (booted: S) => M,
>(handle: BootingRuntime<S, M, E>, msg: M | B): Promise<S> {
  let watch: DriveWatch | undefined;
  try {
    const runtime = await handle.ready;
    watch = (runtime as Partial<DriveFailureProbe>)[driveFailure]?.();
    await runtime.dispatch(
      typeof msg === "function" ? msg(runtime.getState()) : msg,
    );
    const cause = watch?.release(true);
    if (cause !== undefined) throw cause.error;
    return runtime.getState();
  } finally {
    watch?.release(false);
    await handle.stop();
  }
}
