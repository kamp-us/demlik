/**
 * The built-in Sub runners in their plain shape, the Promise engine's (#270
 * R1.1). A machine declares a built-in Sub by type alone — `{ _tag: "timer", deps:
 * (s) => ({ ms, msg }) }` — and `run` starts it with the runner here unless
 * `subscribe` names one of the same type, which replaces it (#270 R2.1). `/react`
 * reads them too, because a hidden component's built-in Sub has to stop as well.
 */

import type { BuiltinSubType, Dispose, TimerSub } from "../../pure/core";

/** An absolute deadline carried by a timer, such as a classifier window. */
export function timerDeadline(deps: object): number | undefined {
  return "deadlineAtMs" in deps && typeof deps.deadlineAtMs === "number"
    ? deps.deadlineAtMs
    : undefined;
}

/**
 * `timer`: dispatch `deps.msg` once, at its absolute deadline or after its
 * relative delay. The engine restarts it when deps change and clears it on stop.
 */
function timer<M>(
  sub: TimerSub<M>,
  _ctx: unknown,
  dispatch: (msg: M) => void,
): Dispose {
  const { ms, msg } = sub.deps;
  const deadlineAtMs = timerDeadline(sub.deps);
  const delay =
    deadlineAtMs === undefined ? ms : Math.max(0, deadlineAtMs - Date.now());
  const handle = setTimeout(() => dispatch(msg), delay);
  return () => clearTimeout(handle);
}

/** Every built-in runner, keyed by the Sub type it runs. */
export const builtinRunners = { timer } as const satisfies Record<
  BuiltinSubType,
  unknown
>;
