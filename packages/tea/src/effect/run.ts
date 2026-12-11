/**
 * The Effect engine's `run` (#283): the same machine the Promise engine runs,
 * with Effect handlers, Effect sub runners, the caller's Layers and
 * interruption on stop.
 *
 * It runs the one core loop both engines share (`src/internal/engine/loop.ts`)
 * with the same built-ins in the same order, so a machine folds the same way on
 * either engine. What this file adds is the Effect edge:
 *
 *   - an `interpret` cell returns `Effect<Ok, E, R>`, read with
 *     `Effect.result`: a success settles `_ok`, a declared failure settles
 *     `_err`, a defect goes to the error sink;
 *   - a `subscribe` runner returns a `Stream<Msg>`, drained on its own fiber;
 *   - every handler and runner fiber runs with the services the caller
 *     provided, so `R` reaches them from the caller's Layers;
 *   - stopping interrupts every handler fiber still in flight;
 *   - the handle's verbs are Effects with a typed error channel
 *     (`./handle`, `./failures`).
 */

import {
  Cause,
  Clock,
  Context,
  Effect,
  Exit,
  Fiber,
  Result,
  Scope,
  Stream,
} from "effect";
import { timerDeadline } from "../internal/engine/builtin-runners";
import {
  builtinExtensions,
  refuseFencedRunWithoutSink,
} from "../internal/engine/builtins";
import type { InstalledStateRead } from "../internal/engine/installed-state";
import {
  defaultOnError,
  type LiveWorkProbe,
  type LoopHandler,
  type LoopRunner,
  type Postable,
  startLoop,
} from "../internal/engine/loop";
import { failHandler } from "../internal/engine/store-session";
import { subGateOf } from "../internal/engine/sub-gate";
import type {
  BuiltinSub,
  BuiltinSubType,
  Cmd,
  DeclaredErrorsOf,
  ErrorsOf,
  Machine,
  OkOfCmd,
  Sub,
  TimerSub,
} from "../pure/core";
import { applyCellOrIgnore, Outcome, type Owed, owed } from "../pure/core";
import type {
  CtxArg,
  Runtime,
  StoreAndOnError,
  Supervision,
  TelemetrySink,
} from "../runtime-types";
import { withAnswers } from "./answers";
import { spawnedScope } from "./children";
import { CellFailure, saveFailures, unwrapped } from "./failures";
import { type EffectBootingRun, effectHandle } from "./handle";

// === The handler and runner shapes ===

/**
 * One Effect `interpret` cell. For a `Cmd.define`d Cmd it succeeds with the
 * Cmd's `Ok` and fails with one of its declared tags, and the engine mints
 * `<name>_ok` / `<name>_err` from that (ADR 0021). For a hand-written Cmd it
 * succeeds with a follow-up Msg, a list of them (dispatched in order), or
 * nothing, and its failure fails the dispatch with that error, typed on the
 * handle (see {@link CellErrors}). `R` is whatever services it reads.
 */
export type EffectInterpretCell<
  M extends { _tag: string },
  C extends Cmd,
  R = unknown,
> =
  unknown extends ErrorsOf<C>
    ? (
        cmd: C,
        ctx?: unknown,
        // biome-ignore lint/suspicious/noConfusingVoidType: a hand-written Cmd's handler may settle with nothing
      ) => Effect.Effect<M | readonly M[] | void, unknown, R>
    : (
        cmd: C,
        ctx?: unknown,
      ) => Effect.Effect<OkOfCmd<C> | Owed, DeclaredErrorsOf<C>, R>;

/**
 * The Effect engine's `interpret` map: one cell per Cmd variant, each reading
 * services within `R`.
 */
export type EffectInterpret<
  M extends { _tag: string },
  C extends Cmd,
  R = unknown,
> = {
  readonly [K in C["_tag"]]: EffectInterpretCell<M, Extract<C, { _tag: K }>, R>;
};

/**
 * One Effect sub runner: the Sub in, a `Stream` of Msgs out. The engine drains
 * it on its own fiber and interrupts that fiber when the Sub stops.
 *
 * A Sub maps the errors it expects into Msgs itself, the way an Elm `Sub msg`
 * carries no error type: `Stream.catchTag("Closed", () => Stream.make({ _tag:
 * "disconnected" }))`. A stream that still fails reaches the error sink under
 * `"sub"` and stops the run (#309), and `done()` fails with `SubFailed`.
 */
