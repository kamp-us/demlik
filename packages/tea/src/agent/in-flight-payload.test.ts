/**
 * An in-flight model or compaction call keeps no copy of the conversation on
 * the Model. The resilient slices keep its input with `payload: null`; the
 * agent rebuilds the payload from the state and attaches it to the run Cmd it
 * emits, on the first attempt, on a retry and on a boot re-fire. While the call
 * is in flight no Msg changes the stage, the conversation or the instructions,
 * so every re-send carries the payload the first attempt sent.
 */

import { describe, expect, it } from "vitest";
import {
  type AgentCompactErrMsg,
  type AgentLlmErrMsg,
  type AgentTurn,
  agentEvents,
  COMPACTION_PURPOSE,
  createAgent,
  type Schema,
  type ToolCall,
} from "./index";

type Stage = "plan" | "act";
type Purpose = "plan_turn" | "act_turn";

interface Outputs extends Record<Purpose, unknown> {
  readonly plan_turn: AgentTurn;
  readonly act_turn: AgentTurn;
}

const turnSchema: Schema<AgentTurn> = { parse: (v) => v as AgentTurn };
const schemas = { plan_turn: turnSchema, act_turn: turnSchema } as const;
const turnOf = (stage: Stage | undefined): Purpose =>
  stage === "act" ? "act_turn" : "plan_turn";

type ToolCmd = { readonly _tag: "run_tool" } & ToolCall;

const payloadOf = (
  stage: Stage | undefined,
  conversation: { readonly turns: readonly unknown[] },
  instructions: string | null,
) => ({ stage, turns: conversation.turns.length, instructions });

const CORE = {
  stages: ["plan", "act"],
  model: () => ({
    withStructuredOutput<T>(_s: Schema<T>) {
      return { invoke: async () => ({}) as T };
    },
  }),
  schemas,
  retry: {
    baseMs: 100,
    factor: 2,
    capMs: 10_000,
    maxAttempts: 3,
    jitter: "none",
  },
  turnOf,
  toolOf: (call: ToolCall): ToolCmd => ({ _tag: "run_tool", ...call }),
  payloadOf,
  rng: () => 0,
} as const;

const makeAgent = () =>
  createAgent<Stage, Purpose, Outputs, string, ToolCmd>(CORE);

const makeCompactingAgent = (fold: number) =>
  createAgent<Stage, Purpose, Outputs, string, ToolCmd>({
    ...CORE,
    compaction: {
      planCompaction: (c) => (c.turns.length >= fold ? fold : 0),
      payloadOf: (c, folding) => ({ folding, turns: c.turns.length }),
    },
  });

const turnWith = (callId: string): AgentTurn => ({
  content: "thinking",
  toolCalls: [{ callId, name: "look", args: {} }],
});

const brainErr = (at: number): AgentLlmErrMsg<Purpose> => ({
  _tag: "resilient_run_err",
  cmd: {
    _tag: "resilient_run",
    key: "plan_turn",
    input: { purpose: "plan_turn", model: null, payload: null },
  },
  error: { _tag: "port_rejected", cause: "503" },
  at,
});

const payloadsOf = (cmds: readonly unknown[]) =>
  cmds.map((cmd) => (cmd as { input: { payload: unknown } }).input.payload);

