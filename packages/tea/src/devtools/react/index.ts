/**
 * @packageDocumentation
 * @demlik/tea/devtools/react — React views over a tea run. Import
 * `@demlik/tea/devtools/styles.css` once for their look.
 *
 * - `useMsgHistory(runtime)` records every Msg the run folds, through its
 *   `observe`; `<MsgLog history>` lists them.
 * - `<StateInspector state>` shows a State as JSON and flashes when `flashKey`
 *   changes.
 * - `<StateDiff expected actual>` lists every cell two States differ at.
 *
 * `StateInspector`, `StateDiff` and `MsgLog` take State and rows as props, so
 * they show whatever you hold. `useMsgHistory` is the one that needs a run: it
 * reads `observe` on a run you started with `run(...)`, the one you also hand
 * `useRuntime`. `useMachine` keeps its run to itself, so it gives `useMsgHistory`
 * nothing to read.
 */

export { MsgLog, type MsgLogEntry, type MsgLogProps } from "./msg-log";
export { StateDiff, type StateDiffProps } from "./state-diff-view";
export { StateInspector, type StateInspectorProps } from "./state-inspector";
export {
  type ObservedRun,
  type UseMsgHistoryOpts,
  useMsgHistory,
} from "./use-msg-history";
