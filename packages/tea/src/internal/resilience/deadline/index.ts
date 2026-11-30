/**
 * internal/resilience/deadline — a one-shot Sub that fires when an ABSOLUTE wall-clock
 * deadline is reached.
 *
 * Generalizes the recurring "auto-fail a machine at T+N" / "15-minute stale
 * guard" pattern: a deadline a battery lists only while it should be armed,
 * which dispatches a single `DeadlineExceeded` Msg when the wall clock crosses
 * `atMs`.
 *
 * A battery's `subs(slice)` returns its deadlines as a LIST (`DeadlineSub[]`,
 * one per retry timer, say). A machine declares that list as ONE Sub of type
 * `"deadline"` whose `deps` is the list (`deadlinesSub(select)`), and the
 * `deadline` runner arms every deadline in it. A change to the list restarts
 * the runner, which re-arms each deadline for its REMAINING time — `atMs` is
 * absolute, so a restart never moves a deadline.
 *
 * Difference from `fromTimeout` (relative — "fire after N ms"): a deadline is
 * an ABSOLUTE target. The delay is computed at subscribe time as
 * `max(0, atMs - Date.now())`. The consequence that matters: subscribing LATE —
 * e.g. after a `Store` rehydrate that resumes a machine whose deadline was set
 * before the page reloaded — still fires at the correct absolute moment,
 * because the remaining delay is recomputed from the current clock, not stored
 * in the Sub. A deadline already in the past at subscribe time yields delay `0`,
 * so `setTimeout(fn, 0)` fires on the NEXT tick (never synchronously inside the
 * reconcile pass — the substrate must finish wiring all subs before any Msg
 * lands).
 *
 * `deadlineSub` produces one deadline literal carrying `atMs`; the runner
 * (`subscribeDeadline`) translates each `atMs` → a relative delay and arms a
 * `setTimeout` / `clearTimeout` pair per deadline. The clock
 * read (`Date.now()`) lives only in the subscribe handler — never in a reducer
 * (invariant 2) — and is exercised in tests via vitest fake timers, matching
 * the no-injection convention of the `fromTimeout` / `fromInterval` exemplars.
 *
 * WHAT BACKS THE TIMER IS THE HOST'S CHOICE. `setTimeout` is the universal
 * default, but it is not universal: a Durable Object that hibernates has no
 * live `setTimeout` to wake it, so its deadline must be backed by a `do_alarm`
 * registered on the alarm registry; a test host wants a fake-timer schedule.
 * That backing is the `ArmTimer` seam — `subscribeWith(armTimer)` builds the
 * `subscribe.deadline` handler from a host-plugged timer, and `subscribeDeadline`
 * IS `subscribeWith(setTimeoutArmTimer())`. One deadline surface, three hosts;
 * there is no second Sub type and no second `atMs` anchor to keep in sync.
 *
 * The anchor is what makes the seam safe. `atMs` is ABSOLUTE, so whatever backs
 * it arms to a fixed wall-clock instant: the host computes the gap itself
 * (`atMs - Date.now()`), and on a host that just rehydrated after hibernation
 * that gap is the SHRUNKEN remainder — the deadline honours the original target
 * rather than resetting to a fresh full-length window.
 *
 * Strengthens invariant 4 (external time is a subscription — the deadline is a
 * `Sub` the runtime reconciles, never a `setTimeout` leaked into a reducer) and
 * invariant 7 (identity is explicit — the Sub carries a stable `SubId`, so the
 * reconcile pass leaves it running across transitions instead of churning it).
 */

import type {
  DepKeyedSub,
  Dispose,
  Sub,
  SubId,
  TimerDeps,
} from "../../../index";
import { subId } from "../../../index";

// The engine's `Sub`, under a name `deadline`'s own `Sub` does not shadow inside
// its namespace. An import alias is not enough: the declaration bundler writes
// the alias back as the original name, and `deadline.Subs` would then read the
// namespace's own `Sub`.
type EngineSub<Tag extends string, Deps> = Sub<Tag, Deps>;

/**
 * The `deps` of a `deadline` Sub: the list, or `null` when it is empty — an
 * empty list is a Sub with nothing to arm, and an off Sub is not a live one
 * (`driveToDone` reads live Subs to tell a waiting machine from a stalled one).
 */