describe("an in-flight brain call", () => {
  it("keeps no payload on the Model; the run Cmd it emits carries it", () => {
    const agent = makeAgent();
    const [s, cmds] = agent.start(agent.init(), "r", 0);
    expect(s.resilience.calls.plan_turn).toMatchObject({
      phase: "running",
      input: { purpose: "plan_turn", payload: null },
    });
    expect(payloadsOf(cmds)).toEqual([
      { stage: "plan", turns: 0, instructions: null },
    ]);
  });

  it("re-sends the first attempt's payload on a retry and on a boot re-fire", () => {
    const agent = makeAgent();
    let [s, first] = agent.start(agent.init(), "r", 0);
    [s, first] = agent.turn(s, turnWith("a"), 1);
    [s, first] = agent.toolOk(s, "a", "ra", 2);
    const sent = payloadsOf(first);
    expect(sent).toEqual([{ stage: "plan", turns: 1, instructions: null }]);

    [s] = agent.fail(s, brainErr(3), 3);
    expect(s.resilience.calls.plan_turn).toMatchObject({
      phase: "waiting_retry",
      input: { payload: null },
    });
    const [retried, again] = agent.onTimer(s, {
      _tag: "deadline_exceeded",
      id: "resilient:retry:plan_turn",
      atMs: 200,
    });
    expect(payloadsOf(again)).toEqual(sent);
    expect(retried.resilience.calls.plan_turn).toMatchObject({
      phase: "running",
      input: { payload: null },
    });

    const [, rebooted] = agent.boot(retried, 300);
    expect(payloadsOf(rebooted)).toEqual(sent);
  });

  it("re-sends the first attempt's payload on a retry that fires after the run ended", () => {
    const agent = makeAgent();
    let [s, first] = agent.start(agent.init(), "r", 0);
    [s] = agent.fail(s, brainErr(1), 1);
    const ended = {
      ...s,
      run: {
        ...s.run,
        phase: "failed",
        failure: { reason: "deadline", at: 2 },
      },
    } as typeof s;
    expect(agent.isSettled(ended)).toBe(true);
    const [, again] = agent.onTimer(ended, {
      _tag: "deadline_exceeded",
      id: "resilient:retry:plan_turn",
      atMs: 200,
    });
    expect(again).toHaveLength(1);
    expect(payloadsOf(again)).toEqual(payloadsOf(first));
  });

  it("projects BrainStarted with the payload rebuilt by the agent's payloadOf", () => {
    const agent = makeAgent();
    const [s] = agent.start(agent.init(), "r", 0);
    const msg = { _tag: "agent_start", runId: "r", at: 0 } as const;
    const started = (payload: typeof payloadOf | undefined) =>
      agentEvents<Stage, Purpose, Outputs, string>(
        payload === undefined ? {} : { payloadOf: payload },
      )(msg, s).find((event) => event._tag === "BrainStarted");
    expect(started(payloadOf)).toMatchObject({
      payload: { stage: "plan", turns: 0, instructions: null },
    });
    expect(started(undefined)).toMatchObject({ payload: null });
  });
});

describe("an in-flight compaction call", () => {
  it("keeps no payload on the Model and re-sends the same payload on a retry and a boot", () => {
    const agent = makeCompactingAgent(2);
    let [s] = agent.start(agent.init(), "r", 0);
    [s] = agent.turn(s, turnWith("a"), 1);
    [s] = agent.toolOk(s, "a", "ra", 2);
    [s] = agent.turn(s, turnWith("b"), 3);
    const [compacting, first] = agent.toolOk(s, "b", "rb", 4);
    expect(compacting.conversation?.awaiting).toEqual({
      kind: "compacting",
      folding: 2,
    });
    expect(compacting.compaction.calls[COMPACTION_PURPOSE]).toMatchObject({
      phase: "running",
      input: { payload: null },
    });
    const sent = payloadsOf(first);
    expect(sent).toEqual([{ folding: 2, turns: 2 }]);

    const err: AgentCompactErrMsg = {
      _tag: "compact_err",
      key: COMPACTION_PURPOSE,
      error: {
        key: COMPACTION_PURPOSE,
        purpose: COMPACTION_PURPOSE,
        reason: "provider 503",
        error: { _tag: "provider_error" },
      },
      at: 5,
    };
    const [waiting] = agent.compactErr(compacting, COMPACTION_PURPOSE, err, 5);
    expect(waiting.compaction.calls[COMPACTION_PURPOSE]).toMatchObject({
      phase: "waiting_retry",
      input: { payload: null },
    });
    const [retried, again] = agent.onTimer(waiting, {
      _tag: "deadline_exceeded",
      id: `resilient:retry:${COMPACTION_PURPOSE}`,
      atMs: 200,
    });
    expect(payloadsOf(again)).toEqual(sent);

    const [, rebooted] = agent.boot(retried, 300);
    expect(payloadsOf(rebooted)).toEqual(sent);

    // The run ends while the compaction waits for its retry: the retry timer
    // still fires, and its Cmd carries the same request, never a null payload.
    const ended = {
      ...waiting,
      run: {
        ...waiting.run,
        phase: "failed",
        failure: { reason: "deadline", at: 6 },
      },
    } as typeof waiting;
    expect(agent.isSettled(ended)).toBe(true);
    const [, late] = agent.onTimer(ended, {
      _tag: "deadline_exceeded",
      id: `resilient:retry:${COMPACTION_PURPOSE}`,
      atMs: 200,
    });
    expect(late).toHaveLength(1);
    expect(payloadsOf(late)).toEqual(sent);
  });
});
