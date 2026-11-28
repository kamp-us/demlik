/**
 * @demlik/tea runtime interface surface + pure helpers — the public types,
 * interfaces, and construction/composition helpers the runtime (`./run`)
 * implements against: `Store`, the error-sink and supervision contracts, the
 * engine-neutral `RunHandle` / `BootedRunHandle` host adapters are typed on,
 * the Promise engine's `RuntimeRef` / `BootingRuntime` / `Runtime` handle
 * hierarchy that widens it, `definePort`, the
 * identity-typed constructors `defineMachine` / `asReducer`, and the pure tools
 * `replay` (compose without running) and `tryInterpret` (Railway).
 */

import { describeError } from "./describe-error";
import type {
  EffectConfirmed,
  EffectOwed,
  OwedEffect,
} from "./internal/persistence/durable-log/durable-effects";
import type {
  AnyCmdDef,
  BuiltinSub,
  CmdOf,
  DeliveryId,
  HandlerCtx,
  InterpretDetached,
  Machine,
  Port,
  Reducer,
  RunHandlers,
  Settled,
  Sub,
  Transitions,
} from "./pure/core";
import {
  __DEV__,
  assertDistinctCmdNames,
  assertPureResult,
  type Cmd,
  deepFreeze,
  desiredSub,
  detectUpdateForm,
  foldUpdates,
  lookupCell,
  NoCellError,
  Outcome,
  subEntriesOf,
  type UpdateForm,
} from "./pure/core";

// The nominal brand minted ONLY through the validated construction path
// (`asReducer` / `defineMachine`). A raw record of handlers is a structural
// `Reducer<S, M, C>`; a branded one has passed through the single minting
// boundary. The brand is an *optional* phantom so the structural annotation form
// (`const update: Reducer<...> = { ... }`) keeps accepting plain object literals
// — the guard that rejects an async reducer is `SyncReturn`'s non-thenable
// return, enforced on every cell.
declare const ReducerBrand: unique symbol;

/**
 * A `Reducer` or `Transitions` value that went through `asReducer` or
 * `defineMachine`. It carries the phantom brand and otherwise behaves exactly
 * like the unbranded value.
 */
export type Branded<T> = T & { readonly [ReducerBrand]: true };

/**
 * Compile-time exhaustiveness assertion for default branches of switches over
 * discriminated unions narrowed by hand (Sub handlers, message-bridge
 * dispatchers, port fanouts) — TS narrows the operand to `never` only if every
 * variant is covered, so adding one produces a compile error at the `absurd(x)`
 * site. Strengthens invariant 7 (identity is explicit).
 *
 * @example
 * ```ts
 * import { absurd } from "@demlik/tea";
 *
 * type Msg = { _tag: "a" } | { _tag: "b" };
 *
 * function label(msg: Msg): string {
 *   switch (msg._tag) {
 *     case "a": return "A";
 *     case "b": return "B";
 *     default: return absurd(msg);  // compile error if a "c" is added
 *   }
 * }
 * ```
 */
export function absurd(x: never): never {
  throw new Error(`unreachable: ${JSON.stringify(x)}`);
}

// Naming the no-op forces the author to *decide* "this cell does nothing" (a
// real decision), distinct from "I forgot to write this cell" (which the mapped
// type rejects); an implicit wildcard would silently swallow a future Msg
// variant that should be handled. Assignable to any Transitions cell regardless
// of S/M/C concrete types.
/**
 * An update cell that ignores its Msg: it returns the state unchanged, with no
 * Cmds. Use it to say a state deliberately does nothing for a Msg.
 */
export const noop = <S, M, C extends Cmd>(
  state: S,
  _msg: M,
): readonly [S, readonly C[]] => [state, []];

// Module-level registry — process-scope, identity-by-name. The runtime witness
// that every port name in this process is unique. Cleared only by the test-only
// `__resetPortRegistry()` helper.
const definedPortNames = new Set<string>();

/**
 * Thrown by `definePort` when a name has already been registered in the current
 * process. It mechanizes invariant 7 (identity is explicit) at the runtime
 * layer the type system cannot reach (string names compared at runtime).
 */
export class PortNameCollisionError extends Error {
  override readonly name = "PortNameCollisionError";
  readonly _tag = "PortNameCollisionError" as const;
  constructor(portName: string) {
    super(
      `definePort: a port named "${portName}" was already defined. ` +
        `Each definePort call must use a unique name. ` +
        `If two modules need the same port, export it from one module and import it.`,
    );
  }
}

/**
 * Test-only escape hatch — clears the module-level port-name registry so the
 * collision assert in `definePort` doesn't false-positive across vitest's
 * non-isolated runs. Production code MUST NOT call this.
 *
 * @internal test-only
 */
export function __resetPortRegistry(): void {
  definedPortNames.clear();
}

/**
 * Which otherwise-unattributable runtime path produced an error. Every fanout is
 * throw-isolated so one bad consumer never strands its siblings, and the
 * isolated throw routes to the `OnError` sink rather than a bare `console.error`.
 *
 * - `"follow-up"` — a Msg sent with `tell`, by a Sub, or by a Cmd rejected with
 *   no caller to receive the rejection. A reducer's thrown object is already
 *   reported under `"reduce"`, and a Sub runner's throw as it starts under
 *   `"sub"`; neither is reported again here. Primitive throws
 *   cannot be tracked by identity and still reach both phases.
 *   A rejection caused by `stop()`'s own teardown is NOT this phase — see
 *   `"discard"`.
 * - `"interpret"` — a `Cmd.define`d handler failed outside its declared
 *   channel (ADR 0021): it threw, returned an `Err` whose tag it does not
 *   declare (`UndeclaredFailureError`), or returned something the engine cannot
 *   mint (`OutcomeContractError`, `AsyncSchemaError`). No `_err` Msg is
 *   dispatched, and the dispatch that emitted the Cmd still resolves.
 * - `"stop-save"` — the final `store.save(state)` inside `stop()` threw
 *   (`stop()` resolves regardless, so without the sink this was silent loss).
 * - `"reduce"` — the pure `update` (reducer) threw synchronously; the configured
 *   `Supervision` strategy decides what happens next, but the throw is surfaced
 *   here as data first.
 * - `"listener"` — a `runtime.subscribe(...)` listener threw during fanout.
 * - `"observer"` — a `runtime.observe(...)` observer threw during fanout, or
 *   the `telemetry` sink threw or rejected.
 * - `"event"` — the `events` projector or an `on(type, ...)` handler threw.
 * - `"boot"` — an `onBoot` handler threw (boot fanout, or a late registration),
 *   or the `agent_boot` dispatch `createAgentHost` queues for a restored run
 *   rejected, for example because its save failed.
 * - `"port-emit"` — a `subscribePort` listener threw during a port emission.
 * - `"sub-cleanup"` — a subscription's cleanup threw (reconcile-removal or
 *   `stop()` teardown).
 * - `"sub"` — a running Sub failed with an error it did not turn into a Msg:
 *   its runner threw while starting, or (Effect engine) its Stream failed. The
 *   run stops — on the Effect engine by closing its Scope with the failure. A
 *   Sub that expects an error maps it to a Msg itself; there is no hook for it
 *   here.
 * - `"discard"` — work lost to a teardown the host asked for. Four witnesses,
 *   each carrying a `RuntimeDiscardNotice`: `stop()` was called while interpret
 *   handlers were still awaiting (`RuntimeDiscardedError`), a Msg that
 *   arrived DURING `stop()`'s drain, or from a handler `stop()` gave up on, and
 *   so could not be delivered (`DispatchDiscardedError`), a drain that did not
 *   finish inside `disposeTimeoutMs`, which also counts the Msgs that were still
 *   queued (`DrainTimeoutNotice`), and teardown work that did not settle inside
 *   `disposeTimeoutMs`
 *   (`DisposeTimeoutNotice`). The one phase that is a
 *   LIFECYCLE report rather than a failure: legal, merely lossy.
 * - `"identity-drop"` — the `Identity` filter dropped a message addressed to a
 *   different instance (`IdentityDropNotice`). Its own phase rather than
 *   `"discard"`: the loss is the FILTER WORKING, not a teardown, and a host
 *   routing it (a metric, a 409 back to the caller) wants it apart from
 *   unmount-time noise. Warn-only, like every `RuntimeDiscardNotice`.
 *
 * The phase never decides fatality — the ERROR CLASS does (`RuntimeDiscardNotice`
 * warns, everything else rethrows). A phase is attached by the report site, so a
 * consumer sink that throws while handling a `"discard"` report inherits that
 * phase; keying the warn-only path on it would make the sink's own defect vanish.
 */
export type RuntimeErrorPhase =
  | "follow-up"
  | "interpret"
  | "stop-save"
  | "reduce"
  | "listener"
  | "observer"
  | "event"
  | "boot"
  | "port-emit"
  | "sub-cleanup"
  | "sub"
  | "discard"
  | "identity-drop";

/**
 * What the `telemetry` sink passed to `run` receives, once per APPLIED
 * transition. Plain data, so a recorded stream stays durable.
 */
export interface TelemetryEvent {
  /** This run's applied transitions so far, counted from 1. Boot is not one. */
  readonly seq: number;
  /** The `Msg._tag` that drove the transition. */
  readonly msgType: string;
  /** When the transition committed, read off `run`'s `clock` (ms since epoch). */
  readonly at: number;
}

/**
 * The `telemetry` option of `run`: a fire-and-forget sink. The run never waits
 * on it, and a throw or rejection reaches `onError` under `"observer"` without
 * touching the run.
 */
export type TelemetrySink = (event: TelemetryEvent) => void | Promise<void>;

/** Context handed to an `OnError` sink alongside the error itself. */
export interface RuntimeErrorContext {
  readonly phase: RuntimeErrorPhase;
}

/**
 * Sink for runtime failures that have no caller to reject at. Configured via
 * `run(machine, { onError })`. Should be total — a throw inside the sink is
 * itself surfaced via the default sink, so it can never re-introduce a silent
 * failure.
 *
 * Optional, except beside a fenced store (see {@link StoreAndOnError}): there it
 * does not compile without one, and a run whose store is fenced at runtime is
 * refused at start without one, whatever its type says. With no
 * sink a `RuntimeDiscardNotice` is warned, and every other failure is rethrown on
 * a fresh macrotask, which ends a Node process and every run in it. That includes
 * a failing Sub (`"sub"`). A host running several machines in one process passes
 * a sink that decides what one run's failure means for the rest.
 */
export type OnError = (error: unknown, context: RuntimeErrorContext) => void;