export function deadlines<N extends string | undefined = undefined>(
  list: readonly DeadlineSub<N>[],
): readonly DeadlineSub<N>[] | null {
  return list.length === 0 ? null : list;
}

/**
 * The `subs` entry that arms whatever deadlines `select` lists at a state:
 *
 *   subs: [deadlinesSub((s: State) => rc.subs(s.resilience))],
 *   // run(machine, { subscribe: { deadline: subscribeDeadline } })
 */
export function deadlinesSub<S, N extends string | undefined = undefined>(
  select: (state: S) => readonly DeadlineSub<N>[],
): DepKeyedSub<S, DeadlinesSub<N>> {
  return { _tag: "deadline", deps: (state) => deadlines(select(state)) };
}

/**
 * Build a deadline literal. Pure data — no clock read, no timer; the timer
 * is armed later by the `deadline` runner. `id` is branded via `subId(...)` so
 * accidental raw-string drift fails at the type level (invariant 7).
 *
 * List it from a battery's `subs(slice)` while the deadline should be armed;
 * drop it to disarm — the engine restarts the `deadline` Sub, whose cleanup
 * clears the pending timer before it fires. That is the "cancel on state exit"
 * lifecycle.
 *
 * @param id   Identity for this deadline, echoed on the Msg it fires. Use
 *             distinct ids for distinct deadlines on the same machine.
 * @param atMs Absolute target in epoch milliseconds (e.g. `Date.now() + 900_000`
 *             for a 15-minute guard, or a persisted `expiresAt`).
 * @param opts Optional additive fields folded onto the Sub literal (see
 *             {@link DeadlineOpts}). Omit it for the common case; pass it when a
 *             future field (e.g. `repeatMs`) needs to ride on the deadline. The
 *             optionality is the future-proofing seam — extending the shape
 *             never breaks an existing `deadlineSub(id, atMs)` call site.
 */
export function deadlineSub<N extends string | undefined = undefined>(
  id: string,
  atMs: number,
  opts?: DeadlineOpts<N>,
): DeadlineSub<N> {
  return { ...opts, id: subId(id), _tag: "deadline", atMs };
}

/**
 * Build the `deadline` runner from a host-plugged `armTimer`. This module owns
 * the deadline shape, the anchor, and the Msg; the HOST owns what backs the
 * timer. The runner arms every deadline in the Sub's `deps` list — reading
 * `id` + `atMs`, building the `deadlineExceeded(...)` Msg and handing all three
 * to `armTimer` — and its cleanup cancels them all.
 *
 * Use it when `setTimeout` is the wrong backing — most concretely a Durable
 * Object, which hibernates and must register a `do_alarm` instead:
 *
 *   run(machine, {
 *     subscribe: {
 *       deadline: subscribeWith((id, atMs, msg, dispatch) =>
 *         alarms.register(id, atMs, () => dispatch(msg)),
 *       ),
 *     },
 *   })
 *
 * For the `setTimeout` default, use {@link subscribeDeadline} — it is exactly
 * `subscribeWith(setTimeoutArmTimer())`, so there is one deadline surface and
 * one anchor, not a second one per host.
 */
export function subscribeWith<N extends string | undefined = undefined>(
  armTimer: ArmTimer<DeadlineExceeded<N>>,
): (
  sub: DeadlinesSub<N>,
  ctx: unknown,
  dispatch: (msg: DeadlineExceeded<N>) => void,
) => Dispose {
  return (sub, _ctx, dispatch) => {
    const cancels = sub.deps.map((deadline) =>
      armTimer(
        deadline.id,
        deadline.atMs,
        deadlineExceeded(deadline.id, deadline.atMs, deadline.name),
        dispatch,
      ),
    );
    return () => {
      for (const cancel of cancels) cancel();
    };
  };
}

/**
 * The `setTimeout` timer backing — for node / browser / any host whose timer is
 * a plain `setTimeout`. Arms for the REMAINING time (`max(0, atMs - Date.now())`,
 * floored at 0 so an already-past deadline fires on the NEXT tick rather than
 * synchronously inside the reconcile pass), so a deadline re-derived after a
 * rehydrate — or re-armed by a restart — fires at the original instant, not a
 * fresh full window. A hibernating host does NOT use this — it plugs its own
 * `armTimer` (a `do_alarm` registration) into {@link subscribeWith}.
 */
export function setTimeoutArmTimer<
  N extends string | undefined = undefined,
