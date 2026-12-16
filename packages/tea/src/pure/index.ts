/**
 * The client-safe barrel (ADR 0006, #213).
 *
 * The `/pure` SUBPATH closed in the #51 sweep and its parts moved onto the root
 * `@demlik/tea` entry (ADR 0016). What closed was the specifier; the boundary
 * this file names is unchanged and still enforced below.
 *
 * This is the surface for code that must NOT drag the runtime (`run`,
 * the host, `Store`, interpret, subscribe) into its bundle — the canonical
 * consumer is a client that folds Msgs through the server's reducer. Its import
 * graph is *provably* runtime-free: every module reachable from here lives in
 * the pure-core leaf (`./core`), and NEVER reaches the runtime root (`../index`). That boundary is not a tree-shaking accident — it
 * is enforced structurally by `pure/import-graph.test.ts`, which BFS-walks the
 * transitive imports and fails if `../index` ever appears.
 *
 * It re-exports the fold seam (`foldMsgs`) and the pure type vocabulary from
 * pure-core.
 */

export type {
  AnyCmdDef,
  BuiltinSub,
  BuiltinSubType,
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
} from "./core";
// The client-prediction fold seam + the pure type vocabulary (ADR 0006).
// `structuralHash` rides along because it IS pure — the dep-keyed Sub id and
// the identity comparison are both derived from it, and a client-safe consumer
// that folds a machine needs the same key rendering the kernel uses.
export {
  AsyncSchemaError,
  // `acceptedTypes` answers about the state VALUE a caller holds, where
  // `acceptsOf` answers about a `state._tag` a tool already named. It is the
  // same reading the refusal carries — `lookupCell`'s miss arm calls it.
  acceptedTypes,
  acceptsOf,
  Cmd,
  CmdNameCollisionError,
  type DeliveryId,
  deliveryIdOf,
  describeMachine,
  detectUpdateForm,
  foldMsgs,
  formOf,
  matchesIdentity,
  NoCellError,
  Outcome,
  OutcomeContractError,
  owed,
  structuralHash,
  subId,
  subIdOf,
  UndeclaredFailureError,
} from "./core";