// === Supervision: declared policy for a reducer throw ===
//
// A throw inside the pure `update` is a synchronous throw (the reentrancy brand
// makes a reducer provably synchronous), catchable in the dispatch loop — the
// seam Akka supervisor strategies / Erlang-OTP supervision trees occupy: "let it
// crash" becomes CONFIG. Every strategy routes the failure to `onError` with
// `phase: "reduce"` FIRST (invariant 6), then differs in what happens next:
//
//   - `stop`    — halt (SAFE DEFAULT). State is NOT advanced; the dispatch
//                 promise rejects; every subsequent dispatch rejects; `done()`
//                 rejects with the throw. Never a silent resume. The run then
//                 stops itself, as after a Sub failure and as a crashed OTP
//                 process ends: its Subs close, the final save runs, and on the
//                 Effect engine its Scope closes (ADR 0033).
//   - `escalate`— surface + propagate: the dispatch promise rejects so the
//                 failure bubbles to a parent supervisor. The runtime stays live.
//   - `restart` — re-init from a host-provided last-known-good state and keep
//                 folding. The core owns no snapshot logic — the host supplies
//                 `rehydrate()`, the core installs its result and continues.
//
// A Msg the current State has no cell for is NOT a reducer throw — no cell
// ran — so its `NoCellError` bypasses every strategy: that dispatch rejects,
// nothing is reported under `"reduce"`, and the run stays live (#310).

/** The three declared reducer-throw supervision strategies. */
export type SupervisionStrategy = "stop" | "escalate" | "restart";

/**
 * Declared supervision policy for a reducer (`update`) throw, at
 * `run(machine, { supervision })`. The bare-string shorthands (`"stop"` /
 * `"escalate"`) are accepted for the two strategies that need no host data;
 * `restart` MUST be the object form because it carries the `rehydrate` callback,
 * which MUST return a valid `S` synchronously (the reducer is synchronous, so
 * recovery is too — no suspension across the single-writer slot).
 */
export type Supervision<S, M extends { _tag: string }> =
  | "stop"
  | "escalate"
  | {
      /**
       * The default. A reducer throw stops the run by itself, the same stop a
       * Sub failure starts: the Msgs already in line fold, then the Subs close,
       * the final save runs and, on the Effect engine, the run's own Scope
       * closes, so a run `spawn` started leaves the host's table and its
       * `notify` runs. `done()` fails with the throw. A later `stop()` from the
       * host does nothing more.
       */
      readonly strategy: "stop";
    }
  | { readonly strategy: "escalate" }
  | {
      readonly strategy: "restart";
      /**
       * Host-provided rehydration to last-known-good state. Invoked when the
       * reducer throws; its return value becomes the new state and the transition
       * continues from there. Receives the pre-throw `state`, the `msg` that
       * triggered the throw, and the thrown `error` so the host can route by
       * cause.
       */
      readonly rehydrate: (state: S, msg: M, error: unknown) => S;
    };

/**
 * What `done()` rejects with once a Sub's failure the Sub did not map to a Msg
 * has stopped the run, which can then never reach a terminal State. `cause` is
 * what the Sub failed with, the same value `onError` heard under `"sub"`.
 */
export class SubFailedError extends Error {
  override readonly name = "SubFailedError";
  readonly _tag = "SubFailedError" as const;
  constructor(public override readonly cause: unknown) {
    super("@demlik/tea: a Sub failed and stopped the run.");
  }
}

/**
 * Raised by `idle()` when the quiescence wait hits its iteration cap without the
 * dispatch tail stabilizing — `idle()` REJECTS rather than silently resolving,
 * so a livelocking machine surfaces instead of masquerading as quiescent.
 * Mechanizes invariant 6 at the runtime layer, the role `PortNameCollisionError`
 * plays for invariant 7.
 */
export class QuiescenceTimeoutError extends Error {
  override readonly name = "QuiescenceTimeoutError";
  readonly _tag = "QuiescenceTimeoutError" as const;
  constructor(public readonly iterations: number) {
    super(
      `@demlik/tea: idle() did not reach quiescence after ${iterations} ` +
        `iterations — the dispatch tail kept advancing. The machine is ` +
        `likely livelocking (an interpret handler enqueues a follow-up Msg ` +
        `that enqueues another, without end). Bound the follow-up chain in ` +
        `the reducer, or stop the runtime.`,
    );
  }
}

/**
 * Raised by `driveToDone` when the drive ends on a State its `failed` predicate
 * marks as a failure. Carries that final State so the caller reads the failure
 * off the Model the machine owns — never off a message string. A rejection, not
 * a resolve, so a failed run cannot be mistaken for a finished one at the
 * caller boundary (invariant 6).
 */
export class DriveFailedError<S> extends Error {
  override readonly name = "DriveFailedError";
  readonly _tag = "DriveFailedError" as const;
  constructor(public readonly state: S) {
    super(
      `@demlik/tea: driveToDone ended on a failed State — the run reached a ` +
        `terminal State the \`failed\` predicate marks as a failure. Read ` +
        `\`error.state\` for the final Model.`,
    );
  }
}

/**
 * Raised by `driveToDone` when `start`'s follow-up chain quiesces on a State
 * that is neither terminal nor `failed` AND nothing in the runtime can still
 * transition it — no live Sub, no in-flight Cmd. Waiting
 * past that point is not the Sub-driven contract, it is a leak: no transition is
 * coming, so the drive would hang with the runtime alive and `stop()` never
 * reached. The rejection carries the stalled State on `error.state`, sibling to
 * `DriveFailedError`, so the caller reads where the machine parked off the
 * Model rather than off a message string (invariant 6).
 *
 * A machine that CAN still move — a Sub that will deliver the terminal Msg after
 * the dispatch quiesces — is not stalled and the drive keeps waiting; this names
 * only the case where the runtime itself can prove nothing is coming. When a Cmd
 * handler's failure is what left the run with nothing to do, the drive rejects
 * with that failure itself instead.
 */
export class DriveStalledError<S> extends Error {
  override readonly name = "DriveStalledError";
  readonly _tag = "DriveStalledError" as const;
  constructor(public readonly state: S) {
    super(
      `@demlik/tea: driveToDone stalled — the start chain quiesced on a State ` +
        `that is neither terminal nor failed, with no live Sub and no Cmd in ` +
        `flight to move it further. Read \`error.state\` for the State it ` +
        `parked on; if a later transition was expected, the machine needs a ` +
        `Sub (or a Cmd) that delivers it.`,
    );
  }
}

/**
 * Base of the LOSSY-BUT-LEGAL teardown facts: work the host discarded by letting
 * go of a runtime that still had something outstanding. Reported under
 * `phase: "discard"`, never raised.
 *
 * It exists so "is this fatal?" has ONE definition — `error instanceof
 * RuntimeDiscardNotice` — that the default sink can ask about any error from any
 * site. The phase cannot answer it: a report site attaches the phase, so a
 * consumer sink that throws while handling a `"discard"` report carries that
 * phase into the sink-failure path, and a phase-keyed warn branch would swallow
 * the sink's own defect. Sub-classing is how a new teardown fact opts into the
 * warn-only treatment; nothing else can.
 */
export abstract class RuntimeDiscardNotice extends Error {}

/**
 * Reported to the `OnError` sink under `phase: "discard"` when `stop()` is
 * called while `interpret` handlers are still awaiting. The host is dropping
 * its only handle on that work: `stop()` drains the tail, up to
 * `disposeTimeoutMs`, but the listeners,
 * observers and event handlers that would have consumed the resulting
 * transitions are gone, so the Cmds' results reach nobody.
 *
 * The motivating shape is `@demlik/tea/react`'s `useMachine`, which memoizes on
 * `[machine, ctx, store]` — a ctx re-derived mid-flight replaces the runtime,
 * and the in-flight mutation's response arrives for a runtime the UI no longer
 * renders, silently rewinding the visible state. Never a throw: tearing a
 * runtime down mid-flight is legal (a navigation does it every time), so this
 * is surfaced as data, not raised. Mechanizes invariant 6 (no silent failures)
 * at the teardown seam, the role `QuiescenceTimeoutError` plays for `idle()`.
 */
export class RuntimeDiscardedError extends RuntimeDiscardNotice {
  override readonly name = "RuntimeDiscardedError";
  readonly _tag = "RuntimeDiscardedError" as const;
  constructor(public readonly pendingCmds: number) {
    super(
      `@demlik/tea: runtime stopped with ${pendingCmds} Cmd(s) in flight — ` +
        `their results will reach no listener. In React this is usually a ` +
        `ctx-identity change rebuilding useMachine's runtime mid-flight: ` +
        `stabilize the ctx (useMemo / useState) so the runtime outlives the ` +
        `Cmds it started. An intentional teardown (unmount, navigation) can ` +
        `silence this with a run({ onError }) sink that ignores ` +
        `phase: "discard".`,
    );
  }
}

/**
 * Reported to the `OnError` sink under `phase: "identity-drop"` when the
 * `Identity` filter drops a message addressed to a different instance.
 *
 * The drop itself is the feature — it is what lets a reducer stop repeating
 * `if (msg.runId !== state.runId) return`. What was missing is that it was
 * INVISIBLE: the dispatch resolved exactly like an applied one, so a reusable
 * Durable Object serving run A and then run B lost every run-B message and
 * reported success to each caller. The comment claiming "the one observable
 * enforcement point" described this notice before it existed.
 *
 * Never fatal (`RuntimeDiscardNotice`): a mis-addressed message is a normal
 * consequence of instance reuse, not a defect. A host that wants to act on it
 * — a metric, a 409 to the caller, a re-route — reads `phase: "identity-drop"`
 * in its own sink.
 */
export class IdentityDropNotice extends RuntimeDiscardNotice {
  override readonly name = "IdentityDropNotice";
  readonly _tag = "IdentityDropNotice" as const;
  constructor(public readonly msgType: string) {
    super(
      `@demlik/tea: Msg "${msgType}" was addressed to a different instance ` +
        `than this state owns and was dropped before \`update\` ran — the ` +
        `machine's \`identity\` filter working as declared. If this Msg was ` +
        `meant for THIS instance, its \`ofMsg\` projection disagrees with ` +
        `\`ofState\`; if the instance is being reused across runs, route the ` +
        `message to the run that owns it.`,
    );
  }
}

/**
 * Reported to the `OnError` sink under `phase: "discard"` when `stop()`'s wait
 * for async teardown work hits `disposeTimeoutMs`.
 *
 * `stop()` awaits the disposals it started so `await runtime.stop()` can mean
 * "safe to evict". A `release` that never settles must not turn that guarantee
 * into a host that never shuts down, so the wait is bounded and expiry is
 * REPORTED rather than silently tolerated — the resource is genuinely still
 * open at that point, and only the host can decide what that costs.
 */