>(): ArmTimer<DeadlineExceeded<N>> {
  return (_id, atMs, msg, dispatch) => {
    // Recompute the remaining delay from the CURRENT clock so a late start
    // (post-rehydrate, or a restart) still targets the same absolute moment.
    const handle = setTimeout(
      () => dispatch(msg),
      Math.max(0, atMs - Date.now()),
    );
    return () => clearTimeout(handle);
  };
}

/**
 * The `deadline` runner for the DEFAULT `setTimeout` backing. Arms a one-shot
 * timer per listed deadline for its remaining delay `max(0, atMs - Date.now())`
 * and dispatches `deadlineExceeded(...)` when each fires; the cleanup clears
 * every pending timer.
 *
 * It is `subscribeWith(setTimeoutArmTimer())` — the default backing named, not
 * a separate implementation, so the host-plugged path and the default path can
 * never disagree about the anchor.
 *
 *   run(machine, { subscribe: { deadline: subscribeDeadline } })
 *
 * Generic in the deadline's name so ONE runner serves every knob in a machine:
 * the tag it dispatches is read off each deadline's own `name`, so a machine
 * listing a named knob's deadlines beside an unnamed one's wires this once.
 */
export const subscribeDeadline: <N extends string | undefined = undefined>(
  sub: DeadlinesSub<N>,
  ctx: unknown,
  dispatch: (msg: DeadlineExceeded<N>) => void,
) => Dispose = <N extends string | undefined>(
  sub: DeadlinesSub<N>,
  ctx: unknown,
  dispatch: (msg: DeadlineExceeded<N>) => void,
) => subscribeWith<N>(setTimeoutArmTimer<N>())(sub, ctx, dispatch);

/**
 * Construct the Msg the deadline dispatches. Exported so consumers can build /
 * assert the same shape (and so the runner and tests share one
 * constructor rather than two literals that can drift).
 */
export function deadlineExceeded<N extends string | undefined = undefined>(
  id: string,
  atMs: number,
  name?: N,
): DeadlineExceeded<N> {
  return { _tag: deadlineMsgType(name), id, atMs };
}

/**
 * The one place the named tag is spelled. `undefined` → the bare
 * `"deadline_exceeded"` literal; a name → `` `${name}_deadline` ``. Exported so
 * a consumer keying a reducer cell off a named deadline derives the key from
 * the same function the Sub dispatches through, instead of re-spelling the
 * template and drifting.
 */
export function deadlineMsgType<N extends string | undefined>(
  name?: N,
): DeadlineMsgType<N> {
  return (
    name === undefined ? "deadline_exceeded" : `${name}_deadline`
  ) as DeadlineMsgType<N>;
}

/**
 * The built-in `timer` Sub's deps for the SOONEST deadline in `list`, counted
 * from `nowMs`; `null` when the list is empty (no timer armed).
 *
 * This is how a battery arms a whole deadline list through the engine's
 * built-in `timer` instead of a `deadline` runner: a machine declares ONE
 * `{ _tag: "timer", deps: (s) => nextTimer(list(s), clock(s)) }` entry. The
 * timer fires the soonest deadline's `DeadlineExceeded` Msg; the transition it
 * causes drops that deadline from the list, and the next soonest is armed.
 *
 * `nowMs` is the instant the list was last computed against — the battery's
 * own record of its latest transition, never a clock read (invariant 2). The
 * countdown is `atMs - nowMs`, clamped at `0`, and because `ms` is part of the
 * deps, every new `nowMs` restarts the countdown from that instant. PURE.
 */
export function nextTimer<N extends string | undefined = undefined>(
  list: readonly DeadlineSub<N>[],
  nowMs: number,
): TimerDeps<DeadlineExceeded<N>> | null {
  let soonest: DeadlineSub<N> | undefined;
  for (const deadline of list) {
    if (soonest === undefined || deadline.atMs < soonest.atMs) {
      soonest = deadline;
    }
  }
  if (soonest === undefined) return null;
  return {
    ms: Math.max(0, soonest.atMs - nowMs),
    msg: deadlineExceeded(soonest.id, soonest.atMs, soonest.name),
  };
}

// ===========================================================================
// The concept — ONE export (ADR 0047). Verbs are its members; its types ride
// on it as a type-only namespace (R3, R4).
// ===========================================================================

