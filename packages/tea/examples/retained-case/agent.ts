import { applyCell, type Machine, type Reducer } from "@demlik/tea";
import {
  compactionSummarySchema,
  createAgent,
  type Schema,
  type ToolCall,
} from "@demlik/tea/agent";
import {
  type Evidence,
  evidenceSchema,
  type Msg,
  requestSchema,
  type Search,
  searchArgsSchema,
} from "./source";

export interface Ports {
  readonly model: (turn: number) => Promise<unknown>;
  readonly search: (turn: number) => Promise<unknown>;
  readonly summarize: (payload: unknown) => Promise<unknown>;
  readonly now: () => number;
}

export const MAX_MODEL_TURNS = 32;

/**
 * What the scripted model is sent: the next turn's number, or — for a
 * compaction — the turns to summarize.
 */
type Request = { readonly turn: number } | { readonly fold: unknown };

export function investigation(ports: Ports) {
  // The agent summarizes with its own model, so the scripted model answers
  // both kinds of request. A summary comes back as a turn's content.
  const answer = async (request: Request): Promise<unknown> => {
    if ("fold" in request) {
      const { summary } = compactionSummarySchema.parse(
        await ports.summarize(request.fold),
      );
      return { content: summary, toolCalls: [] };
    }
    return ports.model(requestSchema.parse(request).turn);
  };
  const agent = createAgent<Evidence, Search, Request>({
    model: () => ({
      withStructuredOutput<T>(schema: Schema<T>) {
        return {
          invoke: async (messages: readonly Request[]) => {
            try {
              const [request] = messages;
              if (request === undefined) throw new Error("no request");
              return schema.parse(await answer(request));
            } catch (error) {
              throw reason(error);
            }
          },
        };
      },
    }),
    payloadOf: (conversation) => ({ turn: conversation.turnCount }),
    loadMessages: async (call) => [requestSchema.parse(call.payload)],
    toolOf: (call: ToolCall): Search => ({ _tag: "search", ...call }),
    maxTurns: MAX_MODEL_TURNS,
    rng: () => 0,
    compaction: {
      planCompaction: (conversation) =>
        conversation.turns.length >= 6 ? 5 : 0,
      payloadOf: (conversation, folding) => ({
        turns: conversation.turns.slice(0, folding),
      }),
      loadMessages: async (call) => [{ fold: call.payload }],
    },
  });

  const wired = agent.toMachine<Ports>({
    toolInterpret: {
      search: async (cmd, ctx) => {
        try {
          const { turn } = searchArgsSchema.parse(cmd.args);
          const result = evidenceSchema.parse(await ctx.search(turn));
          return {
            _tag: "agent_tool_ok",
            callId: cmd.callId,
            result,
            at: ctx.now(),
          };
        } catch (error) {
          return {
            _tag: "agent_tool_err",
            callId: cmd.callId,
            reason: reason(error),
            at: ctx.now(),
          };
        }
      },
    },
    clock: ports.now,
  });

  type Model = ReturnType<typeof agent.init>;
  type Cmd =
    | Parameters<typeof wired.interpret.search>[0]
    | Parameters<typeof wired.interpret.compact_run>[0]
    | Parameters<typeof wired.interpret.resilient_run>[0];
  type Sub = Parameters<typeof wired.subscribe.deadline>[0];
  type State = {
    readonly agent: Model;
    readonly msg: Msg | null;
    readonly revision: number;
  };
  const step = (state: State, msg: Msg): readonly [State, readonly Cmd[]] => {
    const [next, cmds] = applyCell<Model, Msg, Cmd>(
      wired.machine,
      state.agent,
      msg,
    );
    return [{ agent: next, msg, revision: state.revision + 1 }, cmds];
  };
  const update: Reducer<State, Msg, Cmd> = {
    agent_start: step,
    agent_boot: step,
    agent_cancel: step,
    agent_tool_ok: step,
    agent_tool_err: step,
    resilient_run_ok: step,
    resilient_run_err: step,
    compact_ok: step,
    compact_err: step,
    deadline_exceeded: step,
  };
  const machine: Machine<State, Msg, Cmd, Sub, Ports> = {
    init: (loaded) => [
      {
        agent: loaded?.agent ?? agent.init(),
        msg: null,
        revision: loaded?.revision ?? 0,
      },
      [],
    ],
    update,
    cmds: wired.machine.cmds,
    subs: [{ _tag: "deadline", deps: (state) => agent.subs(state.agent) }],
  };
  return {
    agent,
    machine,
    interpret: wired.interpret,
    subscribe: wired.subscribe,
  };
}

export function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