export class DisposeTimeoutNotice extends RuntimeDiscardNotice {
  override readonly name = "DisposeTimeoutNotice";
  readonly _tag = "DisposeTimeoutNotice" as const;
  constructor(
    public readonly pendingDisposals: number,
    public readonly timeoutMs: number,
  ) {
    super(
      `@demlik/tea: stop() gave up waiting for ${pendingDisposals} async ` +
        `teardown(s) after ${timeoutMs}ms — the resources they release may ` +
        `still be open. Make \`release\` / the Sub cleanup settle (bound its ` +
        `own IO), or raise run({ disposeTimeoutMs }).`,
    );
  }
}

/**
 * Reported to the `OnError` sink under `phase: "discard"` when `stop()`'s wait
 * for the queue hits `disposeTimeoutMs` (ADR 0025): a Cmd handler, a save or
 * detached work had not returned.
 *
 * `stop()` resolves by contract, so it gives up on that work instead of waiting
 * for it without limit. It then stops the Subs and runs the final save as it
 * always does. The work it gave up on is not recalled — a Promise cannot be
 * cancelled — so a handler may still be running after `stop()` has returned.
 * Whatever it returns later is dropped, and so are the Msgs queued behind it.
 * The rest of its step's Cmds are skipped: no handler starts for them, and they
 * get no notice of their own. None of it is saved.
 *
 * `droppedMsgs` is how a host learns what it lost. It counts the Msgs queued
 * behind the stuck work when `stop()` gave up, per Msg type: Msgs handed to
 * `dispatch` or `tell`, and those a handler or a Sub sent. It carries types and
 * counts only, never a payload, so a sink can log it. It is read once and does
 * not change. A Msg it counts is not reported again: if the handler returns
 * late, a `dispatch` caller's promise rejects with a `DispatchDiscardedError`,
 * and a Msg with no caller reaches the sink no second time. If the handler
 * never returns, those promises never settle, and this count is the only word.
 *
 * tea starts no store call after `stop()` has returned. A store call already
 * under way when `stop()` gave up is not cancelled and can finish afterwards.
 * A fenced store refuses that late save, and so does `doEventSourcedStore`
 * once a newer run has loaded its log; a custom plain store that waits before
 * it writes takes it over what a newer run saved.
 *
 * `cmdTypes` names the Cmd of each handler call still awaiting, one entry per
 * call. `pendingCmds` counts those plus any detached work, the same count
 * `RuntimeDiscardedError` carries.
 */
export class DrainTimeoutNotice extends RuntimeDiscardNotice {
  override readonly name = "DrainTimeoutNotice";
  readonly _tag = "DrainTimeoutNotice" as const;
  constructor(
    public readonly cmdTypes: readonly string[],
    public readonly pendingCmds: number,
    public readonly timeoutMs: number,
    public readonly droppedMsgs: Readonly<Record<string, number>> = {},
  ) {
    const dropped = Object.entries(droppedMsgs);
    super(
      `@demlik/tea: stop() gave up waiting for the queue after ${timeoutMs}ms ` +
        `with ${pendingCmds} Cmd(s) still in flight` +
        (cmdTypes.length > 0
          ? ` (${cmdTypes.map((type) => `"${type}"`).join(", ")})`
          : "") +
        (dropped.length > 0
          ? ` and these Msgs queued: ${dropped
              .map(([type, count]) => `"${type}" x${count}`)
              .join(", ")}`
          : "") +
        ` — whatever they return, the rest of their step and the Msgs queued ` +
        `behind them are dropped. No store call starts after stop() has ` +
        `returned; one already under way can still land. Bound the ` +
        `handler's own IO so it returns, or raise run({ disposeTimeoutMs }).`,
    );
  }
}

/**
 * The rejection of a dispatch that arrived DURING `stop()`'s drain — an in-flight
 * interpret handler's follow-up Msg, a detached handler's terminal Msg, or a Sub
 * that is still live because subs are torn down only after the drain. The stop
 * barrier is absolute (the Msg is refused, never folded), so this names the loss.
 *
 * It is also the rejection of the work `stop()` gave up on (see
 * `DrainTimeoutNotice`): a Msg a stuck handler produces after `stop()` has
 * returned, and a Msg that was accepted before `stop()` and was still queued
 * behind that handler.
 *
 * It is the SECOND witness of `RuntimeDiscardedError`'s fact, and it is why the
 * drain window is a distinct runtime state rather than a plain `stopped` flag:
 * a Msg refused inside the window was discarded BY the teardown, while the same
 * refusal after `stop()` has returned is a consumer dispatching into a runtime it
 * already retired — a real error, and still loud (`phase: "follow-up"`, or the
 * caller's own rejection). The distinction is the state at refusal time, never
 * the message text.
 */
export class DispatchDiscardedError extends RuntimeDiscardNotice {
  override readonly name = "DispatchDiscardedError";
  readonly _tag = "DispatchDiscardedError" as const;
  constructor(public readonly msgType: string) {
    super(
      `@demlik/tea: Msg "${msgType}" was discarded by stop() — it arrived ` +
        `while the runtime was stopping, or was still waiting behind a Cmd ` +
        `handler stop() gave up on. stop() refuses new work so the drain ` +
        `terminates. If it is the result of a Cmd that outlived its runtime, ` +
        `keep the runtime alive until the Cmd settles (in React: stabilize ` +
        `useMachine's ctx) if the transition matters.`,
    );
  }
}

/**
 * Define a typed port. `name` is metadata (devtools / debug logs); port identity
 * is by reference. Each definePort call must use a unique `name` — a second call
 * with the same name throws `PortNameCollisionError`. Use ports for "data leaving
 * the runtime selectively" (cursor announcements, DOM-mutation broadcasts,
 * telemetry) that should NOT be folded into State. Strengthens invariant 7.
 */
export function definePort<T>(name: string): Port<T> {
  // HMR skip — Vite / dev servers re-import the module on hot reload, which
  // would otherwise false-positive on every definePort across reloads. The
  // try/catch is load-bearing for service-worker bundles: Vite polyfills
  // `import.meta.url` via `document.baseURI`, which throws ReferenceError in
  // an MV3 service worker. A throw here would abort SW install (Chrome
  // surfaces it as "registration failed status 15"). Catching it = "no HMR
  // detected" = the collision check applies, which is the correct SW
  // behavior (SWs reload via chrome.runtime.reload, not module HMR).
  let isHmr = false;
  try {
    const meta = import.meta as { hot?: unknown };
    isHmr = meta?.hot !== undefined && meta?.hot !== null;
  } catch {
    isHmr = false;
  }
  if (!isHmr && definedPortNames.has(name)) {
    throw new PortNameCollisionError(name);
  }
  definedPortNames.add(name);
  return { __brand: "port", name } as Port<T>;
}

// === Store: pluggable persistence adapter ===
//
// `load()` returns `unknown` because storage genuinely doesn't know `S` —
// chrome.storage returns whatever JSON lives at the key, DurableObjectStorage
// returns whatever bytes were serialized. Casting raw storage to `S` at the
// adapter boundary is the exact `as S` move forbidden by invariant 8
// everywhere else in the substrate. `load()` returning `unknown` makes the
// substrate stop pretending.
//
// `migrate(raw)` is the boundary parse, with three answers:
//   - `S` on a recognized shape — the substrate passes it to `init` as `loaded`;
//   - `null` when nothing was saved — `init(null)`, the fresh-boot path;
//   - `refuse(reason)` for saved bytes it cannot read (#316).
//
// A refusal stops `run`: `ready` rejects with a `StoreRefusedError` and nothing
// is written, so the bytes stay exactly as they were. A throw from `load` or
// `migrate` is read the same way. Booting fresh over bytes nobody could read
// would overwrite them on the first save, so a buggy migration would wipe the
// user's saved state for good. Whether it was corrupt storage or a migration
// not yet written is the host's call to make, never a silent fresh start.
//
// Strengthens invariant 8 (the boundary parses; the core trusts) — the
// substrate now enforces the parse instead of relying on every adapter
// remembering to.
/**
 * Where an engine loads and saves a machine's state. Implement `load`, `save`
 * and `migrate` to persist to your own storage, or use a store an adapter
 * ships.
 *
 * `save` receives the Msg whose transition produced `state`, as an optional
 * second argument. The engine awaits `save` before it starts that transition's
 * Cmds, so a store that records the Msg has it durable before any effect runs.
 * A store that keeps only the State can ignore it. The boot save and the final
 * flush at `stop()` carry no Msg, and a transition that folds to `null` is not
 * saved at all.
 *
 * The third argument, {@link SaveBoundary}, says which boundary the save is:
 * the State `init` produced and the Cmds it starts, an applied Msg's
 * transition and its Cmds, or the flush at `stop()`. A recording store keeps
 * the evidence it carries; others ignore it.
 */
export interface Store<S> {
  load(): Promise<unknown>;
  save(state: S, msg?: unknown, boundary?: SaveBoundary): Promise<void>;
  migrate(raw: unknown): Migrated<S>;
}

/**
 * Which boundary a {@link Store.save} records. `init` is the State `init`
 * produced at boot, with the Cmds the engine starts for it (`[]` when it
 * starts none). `step` is an applied Msg's transition, with the Cmds it
 * starts. `stop` is the final flush.
 *
 * An `init` boundary may carry `skipped`: how many transitions the run applied
 * before this State, when the State is a moved anchor rather than the State a
 * boot produced. `writeTrace` passes a windowed trace's `Trace.skipped` here.
 * The engine never sets it. A store that numbers its frames stores a moved
 * anchor at sequence `skipped + 1` of an empty log, so each later step keeps
 * the number the live run gave it, and refuses a `skipped` that is negative,
 * not an integer, or given to a log that already has frames. Absent and `0`
 * both mean the State is the run's own boot. A store that does not number its
 * frames ignores it.
 */
export type SaveBoundary =
  | {
      readonly _tag: "init";
      readonly cmds: readonly unknown[];
      readonly skipped?: number;
    }
  | { readonly _tag: "step"; readonly cmds: readonly unknown[] }
  | { readonly _tag: "stop" };

/**
 * What `Store.migrate` answers: the parsed `S`, `null` when nothing was saved,
 * or a {@link Refusal} for saved bytes it cannot read.
 */
export type Migrated<S> = S | null | Refusal;

/**
 * `migrate`'s answer for saved bytes it cannot read. Build one with
 * {@link refuse}. A class, so no plain State object can pass for one.
 */
export class Refusal {
  readonly _tag = "refusal" as const;
  constructor(readonly reason: string) {}
}

/**
 * Refuse saved bytes from `Store.migrate`. `run` then fails with a
 * {@link StoreRefusedError} carrying `reason`, and writes nothing to the store.
 *
 * ```ts
 * migrate: (raw) => {
 *   if (raw === null) return null; // nothing saved: boot fresh
 *   return isState(raw) ? raw : refuse("not a saved State");
 * }
 * ```
 */
export function refuse(reason: string): Refusal {
  return new Refusal(reason);
}

