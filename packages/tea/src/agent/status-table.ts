/**
 * @demlik/tea/agent — what each {@link AgentStatus} kind means for a run's life.
 *
 * NOT part of the public `./agent` barrel: `createAgent` reads it for
 * `isSettled`, every verb's settled guard and the domain-slice refusal,
 * `defineAgent` reads it to choose between `agent_start` and `agent_boot` and to
 * decide when its drive is over, `agentEvents` reads it for `RunDone`, and
 * `@demlik/tea/do` reads it to choose whether a cold wake dispatches `agent_boot`
 * and what `host.result()` answers. One table answers all of them, so no two of
 * them can disagree about a run.
 */

import { COMPACTION_PURPOSE } from "./compaction";
import {
  type AgentEndedStatus,
  type AgentState,
  type AgentStatus,
  type Awaiting,
  type Conversation,
  status,
} from "./types";

/**
 * One row per {@link AgentStatus} kind, with every question a reader asks of it.
 *
 * - `midRun`: a restored run is mid-flight, so its outstanding model call,
 *   compaction or tool calls are reissued by `agent_boot`. `running` is in the
 *   table because a run lost during its model call or its compaction restores
 *   as `running`, with those calls still owed.
 * - `ended`: the run has ended. `failed` is a row because a run a guard stopped
 *   (`maxTurns`, `maxElapsedMs`, an exhausted brain retry) ends `failed` with
 *   `run.phase` still `running`, and `cancelled` is one because a stop the caller
 *   asked for is an ending too. Typed so it can be `true` only on the kinds
 *   {@link AgentEndedStatus} names.
 *
 * `satisfies` makes a new status kind a compile error here, and a new question
 * is a new column, not a new table.
 */
const KIND = {
  idle: { midRun: false, ended: false },
  running: { midRun: true, ended: false },
  suspended: { midRun: true, ended: false },
  done: { midRun: false, ended: true },
  failed: { midRun: false, ended: true },
  cancelled: { midRun: false, ended: true },
} satisfies {
  readonly [K in AgentStatus["kind"]]: {
    readonly midRun: boolean;
    readonly ended: K extends AgentEndedStatus["kind"] ? true : false;
  };
};

/** Whether this status is one a run can end on. PURE. */
function isEndedStatus(s: AgentStatus): s is AgentEndedStatus {
  return KIND[s.kind].ended;
}

/**
 * The ending a run has reached, or `null` while it is live. Reads `status`, which
 * already puts a failure annotation ahead of the run phase, so a guard-stopped
 * run reads `failed`. PURE.
 */
export function endedStatus<R>(state: AgentState<R>): AgentEndedStatus | null {
  const s = status(state);
  return isEndedStatus(s) ? s : null;
}

/**
 * Whether the run has ended: done, failed (either failure channel) or cancelled.
 * This is the predicate a host hands the engine as `terminal`, and every verb's
 * settled guard. PURE.
 */
export function isSettled<R>(state: AgentState<R>): boolean {
  return endedStatus(state) !== null;
}

/**
 * Whether a restored agent Model is mid-flight and `agent_boot` reissues its one
 * outstanding operation. Reads `status`, which already puts a failure annotation
 * ahead of the run phase. An `agent_start`
 * for such a run would mint a new `runId` and a fresh conversation over the work
 * already done, which is a restart, and neither host ever restarts a run it
 * restored. PURE.
 */
export function isMidRun<R>(state: AgentState<R>): boolean {
  return KIND[status(state).kind].midRun;
}

/** The narrowed `awaiting` variant for a given `kind`. */
export type AwaitingOf<K extends Awaiting["kind"]> = Extract<
  Awaiting,
  { kind: K }
>;

/**
 * The stale-settle guard shared by the awaiting-scoped verbs (`turn` /
 * `settleTool` / `compactOk` / `compactErr`): return the live conversation
 * ALREADY narrowed to the given `awaiting.kind`, or `null` when the verb must
 * no-op — the run is settled, there is no conversation, or it is awaiting
 * something else (a stale settle after boot / advance). Collapses the
 * `isSettled → conv === null → awaiting.kind` triple that recurred verbatim
 * across the four verbs; each caller supplies its own no-op return. PURE.
 */
export function requireAwaiting<R, K extends Awaiting["kind"]>(
  s: AgentState<R>,
  kind: K,
): (Conversation<R> & { readonly awaiting: AwaitingOf<K> }) | null {
  if (isSettled(s)) return null;
  const conv = s.conversation;
  if (conv === null || conv.awaiting.kind !== kind) return null;
  return conv as Conversation<R> & { readonly awaiting: AwaitingOf<K> };
}

/** Whether the pending model call is waiting for its saved retry deadline. */
export function isAwaitingRetry<R>(state: AgentState<R>): boolean {
  const awaiting = state.conversation?.awaiting.kind;
  return (
    (awaiting === "llm" &&
      state.resilience.calls.act?.phase === "waiting_retry") ||
    (awaiting === "compacting" &&
      state.compaction.calls[COMPACTION_PURPOSE]?.phase === "waiting_retry")
  );
}
