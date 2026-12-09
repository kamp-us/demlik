/**
 * @demlik/tea/agent — the model port and the brain call's Promise handler.
 *
 * `../internal/llm-call` is pure: it owns the brain call's slice, its
 * `Cmd.define`d run Cmd and the parse that turns a model's answer into that
 * Cmd's outcome, and it ships no engine code (ADR 0021). The agent is a Promise
 * host — `toMachine` hands its caller an `interpret` table and `defineAgent`
 * runs itself — so the one handler that actually invokes the model lives here:
 * {@link brainHandler}, which calls the model and returns the outcome
 * `llm.decode` builds.
 */

import { describeError } from "../describe-error";
import type { Outcome } from "../index";
import type {
  createLlmCall,
  LlmCall,
  LlmOk,
  LlmRejected,
  LlmRunCmd,
} from "../internal/llm-call";
import { MsgType } from "../protocol";
import {
  type AgentCompactErrMsg,
  type AgentCompactOkMsg,
  type AgentCompactRunCmd,
  COMPACTION_PURPOSE,
} from "./compaction";
import { type AgentTurn, agentTurnSchema } from "./types";

/** The one brain call's output, keyed by its purpose. */
type BrainOutputs = { readonly act: AgentTurn };

/**
 * The model the user supplies: one async function from the messages the model
 * reads to its answer. The agent validates the answer, so a malformed one is
 * the run's `llm` failure, never a corrupt success.
 *
 * `T` is the answer type — for the agent, an `AgentTurn`.
 */
export type PlainModel<Msg, T = unknown> = (
  messages: readonly Msg[],
) => Promise<T>;

/**
 * The model the core calls: the whole request in, the model's raw answer out.
 * The core never reads the request's `payload`; whoever builds the agent turns
 * it into messages inside this function, which is why the core has no message
 * type. The brain and the summarize call both go through it, told apart by the
 * request's `purpose`.
 */
export type AgentModel = (call: LlmCall<string>) => Promise<unknown>;

/**
 * The brain call's `resilient_run` handler: invoke the model with the request
 * and return the outcome `llm.decode` builds from its answer —
 * `llm.rejected(cause)` when anything on the way throws. The engine mints
 * `resilient_run_ok` / `resilient_run_err` from that outcome (ADR 0021), so the
 * agent's `succeed` / `fail` arms drive the inherited retry loop.
 *
 * `decode` validates the answer against the purpose's schema, so a malformed
 * structured response is a failure, never a corrupt success.
 */
export function brainHandler(
  llm: ReturnType<typeof createLlmCall<"act", BrainOutputs>>,
  model: AgentModel,
): (
  cmd: LlmRunCmd<"act">,
) => Promise<Outcome<LlmOk<"act", BrainOutputs>, LlmRejected>> {
  return async (cmd) => {
    try {
      return llm.decode(cmd, await model(cmd.input));
    } catch (cause) {
      return llm.rejected(cause);
    }
  };
}

/**
 * The `compact_run` cell: one summarize attempt with the agent's own model. The
 * summary is the content of the turn the model answers with. A throw, or an
 * answer that is not a turn, settles `compact_err`; the agent's reducer owns the
 * retry. `clock` stamps the settle.
 */
export function compactHandler(
  model: AgentModel,
  clock: () => number,
): (
  cmd: AgentCompactRunCmd,
) => Promise<AgentCompactOkMsg | AgentCompactErrMsg> {
  return async (cmd) => {
    try {
      const turn = agentTurnSchema.parse(await model(cmd.input));
      return {
        _tag: MsgType.CompactOk,
        key: COMPACTION_PURPOSE,
        result: {
          key: COMPACTION_PURPOSE,
          purpose: COMPACTION_PURPOSE,
          output: { summary: turn.content },
        },
        at: clock(),
      };
    } catch (cause) {
      return {
        _tag: MsgType.CompactErr,
        key: COMPACTION_PURPOSE,
        error: {
          key: COMPACTION_PURPOSE,
          purpose: COMPACTION_PURPOSE,
          reason: describeError(cause),
          error: cause,
        },
        at: clock(),
      };
    }
  };
}