export type EffectRunner<
  M extends { _tag: string },
  U extends Sub,
  R = unknown,
> = (sub: U) => Stream.Stream<M, unknown, R>;

/**
 * The Effect engine's `subscribe` map: a runner for every Sub type the machine
 * declares beyond the built-ins, and optionally one for a built-in, which
 * replaces the engine's own (#270 R2.1).
 */
export type EffectSubscribe<
  M extends { _tag: string },
  U extends Sub,
  R = unknown,
> = {
  readonly [K in Exclude<U["_tag"], BuiltinSubType>]: EffectRunner<
    M,
    Extract<U, { _tag: K }>,
    R
  >;
} & {
  readonly [K in BuiltinSubType]?: EffectRunner<
    M,
    Extract<BuiltinSub<M>, { _tag: K }>,
    R
  >;
};

/** The services every cell of an `interpret` map reads. */
export type InterpretServices<I> = {
  [K in keyof I]: ServicesOfCell<I[K]>;
}[keyof I];

type ServicesOfCell<F> = F extends (
  cmd: never,
) => Effect.Effect<unknown, unknown, infer R>
  ? R
  : never;

/**
 * The failures a dispatch on the handle can end with from an `interpret` map:
 * the error type of every hand-written Cmd's cell. A `Cmd.define`d Cmd's
 * declared failure settles its `_err` Msg instead, so it adds nothing here.
 */
export type CellErrors<C extends Cmd, I> = {
  [K in keyof I & C["_tag"]]: unknown extends ErrorsOf<Extract<C, { _tag: K }>>
    ? ErrorOfCell<I[K]>
    : never;
}[keyof I & C["_tag"]];

type ErrorOfCell<F> = F extends (
  cmd: never,
) => Effect.Effect<unknown, infer Err, unknown>
  ? Err
  : never;

/** The services every runner of a `subscribe` map reads. */
export type SubscribeServices<B> = {
  [K in keyof B]-?: ServicesOfRunner<NonNullable<B[K]>>;
}[keyof B];

type ServicesOfRunner<F> = F extends (
  sub: never,
) => Stream.Stream<unknown, unknown, infer R>
  ? R
  : never;

// `interpret` is optional for a machine that emits no Cmd, and `subscribe` for
// one that declares only built-in Subs — the same requiredness the Promise
// engine's `RunHandlers` carries.
export type InterpretOption<C extends Cmd, I> = [C] extends [Cmd<never>]
  ? { readonly interpret?: I }
  : { readonly interpret: I };

export type SubscribeOption<U extends Sub, B> = [
  Exclude<U["_tag"], BuiltinSubType>,
] extends [never]
  ? { readonly subscribe?: B }
  : { readonly subscribe: B };

/**
 * The options of the Effect engine's `run`. Beside `interpret` and
 * `subscribe`, they are the Promise engine's, with the same meaning; see `run`
 * in `@demlik/tea/promise` for each one's contract.
 */
export type EffectRunOptions<
  S,
  M extends { _tag: string },
  C extends Cmd,
  U extends Sub,
  Ctx,
  E extends { _tag: string },
  I,
  B,
> = CtxArg<Ctx> &
  InterpretOption<C, I> &
  SubscribeOption<U, B> &
  StoreAndOnError<S> & {
    /** Stamps `at` on minted Msgs and telemetry. Defaults to `Date.now`. */
    readonly clock?: () => number;
    /** Projects each applied transition to the public events `on` serves. */
    readonly events?: (msg: M, state: S) => readonly E[];
    /** The policy for a reducer throw. Defaults to `"stop"`. */
    readonly supervision?: Supervision;
    /** The terminal predicate `result()` and `done()` read. */
    readonly terminal?: (state: S) => boolean;
    /** A fire-and-forget sink for every applied transition. */
    readonly telemetry?: TelemetrySink;
    /**
     * How long `stop()` waits for the queue, and then for async teardown,
     * before giving up on each. Defaults to 5_000ms. `stop()` interrupts every
     * handler here, so the first wait ends early unless a handler cannot be
     * interrupted.
     *
     * A store call is not interrupted. tea starts none after `stop()` has
     * returned, but one already under way when `stop()` gave up can finish
     * after it. A fenced store refuses that late save. A custom plain store
     * that waits before it writes takes it over what a newer run saved, unless
     * it checks at its own write point. So a host that starts a new run on the
     * same store after a `stop()` that gave up needs a fenced store.
     */
    readonly disposeTimeoutMs?: number;
    /** `"restored"`: this start is a wake; see `run` in `@demlik/tea/promise`. */
    readonly boot?: "restored";
  };

