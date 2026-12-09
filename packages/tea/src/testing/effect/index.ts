/**
 * @packageDocumentation
 * @demlik/tea/testing/effect — `drive` for the Effect engine: a machine run
 * against its real Effect `interpret` handlers and its Subs, round by round,
 * until it goes quiet, yielding `{ state, trace }`. The services the handlers
 * read come from the caller's Layers.
 *
 * The rounds, trace and failures are the Promise `drive`'s, at
 * `@demlik/tea/testing`. `effect` is an optional peer dependency, and this is
 * the one entry outside `@demlik/tea/effect` that imports it.
 *
 * It also carries property testing on Effect's own `Arbitrary`, with no
 * `fast-check`: `arbSchemaGuidedSequence` draws Msg lists whose answers come
 * from each Cmd's Effect schema; `@demlik/tea/testing`'s `foldEvents` folds
 * one, and its laws (`lawInvariant`, `lawTerminates`, `lawTrace`) judge it
 * inside `Arbitrary.checkEffect`. These are experimental.
 */

export {
  DEFAULT_MAX_ROUNDS,
  type DriveCtxArg,
  DriveNoHandlerError,
  type DriveOptions,
  type DriveResult,
  DriveRoundsExceededError,
  type DriveTraceEntry,
  driveTraceOf,
} from "../drive-loop";
export {
  arbSchemaGuidedSequence,
  NoCmdsError,
  NotEffectSchemaError,
  NothingToDrawError,
  type SchemaAnswersError,
  type SchemaGuidedOptions,
} from "./answers";
export {
  drive,
  type EffectDriveError,
  type EffectDriveOptions,
} from "./drive";