/**
 * `ready` rejects with this when the saved state could not be restored:
 * `migrate` returned {@link refuse}, or `load` / `migrate` threw (that throw is
 * the `cause`). The run never booted and wrote nothing, so the stored bytes are
 * unchanged.
 *
 * A host that wants a "couldn't restore" view catches it and starts its own run
 * with no store; tea has no placeholder mode.
 */
export class StoreRefusedError extends Error {
  override readonly name = "StoreRefusedError";
  readonly _tag = "store_refused" as const;
  constructor(
    readonly reason: string,
    options?: { readonly cause?: unknown },
  ) {
    super(
      `@demlik/tea: store refused — ${reason}. The saved state was not ` +
        `restored and nothing was written.`,
      options,
    );
  }
}

// === FencedStore: the same seam, with a second writer refused ===
//
// `Store.save` is unconditional, so two live processes pointed at one
// `agent.json` both drive the run to done and neither can learn it raced (#143).
// Atomicity of one write (fileStore's temp + rename) is not exclusion between
// two writers.
//
// The fix is an OPTIONAL widening, never a change to `Store<S>` itself: the
// stable-root interface is implemented by four in-repo adapters and any number
// of external ones, and none of them breaks here. A store that can fence says so
// with `fenced: true` and adds two methods beside — NOT overrides of `load` and
// `save`, because a `load` returning `{ raw, version }` is still assignable to
// `Promise<unknown>` and would hand every version-blind caller a wrapper blob its
// `migrate` cannot read. Two names keep the two contracts apart.
//
// `version` is opaque to the substrate: a monotone number the store mints. The
// runtime only ever hands back the one it was given, so a store is free to
// define it as a file stamp, a DO storage cell, or an in-process counter.
/**
 * What a fenced store's `loadFenced` returns: the raw saved value and the
 * version it was written at.
 */
export interface FencedRead {
  /** Raw bytes at the key, the `Store.load` contract unchanged. */
  readonly raw: unknown;
  /** The version those bytes were written at. A never-written key reads `0`. */
  readonly version: number;
}

/**
 * A `Store<S>` that can refuse a second live writer.
 *
 * `run` fences automatically when it is handed one of these: it reads the
 * version at boot and compare-and-swaps on every save, so a second process that
 * started from the same version is refused at its first write with a
 * {@link StoreConflictError}. Hand `run` a plain `Store<S>` and it stays exactly
 * as it was — the last writer wins, and single-writer is your precondition to
 * keep (see `docs/explanation/durability-model.md`).
 *
 * Fencing is opt-in at 0.x: every shipped factory that can fence takes an
 * explicit `{ fenced: true }` and returns this type; the unfenced call is
 * byte-for-byte the old behaviour.
 */
export interface FencedStore<S> extends Store<S> {
  /** Discriminant — the one thing {@link isFencedStore} reads. */
  readonly fenced: true;
  /** `load`, plus the version those bytes carry. */
  loadFenced(): Promise<FencedRead>;
  /**
   * Compare-and-swap save. Writes `state` only if the stored version is still
   * `expectedVersion`, and resolves with the NEW version to swap on next time.
   * Throws {@link StoreConflictError} when it is not. `msg` is the same
   * optional applied Msg {@link Store.save} receives; absent at boot and at the
   * final flush.
   */
  saveFenced(state: S, expectedVersion: number, msg?: unknown): Promise<number>;
}

/** A committed timer decision. */
export interface LoggedTimer<M> {
  readonly id: string;
  readonly subId: string;
  readonly at: number;
  readonly msg: M;
  readonly fired: boolean;
}
/** A canonical admitted message, saved before reduction. */
export interface LogMessage<M> {
  readonly _tag: "message";
  readonly id: string;
  readonly at: number;
  readonly msg: M;
  /** This admitted answer also confirms the named delivery, in the same write. */
  readonly answerTo?: DeliveryId;
}
/** The durable result of consuming a message. */
export type LogDisposition = "applied" | "ignored" | "rejected";
/** A reducer refusal retained with its source receipt. */
export interface LogFailure {
  readonly kind: "no_cell" | "reduce";
  readonly message: string;
}
/** The atomic records retained by a durable log. */
export type LogRecord<S, M, C> =
  | {
      readonly _tag: "birth";
      readonly at: number;
      readonly state: S;
      readonly owed: readonly EffectOwed<C>[];
      readonly timers: readonly LoggedTimer<M>[];
    }
  | LogMessage<M>
  | {
      readonly _tag: "applied";
      readonly sourceId: string;
      readonly state: S;
      readonly owed: readonly EffectOwed<C>[];
      readonly timers: readonly LoggedTimer<M>[];
    }
  | {
      readonly _tag: "receipt";
      readonly sourceId: string;
      readonly disposition: "ignored" | "rejected";
      readonly failure?: LogFailure;
    }
  | { readonly _tag: "confirmed"; readonly event: EffectConfirmed };
/** A protocol record with its namespace-local sequence. */
export interface PersistedLogRecord<R> {
  readonly seq: number;
  readonly record: R;
}
/** A coherent validated log and its derived checkpoint. */
export interface LogRead<S, M, C> {
  readonly version: number;
  readonly records: readonly PersistedLogRecord<LogRecord<S, M, C>>[];
  readonly snapshot: { readonly through: number; readonly state: S } | null;
  readonly timers: readonly LoggedTimer<M>[];
}
/** The canonical admission and whether it was newly appended. */
export interface LogAppend<M> {
  readonly version: number;
  readonly appended: boolean;
  readonly entry: PersistedLogRecord<LogMessage<M>>;
}
/** An atomic birth or source transition request. */
export type LogStep<S, M, C> =
  | {
      readonly _tag: "birth";
      readonly at: number;
      readonly state: S;
      readonly cmds: readonly C[];
      readonly timers: readonly LoggedTimer<M>[];
    }
  | {
      readonly _tag: "applied";
      readonly sourceId: string;
      readonly state: S;
      readonly cmds: readonly C[];
      readonly timers: readonly LoggedTimer<M>[];
    }
  | Extract<LogRecord<S, M, C>, { _tag: "receipt" }>;
/** The decoded State and deliveries returned by a committed transition. */
export interface LogCommit<S, C> {
  readonly version: number;
  /** The current decoded State, unchanged by a receipt. */
  readonly state: S;
  readonly owed: readonly OwedEffect<C>[];
}
/** The result of acknowledging an owed delivery. */
export interface LogConfirmation {
  readonly version: number;
  readonly confirmed: boolean;
}
/** An optional store capability for engine-owned durable execution. */
export interface LoggedStore<S, M, C> extends Store<S> {
  readonly logged: true;
  readLog(): Promise<LogRead<S, M, C>>;
  appendMessage(message: LogMessage<M>): Promise<LogAppend<M>>;
  commitStep(step: LogStep<S, M, C>): Promise<LogCommit<S, C>>;
  confirmEffect(id: DeliveryId): Promise<LogConfirmation>;
  checkpoint(): Promise<boolean>;
}
/** Recognize the optional durable log capability. */
export function isLoggedStore<S, M, C>(
  store: Store<S>,
): store is LoggedStore<S, M, C> {
  return "logged" in store && store.logged === true;
}
/** Schemas and namespace for a durable log store. */
export interface EventSourcedOptions<S, M, C> {
  readonly state: Schema<S>;
  readonly message: Schema<M>;
  readonly command: Schema<C>;
  readonly key?: string;
  readonly snapshotEvery?: number;
}

/**
 * A `Store<S>` that can remove what it saved — how a host forgets a run.
 *
 * The same optional widening as {@link FencedStore} (ADR 0017): `Store<S>` is
 * unchanged, so every external implementor still compiles. `fileStore`,
 * `memoryStore` and `doStore` return one, fenced and unfenced alike.
 *
 * After `delete()`, `load()` returns what a never-saved store returns, so the
 * next `run` boots fresh. The store stays dumb about who deletes: an unfenced
 * `save` after `delete()` simply writes the state again. A fenced store drops
 * its version with the state, so a run still live on it is refused with a
 * {@link StoreConflictError} at its next save. Deleting under a live run is the
 * host's mistake to avoid.
 */
export interface DeletableStore<S> extends Store<S> {
  /** Remove the saved state. Idempotent: deleting nothing resolves. */
  delete(): Promise<void>;
}

/** Narrow a `Store<S>` to a {@link FencedStore} — what `run` uses to decide. */
export function isFencedStore<S>(store: Store<S>): store is FencedStore<S> {
  return "fenced" in store && store.fenced === true;
}

/**
 * A `Store<S>` whose type says it is not fenced. A plain `Store<S>` fits it and
 * a {@link FencedStore} does not. It is what lets {@link StoreAndOnError} tell the
 * two apart, because a `FencedStore` is otherwise also a `Store`.
 */
export type UnfencedStore<S> = Store<S> & { readonly fenced?: never };

/**
 * The `store` and `onError` options of a run: a fenced store needs an `onError`,
 * and the mistake does not compile (ADR 0031).
 *
 * Losing a fence is routine for a host that moves runs between processes, and
 * with no `onError` the default sink rethrows the conflict and ends the process,
 * along with every other run in it. A conflict can reach the sink at any save
 * with no caller to reject at: `"stop-save"` from `stop()`, `"follow-up"` from a
 * Msg a Sub or a Cmd sent. So the sink is required at the type, not left to be
 * remembered.
 *
 * It reads a store's declared type. A fenced store first assigned to a variable
 * typed plain `Store<S>` has given that type up, so it compiles with no
 * `onError`. Both engines then refuse it at start, before anything is loaded:
 * the Promise engine's `run` throws, and the Effect engine's dies. A JavaScript
 * caller is refused the same way.
 */
export type StoreAndOnError<S> =
  | { readonly store?: UnfencedStore<S>; readonly onError?: OnError }
  | { readonly store: Store<S>; readonly onError: OnError };

/**
 * Thrown when a fenced save finds a version other than the one it expected —
 * another live writer has this run.
 *
 * A throw, not a settled failure Msg (ADR 0017, following ADR 0011): a second
 * claimant is a contract breach of the single-writer promise, not a state this
 * run can fold and continue from. There is no correct way for the loser to
 * carry on, so it stops where it stands.
 */
export class StoreConflictError extends Error {
  override readonly name = "StoreConflictError";
  readonly _tag = "store_conflict" as const;
  constructor(
    readonly expectedVersion: number,
    readonly actualVersion: number,
  ) {
    super(
      `@demlik/tea: store conflict — expected version ${expectedVersion}, ` +
        `found ${actualVersion}. Another process has written this state; ` +
        `this run is no longer the single writer and has stopped.`,
    );
  }
}