// === Built-in runners ===

/** Emit the timer message once, after its deadline or relative delay. */
function timer<M>(sub: TimerSub<M>): Stream.Stream<M> {
  const { ms, msg } = sub.deps;
  const deadlineAtMs = timerDeadline(sub.deps);
  const wait =
    deadlineAtMs === undefined
      ? Effect.sleep(ms)
      : Effect.gen(function* () {
          let remaining = deadlineAtMs - (yield* Clock.currentTimeMillis);
          do {
            yield* Effect.sleep(Math.max(0, remaining));
            remaining = deadlineAtMs - (yield* Clock.currentTimeMillis);
          } while (remaining > 0);
        });
  return Stream.fromEffect(Effect.as(wait, msg));
}

/** The Effect engine's built-in runners, keyed by the Sub type each runs. */
export const builtinRunners = { timer } as const satisfies Record<
  BuiltinSubType,
  unknown
>;

// === Settling a cell ===

/**
 * The Effect a cell's Effect is run as: `Effect.result` makes a declared
 * failure a value, so only a defect or an interruption is left in the Exit's
 * cause. Read the Exit back with {@link settleCellExit}.
 */
export function cellResult(
  effect: Effect.Effect<unknown, unknown>,
): Effect.Effect<Result.Result<unknown, unknown>> {
  return Effect.result(effect);
}

/**
 * What one cell's run settles to, the rule the engine and the Effect `drive`
 * share so they cannot drift:
 *
 *   - interrupted — `undefined`, nothing to dispatch;
 *   - a defect — thrown;
 *   - a `Cmd.define`d Cmd (`defined`) — its success as `Outcome.ok`, its
 *     declared failure as `Outcome.err`, for the `Cmd.define` edge to mint;
 *   - a hand-written Cmd — its success (the follow-up Msgs) as is, its failure
 *     thrown as a {@link CellFailure}, so a caller types it.
 */
export function settleCellExit(
  exit: Exit.Exit<unknown, unknown>,
  defined: boolean,
): unknown {
  if (Exit.isFailure(exit)) {
    if (Cause.hasInterruptsOnly(exit.cause)) return undefined;
    throw Cause.squash(exit.cause);
  }
  const result = exit.value as Result.Result<unknown, unknown>;
  if (defined) {
    return Result.isSuccess(result)
      ? result.success === owed()
        ? result.success
        : Outcome.ok(result.success)
      : Outcome.err(result.failure);
  }
  if (Result.isFailure(result)) throw new CellFailure(result.failure);
  return result.success;
}

// === run ===

/**
 * Run `machine` on the Effect engine. The returned Effect needs a `Scope` and
 * the services its handlers and runners read, and yields the run handle. The
 * handle's members have the Promise engine's names; the ones that return a
 * Promise there return an Effect here, failing with `Stopped`, `StoreFailed`
 * or a hand-written cell's declared failure, so a host sorts them with
 * `Effect.catchTags`.
 *
 * Closing the scope stops the run and its Subs: every handler still in flight
 * is interrupted (its finalizers run), its Msg is never dispatched, and a
 * dispatch after stop fails with `Stopped`. The handle's `stop()` does the
 * same.
 *
 * A Sub whose Stream fails with an error it did not map to a Msg stops this run
 * alone. The run forks its own child of that scope and closes only the child,
 * so the rest of the scope stays open, and `done()` fails with `SubFailed`. A
 * handler or runner that reads `Scope.Scope` gets that child, so what it acquires
 * is released with the run. With no `onError`, the default sink still rethrows
 * the failure and ends the process. A reducer throw under the default `stop`
 * strategy closes that same child, so the run stops and `done()` fails with
 * what was thrown, as a defect (ADR 0033).
 *
 * A fenced store is fenced here exactly as on the Promise engine: the check is
 * one of the built-ins both engines run. A run on a store that is fenced at
 * runtime with no `onError` dies at start, before anything is loaded, even when
 * the store is typed plain `Store<S>` (ADR 0031).
 *
 * ```ts
 * const program = Effect.gen(function* () {
 *   const handle = yield* run(machine, {
 *     interpret: {
 *       fetch: (cmd) =>
 *         Effect.gen(function* () {
 *           const api = yield* Api;
 *           return yield* api.get(cmd.id);
 *         }),
 *     },
 *   });
 *   const runtime = yield* handle.ready;
 *   yield* runtime.dispatch({ _tag: "go", id: "7" });
 *   return runtime.getState();
 * });
 * Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(ApiLive)));
 * ```
 */
