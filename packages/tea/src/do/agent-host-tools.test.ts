import { expect, it, vi } from "vitest";
import { z } from "zod";
import {
  type AgentEvent,
  type AgentMessage,
  type DefinedAgentState,
  defineAgent,
  type ToolResult,
  tool,
} from "../agent/index";
import { memoryStore } from "../mem";
import { run } from "../promise";
import { createAgentHost } from "./index";

it("hosts a defined agent through a tool turn to done", async () => {
  const echo = tool(
    "echo",
    {
      description: "Echo",
      input: z.object({ value: z.string() }),
      ok: z.string(),
      err: [],
    },
    async (input, _ctx: object, settle) => settle.ok(input.value),
  );
  const model = vi
    .fn()
    .mockResolvedValueOnce({
      content: "Echoing",
      toolCalls: [{ callId: "c1", name: "echo", args: { value: "hello" } }],
    })
    .mockResolvedValueOnce({ content: "Finished", toolCalls: [] });
  const agent = defineAgent({
    instructions: "",
    tools: [echo],
    model: async (messages: readonly AgentMessage[]) => model(messages),
  });
  const onError = vi.fn();
  const host = createAgentHost({
    buildMachine: () => agent.machine("repro"),
    ctx: {},
    run,
    store: memoryStore<DefinedAgentState<typeof echo>>(),
    toSseFrame: () => null,
    onError,
  });
  try {
    const runtime = await host.runtime();
    await runtime.dispatch({
      _tag: "agent_start",
      runId: "run-1",
      at: Date.now(),
    });
    await vi.waitFor(async () => {
      expect((await host.status()).kind).toBe("done");
    });
    expect(await host.result()).toMatchObject({ run: { phase: "done" } });
    expect(model.mock.calls[1]?.[0]).toContainEqual({
      role: "tool",
      callId: "c1",
      name: "echo",
      outcome: { kind: "ok", result: "hello" },
    });
    expect(onError).not.toHaveBeenCalled();
  } finally {
    await host.reset();
  }
});

it("projects one ToolSettled per settled call, across tools and turns", async () => {
  const add = tool(
    "add",
    {
      description: "Add",
      input: z.object({ a: z.number(), b: z.number() }),
      ok: z.number(),
      err: [],
    },
    async ({ a, b }, _ctx: object, settle) => settle.ok(a + b),
  );
  const shout = tool(
    "shout",
    {
      description: "Shout",
      input: z.object({ text: z.string() }),
      ok: z.string(),
      err: [],
    },
    async ({ text }, _ctx: object, settle) => settle.ok(text.toUpperCase()),
  );
  const count = tool(
    "count",
    {
      description: "Count",
      input: z.object({ text: z.string() }),
      ok: z.object({ length: z.number() }),
      err: [],
    },
    async ({ text }, _ctx: object, settle) =>
      settle.ok({ length: text.length }),
  );
  const model = vi
    .fn()
    .mockResolvedValueOnce({
      content: "First",
      toolCalls: [
        { callId: "a1", name: "add", args: { a: 1, b: 2 } },
        { callId: "s1", name: "shout", args: { text: "hi" } },
        { callId: "n1", name: "count", args: { text: "four" } },
      ],
    })
    .mockResolvedValueOnce({
      content: "Second",
      toolCalls: [
        { callId: "a2", name: "add", args: { a: 10, b: 20 } },
        { callId: "n2", name: "count", args: { text: "hello" } },
      ],
    })
    .mockResolvedValueOnce({
      content: "Third",
      toolCalls: [{ callId: "s2", name: "shout", args: { text: "bye" } }],
    })
    .mockResolvedValueOnce({ content: "Finished", toolCalls: [] });
  const agent = defineAgent({
    instructions: "",
    tools: [add, shout, count],
    model: async (messages: readonly AgentMessage[]) => model(messages),
  });
  const events: AgentEvent<
    ToolResult<typeof add | typeof shout | typeof count>
  >[] = [];
  const host = createAgentHost({
    buildMachine: () => agent.machine("repro"),
    ctx: {},
    run,
    store:
      memoryStore<
        DefinedAgentState<typeof add | typeof shout | typeof count>
      >(),
    toSseFrame: (event) => {
      events.push(event);
      return null;
    },
  });
  try {
    const runtime = await host.runtime();
    await runtime.dispatch({
      _tag: "agent_start",
      runId: "run-1",
      at: Date.now(),
    });
    await vi.waitFor(async () => {
      expect((await host.status()).kind).toBe("done");
    });
    const settled = events.flatMap((event) =>
      event._tag === "ToolSettled" ? [[event.callId, event.result]] : [],
    );
    expect(settled).toEqual([
      ["a1", 3],
      ["s1", "HI"],
      ["n1", { length: 4 }],
      ["a2", 30],
      ["n2", { length: 5 }],
      ["s2", "BYE"],
    ]);
    expect(events.filter((event) => event._tag === "ToolStarted")).toHaveLength(
      6,
    );
  } finally {
    await host.reset();
  }
});