/**
 * Absolute wall-clock deadlines as plain data and one `deadline` Sub. `sub(id,
 * atMs)` builds one deadline, a machine lists them in `subs(select)`, and the
 * runner (`subscribe`, or `subscribeWith(armTimer)` for a host whose timer is
 * not `setTimeout`) arms each for its remaining time and dispatches
 * `exceeded(id, atMs)` when it passes. `nextTimer(list, nowMs)` hands the
 * soonest of a list to the engine's built-in `timer` Sub instead.
 *
 * @example
 * ```ts
 * import { deadline } from "@demlik/tea/resilience";
 *
 * // In a machine: arm whatever deadlines the State lists.
 * //   subs: [deadline.subs((s: State) => s.due.map((d) => deadline.sub(d.id, d.atMs)))],
 * // Where it runs: run(machine, { subscribe: { deadline: deadline.subscribe } })
 * const reminder = deadline.sub("reminder", Date.now() + 900_000);
 * ```
 */
export const deadline = {
  /** The Msg a deadline dispatches when its `atMs` passes. */
  exceeded: deadlineExceeded,
  /** The tag of that Msg: `deadline_exceeded`, or `<name>_deadline` for a named deadline. */
  msgType: deadlineMsgType,
  /** Build one deadline: a stable `id` and the absolute `atMs` it fires at. */
  sub: deadlineSub,
  /** The `subs` entry of a machine: arms whatever deadlines `select` lists at a State. */
  subs: deadlinesSub,
  /** The `deadline` runner on `setTimeout`. */
  subscribe: subscribeDeadline,
  /** The `deadline` runner on a host-plugged timer (a Durable Object alarm, a fake timer). */
  subscribeWith,
  /** The soonest of a list as the `timer` Sub's deps, counted down from `nowMs`; `null` when the list is empty. */
  nextTimer,
  /** The `setTimeout`-backed timer `subscribe` is built on. */
  armTimer: setTimeoutArmTimer,
};

/** The types of a deadline. A type-only namespace: no value lives here (ADR 0047, R3 and R4). */
export declare namespace deadline {
  /**
   * Overall deadline knob — a budget of IN-PROCESS time per in-flight call.
   *
   * The budget is charged in elapsed time this process actually observed, not by
   * a position on the host's wall clock. Time in which no process exists — a DO
   * eviction, a crash between attempts, a redeploy — is NOT charged: `resume`
   * re-anchors every live call's charging clock, so downtime lands outside every
   * segment. A timeout therefore means "the tool took too long", never "the host
   * was away too long" (#144).
   */
  interface Config {
    /** Budget of in-process time from the moment a call starts, in ms. */
    readonly ms: number;
  }

  /**
   * Additive options the `deadlineSub` factory folds onto the Sub literal. This
   * is the extension seam (invariant 5 — composition by reduction): future fields
   * — `repeatMs` for a re-arming deadline, `jitterMs` for spread, etc. — land HERE
   * as optional members, and every existing call site keeps compiling because the
   * factory's third parameter is optional and the fields are `readonly` optionals
   * on `Sub`. Callers are insulated from the concrete `Sub` shape:
   * they ask for what they need by name, never positionally, so a shape extension
   * never rewrites the ~13 `deadlineSub(id, atMs)` call sites.
   *
   * The first field to land here is {@link Opts.name} — the knob name the
   * dispatched Msg tag is derived from — and it landed exactly that way: one
   * optional member, zero rewritten call sites.
   */
  type Opts<N extends string | undefined = undefined> = {
    /**
     * The knob this deadline belongs to. Present → the dispatched Msg's tag is
     * `` `${name}_deadline` ``; absent → the tag stays the bare
     * `"deadline_exceeded"` every machine wired before this field is already
     * handling. `N` is the name as a TYPE as well as a value, so a consumer's
     * cell key and the Msg type are derived from one place and cannot drift.
     *
     * Name a deadline when a machine arms more than one family of them. The Sub
     * *id* was already scoped (`` `${name}:deadline:${key}` ``); this scopes the
     * Msg the Sub dispatches, which is what a reducer cell keys off.
     */
    readonly name?: N;
  };

