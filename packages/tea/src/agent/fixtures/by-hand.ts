/**
 * An agent folded by hand, the way the engine folds it, for the tests that
 * deliver a Msg a run has already moved past (a late answer, a duplicate, a
 * timer that outlived its run).
 *
 * Every Msg goes through the machine's own `update` and `identity` (`applyCell`
 * asks both, as `run` does), and every applied transition is shown to the event
 * projector. The Msgs are built from the Cmds the agent emitted, so a test never
 * spells a call's id: it answers the call it was handed.
 */

import { z } from "zod";
import { applyCell, matchesIdentity } from "../../index";
import { retryTimerId } from "../../internal/call-slice";
import { COMPACTION_PURPOSE } from "../compaction";
import { createAgent } from "../create-agent";
import {
  type AgentCompactErrMsg,
  type AgentCompactOkMsg,
  type AgentCompactRunCmd,
  type AgentEvent,
  type AgentLlmErrMsg,
  type AgentLlmOkMsg,
  type AgentLlmRunCmd,
  type AgentMachineMsg,
  type AgentState,
  type AgentTurn,
  type ToolCall,
  tool,
  toolRouter,
} from "../index";

const search = tool(
  "search",
  {
    description: "Look a phrase up.",
    input: z.object({ q: z.string() }),
    ok: z.string(),
    err: [],
  },
  async ({ q }, _ctx, { ok }) => ok(`found:${q}`),
);
export const tools = toolRouter([search]);
export type Tools = typeof search;
export type S = AgentState<string>;
export type SearchCmd = ReturnType<typeof search>;
export type Msg =
  | AgentMachineMsg
  | ReturnType<typeof toolOk>
  | ReturnType<typeof toolErr>;

export const call = (callId: string): ToolCall => ({
  callId,
  name: "search",
  args: { q: callId },
});

/** A turn that asks for two tools, `t<turn>a` and `t<turn>b`. */
export const ask = (turn: number): AgentTurn => ({
  content: `turn ${turn}`,
  toolCalls: [call(`t${turn}a`), call(`t${turn}b`)],
});
export const answer = (content: string): AgentTurn => ({
  content,
  toolCalls: [],
});

/**
 * A tool answer whose Cmd names no turn: what a Msg written by hand looks like,
 * and what a log from before calls carried an identity holds. The agent never
 * issues such a Cmd, so a run takes no answer that carries one.
 */
export const unaddressedTool = (callId: string, at: number) => ({
  _tag: "search_ok" as const,
  cmd: tools.toolOf(call(callId)) as ReturnType<typeof search>,
  value: `found:${callId}`,
  at,
});

/**
 * The Msg the engine mints when the tool behind `cmd` answers `value`. It is
 * built from the Cmd the agent emitted, so it carries whatever that Cmd names.
 */
export const toolOk = (cmd: SearchCmd, value: string, at: number) => ({
  _tag: "search_ok" as const,
  cmd,
  value,
  at,
});

/** The Msg the engine mints when the tool behind `cmd` throws `message`. */
export const toolErr = (cmd: SearchCmd, message: string, at: number) => ({
  _tag: "search_err" as const,
  cmd,
  error: { _tag: "thrown" as const, message },
  at,
});

/** The Msg the engine mints when the brain handler answers `cmd` with `output`. */
export const brainOk = (
  cmd: AgentLlmRunCmd,
  output: AgentTurn,
  at: number,
): AgentLlmOkMsg => ({
  _tag: "resilient_run_ok",
  cmd: { ...cmd, input: { ...cmd.input, payload: null } },
  value: { key: "act", purpose: "act", output },
  at,
});

/** The Msg the engine mints when the brain handler fails `cmd`. */
export const brainErr = (
  cmd: AgentLlmRunCmd,
  cause: unknown,
  at: number,
): AgentLlmErrMsg => ({
  _tag: "resilient_run_err",
  cmd: { ...cmd, input: { ...cmd.input, payload: null } },
  error: { _tag: "port_rejected", cause },
  at,
});

export const compactOk = (
  cmd: AgentCompactRunCmd,
  summary: string,
  at: number,
): AgentCompactOkMsg => ({
  _tag: "compact_ok",
  key: COMPACTION_PURPOSE,
  id: cmd.id,
  result: {
    key: COMPACTION_PURPOSE,
    purpose: COMPACTION_PURPOSE,
    output: { summary },
  },
  at,
});

export const compactErr = (
  cmd: AgentCompactRunCmd,
  reason: string,
  at: number,
): AgentCompactErrMsg => ({
  _tag: "compact_err",
  key: COMPACTION_PURPOSE,
  id: cmd.id,
  error: {
    key: COMPACTION_PURPOSE,
    purpose: COMPACTION_PURPOSE,
    reason,
    error: reason,
  },
  at,
});

