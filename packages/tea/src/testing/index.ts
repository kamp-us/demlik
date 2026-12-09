/**
 * @packageDocumentation
 * @demlik/tea/testing — testing a machine, with nothing beyond `vitest`.
 *
 * The testing entries are split by the one package each needs, and by nothing
 * else: this one needs `vitest`; `@demlik/tea/testing/effect` needs `effect`;
 * `@demlik/tea/testing/pbt` needs `fast-check`. All three are optional peers.
 *
 * What lives here:
 *
 *   - `drive` — run a machine on the Promise engine against its real
 *     `interpret` handlers, round by round, until it goes quiet, returning
 *     `{ state, trace }` (drive.ts, drive-loop.ts). The Effect engine's `drive`
 *     is at `@demlik/tea/testing/effect`.
 *   - Laws — `lawTerminates`, `lawInvariant`, `lawTrace`: plain checks over
 *     one `foldEvents` result, which any checker can run (laws.ts,
 *     replay-fold.ts). `@demlik/tea/testing/pbt` runs them with fast-check;
 *     Effect's `Arbitrary.checkEffect` runs them with `@demlik/tea/testing/effect`'s
 *     draws.
 *
 *   - Assertions — `expectFinalState`, `expectCmdEmitted`,
 *     `expectCmdSequence`, `expectActiveSubs`, `step` (assertions.ts), and
 *     `expectReplayDeterministic`, the clock/RNG replay check
 *     (expect-replay-deterministic.ts).
 *   - Runtime hole — `noopRuntime` for ctx slots that demand a `Runtime<...>`
 *     reference replay never dereferences (noop-runtime.ts).
 *   - State scaffolding — `stateFactory` for typed phase-constructor APIs
 *     over discriminated-union State (state-factory.ts).
 *
 * Subpath separation rationale: every helper here depends on `vitest`. The
 * main `@demlik/tea` entry MUST stay vitest-free so production builds (service
 * workers, durable objects, Next.js worker runtimes) never accidentally pull
 * in test-only code. Promoting `vitest` to a peer dep on this package pins the
 * requirement at the package boundary instead of hiding it in devDependencies.
 *
 * Strengthens invariant 9 (the testing surface is named and small).
 */

export {
  expectActiveSubs,
  expectCmdEmitted,
  expectCmdSequence,
  expectFinalState,
  type ReplayOpts,
  step,
} from "./assertions";
export { type BoundMachine, bindMachine } from "./bind-machine";
export { drive } from "./drive";
export {
  DEFAULT_MAX_ROUNDS,
  type DriveCtxArg,
  DriveNoHandlerError,
  type DriveOptions,
  type DriveResult,
  DriveRoundsExceededError,
  type DriveTraceEntry,
  driveTraceOf,
} from "./drive-loop";
export { expectReplayDeterministic } from "./expect-replay-deterministic";
export { type LawBreak, lawInvariant, lawTerminates, lawTrace } from "./laws";
export { noopRuntime } from "./noop-runtime";
export { type Fold, foldEvents, type Step } from "./replay-fold";
export {
  type StateFactoryAPI,
  type StateFactoryDefaults,
  stateFactory,
} from "./state-factory";
