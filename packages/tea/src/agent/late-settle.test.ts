/**
 * #145 — a `callId` whose public outcome is already a failure is silent on
 * EVERY public channel.
 *
 * The fan-out has always dropped a late handler result: `forget(slice, key)`
 * removes the bookkeeping at settle time, so the late `_ok` folds nothing. But
 * "folds nothing" and "emits nothing" are two different facts, and the event
 * projector is Msg-shaped — it pushes `ToolSettled` off the settle Msg alone.
 *
 * The discriminator is `state.refusedCalls`, written at the one settle body
 * every failure passes through. It has to be carried rather than derived: the
 * projector reads the POST-transition state, and a presence check cannot tell
 * "settled OK just now" from "failed earlier".
 */

import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createAgent } from "./create-agent";
import {
  type AgentEvent,
  type AgentMachineMsg,
  type AgentTurn,
  agentEvents,
  type Schema,
  type ToolCall,
  tool,
  toolRouter,
} from "./index";

// ---------------------------------------------------------------------------
// The pure half: `agentEvents` itself, one arm at a time. Both settle arms get
// the same Msg twice and differ only in the state's `refusedCalls`, so the
// guard is pinned per arm with no scheduling in the assertion at all.
// ---------------------------------------------------------------------------

type ToolCmd = { readonly _tag: "run_tool" } & ToolCall;
type M = AgentMachineMsg<string>;

const turnWith = (...calls: ToolCall[]): AgentTurn => ({
  content: "thinking",
  toolCalls: calls,
});

function makeAgent(turns: readonly AgentTurn[]) {
  let i = 0;
  const model = () => ({
    withStructuredOutput<T>(_s: Schema<T>) {
      return {
        invoke: (async () => turns[i++] ?? turnWith()) as () => Promise<T>,
      };
    },
  });
  return createAgent<string, ToolCmd, string>({
    model,
    toolOf: (c) => ({ _tag: "run_tool", ...c }),
    toolConcurrency: 2,
    rng: () => 0,
  });
}

// A run that has started (so it has a `runId` to stamp on events) and whose
// outbox is empty, so the only event a Msg can produce is its own.
function startedRun() {
  const agent = makeAgent([]);
  const [started] = agent.start(agent.init(), "r", 0);
  return { ...started, lifecycle: [] };
}

describe("#145 — the projector refuses a settled call's late success", () => {
  it("the fan-out-settled arm emits only while the call is not refused", () => {
    const project = agentEvents<string>();
    const base = startedRun();
    const lateOk: M = {
      _tag: "agent_tool_ok",
      callId: "c1",
      result: "late",
      at: 2,
    };

    // Same Msg, two states: the only difference is whether this call's public
    // outcome is already a failure.
    expect(project(lateOk, { ...base, refusedCalls: [] })).toEqual([
      { _tag: "ToolSettled", runId: "r", at: 2, callId: "c1", result: "late" },
    ] satisfies AgentEvent<string>[]);
    expect(project(lateOk, { ...base, refusedCalls: ["c1"] })).toEqual([]);
  });

  it("the router-settled arm is guarded identically", () => {
    const navigate = tool(
      "navigate",
      {
        description: "goes",
        input: z.object({}),
        ok: z.object({ at: z.string() }),
        err: [],
      },
      async (_a, _c, { ok }) => ok({ at: "home" }),
    );
    const router = toolRouter([navigate]);
    const project = agentEvents<{ readonly at: string }, typeof navigate>({
      tools: router,
    });
    const base = startedRun() as never as Parameters<typeof project>[1];
    const okMsg = {
      _tag: navigate.okType,
      cmd: { callId: "c1", args: {} },
      value: { at: "home" },
      at: 2,
    } as never as Parameters<typeof project>[0];

    // Same Msg, two states: the only difference is whether the call's public
    // outcome is already a failure.
    expect(project(okMsg, { ...base, refusedCalls: [] })).toEqual([
      {
        _tag: "ToolSettled",
        runId: "r",
        at: 2,
        callId: "c1",
        result: { at: "home" },
      },
    ] satisfies AgentEvent<{ readonly at: string }>[]);
    expect(project(okMsg, { ...base, refusedCalls: ["c1"] })).toEqual([]);
  });
});
