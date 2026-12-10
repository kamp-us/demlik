import { applyCell, type Machine, type Reducer } from "@demlik/tea";
import {
  type AgentMessage,
  type AgentTurn,
  compactionSummarySchema,
  type DefinedAgentCmd,
  type DefinedAgentState,
  defineAgent,
  isAgentTurn,
  status,
} from "@demlik/tea/agent";
import { type Msg, type SearchPort, search } from "./source";

export interface Ports extends SearchPort {
  readonly model: (turn: number) => Promise<unknown>;
  readonly summarize: (payload: unknown) => Promise<unknown>;
  readonly now: () => number;
}

export const MAX_MODEL_TURNS = 32;

/** What the agent is told to do; a call without it is the summarize call. */
const INSTRUCTIONS =
  "Investigate the case: read one source per turn, then conclude.";
const INPUT = "Reopen investigation 593.";

/** The highest source number the visible transcript has asked for, or 0. */
function lastSearched(messages: readonly AgentMessage[]): number {
  let last = 0;
  for (const message of messages) {
    if (message.role !== "assistant") continue;
    for (const call of message.toolCalls) {
      const turn = (call.args as { readonly turn?: unknown }).turn;
      if (typeof turn === "number" && turn > last) last = turn;
    }
  }
  return last;
}

export function investigation(ports: Ports) {
  // The agent summarizes with its own model, so the scripted model answers both
  // calls. The next turn is read off the transcript: compaction keeps the most
  // recent turn, so the last search it asked for is always visible.
  const model = async (
    messages: readonly AgentMessage[],
  ): Promise<AgentTurn> => {
    try {
      const [head] = messages;
      if (head?.role !== "system" || head.content !== INSTRUCTIONS) {
        const { summary } = compactionSummarySchema.parse(
          await ports.summarize(messages),
        );
        return { content: summary, toolCalls: [] };
      }
      const turn = await ports.model(lastSearched(messages));
      if (!isAgentTurn(turn)) throw new Error("the model sent no turn");
      return turn;
    } catch (error) {
      throw new Error(reason(error));
    }
  };
  const agent = defineAgent({
    model,
    tools: [search],
    instructions: INSTRUCTIONS,
    maxTurns: MAX_MODEL_TURNS,
    compaction: { compactWhen: (f) => f.turns >= 6, keepTurns: 1 },
  });
  const wired = agent.machine(INPUT);

  type Model = DefinedAgentState<typeof search>;
  type Cmd = DefinedAgentCmd<typeof search>;
  type Sub = Parameters<typeof wired.subscribe.deadline>[0];
  type State = {
    readonly agent: Model;
    readonly msg: Msg | null;
    readonly revision: number;
  };
  const init = (): Model => wired.machine.init(null, ports)[0];
  // The agent's one Sub: its deadlines (the watchdog and any retry backoff).
  const deadlines = wired.machine.subs?.find((sub) => sub._tag === "deadline");
  if (deadlines?._tag !== "deadline") throw new Error("no deadline Sub");
  const step = (state: State, msg: Msg): readonly [State, readonly Cmd[]] => {
    const [next, cmds] = applyCell<Model, Msg, Cmd>(
      wired.machine,
      state.agent,
      msg,
    );
    return [{ agent: next, msg, revision: state.revision + 1 }, cmds];
  };
  // Every Msg the agent folds is stepped and kept, whatever its tag.
  const update = Object.fromEntries(
    Object.keys(wired.machine.update).map((tag) => [tag, step]),
  ) as Reducer<State, Msg, Cmd>;
  const machine: Machine<State, Msg, Cmd, Sub, Ports> = {
    init: (loaded) => [
      {
        agent: loaded?.agent ?? init(),
        msg: null,
        revision: loaded?.revision ?? 0,
      },
      [],
    ],
    update,
    cmds: wired.machine.cmds,
    subs: [{ _tag: "deadline", deps: (state) => deadlines.deps(state.agent) }],
  };
  return {
    init,
    isSettled: (model: Model) =>
      ["done", "failed", "cancelled"].includes(status(model).kind),
    machine,
    interpret: wired.interpret,
    subscribe: wired.subscribe,
    events: wired.events,
  };
}

export function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
