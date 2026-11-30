# @demlik/tea/resilience

> the call-hardening batteries: deadlines, retries, circuit breakers, rate limits, TTL caches and credential refresh, as plain functions and `Cmd.define`d Cmds you call from your own `update` (ADR 0022).

Tier: `battery`

```ts
import { … } from "@demlik/tea/resilience";
```

## Exports (25)

| Symbol | Kind | Tier | Summary |
| --- | --- | --- | --- |
| [`AuthedCall`](#AuthedCall) | Type | battery | The shape `createAuthedCall` returns — useful for typing a held knob. |
| [`AuthedCmd`](#AuthedCmd) | Type | battery | The two effects this knob emits: resilient-call's run, token-refresh's mint. |
| [`AuthedConfig`](#AuthedConfig) | Type | battery | The authed-call knob. |
| [`AuthedState`](#AuthedState) | Interface | battery | The composed slice. |
| [`circuitBreaker`](#circuitBreaker) | Variable and namespace | battery | The circuit breaker as one name: `@demlik/tea/resilience` exports this object and nothing else for the concept (ADR 0047), so one import carries the whole brick. |
| [`createAuthedCall`](#createAuthedCall) | Function | battery | Build an authed-call knob from `config`. |
| [`deadline`](#deadline) | Variable and namespace | battery | Absolute wall-clock deadlines as plain data and one `deadline` Sub. |
| [`FailMsg`](#FailMsg) | Type | battery | Re-export the types a consumer wires into their reducer, so the whole composition imports from one subpath. |
| [`liftAuthed`](#liftAuthed) | Function | battery | Lift a knob result `[slice, cmds]` into a host `[State, cmds]` where the slice lives at `state.authed`. |
| [`rateLimit`](#rateLimit) | Variable and namespace | battery | The rate-limit battery: a token bucket that smooths bursts and a sliding window that is exact at the edge, both as pure state plus ops over a clock the caller injects. |
| [`resilientCall`](#resilientCall) | Variable and namespace | battery | The resilient-call concept: `resilientCall(config)` builds the knob — plain functions you call from your own `update` (ADR 0022), not a machine you mount. |
| [`ResilientState`](#ResilientState) | Type | battery | The slice a resilient call owns: a flat record of its bricks' states and its calls, plain data you keep in your Model. |
| [`ResilientTimerMsg`](#ResilientTimerMsg) | Type | battery | Re-export the types a consumer wires into their reducer, so the whole composition imports from one subpath. |
| [`RetryExhaustedError`](#RetryExhaustedError) | Class | battery | Raised when `retryToSuccess` exhausts the retry bound without a success — the `maxAttempts`-th recorded failure refuses another attempt. |
| [`retryToSuccess`](#retryToSuccess) | Function | battery | Fire-and-await bounded retry: invoke the fallible `port`, and on each failure (a throw, or a value `accept` refuses) fold it through `./retry-backoff` — record it, and if the policy still permits an attempt, back off `nextDelayMs` and retry; otherwise REJECT with RetryExhaustedError. |
| [`RetryToSuccessOptions`](#RetryToSuccessOptions) | Interface | battery | Options for retryToSuccess. |
| [`RunCmd`](#RunCmd) | Type | battery | Re-export the types a consumer wires into their reducer, so the whole composition imports from one subpath. |
| [`SucceedMsg`](#SucceedMsg) | Type | battery | Re-export the types a consumer wires into their reducer, so the whole composition imports from one subpath. |
| [`Token`](#Token) | Type | battery | Internal short name of `tokenRefresh.Token`. |
| [`tokenRefresh`](#tokenRefresh) | Variable and namespace | battery | A credential's lifecycle as plain data and pure verbs. |
| [`TokenRefreshMsg`](#TokenRefreshMsg) | Type | battery | Internal short name of `tokenRefresh.Msg`. |
| [`TokenState`](#TokenState) | Type | battery | Internal short name of `tokenRefresh.State`. |
| [`ttlCache`](#ttlCache) | Variable and namespace | battery | The TTL cache as one name: `@demlik/tea/resilience` exports this object and nothing else for the concept (ADR 0047), so one import carries the whole brick. |
| [`Unauthorized`](#Unauthorized) | Type | battery | Every Msg the knob's verbs fold. |
| [`UnauthorizedError`](#UnauthorizedError) | Type | battery | The plain-data error a 401 we cannot fix settles with. |

## Declarations

<a id="AuthedCall"></a>

### `AuthedCall`

```ts
type AuthedCall<I, R> = ReturnType<typeof createAuthedCall>
```

<a id="AuthedCmd"></a>

### `AuthedCmd`

```ts
type AuthedCmd<I> = RunCmd<I> | RefreshTokenCmd
```

<a id="AuthedConfig"></a>

### `AuthedConfig`

```ts
type AuthedConfig = ResilientConfig & TokenRefreshConfig
```

<a id="AuthedState"></a>

### `AuthedState`

```ts
interface AuthedState<I, R> {
  readonly auth: tokenRefresh.State;
  readonly authRetry: Readonly<Record<string, number>>;
  readonly pendingAuthRetry: Readonly<Record<string, I>>;
  readonly resilience: ResilientState<I, R>;
}
```

<a id="circuitBreaker"></a>

### `circuitBreaker`

```ts
const circuitBreaker: {
  /** Decide whether a call may pass, returning `[next, allowed]`. */
  canPass: (
    state: circuitBreaker.State,
    policy: circuitBreaker.Policy,
    nowMs: number,
  ) => readonly [circuitBreaker.State, boolean];
  /** Trip after 5 failures, cool down for 30s, admit one probe. */
  defaultPolicy: circuitBreaker.Policy;
  /** The starting state: closed with zero recorded failures. */
  init: () => circuitBreaker.State;
  /** Record a failed guarded call; may trip the breaker open. */
  onFailure: (
    state: circuitBreaker.State,
    policy: circuitBreaker.Policy,
    nowMs: number,
  ) => circuitBreaker.State;
  /** Record a successful guarded call; may close the breaker. */
  onSuccess: (
    state: circuitBreaker.State,
    _policy: circuitBreaker.Policy,
  ) => circuitBreaker.State;
}

namespace circuitBreaker {
  /** Circuit-breaker knob — only the two numbers a consumer ever tunes. */
  interface Config {
    /** How long the breaker stays open before admitting a probe, in ms. */
    readonly cooldownMs: number;
    /**
     * Probes admitted in `half_open` before fast-failing the rest of the round.
     * Defaults to 1 (a single probe decides recovery) — matches the circuit-
     * breaker module's `defaultCircuitPolicy`.
     */
    readonly halfOpenMaxProbes?: number;
    /** Consecutive failures that trip the breaker open. */
    readonly threshold: number;
  }

  /**
   * Circuit-breaker policy — pure configuration, no mutable state. One policy is
   * shared across all the calls guarded by one logical breaker (often a
   * module-scope const). `State` carries the mutable counts; this carries the
   * thresholds those counts are compared against.
   */
  interface Policy {
    /**
     * How long the breaker stays `open` before `canPass` starts admitting
     * probes, in milliseconds. Measured from `openedAtMs`; the cutoff is
     * half-open (`elapsed >= cooldownMs` admits), matching `rate-limit` /
     * `idempotency` window edges — a breaker opened at `t` first probes at
     * `t + cooldownMs`.
     */
    readonly cooldownMs: number;
    /**
     * Consecutive failures in `closed` that trip the breaker `open`. The
     * `failureThreshold`-th failure is the one that trips — with a threshold of
     * 5, the breaker survives 4 failures and opens on the 5th.
     */
    readonly failureThreshold: number;
    /**
     * How many probe calls `half_open` admits before fast-failing the rest of
     * the round. Caps the load on a recovering target — a single slow probe
     * can't be joined by every queued caller. The round ends when a probe
     * resolves: success closes the breaker, failure re-opens it.
     */
    readonly halfOpenMaxProbes: number;
  }

  /**
   * The breaker's phase. A discriminated union on `phase` so each phase carries
   * ONLY its own data and impossible combinations are unrepresentable (pattern
   * 11): there is no state with both a failure count AND an open timestamp,
   * because such a state is meaningless. `phase` is the discriminant; every field
   * is `readonly` so the whole value is trivially JSON-serializable into a
   * consumer's `Store<S>` and safe to thread through a pure reducer.
   *
   *   - `closed`    carries `failures`   — consecutive failures since last success.
   *   - `open`      carries `openedAtMs` — clock reading when it tripped.
   *   - `half_open` carries `probes`     — probes admitted this round.
   */
  type State =
    | {
      readonly failures: number;
      readonly phase: "closed";
    }
    | {
      readonly openedAtMs: number;
      readonly phase: "open";
    }
    | {
      readonly phase: "half_open";
      readonly probes: number;
    }
}
```

<a id="createAuthedCall"></a>

### `createAuthedCall`

```ts
function createAuthedCall<I, R>(
  config?: AuthedConfig,
  rng?: () => number,
): {
  /**
   * Start (or restart) the call for `key`. Delegates the gate entirely to
   * resilient-call. A fresh attempt resets this key's auth-retry budget (a new
   * logical call gets its own single 401 retry) and drops any stale parked
   * input. PURE — `at` is the only clock.
   *
   * Note this knob does NOT proactively refresh on expiry inside `attempt`: the
   * expiry-driven refresh is the consumer's call-boundary concern (token-refresh
   * exposes `ensureFresh` for exactly that, re-exported below). `attempt` owns
   * the *reactive* path — it issues the call, and a 401 coming back triggers the
   * refresh. Keeping the two seams separate means a consumer who wants only
   * reactive auth (no proactive refresh) wires nothing extra.
   */
  attempt: (
    s: AuthedState<I, R>,
    key: string,
    input: I,
    at: number,
  ) => readonly [AuthedState<I, R>, readonly AuthedCmd<I>[]];
  /**
   * The deadlines this slice waits on — exactly resilient-call's (retry +
   * deadline timers keyed per call). The auth dimension arms NO timers: a
   * refresh is a one-shot Cmd, and the parked-call re-issue is driven by the
   * `refresh_token_ok` Msg, not a timer.
   */
  deadlines: (s: AuthedState<I, R>) => readonly DeadlineSub[];
  /**
   * Record a NON-auth failure for `key` (a 5xx, a network drop — anything that
   * is not a 401). Delegate to resilient-call's `settle`, which trips the breaker
   * and backs off / settles per the retry policy. The auth dimension is
   * untouched: a generic failure says nothing about the credential. PURE.
   *
   * A 401 is NOT routed here — the consumer dispatches `unauthorized` and the
   * machine calls `on401` instead. Routing a 401 through `fail` would burn the
   * resilient retry budget on a credential that a plain re-issue cannot fix.
   */
  fail: (
    s: AuthedState<I, R>,
    msg: FailMsg,
  ) => readonly [AuthedState<I, R>, readonly AuthedCmd<I>[]];
  /** The starting slice — both bricks' inits plus empty auth-retry bookkeeping. */
  init: () => AuthedState<I, R>;
  /**
   * Fold a freshly minted `token` into the auth slice (delegates to token-
   * refresh's `refreshed`: installs the token, clears `stale`). PURE. Call this
   * from the `refresh_token_ok` reducer cell, then chain `onRefreshed` to re-fire
   * the parked calls. Split from `onRefreshed` so a consumer can install a token
   * without auto-retrying (e.g. a proactive expiry refresh with nothing parked).
   */
  installToken: (s: AuthedState<I, R>, token: tokenRefresh.Token) => AuthedState<I, R>;
  /** token-refresh's call-boundary verb, re-exposed for proactive expiry refresh. */
  needsRefresh: (s: AuthedState<I, R>, at: number) => boolean;
  /**
   * The auth dimension's one verb: the server rejected `key`'s call as
   * unauthorized. "Refresh → retry once":
   *
   *   - First 401 on this call → mark the token stale, emit a `refresh_token`
   *     Cmd, and PARK the call's input so the refresh landing re-issues it. The
   *     resilient call phase is left as-is (still `running`, or `waiting_retry`
   *     if a transient failure had already backed it off); the in-flight
   *     resilient effect is abandoned in favour of the post-refresh re-issue.
   *   - Second 401 (the budget is already spent) → settle the call `failed`
   *     with the unauthorized error. No second refresh, no loop. Errors are
   *     data: the failure is recorded on the resilient slice, visible to the
   *     consumer.
   *
   * A 401 is NOT a downstream-health signal — a credential the server rejected
   * says nothing about the backend's health. So the terminal path routes through
   * resilient-call's `settleFailed` (which settles `failed` WITHOUT tripping the
   * shared breaker or advancing this key's retry counter), never `fail` (which
   * would punish a healthy target and burn the retry budget on a request that a
   * plain re-issue cannot fix).
   *
   * PURE — `at` is the instant a terminal 401 settles the call at.
   */
  on401: (
    s: AuthedState<I, R>,
    key: string,
    at: number,
  ) => readonly [AuthedState<I, R>, readonly AuthedCmd<I>[]];
  /**
   * Re-issue every call parked by a 401 now that a fresh token has landed. Runs
   * each parked input back through resilient-call's `attempt` gate (so the
   * circuit / rate-limit / cache are all re-checked against the new `at`),
   * clears the parked set, and accumulates the run Cmds. The auth-retry COUNT is
   * preserved (each re-issued call has already spent one auth-retry, so a second
   * 401 on it settles failed). PURE — `at` is the gate's clock.
   *
   * No parked calls → a no-op that returns the slice unchanged by reference, so
   * a proactive (expiry) refresh with nothing in flight costs nothing.
   */
  onRefreshed: (
    s: AuthedState<I, R>,
    at: number,
  ) => readonly [AuthedState<I, R>, readonly AuthedCmd<I>[]];
  /**
   * A retry / deadline timer fired — delegate straight to resilient-call. If the
   * delegated verb settled the call, forget its auth bookkeeping. PURE.
   */
  onTimer: (
    s: AuthedState<I, R>,
    msg: ResilientTimerMsg | { readonly atMs: number; readonly id: string },
  ) => readonly [AuthedState<I, R>, readonly AuthedCmd<I>[]];
  /** token-refresh's `refresh_token` Cmd def — list it in `cmds`. */
  refresh: CmdDef<"refresh_token", Record<string, never>, tokenRefresh.Token, {
    readonly [detail: string]: unknown;
    readonly _tag: "token_refresh_failed";
  }>;
  /** The call's `Cmd.define`d run Cmd — list it in `cmds`. */
  run: CmdDef<"resilient_run", { readonly input: I; readonly key: string }, R, {
    readonly [detail: string]: unknown;
    readonly _tag: "deadline_exceeded";
  } | {
    readonly [detail: string]: unknown;
    readonly _tag: "port_rejected";
  }>;
  /**
   * Record a success for `msg.cmd.key`: delegate to resilient-call (closes the
   * breaker, fills the cache, resets retry) and clear this key's auth-retry
   * bookkeeping — the call settled, so its 401 budget and any parked input are
   * forgotten. PURE.
   */
  succeed: (
    s: AuthedState<I, R>,
    msg: SucceedMsg<R>,
  ) => readonly [AuthedState<I, R>, readonly AuthedCmd<I>[]];
  /**
   * The built-in `timer` Sub's deps: resilient-call's `timer` over the
   * `resilience` field. Declare `{ _tag: "timer", deps: (s) => ac.timer(s) }`.
   */
  timer: (s: AuthedState<I, R>) => TimerDeps<ResilientTimerMsg<"resilient">> | null;
}
```

<a id="deadline"></a>

### `deadline`

```ts
const deadline: {
  /** The `setTimeout`-backed timer `subscribe` is built on. */
  armTimer: <N extends string | undefined = undefined>() => ArmTimer<DeadlineExceeded<N>>;
  /** The Msg a deadline dispatches when its `atMs` passes. */
  exceeded: <N extends string | undefined = undefined>(
    id: string,
    atMs: number,
    name?: N,
  ) => DeadlineExceeded<N>;
  /** The tag of that Msg: `deadline_exceeded`, or `<name>_deadline` for a named deadline. */
  msgType: <N extends string | undefined>(name?: N) => deadline.MsgType<N>;
  /** The soonest of a list as the `timer` Sub's deps, counted down from `nowMs`; `null` when the list is empty. */
  nextTimer: <N extends string | undefined = undefined>(
    list: readonly DeadlineSub<N>[],
    nowMs: number,
  ) => TimerDeps<DeadlineExceeded<N>> | null;
  /** Build one deadline: a stable `id` and the absolute `atMs` it fires at. */
  sub: <N extends string | undefined = undefined>(
    id: string,
    atMs: number,
    opts?: DeadlineOpts<N>,
  ) => DeadlineSub<N>;
  /** The `subs` entry of a machine: arms whatever deadlines `select` lists at a State. */
  subs: <S, N extends string | undefined = undefined>(
    select: (state: S) => readonly DeadlineSub<N>[],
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
    sub: DeadlinesSub<N>,
    ctx: unknown,
    dispatch: (msg: DeadlineExceeded<N>) => void,
  ) => Dispose;
  /** The `deadline` runner on a host-plugged timer (a Durable Object alarm, a fake timer). */
  subscribeWith: <N extends string | undefined = undefined>(
    armTimer: ArmTimer<DeadlineExceeded<N>>,
  ) => (
    sub: DeadlinesSub<N>,
    ctx: unknown,
    dispatch: (msg: DeadlineExceeded<N>) => void,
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
   * Additive options the `deadlineSub` factory folds onto the Sub literal. This
   * is the extension seam (invariant 5 — composition by reduction): future fields
   * — `repeatMs` for a re-arming deadline, `jitterMs` for spread, etc. — land HERE
   * as optional members, and every existing call site keeps compiling because the
   * factory's third parameter is optional and the fields are `readonly` optionals
   * on `Sub`. Callers are insulated from the concrete `Sub` shape:
   * they ask for what they need by name, never positionally, so a shape extension
   * never rewrites the ~13 `deadlineSub(id, atMs)` call sites.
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
   * they prefer — `deadlineExceeded(...)` only fixes the wire shape, not the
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
   * `"deadline_exceeded"` literal, which is what `DeadlineExceeded` with no type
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

<a id="FailMsg"></a>

### `FailMsg`

```ts
type FailMsg<
  N extends string = DefaultResilientName,
  I = unknown,
  E = RunErr | MalformedResult,
> = resilientCall.FailMsg<N, I, E>
```

<a id="liftAuthed"></a>

### `liftAuthed`

```ts
function liftAuthed<
  S extends { authed: AuthedState<I, R> },
  I,
  R,
  C extends Cmd,
>(
  state: S,
  __namedParameters: readonly [AuthedState<I, R>, readonly C[]],
): readonly [S, readonly C[]]
```

<a id="rateLimit"></a>

### `rateLimit`

```ts
const rateLimit: {
  /** Create a full token bucket of `capacity`, refilled at `refillPerSec`. */
  initBucket: (capacity: number, refillPerSec: number, nowMs: number) => rateLimit.TokenBucket;
  /** Create an empty sliding window of `limit` hits per `windowMs`. */
  initWindow: (windowMs: number, limit: number) => rateLimit.SlidingWindow;
  /** Prune the window, then record a hit at `nowMs` if there is room. */
  record: (
    window: rateLimit.SlidingWindow,
    nowMs: number,
  ) => readonly [rateLimit.SlidingWindow, boolean];
  /** Add the tokens accrued since the bucket's last refill reading. */
  refill: (bucket: rateLimit.TokenBucket, nowMs: number) => rateLimit.TokenBucket;
  /** How many more hits the window would accept at `nowMs`. */
  remaining: (window: rateLimit.SlidingWindow, nowMs: number) => number;
  /** Refill, then take `n` tokens if the bucket holds them. */
  tryConsume: (
    bucket: rateLimit.TokenBucket,
    nowMs: number,
    n?: number,
  ) => readonly [rateLimit.TokenBucket, boolean];
}

namespace rateLimit {
  /** Token-bucket rate-limit knob. */
  interface Config {
    /** Burst size — the bucket starts full at `capacity`. */
    readonly capacity: number;
    /** Steady-state refill rate, tokens per second. */
    readonly refillPerSec: number;
  }

  /**
   * A token bucket: `tokens` of `capacity` available now, replenished at
   * `refillPerSec` tokens per second. `lastRefillMs` is the clock reading at
   * which `tokens` was last computed — `refill` advances it. All four fields are
   * plain numbers so the whole bucket is trivially JSON-serializable into a
   * consumer's `Store<S>`.
   */
  interface TokenBucket {
    readonly capacity: number;
    readonly lastRefillMs: number;
    readonly refillPerSec: number;
    readonly tokens: number;
  }

  /**
   * A sliding-window log: the timestamps of every hit still inside the trailing
   * `windowMs`, capped at `limit` events per window. `hits` is `readonly` and
   * kept oldest-first (pruning slices the stale prefix off the front, recording
   * appends to the back), so the array is its own sorted index. Exact at the
   * window edge — unlike a token bucket's continuous refill, a hit leaves the
   * count the instant it ages past `windowMs`.
   */
  interface SlidingWindow {
    readonly hits: readonly number[];
    readonly limit: number;
    readonly windowMs: number;
  }
}
```

<a id="resilientCall"></a>

### `resilientCall`

```ts
const resilientCall: (<I, R, N extends string = "resilient">(
  config: ResilientConfig<N> & {
    readonly settledCmd?: (
      cmd: CmdValue<`${N}_run`, { readonly input: I; readonly key: string }, R, resilientCall.RunErr>,
    ) => CmdValue<`${N}_run`, { readonly input: I; readonly key: string }, R, resilientCall.RunErr>;
  },
  rng?: () => number,
) => {
  /**
   * Start (or restart) the call for `key` with `input` at time `at`. Runs the
   * cache → circuit → rate-limit gate and either emits the `resilient_run`
   * effect, schedules a retry, fast-fails (circuit open), or serves the cache.
   * PURE.
   *
   * A key already live keeps the budget it is under (charged up to `at`) rather
   * than being handed a fresh one, so re-issuing an in-flight call — the boot
   * path's move — cannot silently extend its deadline. Only a key with no live
   * call starts a full budget.
   */
  attempt: (
    s: ResilientState<I, R>,
    key: string,
    input: I,
    at: number,
  ) => readonly [ResilientState<I, R>, readonly RunCmd<I, N, R>[]];
  /**
   * The deadlines this slice is waiting on: a retry timer for every
   * `waiting_retry` call, and (when the `deadline` brick is configured) an
   * overall deadline timer for every still-active call. Each is an absolute
   * instant; `timer` arms the soonest. PURE.
   */
  deadlines: (
    s: ResilientState<I, R>,
  ) => readonly DeadlineSub<resilientCall.DeadlineNameOf<N>>[];
  /** The starting slice. Bricks not in `config` still get a default value. */
  init: () => ResilientState<I, R>;
  name: N;
  /**
   * A timer fired for some key. Two kinds, disambiguated by the Sub id:
   *
   *   - retry timer    → re-run the gate for that key's remembered input,
   *                      re-checking the circuit + bucket at THIS time.
   *   - deadline timer → the overall budget elapsed → settle `failed` with a
   *                      deadline error, no matter the current phase.
   *
   * A timer for a key no longer `waiting_retry` (retry) / no longer in flight
   * (deadline) leaves the calls alone — the reconcile pass races the result;
   * the verb must tolerate a stale fire. Every fire records `msg.atMs` as the
   * slice's clock, so `timer` re-arms from it. PURE.
   */
  onTimer: (
    slice: ResilientState<I, R>,
    msg: { readonly atMs: number; readonly id: string },
  ) => readonly [ResilientState<I, R>, readonly RunCmd<I, N, R>[]];
  /**
   * Re-anchor every live call's charging clock to `at`: the verb a host calls
   * once on the boot path, before any Sub is armed or any attempt re-issued.
   *
   * This is what keeps DOWNTIME out of the budget. `chargingSinceMs` is an
   * instant on the clock of the process that wrote it; after an eviction, a crash
   * or a redeploy, the gap between it and now is time in which no attempt ran and
   * no port was called, so charging it would time a call out on the host's
   * absence rather than on the tool's slowness. `remainingMs` — the durable half
   * of the budget — is left exactly as the last live transition set it. PURE.
   */
  resume: (s: ResilientState<I, R>, at: number) => ResilientState<I, R>;
  /** The `Cmd.define`d run Cmd; list it in the machine's `cmds`. */
  run: CmdDef<`${N}_run`, { readonly input: I; readonly key: string }, R, {
    readonly [detail: string]: unknown;
    readonly _tag: "deadline_exceeded";
  } | {
    readonly [detail: string]: unknown;
    readonly _tag: "port_rejected";
  }>;
  /**
   * Settle the call a `<name>_run_ok` / `<name>_run_err` Msg answers, keyed off
   * `msg.cmd.key`, and say how it ended. PURE.
   *
   * A success closes the breaker, fills the cache and ends the retry run; the
   * outcome is `done` with the handler's value. A failure trips the breaker and
   * backs off: `retrying` while the retry policy allows another attempt, and
   * `failed` with the error once it does not. A `retrying` call waits on the
   * retry timer `timer` arms; its fire re-issues the run Cmd through `onTimer`.
   *
   * The settled slice, its Cmds and the outcome come back together, and the
   * result value is reachable ONLY through `outcome`. So a hand-wired settle
   * cell cannot fold the answer into its Model before the slice has settled —
   * the order that used to leave a call stuck at `running` cannot be written.
   */
  settle: (s: ResilientState<I, R>, msg: SettleMsg<R, N>) => SettleResult<I, R, N>;
  /**
   * Settle `key` to terminal `failed` with `error` WITHOUT touching the circuit
   * breaker or this key's retry counter. PURE.
   *
   * This is the verb for a failure that is NOT a downstream-health signal: the
   * call must end now, but the breaker must not trip and the backoff run must
   * not advance. `settle` on an `_err` Msg is the opposite — it records the
   * failure against the breaker (it may open) and feeds the retry policy (it
   * may back off). Use
   * `settleFailed` when the *reason* the call cannot proceed has nothing to do
   * with downstream health:
   *
   *   - `authed-call` settles a 401 it cannot fix (e.g. the refresh budget is
   *     spent): a bad token is the caller's problem, not the backend's —
   *     tripping the breaker on it would punish a healthy target, and backing
   *     off would just retry a request that will 401 again.
   *   - `paginated-walk` settles a terminal walk error (e.g. a malformed page
   *     the consumer rejects) that should stop the walk without poisoning the
   *     shared breaker the next page fetch passes through.
   *
   * Because it leaves `circuit` and `retry[key]` untouched, the breaker keeps
   * its health view of the actual backend and a later `attempt` for this key
   * starts a fresh retry run. Both sibling knobs previously hand-rolled this by
   * splicing `calls` directly; this verb gives them one named, tested entry
   * point so the slice's settle invariants live in exactly one place.
   *
   * `at` is the instant the caller decided it — recorded as the slice's clock,
   * since ending a call can change which deadline `timer` counts down to.
   */
  settleFailed: (
    s: ResilientState<I, R>,
    key: string,
    error: unknown,
    at: number,
  ) => readonly [ResilientState<I, R>, readonly RunCmd<I, N, R>[]];
  /**
   * The built-in `timer` Sub's deps for this slice: the soonest of
   * deadlines, counted down from the slice's `clockMs`, or `null` when
   * nothing is waiting. Declare it in the machine and `run` needs no runner:
   *
   *   subs: [{ _tag: "timer", deps: (s) => rc.timer(s.call) }]
   *
   * Its fire is this knob's timer Msg (`deadline_exceeded`, or
   * `<name>_deadline` for a named knob); route it to `onTimer`. A phase change
   * drops the matching deadline, and the new deps restart the countdown — no
   * manual `clearTimeout`. PURE.
   */
  timer: (s: ResilientState<I, R>) => TimerDeps<ResilientTimerMsg<N>> | null;
}) & {
  /** The run Cmd's `Cmd.define` factory: `<name>_run` and its settle Msgs. */
  readonly cmd: <I, R, N extends string = "resilient">(
    name?: N,
    settledCmd?: (
      cmd: CmdValue<`${N}_run`, { readonly input: I; readonly key: string }, R, resilientCall.RunErr>,
    ) => CmdValue<`${N}_run`, { readonly input: I; readonly key: string }, R, resilientCall.RunErr>,
  ) => CmdDef<`${N}_run`, { readonly input: I; readonly key: string }, R, {
    readonly [detail: string]: unknown;
    readonly _tag: "deadline_exceeded";
  } | {
    readonly [detail: string]: unknown;
    readonly _tag: "port_rejected";
  }>;
  /** The Msg-name family an unnamed knob speaks — `resilient`, literally. */
  readonly DEFAULT_NAME: "resilient";
}

namespace resilientCall {
  /**
   * The resilience knob. EVERY field is optional: omit a brick and its gate is
   * skipped entirely (the slice still carries a default brick state so the shape
   * stays uniform across configs, but the gate is never consulted). An empty
   * config `{}` is a valid pass-through — a bare effect with no resilience at all.
   *
   * `N` is the knob's Msg-name family (see ResilientName); it is carried on
   * the config so the run Cmd and the two settle Msgs are named from ONE place.
   */
  interface Config<N extends string = resilientCall.DefaultName> {
    readonly cache?: ttlCache.Config;
    readonly circuit?: circuitBreaker.Config;
    readonly deadline?: deadline.Config;
    /**
     * What this knob's Cmd and settle Msgs are called: `<name>_run`, and the
     * `<name>_run_ok` / `<name>_run_err` the engine mints from the run handler's
     * outcome. Omit it and the family is `resilient` — `resilient_run` /
     * `resilient_run_ok` / `resilient_run_err`.
     *
     * Name a knob when a machine holds more than one of the resilient family.
     * Two unnamed knobs meet in ONE `resilient_run_ok` cell whose payload is the union
     * of both results, and the consumer discriminates by hand on `key` — which the
     * type checker cannot see. Under distinct names each knob settles into its own
     * cell, already narrowed to its own payload.
     *
     * The name is a value AND a type: the settle Msg types are generic in `N`, and
     * `N` is not inferable from `I` / `R`, so an opted-in knob spells all three
     * type arguments — `createResilientCall<In, Out, "jev">({ name: "jev", … })`.
     * The `name` field is typed at `N`, so the two cannot drift apart.
     */
    readonly name?: N;
    readonly rateLimit?: rateLimit.Config;
    /**
     * The backoff brick. Omit and a failure is terminal (no backoff, no timer).
     *
     * Any bound the `../retry-backoff` union admits: a count (`RetryPolicy`), a
     * wall-clock outage budget (`DurationRetryPolicy`), or explicit
     * `unbounded: true`. A duration bound needs no extra wiring: every path that
     * records a failure already holds the instant it was observed as DATA —
     * `settle`'s `msg.at` (stamped at the interpret boundary) and `gate`'s `at`
     * (the caller's `attempt` / the retry timer's `atMs`) — so the streak clock
     * is fed from a Msg, never from a `Date.now()` inside a verb (invariant 2).
     */
    readonly retry?: AnyRetryPolicy;
  }

  /**
   * The Msg-name family a resilient call uses when it is given no name:
   * `resilient`.
   */
  type DefaultName = typeof DEFAULT_RESILIENT_NAME

  /** The run Cmd's `_tag` for the `N` family. */
  type RunType<N extends string> = `${N}_run`

  /** The success settle Msg's `_tag` for the `N` family — minted by the engine. */
  type OkType<N extends string> = `${N}_run_ok`

  /** The failure settle Msg's `_tag` for the `N` family — minted by the engine. */
  type ErrType<N extends string> = `${N}_run_err`

  /**
   * What is left of one call's deadline budget, and where the currently open
   * charging segment starts. Plain data, so it persists with the rest of the slice
   * — but the DURABLE fact is `remainingMs`, a duration, never an instant.
   *
   * The accounting has one rule, applied at every transition that carries a clock
   * (`attempt`'s `at`, a settle Msg's `at`, a timer's `atMs`): charge the segment
   * that just closed and open a new one at the same instant —
   * `remainingMs -= at - chargingSinceMs; chargingSinceMs = at`. See charge.
   *
   * `chargingSinceMs` is an IN-PROCESS anchor, not a persisted deadline. It is
   * meaningful only while the process that wrote it is alive, and `resume` re-bases
   * it on every live call before anything reads it after a reload — which is what
   * keeps downtime out of the budget. Nothing derives a timeout from it across a
   * resume; the only durable answer to "how much budget is left" is `remainingMs`.
   *
   * `remainingMs` is `0` when the `deadline` brick is absent, which is also the
   * "no cap armed" reading `subs` uses — a call with a real budget always has
   * `remainingMs > 0`, because `gate` settles a call whose budget reached zero
   * rather than letting it enter `running`.
   */
  interface Budget {
    /** The instant the open segment started, on the clock of the process that opened it. */
    readonly chargingSinceMs: number;
    /** In-process ms left when the open segment started. `0` = no deadline brick. */
    readonly remainingMs: number;
  }

  /**
   * Per-key call phase. `key` indexes a logical call; several can be in flight at
   * once (the generalization of the example's single `url`). Discriminated on
   * `phase` so each phase carries only its own data (pattern 11):
   *
   *   - `idle`          — never attempted, or fully settled and forgotten.
   *   - `running`       — the effect Cmd is out; awaiting `settle`.
   *                       Carries the deadline budget (Budget) and the
   *                       last `input` so a retry can re-issue it.
   *   - `waiting_retry` — a transient failure backed off; the retry timer is armed
   *                       for `retryAtMs`. Carries `input` for the re-attempt, and
   *                       the same budget — backoff is in-process time, so it is
   *                       charged like an attempt.
   *   - `circuit_open`  — the breaker fast-failed this attempt. Terminal for this
   *                       call until the consumer re-attempts after cooldown.
   *   - `succeeded`     — settled OK. `result` is the value the port produced.
   *   - `failed`        — settled Err (out of retries, or no retry brick). `error`
   *                       carries the last failure.
   */
  type Phase<I, R> =
    | { readonly phase: "idle" }
    | {
      readonly budget: resilientCall.Budget;
      readonly input: I;
      readonly phase: "running";
    }
    | {
      readonly budget: resilientCall.Budget;
      readonly input: I;
      readonly phase: "waiting_retry";
      readonly retryAtMs: number;
    }
    | { readonly phase: "circuit_open" }
    | {
      readonly phase: "succeeded";
      readonly result: R;
    }
    | {
      readonly error: unknown;
      readonly phase: "failed";
    }

  /**
   * The slice. `circuit` / `bucket` are SHARED across keys (one downstream target
   * → one breaker, one bucket). `retry` and `cache` are PER KEY (each logical call
   * has its own backoff count + cached result), as is the per-call `Phase`.
   * Every field is plain data → the whole slice serializes into a `Store<S>`.
   *
   * `retry` / `cache` keep a default brick value even when the corresponding
   * config brick is omitted, so the slice shape is identical regardless of which
   * bricks the consumer enabled — the verbs simply never consult the unused brick.
   */
  interface State<I, R> {
    readonly bucket: rateLimit.TokenBucket;
    readonly cache: ttlCache.State<R>;
    readonly calls: Readonly<Record<string, resilientCall.Phase<I, R>>>;
    readonly circuit: circuitBreaker.State;
    /**
     * The instant of the latest clocked transition this slice saw — the `at` of
     * the last `attempt` / `resume` / `settleFailed`, settled Msg or timer fire.
     * `timer` counts the soonest deadline down from it, so the built-in `timer`
     * Sub gets a relative `ms` without anything reading a clock. `0` until the
     * first clocked transition.
     */
    readonly clockMs: number;
    /**
     * Per-key backoff counter. Entries minted by `backoff` are `TimedRetryState`s
     * (they carry the streak's `firstFailureAtMs`, since every failure path holds
     * the observation instant); the field is typed at the `RetryState` supertype
     * because a key that has never failed has no streak, and a slice persisted
     * before the origin existed rehydrates without one. Still plain data.
     */
    readonly retry: Readonly<Record<string, RetryState>>;
  }

  /**
   * The deadline Msg tag this knob's timers dispatch, derived from its name the
   * same way the settle Msgs are. The DEFAULT family keeps the bare
   * `"deadline_exceeded"` literal.
   */
  type DeadlineType<N extends string = resilientCall.DefaultName> = N extends resilientCall.DefaultName ? "deadline_exceeded" : `${N}_deadline`

  /**
   * The name a deadline carries for the `N` family — `undefined` for the
   * default family (no name at all, so the bare literal is dispatched), the name
   * itself otherwise. One conditional, so the value and DeadlineType can never disagree about which family is unnamed.
   */
  type DeadlineNameOf<N extends string = resilientCall.DefaultName> = N extends resilientCall.DefaultName ? undefined : N

  /**
   * The retry / deadline timer Msg — a `deadline.Exceeded` whose tag is this
   * knob's (DeadlineType), keyed by the call `key` through the
   * Sub `id`. Bare `TimerMsg` is the default family's, so it is the same
   * `deadline.Exceeded` it has always been.
   */
  type TimerMsg<N extends string = resilientCall.DefaultName> = deadline.Exceeded<resilientCall.DeadlineNameOf<N>>

  /**
   * The failures a run handler may return (ADR 0021). `port_rejected` is the
   * work failing — carry the cause beside the tag (`err({ _tag: "port_rejected",
   * cause })`); `deadline_exceeded` is a handler that timed the work out itself.
   * Either one settles as `<name>_run_err` and feeds the retry / breaker. Any
   * other failure is a contract breach and goes to the error sink.
   */
  type RunErr = TaggedError<"deadline_exceeded" | "port_rejected">

  /**
   * The type of the `Cmd.define` definition that `runCmdDef` returns for a
   * resilient call's run Cmd.
   */
  type RunCmdDef<I, R, N extends string = resilientCall.DefaultName> = ReturnType<typeof runCmdDef>

  /**
   * The run Cmd value. `R` is its settle value — `unknown` reads any knob's run
   * Cmd; the knob's own verbs emit it at their `R`, which is what lets a machine
   * list `cmds: [rc.run]` and take the verbs' Cmds as its own.
   */
  type RunCmd<I, N extends string = resilientCall.DefaultName, R = unknown> = CmdOf<resilientCall.RunCmdDef<I, R, N>>

  /**
   * The settle Msgs the engine mints from a run handler's outcome:
   * `<name>_run_ok` carrying the handler's `value`, `<name>_run_err` carrying its
   * declared `error`. Each carries the run Cmd it settles (`cmd.key` names the
   * call) and the `at` the engine stamped. Both are generic in the knob's name
   * family `N`, so two knobs named apart land in two `update` cells whose
   * payloads are already narrowed.
   *
   * They are the `SettledOk` / `SettledErr` pair `Cmd.define` mints, spelled out
   * so a helper that folds the error into a richer type of its own (llm-call's
   * `LlmErr`, jev-ask's `JevAskErr`) can hand `settle` its Msg with `E` widened.
   */
  type SucceedMsg<R, N extends string = resilientCall.DefaultName, I = unknown> = {
    readonly _tag: resilientCall.OkType<N>;
    readonly at: number;
    readonly cmd: resilientCall.RunCmd<I, N>;
    readonly value: R;
  }

  /**
   * The Msg the engine mints when a resilient call's handler fails:
   * `<name>_run_err`, carrying the Cmd and the error.
   */
  type FailMsg<
    N extends string = resilientCall.DefaultName,
    I = unknown,
    E = resilientCall.RunErr | MalformedResult,
  > = {
    readonly _tag: resilientCall.ErrType<N>;
    readonly at: number;
    readonly cmd: resilientCall.RunCmd<I, N>;
    readonly error: E;
  }

  /**
   * What `settle` reads off a settled Msg: the call's `key` (on `cmd`), the
   * engine's `at`, and the handler's `value` or `error`. SucceedMsg and
   * FailMsg are both one of these, so an engine-minted Msg passes
   * straight in; a helper that settles from its own data (a fallback answer, a
   * compaction summary) builds the record without inventing a whole run Cmd.
   */
  type SettleMsg<R, N extends string = resilientCall.DefaultName> =
    | {
      readonly _tag?: resilientCall.OkType<N>;
      readonly at: number;
      readonly cmd: { readonly key: string };
      readonly value: R;
    }
    | {
      readonly _tag?: resilientCall.ErrType<N>;
      readonly at: number;
      readonly cmd: { readonly key: string };
      readonly error: unknown;
    }

  /**
   * How a settled call ended — the third thing `settle` hands back, and the only
   * place the port's value can be read from.
   *
   *   - `done`     — the port answered; `value` is its result.
   *   - `failed`   — no retry is left (or no retry brick); `error` is the last
   *                  failure.
   *   - `retrying` — backed off; the retry timer is armed and the call is still
   *                  live.
   */
  type SettleOutcome<R> =
    | { readonly kind: "done"; readonly value: R }
    | {
      readonly error: unknown;
      readonly kind: "failed";
    }
    | { readonly kind: "retrying" }

  /**
   * What `settle` returns: the settled slice, the Cmds it emitted, and the
   * SettleOutcome. One record, so the slice update and the result read
   * cannot be split apart in a hand-wired `update` cell.
   */
  interface SettleResult<I, R, N extends string = resilientCall.DefaultName> {
    readonly call: resilientCall.State<I, R>;
    readonly cmds: readonly CmdValue<`${N}_run`, { readonly input: I; readonly key: string }, R, {
      readonly [detail: string]: unknown;
      readonly _tag: "deadline_exceeded";
    } | {
      readonly [detail: string]: unknown;
      readonly _tag: "port_rejected";
    }>[];
    readonly outcome: resilientCall.SettleOutcome<R>;
  }
}
```

<a id="ResilientState"></a>

### `ResilientState`

```ts
type ResilientState<I, R> = resilientCall.State<I, R>
```

<a id="ResilientTimerMsg"></a>

### `ResilientTimerMsg`

```ts
type ResilientTimerMsg<N extends string = DefaultResilientName> = resilientCall.TimerMsg<N>
```

<a id="RetryExhaustedError"></a>

### `RetryExhaustedError`

```ts
class RetryExhaustedError extends Error {
  constructor(attempts: number, lastError: unknown);
  readonly _tag: "RetryExhaustedError";
  /** How many times the port was invoked before giving up (= `policy.maxAttempts`). */
  readonly attempts: number;
  /** The failure the final attempt ended in: the error it threw, or the value `accept` refused — carried, never interpreted. */
  readonly lastError: unknown;
  readonly name: "RetryExhaustedError";
}
```

<a id="retryToSuccess"></a>

### `retryToSuccess`

```ts
function retryToSuccess<R>(
  port: () => Promise<R>,
  policy: RetryPolicy,
  opts?: RetryToSuccessOptions<R>,
): Promise<R>
```

<a id="RetryToSuccessOptions"></a>

### `RetryToSuccessOptions`

```ts
interface RetryToSuccessOptions<R = unknown> {
  /**
   * Whether a resolved value is a success. Defaults to `() => true`. A value it
   * refuses counts as a failure on the same ladder as a retryable throw: it
   * consumes budget, backs off, and on exhaustion is the
   * RetryExhaustedError's `lastError`. `retryable` never sees it. An
   * `accept` that throws rejects with its own throw, at once.
   */
  readonly accept?: (value: R) => boolean;
  /**
   * Whether a thrown failure may be retried. Defaults to `() => true`. When it
   * returns `false` the failure is terminal at once: `retryToSuccess` rejects
   * with the thrown error itself (not a RetryExhaustedError), and the
   * failure consumes no budget. A `retryable` that throws replaces the failure
   * it was asked about: its throw is what rejects.
   */
  readonly retryable?: (error: unknown) => boolean;
  /**
   * The `[0, 1)` jitter source threaded into `nextDelayMs`, branded via
   * `asRng` at construction (a raw `() => number` is rejected by the type).
   * Injected for deterministic backoff in tests; defaults to `defaultRng`
   * (`Math.random`), read only at the delay boundary — never inside the loop's
   * decision.
   */
  readonly rng?: Rng;
  /**
   * The wait between attempts, given the backoff delay in ms. Injectable so a
   * test can drive the retry schedule without wall-clock timers (and assert the
   * exact delays); defaults to a real `setTimeout`. The delay value is always
   * `./retry-backoff`'s `nextDelayMs` — this port only realizes the wait.
   */
  readonly sleep?: (ms: number) => Promise<void>;
}
```

<a id="RunCmd"></a>

### `RunCmd`

```ts
type RunCmd<I, N extends string = DefaultResilientName, R = unknown> = resilientCall.RunCmd<I, N, R>
```

<a id="SucceedMsg"></a>

### `SucceedMsg`

```ts
type SucceedMsg<R, N extends string = DefaultResilientName, I = unknown> = resilientCall.SucceedMsg<R, N, I>
```

<a id="Token"></a>

### `Token`

```ts
interface Token {
    /** The opaque credential to present on each request (bearer token, API key). */
    readonly value: string;
    /** Absolute expiry instant, epoch milliseconds. The `Date.now()` scale. */
    readonly expiresAt: number;
  }
```

<a id="tokenRefresh"></a>

### `tokenRefresh`

```ts
const tokenRefresh: ((
  config?: tokenRefresh.Config,
) => {
  /**
   * The verb a consumer calls at the call boundary: "make sure I have a fresh
   * credential before the next request." PURE — returns `[next, cmds]`. When a
   * refresh is due (`needsRefresh(state, at)`), emits a single `refresh_token`
   * Cmd; otherwise emits none. The slice is returned UNCHANGED in both branches
   * — the refresh itself is async and lands later via `refreshed`, so there is
   * no in-flight phase to record here. (A consumer that wants single-flight —
   * "don't fire a second refresh while one is pending" — layers that in their
   * own reducer, e.g. by tracking a pending flag; this brick stays minimal and
   * lets the consumer own that policy.)
   *
   * The `at` is the caller's stamped clock reading (epoch ms), never read here —
   * keeping the verb pure and `replay`-able.
   */
  ensureFresh: (
    state: tokenRefresh.State,
    at: number,
  ) => readonly [tokenRefresh.State, readonly CmdValue<"refresh_token", Record<string, never>, tokenRefresh.Token, {
    readonly [detail: string]: unknown;
    readonly _tag: "token_refresh_failed";
  }>[]];
  /** The slice initializer — spread into the consumer's `init`. */
  init: () => tokenRefresh.State;
  /**
   * Whether the held token must be refreshed before the next guarded call, at
   * the injected instant `at` (epoch ms). PURE — reads only, no clock, no
   * mutation. True iff ANY of:
   *
   *   - no token is held (`token === null`) — nothing to present;
   *   - the token was marked `stale` by a 401 — the server disagrees with the
   *     client's belief that it is valid;
   *   - the token's `expiresAt` is not a finite number (`NaN` / `±Infinity`) —
   *     a miswired issuer or a corrupted slice; we cannot reason about when it
   *     lapses, so we fail SAFE toward minting a fresh one rather than letting
   *     `at >= NaN` (always `false`) or `at >= Infinity` (always `false`) mask
   *     a broken expiry as "fresh forever";
   *   - the token is at or past its skewed expiry (`at >= expiresAt - skewMs`)
   *     — the proactive refresh-ahead window has opened.
   *
   * The expiry cutoff is half-open (`>=`), matching the window edges in
   * `rate-limit` / `cache` / `circuit-breaker`: a token minted to expire at `t`
   * with zero skew is considered due at exactly `t`.
   */
  needsRefresh: (state: tokenRefresh.State, at: number) => boolean;
  /**
   * Mark the held token unusable because a request the client believed valid
   * came back 401. PURE — returns a new slice; the input is never mutated.
   * Sets `stale` regardless of `expiresAt`, so the next `needsRefresh` returns
   * true even when the clock still says the token is fine. The token VALUE is
   * kept (not nulled) — it is the consumer's last-known credential until a
   * refresh replaces it, and keeping it lets observability show what was
   * rejected.
   *
   * Idempotent: a second 401 on an already-stale slice returns the same shape.
   * A 401 with no token held is a no-op (already needs a refresh).
   */
  on401: (state: tokenRefresh.State) => tokenRefresh.State;
  /**
   * Install a freshly minted `token`, clearing `stale`. PURE — returns a new
   * slice; the input is never mutated. This is the fold for the
   * `token_refreshed` Msg: after it, `needsRefresh(state, at)` is false for any
   * `at` below the new skewed expiry, and the stale flag is gone (the new
   * credential supersedes whatever the 401 rejected).
   *
   * This is the slice's WRITE boundary for a credential, so it is where the
   * durability invariant is paid for: it normalizes a negative-zero `expiresAt`
   * to `+0` before the value enters the slice. `-0` is the one finite double
   * JSON cannot round-trip — `JSON.stringify(-0)` is `"0"`, which parses back as
   * `+0`, so a slice carrying `-0` would diverge from its persisted form across
   * a Durable Object eviction / page reload (invariant: the boundary parses, the
   * core trusts). `-0` and `+0` denote the same epoch-ms instant, so collapsing
   * them loses no information and makes the un-round-trippable state
   * unrepresentable in the slice by construction.
   */
  refreshed: (state: tokenRefresh.State, token: tokenRefresh.Token) => tokenRefresh.State;
  /** The `refresh_token` Cmd def — list it in the machine's `cmds`. */
  run: CmdDef<"refresh_token", Record<string, never>, tokenRefresh.Token, {
    readonly [detail: string]: unknown;
    readonly _tag: "token_refresh_failed";
  }>;
}) & {
  /** Construct the `refresh_token` Cmd that asks the engine for a fresh credential. */
  cmd: () => CmdValue;
  /** The slice initializer — spread into the consumer's `init`. */
  init: () => tokenRefresh.State;
  /** The `refresh_token` Cmd def — list it in the machine's `cmds`. */
  refreshToken: CmdDef<"refresh_token", Record<string, never>, tokenRefresh.Token, {
    readonly [detail: string]: unknown;
    readonly _tag: "token_refresh_failed";
  }>;
}

namespace tokenRefresh {
  /**
   * A minted credential: the opaque `value` to send on the wire, and the absolute
   * `expiresAt` (epoch milliseconds — the `Date.now()` scale) the issuer stamped
   * it with. Both fields are plain data so a `Token` is trivially serializable
   * into a consumer's `Store<S>`.
   *
   * `value` is `string` because that is the universal shape of a bearer token /
   * API key / session cookie on the wire. A consumer whose refresh port yields a
   * richer object can JSON-encode it into `value`, or keep this module's slice as
   * the "is it fresh?" gate and hold the richer object elsewhere in their Model.
   */
  interface Token {
    /** Absolute expiry instant, epoch milliseconds. The `Date.now()` scale. */
    readonly expiresAt: number;
    /** The opaque credential to present on each request (bearer token, API key). */
    readonly value: string;
  }

  /**
   * Pure configuration — the knob's only field. Carries no mutable state;
   * `State` does. One config is shared across all the refreshes of one
   * logical credential (often a module-scope const).
   */
  interface Config {
    /**
     * Refresh-ahead skew, in milliseconds. A token is treated as needing a
     * refresh once `at >= expiresAt - skewMs`, i.e. `skewMs` BEFORE its hard
     * expiry. This buys headroom so a call that starts just under the wire never
     * races a token that lapses mid-flight, and absorbs small client/server clock
     * disagreement. `0` means "refresh exactly at expiry"; a negative value is
     * clamped to `0` (a skew that pushes the trigger past expiry is meaningless).
     */
    readonly skewMs?: number;
  }

  /**
   * The token slice this knob owns — the Model field a consumer spreads in via
   * `init()`. A two-field record rather than a phase union because the two
   * dimensions are orthogonal: a token can be present-and-fresh, present-but-stale
   * (a 401 came back), absent, or absent-and-stale (cleared after a failed
   * refresh). Every combination is meaningful, so neither field implies the
   * other's value and a discriminated union would only manufacture impossible
   * arms.
   *
   *   - `token` — the currently held credential, or `null` when none has been
   *     minted yet (fresh boot) or the last refresh failed.
   *   - `stale` — set by `on401` when the server rejected a request the client
   *     believed valid. Forces the next `needsRefresh` to true regardless of
   *     `expiresAt`; cleared by `refreshed` once a new credential lands.
   *
   * Both fields `readonly` so the whole slice threads safely through a pure
   * reducer and serializes into a `Store<S>`.
   */
  interface State {
    /** Whether a 401 has marked the held token unusable ahead of its `expiresAt`. */
    readonly stale: boolean;
    /** The held credential, or `null` if none is available (boot / failed refresh). */
    readonly token: tokenRefresh.Token | null;
  }

  /** The `refresh_token` Cmd value that `cmd()` builds. */
  type Cmd = CmdOf<typeof refreshToken>

  /**
   * The two Msgs a refresh can settle with, so a consumer unions `Msg` into
   * their machine's Msg type.
   *
   *   - `refresh_token_ok` — the engine mints it when the `refresh_token`
   *     handler returns `ok(token)`: `value` is the freshly minted `Token`.
   *     Fold it with `refreshed(state, msg.value)`.
   *   - `refresh_token_err` — the engine mints it when the handler returns
   *     `err({ _tag: "token_refresh_failed", … })`; errors are data, never
   *     swallowed. The slice is left untouched by a failed refresh: the held
   *     token (if any) stays held and `stale` stays set, so the consumer can
   *     retry; clearing it is the consumer's policy, expressed in their reducer.
   */
  type Msg =
    | SettledOk<"refresh_token", tokenRefresh.Cmd, tokenRefresh.Token>
    | SettledErr<"refresh_token", tokenRefresh.Cmd, TaggedError<"token_refresh_failed">>
}
```

<a id="TokenRefreshMsg"></a>

### `TokenRefreshMsg`

```ts
type TokenRefreshMsg = tokenRefresh.Msg
```

<a id="TokenState"></a>

### `TokenState`

```ts
type TokenState = tokenRefresh.State
```

<a id="ttlCache"></a>

### `ttlCache`

```ts
const ttlCache: {
  /** Physically drop every entry expired at `nowMs`. */
  evictExpired: <V>(cache: TtlCache<V>, nowMs: number) => TtlCache<V>;
  /** The `subs` entry for an eviction tick on the cache named `name`. */
  evictionSub: (
    name: string,
    everyMs: number,
  ) => {
    readonly _tag: "cache";
    /**
     * The slice of state this Sub depends on. `null` or `undefined` ⇒ off in
     * this state (see `depsInactive`), so `(s) => s.optionalRunId` gates
     * correctly. Pure (invariant 2). Plain JSON-compatible data only
     * (invariant 1): the structural hash THROWS on a `Date`, `Map`, `Set`,
     * `Error` or class instance rather than collapsing them onto one id.
     */
    readonly deps: (state: unknown) => ttlCache.EvictionDeps | null | undefined;
  };
  /** The cached `value` for `key` iff present AND unexpired at `nowMs`. */
  get: <V>(cache: TtlCache<V>, key: string, nowMs: number) => V | undefined;
  /** True iff `key` is present AND unexpired at `nowMs`. */
  has: <V>(cache: TtlCache<V>, key: string, nowMs: number) => boolean;
  /** Create an empty cache. */
  init: <V>() => TtlCache<V>;
  /** Drop `key` regardless of expiry. */
  remove: <V>(cache: TtlCache<V>, key: string) => TtlCache<V>;
  /** Write `key → value` with an absolute expiry of `nowMs + ttlMs`. */
  set: <V>(
    cache: TtlCache<V>,
    key: string,
    value: V,
    nowMs: number,
    ttlMs: number,
  ) => TtlCache<V>;
}

namespace ttlCache {
  /** Per-entry TTL cache knob. */
  interface Config {
    /** How long a cached success stays fresh, in ms. */
    readonly ttlMs: number;
  }

  /**
   * A cached entry: the `value` and the absolute clock reading `expiresAtMs` it
   * expires at. Unlike `/idempotency`'s entry (which stores `atMs` and derives
   * expiry from a store-level `ttlMs`), the expiry instant is baked in at write
   * time — so per-entry TTLs are a first-class capability. Both fields are plain
   * data so the whole cache is trivially JSON-serializable into a consumer's
   * `Store<S>`.
   */
  interface Entry<V> {
    readonly expiresAtMs: number;
    readonly value: V;
  }

  /**
   * The cache: a map of `key → entry`. No `order` ledger and no `capacity` (cf.
   * `/idempotency`) — a TTL cache bounds itself by expiry + periodic eviction,
   * not by LRU count. Each entry carries its own `expiresAtMs`, so the cache
   * needs no store-level TTL policy field.
   */
  interface State<V> {
    readonly entries: Readonly<Record<string, ttlCache.Entry<V>>>;
  }

  /**
   * The `deps` of an eviction Sub: which cache it ticks for (`name`, echoed as
   * the Msg's `id`) and the tick period (`intervalMs`, which `fromInterval`
   * reads).
   */
  type EvictionDeps = {
    readonly intervalMs: number;
    readonly name: string;
  }

  /**
   * The running eviction Sub: a `setInterval`-shaped Sub whose `deps` carry the
   * cache's name and tick period. `_tag: "cache"` is the lowercase source-noun
   * Sub convention (canon §2.5 / naming-style).
   */
  type EvictionSub = Sub<"cache", ttlCache.EvictionDeps>
}
```

<a id="Unauthorized"></a>

### `Unauthorized`

```ts
type Unauthorized = {
  readonly _tag: typeof MsgType.Unauthorized;
  readonly at: number;
  readonly key: string;
}
```

<a id="UnauthorizedError"></a>

### `UnauthorizedError`

```ts
type UnauthorizedError = {
  readonly _tag: "unauthorized";
  readonly key: string;
}
```
