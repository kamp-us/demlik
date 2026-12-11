/**
 * @demlik/tea/agent — the model port and the brain call's Promise handler.
 *
 * `./call` is pure: it owns the brain call's slice and its `Cmd.define`d run
 * Cmd, and ships no engine code (ADR 0021). The agent is a Promise host —
 * `toMachine` hands its caller an `interpret` table and `defineAgent` runs
 * itself — so the one handler that actually invokes the model lives here:
 * {@link brainHandler}, which calls the model and returns the outcome of
 * parsing its answer.
 */

import { describeError } from "../describe-error";
import { Outcome } from "../index";
import { MsgType } from "../protocol";
import {
  type BrainOutputs,
  errorTypeOf,
  type LlmCall,
  type LlmOk,
  type LlmRunCmd,
} from "./call";
import {
  type AgentCompactErrMsg,
  type AgentCompactOkMsg,
  type AgentCompactRunCmd,
  COMPACTION_PURPOSE,
} from "./compaction";
import { agentTurnSchema } from "./types";

// An answer that is not a turn: the same name the kernel gives a result its
// schema refuses.
const MALFORMED = "malformed_result";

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
 * and return the outcome of parsing its answer as a turn, or a `port_rejected`
 * carrying the cause when anything on the way throws. The engine mints
 * `resilient_run_ok` / `resilient_run_err` from that outcome (ADR 0021), so the
 * agent's `succeed` / `fail` arms drive the retry loop.
 *
 * A malformed answer is a failure, never a corrupt success.
 */
export function brainHandler(model: AgentModel): (
  cmd: LlmRunCmd<"act">,
) => Promise<
  Outcome<
    LlmOk<"act", BrainOutputs>,
    {
      readonly _tag: "port_rejected";
      readonly cause: unknown;
      readonly reason: string;
      readonly type: string;
    }
  >
> {
  return async (cmd) => {
    // `reason` is the cause as text and `type` its class, both written here
    // because `cause` does not survive the log: an `Error` is `{}` once it has
    // been through JSON.
    const rejected = (cause: unknown, type: string) =>
      Outcome.err({
        _tag: "port_rejected" as const,
        cause,
        reason: describeError(cause),
        type,
      });
    let answer: unknown;
    try {
      answer = await model(cmd.input);
    } catch (cause) {
      return rejected(cause, errorTypeOf(cause));
    }
    try {
      const output = agentTurnSchema.parse(answer);
      return Outcome.ok({ key: cmd.key, purpose: "act", output });
    } catch (cause) {
      return rejected(cause, MALFORMED);
    }
  };
}

/**
 * The `compact_run` cell: one summarize attempt with the agent's own model. The
 * summary is the content of the turn the model answers with, and the usage and
 * model name it reported ride beside it for the trace. A throw, or an
 * answer that is not a turn, settles `compact_err`; the agent's reducer owns the
 * retry. `clock` stamps the settle.
 */
export function compactHandler(
  model: AgentModel,
  clock: () => number,
): (
  cmd: AgentCompactRunCmd,
) => Promise<AgentCompactOkMsg | AgentCompactErrMsg> {
  const failed = (
    cmd: AgentCompactRunCmd,
    cause: unknown,
    type: string,
  ): AgentCompactErrMsg => ({
    _tag: MsgType.CompactErr,
    key: COMPACTION_PURPOSE,
    ...(cmd.id === undefined ? {} : { id: cmd.id }),
    error: {
      key: COMPACTION_PURPOSE,
      purpose: COMPACTION_PURPOSE,
      reason: describeError(cause),
      error: cause,
      type,
    },
    at: clock(),
  });
  return async (cmd) => {
    let answer: unknown;
    try {
      answer = await model(cmd.input);
    } catch (cause) {
      return failed(cmd, cause, errorTypeOf(cause));
    }
    try {
      const turn = agentTurnSchema.parse(answer);
      return {
        _tag: MsgType.CompactOk,
        key: COMPACTION_PURPOSE,
        ...(cmd.id === undefined ? {} : { id: cmd.id }),
        result: {
          key: COMPACTION_PURPOSE,
          purpose: COMPACTION_PURPOSE,
          output: {
            summary: turn.content,
            ...(turn.usage === undefined ? {} : { usage: turn.usage }),
            ...(turn.model === undefined ? {} : { model: turn.model }),
          },
        },
        at: clock(),
      };
    } catch (cause) {
      return failed(cmd, cause, MALFORMED);
    }
  };
}
