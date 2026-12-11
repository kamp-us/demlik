# @demlik/tea/resilience

> `deadline`: absolute wall-clock deadlines kept in State, and `nextTimer`, which arms the soonest of a list through the engine's built-in `timer` Sub. A host that ends its call reads the same deadlines to set its platform alarm.

Tier: `battery`

```ts
import { … } from "@demlik/tea/resilience";
```

## Exports (1)

| Symbol | Kind | Tier | Summary |
| --- | --- | --- | --- |
| [`deadline`](#deadline) | Variable and namespace | battery | Absolute wall-clock deadlines as plain data and one `deadline` Sub. |

## Declarations

<a id="deadline"></a>

### `deadline`

```ts
const deadline: {
  /** The `setTimeout`-backed timer `subscribe` is built on. */
  armTimer: <N extends string | undefined = undefined>() => deadline.ArmTimer<deadline.Exceeded<N>>;
  /** The Msg a deadline dispatches when its `atMs` passes. */
  exceeded: <N extends string | undefined = undefined>(
    id: string,
    atMs: number,
    name?: N,
  ) => deadline.Exceeded<N>;
  /** The tag of that Msg: `deadline_exceeded`, or `<name>_deadline` for a named deadline. */
  msgType: <N extends string | undefined>(name?: N) => deadline.MsgType<N>;
  /** The soonest of a list as the `timer` Sub's deps, counted down from `nowMs`; `null` when the list is empty. */
  nextTimer: <N extends string | undefined = undefined>(
    list: readonly deadline.Sub<N>[],
    nowMs: number,
  ) => TimerDeps<deadline.Exceeded<N>> | null;
  /** Build one deadline: a stable `id` and the absolute `atMs` it fires at. */
  sub: <N extends string | undefined = undefined>(
    id: string,
    atMs: number,
    opts?: deadline.Opts<N>,
  ) => deadline.Sub<N>;
  /** The `subs` entry of a machine: arms whatever deadlines `select` lists at a State. */
  subs: <S, N extends string | undefined = undefined>(
    select: (state: S) => readonly deadline.Sub<N>[],
  ) => {
    readonly _tag: "deadline";
    /**
     * The slice of state this Sub depends on. `null` or `undefined` ⇒ off in
     * this state (see `depsInactive`), so `(s) => s.optionalRunId` gates
     * correctly. Pure (invariant 2). Plain JSON-compatible data only
     * (invariant 1): the structural hash THROWS on a `Date`, `Map`, `Set`,
     * `Error` or class instance rather than collapsing them onto one id.
     */
    readonly deps: (state: S) => readonly Sub<N>[] | null | undefined;
  };
  /** The `deadline` runner on `setTimeout`. */
  subscribe: <N extends string | undefined = undefined>(
    sub: deadline.Subs<N>,
    ctx: unknown,
    dispatch: (msg: deadline.Exceeded<N>) => void,
  ) => Dispose;
  /** The `deadline` runner on a host-plugged timer (a Durable Object alarm, a fake timer). */
  subscribeWith: <N extends string | undefined = undefined>(
    armTimer: deadline.ArmTimer<deadline.Exceeded<N>>,
  ) => (
    sub: deadline.Subs<N>,
    ctx: unknown,
    dispatch: (msg: deadline.Exceeded<N>) => void,
  ) => Dispose;
}

namespace deadline {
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
   * Additive options the `deadline.sub` factory folds onto the Sub literal. This
   * is the extension seam (invariant 5 — composition by reduction): future fields
   * — `repeatMs` for a re-arming deadline, `jitterMs` for spread, etc. — land HERE
   * as optional members, and every existing call site keeps compiling because the
   * factory's third parameter is optional and the fields are `readonly` optionals
   * on `Sub`. Callers are insulated from the concrete `Sub` shape:
   * they ask for what they need by name, never positionally, so a shape extension
   * never rewrites the ~13 `deadline.sub(id, atMs)` call sites.
   *
   * The first field to land here is Opts.name — the knob name the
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
  }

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
    readonly _tag: "deadline";
    readonly atMs: number;
    readonly id: SubId;
  } & deadline.Opts<N>

  /**
   * The running `"deadline"` Sub: its `deps` is the non-empty list of deadlines
   * to arm. Name it in `types.sub` for a machine that arms deadlines.
   */
  type Subs<N extends string | undefined = undefined> = EngineSub<"deadline", readonly deadline.Sub<N>[]>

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
   * they prefer — `deadline.exceeded(...)` only fixes the wire shape, not the
   * consumer's local dialect.
   */
  type Exceeded<N extends string | undefined = undefined> = {
    readonly _tag: deadline.MsgType<N>;
    readonly atMs: number;
    readonly id: string;
  }

  /**
   * The dispatched Msg's tag, derived from the deadline's optional name. A named
   * deadline speaks `` `${N}_deadline` ``; an unnamed one speaks the bare
   * `"deadline_exceeded"` literal, which is what `Exceeded` with no type
   * argument still means — so every machine wired before the name existed keeps
   * the exact type it had.
   */
  type MsgType<N extends string | undefined> = N extends string ? `${N}_deadline` : "deadline_exceeded"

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
  type ArmTimer<M> = (id: SubId, atMs: number, msg: M, dispatch: (msg: M) => void) => () => void

  /**
   * The plain-data error a deadline-failed call settles with. A `{_tag, ...}`
   * sentinel — NEVER a `new Error(...)` — so the slice stays JSON-serializable
   * (Error objects round-trip to `{}` and carry a stack trace, both of which break
   * the slice's durability invariant). `id` / `atMs` echo the timer that fired so
   * a consumer can attribute the failure to its deadline.
   */
  type ExceededError = {
    readonly _tag: "deadline_exceeded";
    readonly atMs: number;
    readonly id: string;
  }
}
```
