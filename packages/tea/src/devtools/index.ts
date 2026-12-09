/**
 * @packageDocumentation
 * @demlik/tea/devtools — debugging tools for tea machines. They read only what
 * tea already publishes: Msgs are data and update cells are pure.
 *
 * - `toMermaid` draws a machine's states and transitions by running its pure
 *   update cells on sample states.
 * - `diffState` and `formatDiff` list every cell two States differ at.
 *
 * The React views are on `@demlik/tea/devtools/react`, styled by
 * `@demlik/tea/devtools/styles.css`.
 */

export {
  type MachineVizOptions,
  safeId,
  safeLabel,
  toMermaid,
} from "./machine-viz";
export { diffState, formatDiff, type StateChange } from "./state-diff";