export function run<
  S,
  M extends { _tag: string },
  C extends Cmd,
  U extends Sub,
  Ctx,
  // The defaults read no services, so an omitted map adds none to `R`.
  I extends EffectInterpret<M, C> = EffectInterpret<M, C, never>,
  B extends EffectSubscribe<M, U> = EffectSubscribe<M, U, never>,
  E extends { _tag: string } = never,
>(
  machine: Machine<S, M, C, U, Ctx>,
  opts: EffectRunOptions<S, M, C, U, Ctx, E, I, B>,
): Effect.Effect<
  EffectBootingRun<S, M, E, CellErrors<C, I>>,
  never,
  Scope.Scope | InterpretServices<I> | SubscribeServices<B>
> {
  return Effect.gen(function* () {
    // A defect, before the run's scope exists, so nothing is loaded or saved.
    // It reads the caller's own `onError`: the loop only ever sees the wrapped one.
    yield* Effect.sync(() =>
      refuseFencedRunWithoutSink(opts.store, opts.onError),
    );
    const services = yield* Effect.context<
      InterpretServices<I> | SubscribeServices<B>
    >();
    const callerScope = yield* Scope.Scope;
    // The run's own scope: the caller's closing closes it, and a Sub failure
    // closes it and leaves the caller's open (ADR 0030).
    const scope = yield* Scope.fork(callerScope);
    // Handlers and runners read that scope as `Scope.Scope`, so what they acquire
    // is released with this run and not left in the caller's.
    const runServices = Context.add(services, Scope.Scope, scope);
    const fork = Effect.runForkWith(runServices) as ForkEffect;
    return yield* Effect.acquireRelease(
      Effect.sync(() =>
        effectHandle<S, M, E, CellErrors<C, I>>(
          start<S, M, C, U, Ctx, E>(
            machine,
            opts as EffectRunOptions<S, M, C, U, Ctx, E, unknown, unknown>,
            Effect.runPromiseExitWith(runServices) as RunEffect,
            fork,
            // Closing the Scope runs the release below, which stops the run.
            // A Scope that closes before that release is added runs it on add.
            (exit) =>
              fork(Scope.close(spawnedScope(callerScope) ?? scope, exit)),
          ),
        ),
      ),
      (runtime) => runtime.stop(),
    ).pipe(Scope.provide(scope));
  });
}

/** Run an erased Effect to its Exit, interruptible through `signal`. */
type RunEffect = (
  effect: Effect.Effect<unknown, unknown>,
  options: { readonly signal: AbortSignal },
) => Promise<Exit.Exit<unknown, unknown>>;

/** Fork an erased Effect onto its own fiber. */
type ForkEffect = (
  effect: Effect.Effect<unknown, unknown>,
) => Fiber.Fiber<unknown, unknown>;

type AnyCell = (cmd: unknown, ctx?: unknown) => Effect.Effect<unknown, unknown>;
type AnyRunner = (sub: Sub) => Stream.Stream<unknown, unknown>;

function start<
  S,
  M extends { _tag: string },
  C extends Cmd,
  U extends Sub,
  Ctx,
  E extends { _tag: string },
