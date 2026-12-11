// ---------------------------------------------------------------------------
// `foldEvents` — pure deterministic fold over a Msg sequence.
//
// PBT needs the per-step (prev/msg/next/cmds) structure to assert
// step-shaped invariants. The substrate's `replay(machine, opts)` returns
// only final state + cumulative cmds — insufficient. We use `replay` for
// the boot step (calls `machine.init(loaded, ctx)` faithfully) then walk
// msgs ourselves through `applyCellChecked`, the substrate's cell dispatch
// wrapped in the dev checks `run` applies.
//
// Why walk cells directly instead of looping `replay` once per msg with
// `loaded: prevState`? Because `init(loaded)` runs every call, and on
// machines with non-trivial init transforms (e.g. the audit machine's
// `auditing → attach_debugger` resume cell) that would either (a) re-fire
// the transform on every step, or (b) require fragile cmd-subtraction to
// isolate this step's cmds. Calling the cells directly keeps the fold pure
// and the cmds per-step exactly.
//
// Dispatches through `applyCellChecked` so form classification and the dev
// checks agree with `run`/`replay` by construction (#275).
//
// `foldEvents` does NOT call `interpret`, does NOT touch a Store, does NOT
// start Subs. The reducer surface is the contract.
// ---------------------------------------------------------------------------

import {
  applyCellChecked,
  type Cmd,
  type Machine,
  replay,
  type Sub,
} from "../index";

/**
 * One unit in a fold trace — the four pieces of data a property
 * invariant typically asserts on. `prev` is the state before the msg
 * applied; `next` is the state after; `cmds` is the cmds emitted by this
 * single step (NOT the running total).
 */
export interface Step<S, M, C> {
  readonly prev: S;
  readonly msg: M;
  readonly next: S;
  readonly cmds: readonly C[];
}

/**
 * What {@link foldEvents} hands back: every state in order, one {@link Step} per
 * Msg, the final state, and the Cmds `init` sent. A law reads one of these.
 */
export interface Fold<S, M, C> {
  readonly states: readonly S[];
  readonly steps: readonly Step<S, M, C>[];
  readonly finalState: S;
  readonly initCmds: readonly C[];
}

/**
 * Fold a Msg sequence through a machine's pure reducer, returning the
 * per-step trace, every state in order, the final state, and the Cmds `init`
 * sent. Initial state comes from `replay(machine, { msgs: [], ctx, loaded })`
 * — i.e. `machine.init(loaded ?? null, ctx)` faithfully. Init's emitted cmds
 * are NOT included in any `Step` (they're the boot moment, not a Msg): they
 * come back as `initCmds`, on a fresh start and on a loaded state alike.
 *
 * Each step runs inside the dev checks `run` applies: the State is frozen
 * before the cell, and the result is checked after it. A cell that mutates its
 * State, or returns a Promise, a non-tuple or a Cmd that holds a function,
 * throws here, as it does under `run`. In development, each `steps[].prev`
 * and its entry in `states` is frozen, so a law that edits one throws too.
 * The final State is not frozen unless a step already saw it.
 *
 * @param machine  The machine under test.
 * @param ctx      The Ctx — typically `stubCtxThrowingProxy<Ctx>()` when
 *                 init is pure. Pass a real ctx if init reads from it.
 * @param loaded   Optional pre-init snapshot (the `loaded` arg to
 *                 `machine.init`). Defaults to `null` (fresh boot).
 * @param msgs     The Msg sequence to fold.
 *
 * @example
 * ```ts
 * import type { Machine } from "@demlik/tea";
 * import { foldEvents } from "@demlik/tea/testing";
 *
 * type State = { _tag: "idle" } | { _tag: "counting"; n: number } | { _tag: "stopped" };
 * type Msg = { _tag: "start" } | { _tag: "tick" } | { _tag: "stop" };
 * interface Ctx { readonly tabId: number }
 * declare const machine: Machine<State, Msg, never, never, Ctx>;
 * declare const ctx: Ctx;
 *
 * const { states, steps, finalState } = foldEvents(machine, ctx, null, [
 *   { _tag: "start" }, { _tag: "tick" }, { _tag: "stop" },
 * ]);
 * // steps[1] = { prev: { _tag: "counting", n: 0 }, msg: { _tag: "tick" }, ... }
 * ```
 */
export function foldEvents<
  S,
  M extends { _tag: string },
  C extends Cmd,
  U extends Sub,
  Ctx,
>(
  machine: Machine<S, M, C, U, Ctx>,
  ctx: NoInfer<Ctx>,
  loaded: NoInfer<S> | null,
  msgs: readonly NoInfer<M>[],
): Fold<S, M, C> {
  // Boot through `replay` so `init` runs faithfully and we honor the
  // substrate's loaded-snapshot contract (init may transform the loaded
  // value before the first Msg lands — e.g. the audit machine flips
  // `debuggerAttached: false` on resume). With no msgs, its `cmds` are init's.
  const { state: initialState, cmds: initCmds } = replay(machine, {
    msgs: [],
    ctx,
    loaded: loaded ?? null,
  });

  // `applyCellChecked` shares cell selection and dev checks with `run` and
  // `replay`, so a rule-breaking cell fails at the same Msg here.
  const states: S[] = [initialState];
  const steps: Step<S, M, C>[] = [];
  let current = initialState;

  for (const msg of msgs) {
    const [next, emitted] = applyCellChecked<S, M, C>(machine, current, msg);
    steps.push({ prev: current, msg, next, cmds: [...emitted] });
    states.push(next);
    current = next;
  }

  return { states, steps, finalState: current, initCmds };
}