// === Schema-derived migrate: single-source the durable State ===
//
// The boundary parse `migrate(raw)` is two jobs glued together:
//   1. STRUCTURAL VALIDATION — "is this the current shape?" 100% derivable
//      from the State type, pure boilerplate, the part that drifts when a
//      field is added to a variant but the hand-written parser isn't updated.
//   2. VERSION MIGRATION — "upgrade an OLD shape to the current one" (default a
//      missing field, drop a dead one, remap a removed enum). Genuine logic.
//      Encodes decisions about how past rows map forward. NOT derivable.
//
// `schemaMigrate` derives job 1 from a schema and isolates job 2 in a thin,
// explicit `upcast` run BEFORE the parse. When the State type is itself
// `Schema<S>`-inferred (`type S = SchemaOutput<typeof schema>`), the type and
// the validator are the SAME declaration — you cannot add a field to the type
// without it being in the schema, so the parse always enforces the current
// shape. The `as S` an adapter would otherwise write on `safeParse().data` is
// deleted: the schema's output IS `S`.
//
// The kernel stays library-agnostic — `Schema<S>` is the minimal Standard-
// Schema-shaped surface (`safeParse`) that both zod 3 and zod 4 satisfy. No
// validator is imported here; the consumer supplies one.
//
// Strengthens invariant 8 (the boundary parses; the core trusts) and invariant
// 1 (state is a value — one declaration sources both type and parser).
/**
 * The minimal validator shape `schemaMigrate` accepts: an object with
 * `safeParse`. A zod schema satisfies it.
 */
export interface Schema<S> {
  safeParse(raw: unknown): { success: true; data: S } | { success: false };
}

/**
 * Build a `Store.migrate` from a schema (job 1) and an optional thin `upcast`
 * (job 2). `upcast` maps a recognized-but-OLD raw shape forward into the shape
 * the schema validates; it defaults to identity (no version migration yet).
 *
 * Never throws. Nothing saved (`null` or `undefined`) returns `null`, the
 * fresh-boot path. Saved bytes the schema rejects, or that make `upcast` throw,
 * return a {@link refuse}, so `run` fails instead of booting fresh over them.
 */
export function schemaMigrate<S>(
  schema: Schema<S>,
  upcast: (raw: unknown) => unknown = (raw) => raw,
): (raw: unknown) => Migrated<S> {
  return (raw: unknown): Migrated<S> => {
    if (raw === null || raw === undefined) return null;
    let migrated: unknown;
    try {
      migrated = upcast(raw);
    } catch (err) {
      return refuse(`upcast threw on the saved state (${describeError(err)})`);
    }
    const parsed = schema.safeParse(migrated);
    return parsed.success
      ? parsed.data
      : refuse("the saved state does not match the schema");
  };
}

// === DispatchSettle: how far a dispatch awaits ===
//
// `"quiescent"` is the default because it is the SAFE one: were the default one
// transition, an `interpret` follow-up Msg would enqueue a fresh transition
// fire-and-forget relative to the original `dispatch`, resolving "early". Its
// drain is the same one `idle()` performs. `dispatchOnce` is the convenience
// spelling of `"once"`.
/**
 * How long a `dispatch` waits before it resolves: `quiescent`, the default,
 * waits for every follow-up Msg to drain, and `once` waits for the single
 * transition.
 */
export type DispatchSettle = "quiescent" | "once";

/** Dispatch metadata, including a stable caller identity for logged admission. */
export interface DispatchOptions {
  readonly settle?: DispatchSettle;
  readonly id?: string;
  /** Answer a logged Cmd with its own builder; cannot be combined with `id`. */
  readonly answerTo?: DeliveryId;
}

// === RuntimeRef<M>: typed sibling-runtime handle ===
//
// Holding a *sibling* runtime is composition by reduction across orthogonal
// lifecycles (invariant 5): the holder learns the Msg shape it can send, nothing
// about the referenced runtime's State/Cmd/Sub/Ctx/observers/Port fanout.
// `Runtime<S, M>` extends `RuntimeRef<M>` structurally.
/**
 * The dispatch-only view of a runtime. Use it as the type of a handle one
 * runtime holds in order to send Msgs to another.
 */
export interface RuntimeRef<M extends { _tag: string }> {
  /**
   * Put a Msg in the runtime's inbox and resolve once processed. Runs to
   * QUIESCENCE by default: settles only after the dispatched Msg AND every
   * transitive interpret follow-up has drained. Pass `{ settle: "once" }` (or
   * call `dispatchOnce`) for the single-step case.
   *
   * Rejection ordering: the ONE dispatched transition's own failure surfaces
   * first, here. If it succeeds but the follow-up chain never stabilizes, the
   * quiescent drain rejects with `QuiescenceTimeoutError`. Follow-up Msg
   * rejections themselves route to the `onError` sink, never here.
   */
  dispatch(msg: M, opts?: DispatchOptions): Promise<void>;
  /**
   * Dispatch `msg` and resolve after exactly ONE transition's effects settle,
   * WITHOUT draining the follow-up chain — equivalent to
   * `dispatch(msg, { settle: "once" })`. Prefer plain `dispatch` unless you will
   * `await runtime.idle()` yourself; the un-awaited follow-up chain is the
   * footgun the quiescent default removed.
   */
  dispatchOnce(msg: M, opts?: DispatchOptions): Promise<void>;
}

// === RunHandle: the handle host adapters are typed on (#281, #250) ===
//
// The part of a running machine a host adapter needs and nothing an engine has
// to invent, so `/react` and `/do` are typed against it and never against one
// engine's runtime. The Promise engine's `run` returns one. The Effect engine's
// handle keeps these member names but returns Effects where this returns
// Promises (#308, ruling R4.1 of #325), so it is not a `RunHandle`. It splits
// the same way the Promise engine's handle does: before boot there is no State
// to read, so `getState` lives only on the `BootedRunHandle` that `ready`
// resolves to.

/**
 * A running machine's handle: queue a Msg, listen, wait for boot, stop.
 * `getState` is not here — there is no State until boot runs, so it lives on
 * the {@link BootedRunHandle} that `ready` resolves to. `E` is the machine's
 * semantic event union (see `on`); `never` when the run projects none.
 */
export interface RunHandle<
  S,
  M extends { _tag: string },
  E extends { _tag: string } = never,
> {
  /** Put a Msg in the inbox; resolves once the engine has processed it. */
  dispatch(msg: M): Promise<void>;
  /**
   * A zero-arg change notifier, fired for each applied transition after its
   * save and before its first Cmd's handler starts.
   */
  subscribe(listener: () => void): () => void;
  /**
   * A `(msg, state, cmds)` hook, fired after each applied transition's Cmds,
   * with the Cmds that transition started.
   */
  observe(
    observer: (msg: M, state: S, cmds?: readonly Cmd[]) => void,
  ): () => void;
  /** Fires once with the initial State — at once if boot already ran. */
  onBoot(handler: (state: S) => void): () => void;
  /** Subscribe to the semantic event of `_tag` the run's `events` projects. */
  on<K extends E["_tag"]>(
    type: K,
    handler: (event: Extract<E, { _tag: K }>) => void,
  ): () => void;
  /** Resolves to the booted handle once boot completes. */
  readonly ready: Promise<BootedRunHandle<S, M, E>>;
  /** Stop the run; resolves once the engine has torn it down. */
  stop(): Promise<void>;
}

/** A {@link RunHandle} whose boot has completed, so its State exists. */
export interface BootedRunHandle<
  S,
  M extends { _tag: string },
  E extends { _tag: string } = never,
> extends RunHandle<S, M, E> {
  /** The current State. Total. */
  getState(): S;
  readonly ready: Promise<BootedRunHandle<S, M, E>>;
}

/**
 * What an engine's handler tables look like, as a function of the machine's
 * types. The Promise engine's `interpret` cells return Promises and its
 * `subscribe` runners return a `Dispose`; the Effect engine's return an `Effect`
 * and a `Stream`, and a host adapter that takes either engine's `run` cannot
 * name those types. So the engine names them: a family is an interface whose
 * `handlers` is written against `this["M"]`, `this["C"]`, `this["U"]` and
 * `this["Ctx"]`, and {@link HandlersFor} fills those in for one machine. A
 * `run` says which family it takes by its `"~demlik/tea/handlers"` type, which
 * is how `useMachine` types the handlers beside the `run` it is handed.
 *
 * ```ts
 * interface PromiseHandlers extends HandlerFamily {
 *   readonly handlers: RunHandlers<this["M"], this["C"], this["U"], this["Ctx"]>;
 * }
 * ```
 */
export interface HandlerFamily {
  // Filled in by `HandlersFor`; the bounds are what a family may assume.
  readonly M: { _tag: string };
  readonly C: Cmd;
  readonly U: Sub;
  readonly Ctx: unknown;
  /** The `interpret` and `subscribe` options, for the machine `HandlersFor` names. */
  readonly handlers: unknown;
}

/** The handler options of family `F`, for a machine of these types. */
export type HandlersFor<F extends HandlerFamily, M, C, U, Ctx> = (F & {
  readonly M: M;
  readonly C: C;
  readonly U: U;
  readonly Ctx: Ctx;
})["handlers"];

/** The Promise engine's handler tables: what `RunHandlers` says. The default family. */
export interface PromiseHandlers extends HandlerFamily {
  readonly handlers: RunHandlers<this["M"], this["C"], this["U"], this["Ctx"]>;
}

/**
 * The options every engine's `run` accepts: the `ctx`, the handlers the
 * machine runs under, an optional `store` with the `onError` a fenced one needs,
 * and the `events` projector that feeds `on`. An engine may take more; a host
 * adapter hands only these. `F` is the family of handlers the engine takes, the
 * Promise engine's unless said otherwise.
 */
export type RunOptions<
  S,
  M extends { _tag: string },
  C extends Cmd,
  U extends Sub,
  Ctx,
  E extends { _tag: string } = never,
  F extends HandlerFamily = PromiseHandlers,
> = CtxArg<Ctx> &
  HandlersFor<F, M, C, U, Ctx> &
  StoreAndOnError<S> & {
    readonly events?: (msg: M, state: S) => readonly E[];
  };

/**
 * An engine's `run`, seen from a host adapter: a machine and its
 * {@link RunOptions} in, a {@link RunHandle} out. `useMachine` and
 * `createAgentHost` take one — `run` from `@demlik/tea/promise` fits it as it
 * is. A `run` that takes another family of handlers says so at
 * `"~demlik/tea/handlers"`, and a host adapter then types the handlers it is
 * handed to match; `run` from `@demlik/tea/promise` says nothing and is the
 * default {@link PromiseHandlers}. The property is a type and is never set.
 */
export type EngineRun<
  S,
  M extends { _tag: string },
  C extends Cmd,
  U extends Sub,
  Ctx,
  E extends { _tag: string } = never,
  F extends HandlerFamily = PromiseHandlers,