/** The retry timer's Msg for `key`, due at `atMs`. */
export const retryTimer = (
  key: string,
  wait: { retryAtMs: number; waitSequence?: number },
) => ({
  _tag: "deadline_exceeded" as const,
  id: retryTimerId(key, wait.waitSequence),
  atMs: wait.retryAtMs,
});

export const retry = {
  baseMs: 100,
  factor: 2,
  capMs: 10_000,
  maxAttempts: 5,
  jitter: "full" as const,
};

type Config = Partial<Parameters<typeof createAgent<Tools>>[0]>;

export function drive(config: Config = {}) {
  const agent = createAgent<Tools>({
    model: async () => answer("unused"),
    tools,
    ...config,
  });
  const { machine, events } = agent.toMachine();
  let state: S = agent.init();
  let at = 0;
  const seen: AgentEvent<string>[] = [];
  /** Every tool Cmd the run has issued, oldest first. */
  const issuedTools: SearchCmd[] = [];
  return {
    agent,
    machine,
    get state() {
      return state;
    },
    /** Time moves on by one tick per call, unless a test names a time itself. */
    tick: () => ++at,
    /**
     * Fold `msg`; the Cmds it emitted and the public events it projected. A Msg
     * the machine's `identity` drops is no transition under `run`, so it is not
     * shown to the projector either.
     */
    send(msg: Msg) {
      const applied = matchesIdentity(machine.identity, state, msg as never);
      const [next, cmds] = applyCell<S, Msg, never>(
        machine as never,
        state,
        msg,
      );
      state = next;
      const projected = applied ? events(msg as never, state) : [];
      seen.push(...projected);
      issuedTools.push(...toolCmdsOf(cmds));
      return { cmds: cmds as readonly unknown[], events: projected };
    },
    /**
     * The answer to the tool `callId` the run last asked for, from the Cmd it
     * issued, so it names the turn that asked. Throws when no such tool was asked.
     */
    settledTool(callId: string, at: number) {
      const cmd = issuedTools.filter((c) => c.callId === callId).at(-1);
      if (cmd === undefined) throw new Error(`${callId} was never asked for`);
      return toolOk(cmd, `found:${callId}`, at);
    },
    seen,
  };
}

export type Driven = ReturnType<typeof drive>;

export const start = (run: Driven, runId: string, at = run.tick()) =>
  run.send({ _tag: "agent_start", runId, at });

const isBrain = (c: unknown): c is AgentLlmRunCmd =>
  (c as { _tag?: string })._tag === "resilient_run";
const isCompact = (c: unknown): c is AgentCompactRunCmd =>
  (c as { _tag?: string })._tag === "compact_run";
const isSearch = (c: unknown): c is SearchCmd =>
  (c as { _tag?: string })._tag === "search";

/** The tool Cmds among `cmds`, in the order the agent issued them. */
export const toolCmdsOf = (cmds: readonly unknown[]): SearchCmd[] =>
  cmds.filter(isSearch);

/** The brain call among `cmds`; throws when there is none. */
export const brainCmdOf = (cmds: readonly unknown[]): AgentLlmRunCmd => {
  const found = cmds.find(isBrain);
  if (found === undefined) throw new Error("no brain call was issued");
  return found;
};

/** The summary call among `cmds`; throws when there is none. */
export const compactCmdOf = (cmds: readonly unknown[]): AgentCompactRunCmd => {
  const found = cmds.find(isCompact);
  if (found === undefined) throw new Error("no compaction call was issued");
  return found;
};

/** Everything of a state a late Msg could change, minus the one-transition outbox. */
export const settledView = (s: S) => ({ ...s, lifecycle: [] });

/**
 * Run `turns` tool turns of a run `run-1`. Returns every brain call issued so
 * far, in order (the last is the one in flight, unless the run ended at the
 * turn boundary), and the Cmds the final settle emitted.
 */
export function advance(run: Driven, turns: number) {
  const issued: AgentLlmRunCmd[] = [];
  let last: readonly unknown[] = [];
  const note = (cmds: readonly unknown[]) => {
    last = cmds;
    const found = cmds.find(isBrain);
    if (found !== undefined) issued.push(found);
  };
  note(start(run, "run-1", 0).cmds);
  for (let turn = 0; turn < turns; turn++) {
    const cmd = issued.at(-1);
    if (cmd === undefined) throw new Error("no brain call in flight");
    run.send(brainOk(cmd, ask(turn), run.tick()));
    run.send(run.settledTool(`t${turn}a`, run.tick()));
    note(run.send(run.settledTool(`t${turn}b`, run.tick())).cmds);
  }
  return { issued, last };
}