  /**
   * One deadline, as a battery lists it. `atMs` is the absolute target — epoch
   * milliseconds (the `Date.now()` / `Date.parse(...)` scale), NOT a relative
   * delay. `id` names the deadline inside its list: it rides on the dispatched
   * Msg so a reducer can tell WHICH deadline fired, and a registry-backed timer
   * (a DO alarm slot) keys its entry on it.
   *
   * It is plain data — it becomes part of the `deadline` Sub's `deps`, which the
   * engine hashes — and is not itself a running Sub.
   */
  type Sub<N extends string | undefined = undefined> = {
    readonly id: SubId;
    readonly _tag: "deadline";
    readonly atMs: number;
  } & Opts<N>;

  /**
   * The running `"deadline"` Sub: its `deps` is the non-empty list of deadlines
   * to arm. Name it in `types.sub` for a machine that arms deadlines.
   */
  type Subs<N extends string | undefined = undefined> = EngineSub<
    "deadline",
    readonly Sub<N>[]
  >;

  /**
   * The Msg the deadline dispatches when the wall clock crosses `atMs`. Exported
   * as a tagged shape so consumers can union it into their machine's Msg type and
   * handle it in a reducer cell. `id` lets a reducer disambiguate WHICH deadline
   * fired when a machine arms several at once; `atMs` echoes the target the timer
   * was scheduled against (useful for assertions / observability).
   *
   * Snake-shaped `"deadline_exceeded"` matches the tagged-Msg style this module's
   * orchestrator requested; the actor-in-name PascalCase convention
   * (`TimerFiredDeadline`) is the consumer's to apply at their own boundary if
   * they prefer — `deadlineExceeded(...)` only fixes the wire shape, not the
   * consumer's local dialect.
   */
  type Exceeded<N extends string | undefined = undefined> = {
    readonly _tag: MsgType<N>;
    readonly id: string;
    readonly atMs: number;
  };

  /**
   * The dispatched Msg's tag, derived from the deadline's optional name. A named
   * deadline speaks `` `${N}_deadline` ``; an unnamed one speaks the bare
   * `"deadline_exceeded"` literal, which is what `DeadlineExceeded` with no type
   * argument still means — so every machine wired before the name existed keeps
   * the exact type it had.
   */
  type MsgType<N extends string | undefined> = N extends string
    ? `${N}_deadline`
    : "deadline_exceeded";

  /**
   * The host-plugged timer backing. Given the deadline's stable `id`, its
   * absolute `atMs`, and the Msg to fire, arm the platform-appropriate timer
   * (DO alarm registry, `setTimeout`, fake timer) and return a cleanup that
   * cancels the pending fire.
   *
   * `id` is the deadline's own id — a registry-backed host (the DO alarm slot)
   * keys its entry on `id` so the cleanup deletes the EXACT entry it armed. A
   * `setTimeout`-backed host ignores `id` (the closure holds the handle).
   *
   * The host computes the gap itself: `atMs - Date.now()` is the REMAINING time.
   * On a host that just rehydrated after hibernation that gap is the shrunken
   * remainder — the deadline is NOT reset to its full length. That recomputation
   * is the reason `atMs` rides on the Sub as an absolute instant rather than a
   * delay: the anchor is what every backing agrees on.
   */
  type ArmTimer<M> = (
    id: SubId,
    atMs: number,
    msg: M,
    dispatch: (msg: M) => void,
  ) => () => void;

  /**
   * The plain-data error a deadline-failed call settles with. A `{_tag, ...}`
   * sentinel — NEVER a `new Error(...)` — so the slice stays JSON-serializable
   * (Error objects round-trip to `{}` and carry a stack trace, both of which break
   * the slice's durability invariant). `id` / `atMs` echo the timer that fired so
   * a consumer can attribute the failure to its deadline.
   */
  type ExceededError = {
    readonly _tag: "deadline_exceeded";
    readonly id: string;
    readonly atMs: number;
  };
}

/** Internal short names of the `deadline` types, for the compositions behind it. Not public. */
export type DeadlineConfig = deadline.Config;
export type DeadlineOpts<N extends string | undefined = undefined> =
  deadline.Opts<N>;
export type DeadlineSub<N extends string | undefined = undefined> =
  deadline.Sub<N>;
export type DeadlinesSub<N extends string | undefined = undefined> =
  deadline.Subs<N>;
export type DeadlineExceeded<N extends string | undefined = undefined> =
  deadline.Exceeded<N>;
export type DeadlineMsgType<N extends string | undefined> = deadline.MsgType<N>;
export type ArmTimer<M> = deadline.ArmTimer<M>;
export type DeadlineExceededError = deadline.ExceededError;