>(
  machine: Machine<S, M, C, U, Ctx>,
  opts: EffectRunOptions<S, M, C, U, Ctx, E, unknown, unknown>,
  runEffect: RunEffect,
  fork: ForkEffect,
  closeScope: (exit: Exit.Exit<never, unknown>) => void,
): Runtime<S, M, E> & LiveWorkProbe & Postable<S, M> & InstalledStateRead<S> {
  const interpret = ((opts as { interpret?: unknown }).interpret ??
    {}) as Readonly<Record<string, AnyCell | undefined>>;
  const subscribe = ((opts as { subscribe?: unknown }).subscribe ??
    {}) as Readonly<Record<string, AnyRunner | undefined>>;
  const builtins = builtinRunners as unknown as Readonly<
    Record<string, AnyRunner | undefined>
  >;
  const defined = new Set((machine.cmds ?? []).map((def) => def.cmdType));

  // Aborted on stop: every handler fiber runs under this signal, so aborting
  // it interrupts all of them at once.
  const interruption = new AbortController();

  // Interrupted by stop, a cell settles to nothing. A defect throws: for a
  // defined Cmd the `Cmd.define` edge routes it to the error sink, for a
  // hand-written one it rejects the dispatch. A hand-written cell's failure is
  // marked, so the handle fails the dispatch with it as a typed error.
  async function settle(
    cell: AnyCell,
    cmd: unknown,
    ctx: unknown,
  ): Promise<unknown> {
    const type = (cmd as { _tag: string })._tag;
    const exit = await runEffect(cellResult(cell(cmd, ctx)), {
      signal: interruption.signal,
    });
    if (Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause))
      failHandler(ctx);
    return settleCellExit(exit, defined.has(type));
  }

  function handlerFor(type: string): LoopHandler<M> | undefined {
    const cell = interpret[type];
    if (cell === undefined) return undefined;
    // A logged delivery's cell reaches the loop's dispatch through
    // `Cmd.answers(ctx)` (#1060); elsewhere the ctx passes unchanged.
    return (cmd, ctx, dispatch) =>
      settle(cell, cmd, withAnswers(ctx, dispatch));
  }

  // The Cause the run's own Scope closes with when a Sub fails: the Stream's own
  // when a Stream failed, else the runner's throw as a defect.
  let subFailure: Cause.Cause<unknown> | undefined;

  // A runner's Msgs reach the loop through its `dispatch`, which queues each
  // one behind the step in progress — never a transition on the stream's own
  // fiber (spike #260). A Stream that fails with anything but an interrupt
  // failed with an error the Sub did not map to a Msg, and the run stops
  // (#309).
  function runnerFor(type: string): LoopRunner<Ctx, M> | undefined {
    const make = subscribe[type] ?? builtins[type];
    if (make === undefined) return undefined;
    return (sub, _ctx, dispatch, fail) => {
      const drain = Stream.runForEach(make(sub), (msg) =>
        Effect.sync(() => dispatch(msg as M)),
      ).pipe(
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.void
            : Effect.sync(() => {
                subFailure ??= cause;
                fail(Cause.squash(cause));
              }),
        ),
      );
      const fiber = fork(drain);
      return () => Effect.runPromise(Fiber.interrupt(fiber));
    };
  }

  // The sink is handed what was thrown, never the edge's marker around it.
  const sink = opts.onError ?? defaultOnError;

  const handle = startLoop<S, M, C, Ctx>({
    init: machine.init,
    reduce: (state, msg) => applyCellOrIgnore<S, M, C>(machine, state, msg),
    subs: machine.subs ?? [],
    runnerFor,
    gate: subGateOf(opts),
    handlerFor,
    store: opts.store,
    boot: opts.boot,
    ctx: (opts.ctx ?? {}) as Ctx,
    onError: (error, context) => sink(unwrapped(error), context),
    disposeTimeoutMs: opts.disposeTimeoutMs ?? 5_000,
    idleCap: 100_000,
    // The save marker wraps outermost, around the fence the built-ins add.
    extensions: [
      saveFailures<S, M, C>(),
      ...builtinExtensions<S, M, C, E>(machine, opts),
    ],
    // A Sub failure closes the run's Scope with the Stream's own Cause, and a
    // halting reducer throw with what was thrown as a defect (ADR 0033).
    stopOnFailure: (failure) =>
      closeScope(
        Exit.failCause(
          (failure.kind === "sub" ? subFailure : undefined) ??
            Cause.die(failure.error),
        ),
      ),
  });

  // Stop closes the gate first, so nothing an interrupted handler leaves
  // behind is dispatched, then interrupts every handler still in flight so the
  // drain it waits on can finish.
  const stopLoop = handle.stop;
  handle.stop = () => {
    const stopped = stopLoop();
    interruption.abort();
    return stopped;
  };
  return handle as unknown as Runtime<S, M, E> &
    LiveWorkProbe &
    Postable<S, M> &
    InstalledStateRead<S>;
}