> = ((
  machine: Machine<S, M, C, U, Ctx>,
  opts: RunOptions<S, M, C, U, Ctx, E, F>,
) => RunHandle<S, M, E>) & { readonly "~demlik/tea/handlers"?: F };

// === BootingRuntime: handle returned SYNCHRONOUSLY from run() ===

/**
 * What the Promise engine's `run` returns, the instant it is called, while boot
 * is still in flight: its {@link RunHandle}, widened with Ports and
 * `dispatchOnce`. It exposes exactly the surface total before boot — queue a
 * dispatch, subscribe, observe, wire a Port, stop. Reading State (`getState`)
 * and waiting for quiescence (`idle`) need the initial State to exist, so they
 * live on the {@link Runtime} that `ready` resolves to; "read State before boot"
 * is a compile error, not a runtime throw.
 *
 * `subscribe` is the React-shaped change notifier (zero-arg, paired with
 * `getState()`). `observe` is the devtools-shaped trace hook — `(msg, state)`
 * for every applied transition; boot is delivered via `onBoot` instead, so
 * `observe`'s `msg` is total (never `null`). `on(type, handler)` is the semantic
 * event channel: only the public, `_tag`-narrowed events a machine projects,
 * never its private Msg vocabulary. `E` defaults to `never` (no projector → `on`
 * uncallable).
 */
export interface BootingRuntime<
  S,
  M extends { _tag: string },
  E extends { _tag: string } = never,
> extends RuntimeRef<M>,
    RunHandle<S, M, E> {
  dispatch(msg: M, opts?: DispatchOptions): Promise<void>;
  dispatchOnce(msg: M, opts?: DispatchOptions): Promise<void>;
  /**
   * Register a zero-arg change notifier, fired once for every applied
   * transition, after its save and before its first Cmd's handler starts, so a
   * view shows the State while that State's Cmds run. `getState()` inside the
   * listener reads the new State, not the State before. A failed save fires
   * nothing. The listener does not mean the Cmds are done: `observe`, `on` and
   * `done()` hear after them. A `dispatch` issued from the listener is SCHEDULED
   * onto the serial tail behind the fold that fired it, never folded re-entrantly
   * and never discarded, so it needs no `setTimeout(fn, 0)` deferral; it folds
   * ahead of what that fold's Cmds return, and two listeners issuing in order
   * fold in that order.
   */
  subscribe(listener: () => void): () => void;
  /**
   * Register a `(msg, state, cmds)` trace hook, fired for every applied
   * transition with the fold's committed State and the Cmds it started. A `dispatch` issued from the observer is
   * SCHEDULED onto the serial tail behind the fold that fired it, never folded
   * re-entrantly and never discarded, so it needs no `setTimeout(fn, 0)`
   * deferral; two listeners issuing in order fold in that order.
   */
  observe(
    observer: (msg: M, state: S, cmds?: readonly Cmd[]) => void,
  ): () => void;
  /**
   * Subscribe to the INITIAL State — the boot transition. Fires exactly once:
   * immediately if boot already completed (so a late subscriber never misses
   * it), otherwise on the boot fanout. Returns a cleanup (a no-op once fired).
   */
  onBoot(handler: (state: S) => void): () => void;
  /**
   * Subscribe to a SEMANTIC event of `_tag`. The handler receives exactly the
   * `E` member whose `_tag` matches `K`, so a consumer never touches another
   * event's shape and never references the machine's PRIVATE Msg names. Multiple
   * handlers per type; fanout is synchronous and throw-isolated. Fires only when
   * the machine's `events` projector (wired on `run`) emits that type.
   */
  on<K extends E["_tag"]>(
    type: K,
    handler: (event: Extract<E, { _tag: K }>) => void,
  ): () => void;
  /**
   * Subscribe to a typed Port. Multiple listeners per port; fanout is synchronous
   * and isolated. Ports are for "data leaving the runtime selectively" (see
   * `definePort`) — distinct from `observe` (every transition) and State.
   */
  subscribePort<T>(port: Port<T>, listener: (value: T) => void): () => void;
  /**
   * Emit a value on a Port from OUTSIDE an interpret handler — same synchronous
   * fanout as `ctx.emit`. The canonical use is `observe`-driven emission (one
   * runtime publishing a state-derived signal another subscribes to via
   * `subscribePort`) without spawning a "tell the outside world" Cmd per
   * transition.
   */
  emitPort<T>(port: Port<T>, value: T): void;
  /**
   * Resolves to the booted `Runtime<S, M>` after boot completes (or rejects with
   * the boot error). This is the ONLY way to obtain a `Runtime` — and a
   * `Runtime` is the only handle whose `getState()` is total. Awaiting `ready` is
   * the single gate between "boot in flight" and "State exists":
   *
   * ```ts
   * const runtime = await run(machine, opts).ready;
   * runtime.getState(); // total — never throws-before-boot
   * ```
   *
   * Idempotent — the same settled promise, resolving to the same `Runtime`, comes
   * back on every read. Expresses canon §2.3 (boot is a named, awaitable moment).
   */
  ready: Promise<Runtime<S, M, E>>;
  stop(): Promise<void>;
}

// === Runtime: the BOOTED handle `ready` resolves to ===

/**
 * The Promise engine's booted handle — what {@link BootingRuntime}'s `ready`
 * resolves to once boot completes. It adds the members only meaningful once the
 * initial State exists — `getState()` (total), `idle()` (quiescence), and the
 * `result()` / `done()` reads of the terminal State — and narrows `ready` to
 * resolve to itself. You never construct one directly; you obtain it via
 * `await bootingRuntime.ready`, which makes "read State before boot"
 * unrepresentable rather than merely discouraged.
 */
export interface Runtime<
  S,
  M extends { _tag: string },
  E extends { _tag: string } = never,
> extends BootingRuntime<S, M, E> {
  /**
   * The current State. TOTAL — never throws. Obtaining a `Runtime` requires
   * awaiting `ready`, which only resolves AFTER boot has run `init` and set the
   * initial State.
   */
  getState(): S;
  /** Resolves to this same `Runtime` once boot completes. Idempotent. */
  ready: Promise<Runtime<S, M, E>>;
  /**
   * Resolves once the runtime has reached QUIESCENCE — every dispatched Msg AND
   * every transitive interpret follow-up has been processed, with no further step
   * pending on the tail. Since plain `dispatch` already runs to quiescence, this
   * is mainly for follow-ups left by a `dispatchOnce` single step, or a chain
   * kicked off by a Sub / boot `init` cmds with no `dispatch` to await.
   *
   * Idempotent and re-entrant-safe. Tail rejections are NOT surfaced here (a
   * failing dispatch surfaces on its OWN promise; follow-up rejections route to
   * `onError`). The one rejection `idle()` produces is `QuiescenceTimeoutError`
   * on hitting the iteration cap — so a livelock stays distinguishable from a
   * genuine quiesce (invariant 6). A poll is still correct when waiting on an
   * EXTERNAL event the runtime cannot enqueue itself.
   */
  idle(): Promise<void>;
  /**
   * The saved terminal State of the run, or `undefined` while in flight — "terminal"
   * per the `terminal` predicate passed to `run()` (no predicate → never
   * terminal → always `undefined`). The first-class result read: the run's
   * product off the State the machine already owns, NOT scraped off the `observe`
   * firehose by matching an internal Msg name. With a store, returns `undefined`
   * until the current State's save succeeds, including after a failed save.
   * Without a store, answers as soon as State is set. Total — never throws, so a
   * run a failure closed reads `undefined` here; `done()` says why.
   */
  result(): S | undefined;
  /**
   * Resolves with the terminal State only once it is saved (per the `terminal`
   * predicate). If ALREADY saved and terminal, resolves immediately; otherwise
   * on that terminal commit. Rejects with the save failure if a terminal State
   * cannot be saved, for both waiting and later callers. When a failure closes
   * the run short of a terminal State, it rejects for both waiting and later
   * callers too: with `SubFailedError` for a Sub failure the Sub did not map to
   * a Msg, and with what was thrown for a reducer throw under the `stop`
   * strategy. It answers that only after the Msgs already in line have folded,
   * because one of them can still reach a terminal State, and then the State is
   * the answer. A `stop()` with no failure leaves it pending. Without a store,
   * answers as soon as State is set. The awaitable companion to `result()`. With
   * no predicate this resolves never, and rejects only on those failures.
   * Idempotent and multi-caller safe.
   */
  done(): Promise<S>;
}

// === defineMachine: identity-typed pass-through ===
//
// Overloads enforce exactly one `update` shape per call so consumers see a
// concrete type, not the internal union. Runtime is identity — `run` branches on
// the structural shape of `update` (Reducer = record of functions; Transitions =
// record of records) when dispatching, so overload resolution picks the right
// branch by value shape. Strengthens invariant 2 (record forms have no
// fall-through default) and invariant 7 (the variant set is load-bearing).

// === `types`-form overloads — Model and Msg named once, as values ===
//
// `S` and `M` cannot be INFERRED from `update`: every cell there is
// contextually typed BY them, so the only inference site is the one the author
// writes. Before `types` that site was the explicit type-argument list, which
// made a five-slot positional signature (`defineMachine<Model, Msg, typeof
// lookup | typeof audit, never, NoCtx>`) plus a hand-spelled `Settled<typeof
// lookup>` union the entry price of writing a machine (#190).
//
// `types` moves that one site into the object, as values:
//
//   defineMachine({
//     types: { model: {} as Model, msg: {} as Msg },
//     cmds: [lookup, audit],
//     …
//   })
//
// and everything else is derived exactly as it already was — `C` and the
// settled half of `M` from `cmds`. The shape is XState v5's `setup({ types })` in tea's
// vocabulary; the keys are `model`, `msg`, `cmd`, `sub`, `ctx` — the words this
// library already uses for those five slots.
//
// `NoInfer` around the WHOLE machine body is what makes the one site the only
// site: `init`'s return and every cell's `SyncReturn<S, C>` are otherwise
// competing inference sites, and a candidate from either widens the Model past
// what `types.model` declared (a bare `[{ n: 0 }, []]` infers `{ n: number }`
// and wins over the branded Model). Wrapping the body — rather than each `S` /
// `M` / `C` / `Ctx` occurrence inside it — is load-bearing: `NoInfer<X>` reads
// as a contextual type for a nested function's PARAMETERS either way, but only
// the outer form keeps the freshness of an object literal a nested function
// RETURNS, and every cell returns one.
//
// A function with no parameter (`init: () => [{ _tag: "idle" }, []]`, a cell
// `cancel: () => [{ _tag: "ended" }, []]`) is not context-sensitive, so the
// compiler checks it in its first pass, before it has read `types.model`, and
// would widen the tag to `string`. `UnresolvedModel` (below) is what `S` is
// assumed to be in that pass, so the tag stays literal. Both `types` overloads
// carry it as the default of `S`; that is why `M` and `D` carry defaults too.
//
// `types.cmd` / `types.sub` carry the hand-written unions — a machine that
// predates `Cmd.define` has no `cmds` list to derive `C` from, and `U` has no
// value-level source at all now that the body infers nothing. Both are OPTIONAL
// and both default to the cmdless / subless marker, so a pure machine names
// neither.
//
// Two overloads, not four: `update`'s Reducer-vs-Transitions split stays the
// union `Machine.update` already carries, because the concrete form the caller
// sees comes off the RETURN type, which is identical either way. Splitting it
// here instead cost the `types` calls their contextual typing — with four
// candidate signatures over one context-sensitive object literal, resolution
// settled on a later overload and every cell fell to `any`.

