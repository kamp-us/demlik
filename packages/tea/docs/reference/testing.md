# @demlik/tea/testing

> testing a machine, with nothing beyond `vitest`.

Tier: `stable`

```ts
import { … } from "@demlik/tea/testing";
```

## Exports (29)

| Symbol | Kind | Tier | Summary |
| --- | --- | --- | --- |
| [`bindMachine`](#bindMachine) | Function | stable | Bind a machine + ctx into a small bag of 2-arg helpers. |
| [`BoundMachine`](#BoundMachine) | Interface | stable | The bound testing surface. |
| [`DEFAULT_MAX_ROUNDS`](#DEFAULT_MAX_ROUNDS) | Variable | stable | The default round bound when `opts.maxRounds` is omitted: **100**. |
| [`drive`](#drive) | Function | stable | Drive `machine` from `initial` through `msg` against the REAL interpret `handlers`, feeding every settle Msg back until the machine goes quiet, and hand back the settled state together with the whole history. |
| [`DriveCtxArg`](#DriveCtxArg) | Type | stable | `drive`'s `ctx` field. |
| [`DriveNoHandlerError`](#DriveNoHandlerError) | Class | stable | Raised when a Cmd reaches `drive` with no handler for its `_tag` in the handler record. |
| [`DriveOptions`](#DriveOptions) | Type | stable | The options both `drive`s take. |
| [`DriveResult`](#DriveResult) | Interface | stable | What a settled `drive` hands back. |
| [`DriveRoundsExceededError`](#DriveRoundsExceededError) | Class | stable | Raised when a driven machine is still emitting work after `maxRounds` rounds. |
| [`DriveTraceEntry`](#DriveTraceEntry) | Type | stable | One entry of a driven run's history, in dispatch order. |
| [`driveTraceOf`](#driveTraceOf) | Function | stable | Read back the partial trace `drive` attached to an error a handler failed with. |
| [`expectActiveSubs`](#expectActiveSubs) | Function | stable | Assert the exact set of subs desired at the final state after replaying `opts.msgs`. |
| [`expectCmdEmitted`](#expectCmdEmitted) | Function | stable | Assert that `cmd` appears at least once in the cmds array produced by replaying `opts.msgs`. |
| [`expectCmdSequence`](#expectCmdSequence) | Function | stable | Assert the exact ordered sequence of cmds emitted by replaying `opts.msgs`. |
| [`expectFinalState`](#expectFinalState) | Function | stable | Assert the final state after replaying `opts.msgs` equals `expected`. |
| [`expectReplayDeterministic`](#expectReplayDeterministic) | Function | stable | Assert that replaying `opts.msgs` is a pure function of the Msg log: the final state and every emitted Cmd come out the same under two different global wall-clocks and RNG seeds. |
| [`Fold`](#Fold) | Interface | stable | What foldEvents hands back: every state in order, one Step per Msg, the final state, and the Cmds `init` sent. |
| [`foldEvents`](#foldEvents) | Function | stable | Fold a Msg sequence through a machine's pure reducer, returning the per-step trace, every state in order, the final state, and the Cmds `init` sent. |
| [`LawBreak`](#LawBreak) | Interface | experimental | What a broken law says. |
| [`lawInvariant`](#lawInvariant) | Function | experimental | The law `propertyInvariant` runs: `invariant` holds on every step of the fold. |
| [`lawTerminates`](#lawTerminates) | Function | experimental | The law `propertyTerminates` runs: the fold's final state is one `terminal` accepts. |
| [`lawTrace`](#lawTrace) | Function | experimental | The law `propertyTrace` runs: `predicate` holds on the fold's steps and final state together. |
| [`noopRuntime`](#noopRuntime) | Function | stable | Construct an inert `Runtime<S, M>` value. |
| [`ReplayOpts`](#ReplayOpts) | Interface | stable | Shared options shape for every test assertion below. |
| [`stateFactory`](#stateFactory) | Function | stable | Build a typed phase-constructor API from per-phase defaults. |
| [`StateFactoryAPI`](#StateFactoryAPI) | Type | stable | The API returned by `stateFactory`. |
| [`StateFactoryDefaults`](#StateFactoryDefaults) | Type | stable | Defaults shape passed to `stateFactory`. |
| [`step`](#step) | Function | stable | Single-msg step helper — feeds `loaded → msg → next state + cmds emitted by that msg`. |
| [`Step`](#Step) | Interface | stable | One unit in a fold trace — the four pieces of data a property invariant typically asserts on. |

## Declarations

<a id="bindMachine"></a>

### `bindMachine`

```ts
function bindMachine<
  S,
  M extends { _tag: string },
  C extends Cmd,
  U extends Sub,
  Ctx,
>(
  machine: Machine<S, M, C, U, Ctx>,
  ctx: Ctx,
): BoundMachine<S, M, C, U, Ctx>
```

<a id="BoundMachine"></a>

### `BoundMachine`

```ts
interface BoundMachine<S, M extends { _tag: string }, C extends Cmd, U extends Sub, Ctx> {
  /**
   * Assert the exact set of subs desired at the final state. Mirrors the
   * free `expectActiveSubs(machine, opts, expected)`.
   */
  expectActiveSubs(opts: BoundOpts<S, M>, expected: readonly NoInfer<U | BuiltinSub<M>>[]): void;
  /**
   * Assert `cmd` appears at least once in the emitted cmd list. Order is
   * not asserted. Mirrors the free `expectCmdEmitted(machine, opts, cmd)`.
   */
  expectCmdEmitted(opts: BoundOpts<S, M>, cmd: NoInfer<C>): void;
  /**
   * Assert the exact ordered sequence of cmds emitted by replaying
   * `opts.msgs`. Mirrors the free `expectCmdSequence(machine, opts, expected)`.
   */
  expectCmdSequence(opts: BoundOpts<S, M>, expected: readonly NoInfer<C>[]): void;
  /**
   * Assert the final state after replaying `opts.msgs` deep-equals
   * `expected`. Mirrors the free `expectFinalState(machine, opts, expected)`.
   */
  expectFinalState(opts: BoundOpts<S, M>, expected: NoInfer<S>): void;
  /**
   * Bound `replay` — returns `{ state, cmds, subs }` for the given opts.
   * Use for the "narrow-then-assert" pattern where the test inspects a
   * specific field after `state._tag === "..."` discrimination.
   */
  replay(
    opts: BoundOpts<S, M>,
  ): {
    cmds: readonly C[];
    state: S;
    subs: readonly (U | BuiltinSub<M>)[];
  };
  /**
   * Single-msg step — feeds `loaded → msg → [next state, cmds emitted by
   * that msg]`. Mirrors the free `step(machine, loaded, msg, ctx)`.
   */
  step(loaded: S, msg: M): readonly [S, readonly C[]];
}
```

<a id="DEFAULT_MAX_ROUNDS"></a>

### `DEFAULT_MAX_ROUNDS`

```ts
const DEFAULT_MAX_ROUNDS: 100
```

<a id="drive"></a>

### `drive`

```ts
function drive<S, M extends { _tag: string }, C extends Cmd, U extends Sub, Ctx>(
  machine: Machine<S, M, C, U, Ctx>,
  initial: S,
  msg: M,
  handlers: Interpret<M, C, Ctx>,
  ...__namedParameters: Record<never, never> extends DriveOptions<Ctx> ? [opts?: DriveOptions<Ctx>] : [opts: DriveOptions<Ctx>],
): Promise<DriveResult<S, M, C>>
```

<a id="DriveCtxArg"></a>

### `DriveCtxArg`

```ts
type DriveCtxArg<Ctx> = [undefined] extends [Ctx] ? { readonly ctx?: Ctx } : CtxArg<Ctx>
```

<a id="DriveNoHandlerError"></a>

### `DriveNoHandlerError`

```ts
class DriveNoHandlerError<M, C> extends Error {
  constructor(cmdType: string, trace: readonly DriveTraceEntry<M, C>[]);
  readonly _tag: "DriveNoHandlerError";
  /** The Cmd `_tag` nothing in the handler record answered. */
  readonly cmdType: string;
  readonly name: "DriveNoHandlerError";
  /** Every Msg folded and Cmd dispatched before the miss. */
  readonly trace: readonly DriveTraceEntry<M, C>[];
}
```

<a id="DriveOptions"></a>

### `DriveOptions`

```ts
type DriveOptions<Ctx> = DriveCtxArg<Ctx> & {
  /**
   * The clock that stamps `at` on a `Cmd.define`d Cmd's minted `_ok` / `_err`
   * Msg — the one `run` takes. Defaults to `Date.now`; pin it for a test that
   * asserts on `at`.
   */
  readonly clock?: () => number;
  /**
   * The round bound. Exceeding it fails the drive with
   * DriveRoundsExceededError; `drive` never returns a half-driven
   * state. Defaults to DEFAULT_MAX_ROUNDS (100).
   */
  readonly maxRounds?: number;
}
```

<a id="DriveResult"></a>

### `DriveResult`

```ts
interface DriveResult<S, M, C> {
  /** The state after the machine went quiet — no Msg pending, no Cmd unperformed. */
  readonly state: S;
  /**
   * Every Msg folded and every Cmd dispatched, in order. Filtering it to its
   * `msg` entries and replaying those through `replay` from the same initial
   * state reproduces DriveResult.state.
   */
  readonly trace: readonly DriveTraceEntry<M, C>[];
}
```

<a id="DriveRoundsExceededError"></a>

### `DriveRoundsExceededError`

```ts
class DriveRoundsExceededError<M, C> extends Error {
  constructor(maxRounds: number, rounds: number, trace: readonly DriveTraceEntry<M, C>[]);
  readonly _tag: "DriveRoundsExceededError";
  /** The bound that was exceeded. */
  readonly maxRounds: number;
  readonly name: "DriveRoundsExceededError";
  /** The round the driver stopped at — always `maxRounds + 1`. */
  readonly rounds: number;
  /** Every Msg folded and Cmd dispatched before the driver gave up. */
  readonly trace: readonly DriveTraceEntry<M, C>[];
}
```

<a id="DriveTraceEntry"></a>

### `DriveTraceEntry`

```ts
type DriveTraceEntry<M, C> =
  | { readonly kind: "msg"; readonly msg: M }
  | { readonly cmd: C; readonly kind: "cmd" }
```

<a id="driveTraceOf"></a>

### `driveTraceOf`

```ts
function driveTraceOf<M, C>(
  err: unknown,
): readonly DriveTraceEntry<M, C>[] | undefined
```

<a id="expectActiveSubs"></a>

### `expectActiveSubs`

```ts
function expectActiveSubs<
  S,
  M extends { _tag: string },
  C extends Cmd,
  U extends Sub,
  Ctx,
>(
  machine: Machine<S, M, C, U, Ctx>,
  opts: NoInfer<ReplayOpts<S, M, Ctx>>,
  expected: NoInfer<readonly U[]>,
): void
```

<a id="expectCmdEmitted"></a>

### `expectCmdEmitted`

```ts
function expectCmdEmitted<
  S,
  M extends { _tag: string },
  C extends Cmd,
  U extends Sub,
  Ctx,
>(
  machine: Machine<S, M, C, U, Ctx>,
  opts: NoInfer<ReplayOpts<S, M, Ctx>>,
  cmd: NoInfer<C>,
): void
```

<a id="expectCmdSequence"></a>

### `expectCmdSequence`

```ts
function expectCmdSequence<
  S,
  M extends { _tag: string },
  C extends Cmd,
  U extends Sub,
  Ctx,
>(
  machine: Machine<S, M, C, U, Ctx>,
  opts: NoInfer<ReplayOpts<S, M, Ctx>>,
  expected: NoInfer<readonly C[]>,
): void
```

<a id="expectFinalState"></a>

### `expectFinalState`

```ts
function expectFinalState<
  S,
  M extends { _tag: string },
  C extends Cmd,
  U extends Sub,
  Ctx,
>(
  machine: Machine<S, M, C, U, Ctx>,
  opts: NoInfer<ReplayOpts<S, M, Ctx>>,
  expected: NoInfer<S>,
): void
```

<a id="expectReplayDeterministic"></a>

### `expectReplayDeterministic`

```ts
function expectReplayDeterministic<
  S,
  M extends { _tag: string },
  C extends Cmd,
  U extends Sub,
  Ctx,
>(
  machine: Machine<S, M, C, U, Ctx>,
  opts: NoInfer<ReplayOpts<S, M, Ctx>>,
): void
```

<a id="Fold"></a>

### `Fold`

```ts
interface Fold<S, M, C> {
  readonly finalState: S;
  readonly initCmds: readonly C[];
  readonly states: readonly S[];
  readonly steps: readonly Step<S, M, C>[];
}
```

<a id="foldEvents"></a>

### `foldEvents`

```ts
function foldEvents<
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
): Fold<S, M, C>
```

<a id="LawBreak"></a>

### `LawBreak`

```ts
interface LawBreak {
  readonly reason: string | null;
  readonly report: string;
}
```

<a id="lawInvariant"></a>

### `lawInvariant`

```ts
function lawInvariant<S, M, C>(
  fold: Fold<S, M, C>,
  invariant: (
    step: Step<NoInfer<S>, NoInfer<M>, NoInfer<C>>,
    initCmds: readonly NoInfer<C>[],
  ) => string | boolean | null,
): LawBreak | null
```

<a id="lawTerminates"></a>

### `lawTerminates`

```ts
function lawTerminates<S, M, C>(
  fold: Fold<S, M, C>,
  terminal: (state: NoInfer<S>, initCmds: readonly NoInfer<C>[]) => boolean,
): LawBreak | null
```

<a id="lawTrace"></a>

### `lawTrace`

```ts
function lawTrace<S, M, C>(
  fold: Fold<S, M, C>,
  predicate: (
    steps: readonly Step<NoInfer<S>, NoInfer<M>, NoInfer<C>>[],
    finalState: NoInfer<S>,
    initCmds: readonly NoInfer<C>[],
  ) => string | boolean | null,
): LawBreak | null
```

<a id="noopRuntime"></a>

### `noopRuntime`

```ts
function noopRuntime<S, M extends { _tag: string }>(
  opts?: {
    /**
     * Optional value returned by `getState()`. Omit
     *   when the test never calls `getState()` on the no-op runtime — most
     *   tests only need the type-level slot filled.
     */
    initialState?: S;
  },
): Runtime<S, M>
```

<a id="ReplayOpts"></a>

### `ReplayOpts`

```ts
interface ReplayOpts<S, M, Ctx> {
  readonly ctx: Ctx;
  readonly loaded?: S | null;
  readonly msgs: readonly M[];
}
```

<a id="stateFactory"></a>

### `stateFactory`

```ts
function stateFactory<S extends { _tag: string }>(
  defaults: StateFactoryDefaults<S>,
): StateFactoryAPI<S>
```

<a id="StateFactoryAPI"></a>

### `StateFactoryAPI`

```ts
type StateFactoryAPI<S extends { _tag: string }> = { readonly [K in S["_tag"]]: (overrides?: Partial<RequiredFields<StateOf<S, K>>>) => StateOf<S, K> }
```

<a id="StateFactoryDefaults"></a>

### `StateFactoryDefaults`

```ts
type StateFactoryDefaults<S extends { _tag: string }> = { readonly [K in S["_tag"]]: RequiredFields<StateOf<S, K>> }
```

<a id="step"></a>

### `step`

```ts
function step<S, M extends { _tag: string }, C extends Cmd, U extends Sub, Ctx>(
  machine: Machine<S, M, C, U, Ctx>,
  loaded: NoInfer<S>,
  msg: NoInfer<M>,
  _ctx: NoInfer<Ctx>,
): readonly [S, readonly C[]]
```

<a id="Step"></a>

### `Step`

```ts
interface Step<S, M, C> {
  readonly cmds: readonly C[];
  readonly msg: M;
  readonly next: S;
  readonly prev: S;
}
```
