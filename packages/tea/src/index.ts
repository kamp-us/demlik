/**
 * @packageDocumentation
 * @demlik/tea — TEA-faithful state machine substrate.
 *
 * Root barrel — the neutral core. It carries `defineMachine`, `Cmd`, `replay`
 * and the pure types, and it imports no engine: `run` lives on
 * `@demlik/tea/promise`, and the Effect engine on `@demlik/tea/effect`.
 * `src/entry-points.import-graph.test.ts` fails the build if that changes.
 */

// The composition seam — `liftSlice` / `readInOrder`, the layer between a
// battery and a subpath. It lands on the ROOT subpath rather than a battery subpath
// because both `./resilience` and `./jev` import it, so it cannot live inside
// either one.
export * from "./compose";
export * from "./internal/persistence/durable-log/durable-effects";
export {
  logBirth,
  logLedger,
  logOwed,
  logRetainFrom,
  logState,
  logStepCount,
  logSteps,
  logUpdates,
  type StoredLogUpdate,
} from "./internal/persistence/durable-log/format";
export * from "./internal/persistence/durable-log/idempotent-effect";
export * from "./observability";
// `./pure` and `./subs` are no longer subpaths of their own (#51): the closing
// sweep pinned the export map to the public subpaths, and ADR 0016 moves parts
// rather than dropping them — so the whole runtime-free surface and the whole
// subscription-factory surface land here, on the root entry, as named exports.
// The runtime-free GUARANTEE still lives in `src/pure/`, which nothing outside
// it may import from; the subpath it used to have is what closed.
export * from "./pure";
export type {
  AnyCmdDef,
  BuiltinSub,
  BuiltinSubType,
  CellTable,
  CmdDef,
  CmdInput,
  CmdOf,
  CmdValue,
  DeclaredErrorsOf,
  DepKeyedSub,
  Dispose,
  ErrOf,
  ErrorsOf,
  ExhaustiveTransitions,
  Identity,
  Interpret,
  InterpretArg,
  InterpretCell,
  InterpretDetached,
  LoggedCmd,
  Machine,
  MachineShape,
  MalformedResult,
  NoCtx,
  OkOf,
  OkOfCmd,
  OutcomeHelpers,
  Owed,
  Port,
  PortEmitter,
  Reducer,
  RunHandlers,
  Settled,
  SettledErr,
  SettledOk,
  Sub,
  SubId,
  Subscribe,
  SubscribeArg,
  SyncReturn,
  Tagged,
  TaggedError,
  TimerDeps,
  TimerSub,
  Transitions,
  UpdateForm,
  Wired,
} from "./pure/core";
// Re-export the pure-core surface so the root `@demlik/tea` entry is unchanged
// (additive; the runtime-free guarantee lives in `src/pure/`).
export {
  AsyncSchemaError,
  // `acceptedTypes` answers about the state VALUE a caller holds, where
  // `acceptsOf` answers about a `state._tag` a tool already named. It is the
  // same reading a refusal carries — `lookupCell`'s miss arm calls it — so
  // asking first and dispatching-and-catching can never disagree.
  acceptedTypes,
  acceptsOf,
  applyCell,
  // The DEV-checked twin of `applyCell` (deepFreeze + assertPureResult around
  // the same cell lookup). A consumer driving its own fold — rather than `run`
  // — needs the checked step to get the purity invariants the kernel enforces
  // for itself; without it the choice is `applyCell` and no checking at all.
  applyCellChecked,
  Cmd,
  CmdNameCollisionError,
  describeMachine,
  detectUpdateForm,
  foldMsgs,
  // `foldMsgs` returns state only (ADR 0006). `foldUpdates` is the fold beneath
  // it and beneath `replay`, and it returns `{ state, cmds }` — the shape a
  // caller folding a log needs when it must also act on the emitted Cmds.
  foldUpdates,
  formOf,
  matchesIdentity,
  msgKeysOf,
  NoCellError,
  Outcome,
  OutcomeContractError,
  owed,
  structuralHash,
  subId,
  subIdOf,
  UndeclaredFailureError,
} from "./pure/core";
export * from "./runtime-types";

export {
  type DispatchOptions,
  type EventSourcedOptions,
  isLoggedStore,
  type LogAppend,
  type LogCommit,
  type LogConfirmation,
  type LogDisposition,
  type LogFailure,
  type LoggedStore,
  type LoggedTimer,
  type LogMessage,
  type LogRead,
  type LogRecord,
  type LogStep,
  type PersistedLogRecord,
} from "./runtime-types";
export * from "./subs";