/**
 * The `types` option: the slots of a machine's shape that no value in the
 * object can imply, declared once as phantom values (`{} as Model`).
 *
 * `model` and `msg` are always named. `cmd` is named only by a machine whose
 * Cmds are hand-written records rather than `Cmd.define` constructors listed
 * under `cmds`; `sub` only by one that declares Subs other than the built-in
 * `timer` (its union of `Sub<type, deps>`); `ctx` only by one whose `init`
 * reads a `Ctx` or whose handlers are typed against one.
 */
export type MachineTypes<
  S,
  M extends { _tag: string },
  C extends Cmd,
  U extends Sub,
  Ctx,
> = {
  readonly model: S;
  readonly msg: M;
  readonly cmd?: C;
  readonly sub?: U;
  readonly ctx?: Ctx;
};

// What the compiler assumes `S` is while it checks a function that takes no
// parameter, before it has read `types.model`. A cell or `init` written `() =>
// [{ _tag: "queued" }, []]` is checked in that first pass, and a tag keeps its
// literal type only when the type it is checked against has a literal-flavoured
// `_tag`. `"" | (string & {})` is that: any string, but one that does not
// collapse to `string`. It is never the Model of a machine; `types.model` wins
// as soon as it is read.
type UnresolvedModel = { readonly _tag: "" | (string & {}) };

// What `M` is assumed to be in that same first pass: any tag, so a cell keyed by
// a Msg tag still finds its slot. The second key is there for a caller who names
// `S` but not `M` (`defineMachine<Model>({ … })`): no Msg union has it, so
// `types.msg` fails with this sentence instead of every cell quietly accepting
// any key.
type UnresolvedMsg = {
  readonly _tag: string;
  readonly "name every type argument of defineMachine, or none": true;
};

// `types` + `cmds` — `C` and the settled half of `M` derive from the defs.
/**
 * Define a machine: its `init`, its `update` (a reducer or a transitions
 * table), and optionally its `subs`, `cmds` and `identity`. Every tea program
 * starts here; the result is plain data you hand to an engine's `run`.
 *
 * A cell or `init` may take no parameter (`cancel: () => [{ _tag: "ended" }, []]`)
 * and its `_tag` stays literal. Any other literal field it returns (`outcome:
 * "done"`, `n: 1`, a nested `_tag`) widens, because the compiler checks a
 * function with no parameter before it reads `types`; name a parameter
 * (`(_s) =>`) and the field keeps its literal type. Name every type argument or
 * none: a call that names only the Model is refused at `types.msg`.
 */
export function defineMachine<
  S = UnresolvedModel,
  M extends { _tag: string } = UnresolvedMsg,
  D extends AnyCmdDef = never,
  U extends Sub = Sub<never>,
  Ctx = unknown,
>(
  m: NoInfer<Omit<Machine<S, M | Settled<D>, CmdOf<D>, U, Ctx>, "cmds">> & {
    readonly types: MachineTypes<S, M, Cmd<never>, U, Ctx>;
    readonly cmds: readonly D[];
  },
): Machine<S, M | Settled<D>, CmdOf<D>, U, Ctx>;
// `types` without `cmds` — `C` comes from `types.cmd`.
export function defineMachine<
  S = UnresolvedModel,
  M extends { _tag: string } = UnresolvedMsg,
  C extends Cmd = Cmd<never>,
  U extends Sub = Sub<never>,
  Ctx = unknown,
>(
  m: NoInfer<Machine<S, M, C, U, Ctx>> & {
    readonly types: MachineTypes<S, M, C, U, Ctx>;
  },
): Machine<S, M, C, U, Ctx>;

// `cmds`-form overloads — the machine names its typed Cmd constructors
// (`Cmd.define`) and the effect half of its shape is DERIVED (ADR 0014): `C` is
// the union of the values the defs build, and `M` is the user's own Msg union
// plus every def's `Settled` pair (`<name>_ok` / `<name>_err`). The user never
// spells `fetch_ok` in `M`; the `Reducer` mapped type still demands its cell.
// `D` is a UNION of defs (not a tuple), so `cmds: [fetch, save]` infers
// `typeof fetch | typeof save` and an explicit `defineMachine<S, M, typeof fetch
// | typeof save, U, Ctx>` reads the same way. Declared first: a def has no
// `_tag` field, so a Cmd union never satisfies `D extends AnyCmdDef`, and a
// def never satisfies `C extends Cmd` — the two families cannot cross-match.
export function defineMachine<
  S,
  M extends { _tag: string },
  D extends AnyCmdDef,
  U extends Sub,
  Ctx,
>(
  m: Omit<Machine<S, M | Settled<D>, CmdOf<D>, U, Ctx>, "update" | "cmds"> & {
    readonly cmds: readonly D[];
    update: [S] extends [{ _tag: string }]
      ? Transitions<S, M | Settled<D>, CmdOf<D>>
      : never;
  },
): Machine<S, M | Settled<D>, CmdOf<D>, U, Ctx>;
export function defineMachine<
  S,
  M extends { _tag: string },
  D extends AnyCmdDef,
  U extends Sub,
  Ctx,
>(
  m: Omit<Machine<S, M | Settled<D>, CmdOf<D>, U, Ctx>, "update" | "cmds"> & {
    readonly cmds: readonly D[];
    update: Reducer<S, M | Settled<D>, CmdOf<D>>;
  },
): Machine<S, M | Settled<D>, CmdOf<D>, U, Ctx>;
// Transitions-form overload — 2D table keyed by State._tag then Msg._tag.
// Declared before the reducer form (more specific). The S constraint is a
// conditional (`S extends { _tag: string } ? Transitions<...> : never`) not a
// generic-parameter constraint, so `S` stays unconstrained at the signature and
// the public `Parameters<typeof defineMachine<NonDiscriminatedS, ...>>` pattern
// skips this overload (update becomes `never`) instead of failing.
export function defineMachine<
  S,
  M extends { _tag: string },
  C extends Cmd,
  U extends Sub,
  Ctx,
>(
  m: Omit<Machine<S, M, C, U, Ctx>, "update"> & {
    // `[S]` tuple-wrap disables distributive conditional behavior — see
    // the comment on `Machine.update` for why distribution is wrong here.
    update: [S] extends [{ _tag: string }] ? Transitions<S, M, C> : never;
  },
): Machine<S, M, C, U, Ctx>;
// Reducer-form overload — flat record keyed by Msg._tag.
export function defineMachine<
  S,
  M extends { _tag: string },
  C extends Cmd,
  U extends Sub,
  Ctx,
>(
  m: Omit<Machine<S, M, C, U, Ctx>, "update"> & {
    update: Reducer<S, M, C>;
  },
): Machine<S, M, C, U, Ctx>;
// Implementation signature — accepts both via the union on `Machine.update`.
export function defineMachine<
  S,
  M extends { _tag: string },
  C extends Cmd,
  U extends Sub,
  Ctx,
>(m: Machine<S, M, C, U, Ctx>): Machine<S, M, C, U, Ctx> {
  // One name, one Cmd: refused here, where the author wrote the list, rather
  // than when an engine first reads it. A machine that skips this call meets
  // the same rule at `run` and `drive`.
  assertDistinctCmdNames(m.cmds ?? []);
  // Tag the update form ONCE, here at the typed construction boundary, so no
  // downstream reader re-derives it structurally. Non-enumerable so it does not
  // serialize, show up in `Object.keys`, or collide with a Msg._tag key.
  // Idempotent under re-wrap (`defineMachine(defineMachine(m))`).
  if (m.__form === undefined) {
    Object.defineProperty(m, "__form", {
      value: detectUpdateForm(m.update as object),
      enumerable: false,
      writable: false,
      configurable: true,
    });
  }
  return m;
}

// === asReducer: the validated minting path for a reducer ===
//
// The parameter type's every cell returns the non-thenable `SyncReturn<S, C>`,
// so the reentrancy guard fires HERE, at construction: an `async` cell returns
// `Promise<...>`, not assignable to `SyncReturn`, and `tsc` rejects it. PURE —
// identity at runtime (the brand is phantom). `defineMachine` brands its
// `update` internally the same way.
/**
 * Type-check a standalone reducer record and return it branded. Use it when you
 * write `update` apart from `defineMachine`.
 */
export function asReducer<S, M extends { _tag: string }, C extends Cmd>(
  reducer: Reducer<S, M, C>,
): Branded<Reducer<S, M, C>> {
  return reducer as Branded<Reducer<S, M, C>>;
}

// === CtxArg<Ctx>: the `ctx` field of `run`'s opts, conditionally optional ===
//
// A PURE machine reads nothing from `ctx` (its `Ctx` is `NoCtx` /
// `Record<string, never>` / `unknown`); forcing `ctx: {}` is ceremony for a
// value the type already pins as empty, so a pure reducer runs as
// `run(machine)` and the omitted `ctx` defaults to `{}`.
// `[Record<never, never>] extends [Ctx]` reads as "is `{}` assignable to `Ctx`"
// — true for the context-free shapes, false for `{ db: … }`; the tuple-wrap
// disables distributive conditional behavior.
/**
 * The `ctx` field of an engine's options: optional when the machine's `Ctx` is
 * empty, required otherwise.
 */
export type CtxArg<Ctx> = [Record<never, never>] extends [Ctx]
  ? { ctx?: Ctx }
  : { ctx: Ctx };

/**
 * Run a machine's `init` and then its `update` over a list of Msgs, with no
 * engine, store or effects. Use it in unit tests to assert the final state, the
 * Cmds emitted, and the Subs that would be running.
 *
 * It composes `init(loaded ?? null, ctx)` and then `update(state, msg)` for each
 * Msg. Restored init may change State and emit Cmds; those Cmds are collected
 * alongside update Cmds. No handler, Store or Sub runner is called.
 * Recorded traces instead use `replayTrace` to fold their captured post-init State.
 *
 * `subs` is each `machine.subs` entry that is on at the final state, as its
 * runner would see it: `{ id, _tag, deps }`, the id derived exactly as the
 * engine derives it, deduplicated by id the way the engine runs them. So a test
 * asserts "the retry timer is armed in `waiting`" without wiring a runner.
 */
export function replay<
  S,
  M extends { _tag: string },
  C extends Cmd,
  U extends Sub,
  Ctx,
>(
  machine: Machine<S, M, C, U, Ctx>,
  opts: { msgs: readonly M[]; ctx: Ctx; loaded?: S | null },
): {
  state: S;
  cmds: C[];
  subs: (U | BuiltinSub<M>)[];
} {
  // Coerce undefined → null so `replay` with `loaded: undefined` calls
  // `init(null, ctx)`.
  const loaded = opts.loaded ?? null;
  const [initialState, initCmds] = machine.init(loaded, opts.ctx);

  // `replay` and `foldMsgs` share ONE internal fold (`foldUpdates`), keyed on
  // `formOf` — the same reader `run` uses — so all three agree on the
  // reducer-vs-transitions form by construction.
  const { state, cmds: foldedCmds } = foldUpdates<S, M, C>(
    machine,
    initialState,
    opts.msgs,
  );
  const cmds: C[] = [...initCmds, ...foldedCmds];

  // The desired set at the final state, through the one derivation the
  // engines reconcile with (`desiredSub`) — never a runner.
  const byId = new Map<string, U | BuiltinSub<M>>();
  for (const entry of subEntriesOf<S>(machine)) {
    const sub = desiredSub(entry, state);
    if (sub !== null && !byId.has(sub.id)) {
      byId.set(sub.id, sub as U | BuiltinSub<M>);
    }
  }

  return { state, cmds, subs: [...byId.values()] };
}

// === wrapDetached: the typed Cmd→Msg edge for a detached interpret handler ===
//
// Adapts an `InterpretDetached<C, Allowed, Ctx>` — a handler that detaches its
// long-running work (`ctx.waitUntil(...)`) and fires its TERMINAL Msg through
// the kernel-injected `dispatch` — into a plain `Interpret` cell that drops into
// the `interpret` dictionary unchanged. The point is the NARROWING: `Allowed`
// is the subset of the Msg union this Cmd is permitted to produce, and the
// `dispatch` the handler sees is typed `(msg: Allowed) => void`. A wrong /
// typo'd terminal Msg from the detached site then fails to compile (rung 2),
// where today it reaches for a host-wired `ctx.dispatch` typed to the full
// union and compiles silently (rung 5 — the allowed set on a comment).
//
// `Allowed extends M` is the constraint that makes this SOUND at the kernel:
// the kernel injects the WIDE `dispatch: (msg: M) => void`, the handler only
// ever calls it with `Allowed` values (its own narrowed signature enforces
// that), and every `Allowed` is a valid `M`. So passing the wide dispatch into
// the narrow-expecting handler is type-correct in one direction (the values the
// handler produces are all `M`) — the narrowing constrains the AUTHOR, not the
// kernel. No `as` on data: the only widen is the function reference itself
// (`dispatch` accepting `M` is usable where one accepting `Allowed` is wanted
// because `Allowed extends M` — contravariant parameter, sound here because the
// handler never sees a non-`Allowed` value), expressed by the explicit
// `Allowed`/`M` generic relation, not a cast.
//
// Opt-in / additive: a leaf handler that resolves on its own keeps returning
// its follow-ups inline (`Promise<M | readonly M[] | void>`) and never touches
// `wrapDetached`. Only the detached sites adopt it. The wrapped result is
// structurally a plain cell, so the `interpret` map type is unchanged.
//
// Strengthens invariant 3 (effects are data — the detached effect's terminal
// result feeds back as a Msg, now a TYPED edge) and invariant 7 (identity is
// explicit — a Cmd's allowed result-Msg set is load-bearing at the type level).
/**
 * Adapt an `InterpretDetached` handler into an ordinary `interpret` cell. Use
 * it for a Cmd whose work finishes after the handler returns and reports back
 * through `dispatch`.
 */
export function wrapDetached<
  C extends Cmd,
  M extends { _tag: string },
  Allowed extends M,
  Ctx,
>(
  handler: InterpretDetached<C, Allowed, Ctx>,
): (
  cmd: C,
  ctx: HandlerCtx<Ctx>,
  dispatch?: (msg: M) => void,
) => Promise<void> {
  // The injected `dispatch` accepts the full `M`. The handler's signature only
  // lets it call `dispatch` with `Allowed` (⊆ M) values, so handing it the
  // wide fn is sound: `(msg: M) => void` is callable wherever
  // `(msg: Allowed) => void` is wanted, and every value the handler passes is a
  // valid `M`. No data cast — the relation is carried by `Allowed extends M`.
  //
  // `dispatch` is OPTIONAL on the signature to match the `Interpret` cell type
  // (additive — see `Interpret`). The kernel ALWAYS passes it from
  // `runInterpret`; a detached handler invoked WITHOUT a dispatch (only a
  // mis-wired direct caller could do this) has no way to fire its terminal Msg,
  // so we fail loudly (rung 4) rather than silently dropping the seam's result.
  return (cmd, ctx, dispatch) => {
    if (dispatch === undefined) {
      throw new Error(
        "@demlik/tea: a wrapDetached handler was invoked without the injected dispatch. " +
          "The kernel always supplies it; call the handler through the runtime, not directly.",
      );
    }
    return handler(cmd, ctx, dispatch);
  };
}

// === tryApplyCell / tryFoldMsgs: refusal as DATA, not as a throw ===
//
// `applyCell` and `foldMsgs` throw `NoCellError` when a Msg has no cell. That
// is right for the runtime — `run`'s dispatch loop wants the throw so the
// error sink and supervision see it. It is wrong for a caller that drives a
// machine itself and treats "this Msg does not apply here" as an ORDINARY
// answer: an interactive tool offering the next move, a validator replaying a
// persisted log. Those callers were writing
// `try { applyCell(...) } catch (e) { if (e instanceof NoCellError) ... }`
// around every step — control flow through the exception channel, and a `catch`
// wide enough to swallow a genuine bug thrown from inside a cell.
//
// So: the same operations with the refusal in the return type — the core's own
// `Outcome` record (ADR 0021), the same one a `Cmd.define`d handler returns.
//
// PLACEMENT: these live here and not in `pure/core` because they are the
// caller-facing skins; the pure half of the work is the shared `lookupCell`
// primitive, which DOES live there. `applyCell` and `tryApplyCell` therefore
// select the same cell by construction, not by two copies of the
// form-branching agreeing by luck.
//
// NOT a general try/catch: a cell that THROWS from inside its own body is a bug
// in the machine, and it propagates. Only the ABSENCE of a cell is data here.

/**
 * `applyCell`, with "no handler for this Msg" moved into the return type
 * instead of a throw.
 *
 * `Ok` carries the handler's `[nextState, cmds]` verbatim; `Err` carries the same
 * `NoCellError` (msg._tag + state name + accepted set) `applyCell` would have
 * thrown — both read one `lookupCell`, so neither can under-report. Dispatch
 * inside `run` keeps using the throwing `applyCell` — this is for callers that
 * step a machine themselves.
 */
export function tryApplyCell<S, M extends { _tag: string }, C extends Cmd>(
  machine: { update: object; __form?: UpdateForm },
  state: S,
  msg: M,
): Outcome<readonly [S, readonly C[]], NoCellError> {
  const found = lookupCell<S, M, C>(machine, state, msg);
  if (found.cell === undefined) {
    return Outcome.err(
      new NoCellError(msg._tag, found.stateName, found.acceptedTypes),
    );
  }
  return Outcome.ok(found.cell(state, msg));
}

/**
 * The refusal `tryFoldMsgs` reports: WHICH msg in the log had no handler, where.
 *
 * A plain record, not a new `Error` subclass — it is an `Outcome` payload, never
 * thrown, and the actual error is the existing `NoCellError` it carries. The
 * package's thrown-error idiom (`class extends Error` + `_tag`, pinned by
 * `error-idiom.test.ts`) applies to errors raised at the runtime edge; this one
 * is never raised, so adding a class would state a promise it does not make.
 */
export interface FoldRefusal<M> {
  /** Index into the `msgs` array the fold was given. */
  readonly index: number;
  /** The offending Msg itself — so the caller can print it, not just point. */
  readonly msg: M;
  /** The underlying cell-lookup failure: msg._tag + state name + accepted set. */
  readonly error: NoCellError;
}

/**
 * `foldMsgs`, with the "no handler for this Msg" case in the return type,
 * INCLUDING which message failed.
 *
 * The motivating use is "this persisted log does not replay — tell the user
 * where". A bare `Outcome<S, NoCellError>` cannot: the error names the msg._tag
 * and the state, but a log usually contains that type many times, so the
 * INDEX is the load-bearing fact. The fold stops at the first refusal (state
 * past that point is not defined) and returns it.
 *
 * Shares `foldMsgs`' dev-mode discipline: `deepFreeze` the input state,
 * `assertPureResult` the handler's return. Both compile out of production.
 */
export function tryFoldMsgs<S, M extends { _tag: string }, C extends Cmd>(
  machine: { update: object; __form?: UpdateForm },
  base: S,
  msgs: readonly M[],
): Outcome<S, FoldRefusal<M>> {
  let state = base;
  for (const [index, msg] of msgs.entries()) {
    if (__DEV__) deepFreeze(state);
    const stepped = tryApplyCell<S, M, C>(machine, state, msg);
    if (stepped._tag === "Err") {
      return Outcome.err({ index, msg, error: stepped.error });
    }
    if (__DEV__) assertPureResult(stepped.value, msg._tag);
    state = stepped.value[0];
  }
  return Outcome.ok(state);
}

/**
 * Wrap a function that may throw into a Cmd handler that never rejects: success
 * maps to one Msg through `onOk`, failure to another through `onErr`. Use it
 * for a hand-written Cmd; a `Cmd.define`d Cmd does not need it, because its
 * handler returns an `Outcome` and the engine mints the Msg (ADR 0021).
 *
 * A rejection and a synchronous throw both reach `onErr(error, cmd)`, with the
 * original error untouched so `instanceof` checks inside `onErr` hold. The
 * never-rejects promise assumes `onOk` and `onErr` do not throw.
 */
export function tryInterpret<C extends Cmd, Ok, M, Ctx>(
  work: (cmd: C, ctx: Ctx) => Promise<Ok>,
  onOk: (value: Ok, cmd: C) => M,
  onErr: (error: unknown, cmd: C) => M,
): (cmd: C, ctx: Ctx) => Promise<M> {
  return async (cmd, ctx) => {
    let value: Ok;
    try {
      value = await work(cmd, ctx);
    } catch (error) {
      return onErr(error, cmd);
    }
    return onOk(value, cmd);
  };
}
