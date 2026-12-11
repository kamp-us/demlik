import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { run } from "../promise";
import { MsgType } from "../protocol";
import { type AgentPrompt, renderPrompt } from "./define-agent";
import { retryTimer } from "./fixtures/by-hand";
import {
  type AgentMessage,
  type AgentTurn,
  type DefinedAgentState,
  defineAgent,
  tool,
} from "./index";

const marker = `large-tool-result-${"x".repeat(100_000)}`;
const instructions = "Inspect the tool result.";
const input = "Go";
const answer: AgentTurn = { content: "Done", toolCalls: [] };

const capture = tool(
  "capture",
  {
    description: "Return a large result",
    input: z.object({}),
    ok: z.string(),
    err: [],
  },
  async (_args, _ctx, { ok }) => ok(marker),
);

const ask = (callId: string): AgentTurn => ({
  content: "Capturing",
  toolCalls: [{ callId, name: "capture", args: {} }],
});

type State = DefinedAgentState<typeof capture>;

function modelSpy() {
  return vi.fn(async (_messages: readonly AgentMessage[]) => answer);
}

function readState(json: string): State {
  return JSON.parse(json);
}

async function open(
  model: ReturnType<typeof modelSpy>,
  compact = false,
  saved?: State,
  cloneState: (state: State) => State = (state) => state,
) {
  const agent = defineAgent({
    model,
    tools: [capture],
    instructions,
    retry: { baseMs: 10, factor: 2, capMs: 10, maxAttempts: 2, jitter: "none" },
    compaction: compact
      ? { compactWhen: (facts) => facts.turns >= 2, keepTurns: 0 }
      : undefined,
  });
  const wired = agent.machine(input);
  const checkpoints: string[] = [];
  const handle = run(wired.machine, {
    ...wired,
    events: (msg, state) => wired.events(msg, cloneState(state)),
    // Deliver the retry timer explicitly after inspecting the parked checkpoint.
    subscribe: { deadline: () => () => {} },
    store: {
      load: async () => (saved === undefined ? null : JSON.stringify(saved)),
      migrate: (raw) => (typeof raw === "string" ? readState(raw) : null),
      save: async (state) => {
        checkpoints.push(JSON.stringify(state));
      },
    },
    ctx: {},
  });
  const started: unknown[] = [];
  handle.on("BrainStarted", (event) =>
    started.push(
      event.payload === null
        ? null
        : renderPrompt(event.payload as AgentPrompt<unknown>),
    ),
  );
  const runtime = await handle.ready;
  return { runtime, checkpoints, started };
}

function checkpoint(
  checkpoints: readonly string[],
  predicate: (state: State) => boolean,
) {
  const json = checkpoints.find((value) => predicate(readState(value)));
  if (json === undefined) throw new Error("Missing checkpoint");
  return { json, state: readState(json) };
}

function copies(json: string): number {
  return json.split(marker).length - 1;
}

function expectConversationCopies(
  saved: ReturnType<typeof checkpoint>,
  count: number,
) {
  const inConversation = copies(JSON.stringify(saved.state.conversation));
  expect(inConversation).toBe(count);
  expect(copies(saved.json)).toBe(inConversation);
}

async function recordBrainAttempt() {
  const model = modelSpy()
    .mockResolvedValueOnce(ask("first"))
    .mockRejectedValueOnce(new Error("Retry me"));
  const recorded = await open(model);
  await recorded.runtime.dispatch({
    _tag: MsgType.AgentStart,
    runId: "brain",
    at: 0,
  });
  const running = checkpoint(
    recorded.checkpoints,
    (state) =>
      state.resilience.calls.act?.phase === "running" &&
      state.conversation?.turnCount === 1,
  );
  const waiting = checkpoint(
    recorded.checkpoints,
    (state) => state.resilience.calls.act?.phase === "waiting_retry",
  );
  const payload = model.mock.calls[1]?.[0];
  expect(copies(JSON.stringify(payload))).toBe(1);
  expect(recorded.started[1]).toEqual(payload);
  return { ...recorded, running, waiting, model, payload };
}

function brainRetry(state: State) {
  const call = state.resilience.calls.act;
  if (call?.phase !== "waiting_retry") throw new Error("Missing brain retry");
  return retryTimer("act", call);
}

describe("agent checkpoint payloads", () => {
  it("holds the tool result once while the brain is running or waiting to retry", async () => {
    const { runtime, running, waiting, model, payload, started } =
      await recordBrainAttempt();
    try {
      await runtime.dispatch(brainRetry(waiting.state));
      expect(model.mock.calls[2]?.[0]).toEqual(payload);
      expect(started[2]).toEqual(payload);
      expect
        .soft(copies(running.json))
        .toBe(copies(JSON.stringify(running.state.conversation)));
      expectConversationCopies(waiting, 1);
    } finally {
      await runtime.stop();
    }
  });

  it("re-fires the brain with the full payload after loading a running checkpoint", async () => {
    const { runtime, running, payload } = await recordBrainAttempt();
    await runtime.stop();
    const model = modelSpy();
    const resumed = await open(model, false, running.state);
    try {
      await resumed.runtime.dispatch({ _tag: MsgType.AgentBoot, at: 1 });
      expect(model.mock.calls).toHaveLength(1);
      expect(
        JSON.stringify(model.mock.calls[0]?.[0]) === JSON.stringify(payload),
      ).toBe(true);
      expect(resumed.started).toEqual([payload]);
    } finally {
      await resumed.runtime.stop();
    }
  });

  it("rebuilds the payload on a retry after loading an old checkpoint", async () => {
    const { runtime, waiting, payload } = await recordBrainAttempt();
    await runtime.stop();
    const old = waiting.state;
    const wait = old.resilience.calls.act;
    if (wait?.phase !== "waiting_retry") throw new Error("Missing old retry");
    const legacy: State = {
      ...old,
      resilience: {
        ...old.resilience,
        calls: {
          act: {
            ...wait,
            input: {
              ...wait.input,
              payload: {
                instructions: "Stale instructions",
                input: old.input,
                conversation: old.conversation,
              },
            },
          },
        },
      },
    };
    const model = modelSpy();
    const resumed = await open(model, false, legacy);
    try {
      await resumed.runtime.dispatch({ _tag: MsgType.AgentBoot, at: 1 });
      expect(model).not.toHaveBeenCalled();
      await resumed.runtime.dispatch(brainRetry(old));
      expect(model.mock.calls).toHaveLength(1);
      expect(
        JSON.stringify(model.mock.calls[0]?.[0]) === JSON.stringify(payload),
      ).toBe(true);
      expect(resumed.started).toEqual([payload]);
      expectConversationCopies(
        checkpoint(
          resumed.checkpoints,
          (state) => state.resilience.calls.act?.phase === "running",
        ),
        1,
      );
    } finally {
      await resumed.runtime.stop();
    }
  });

  it("holds each tool result once during compaction and re-fires the full summary", async () => {
    const model = modelSpy()
      .mockResolvedValueOnce(ask("first"))
      .mockResolvedValueOnce(ask("second"))
      .mockRejectedValueOnce(new Error("Retry the summary"));
    const initial = await open(model, true);
    await initial.runtime.dispatch({
      _tag: MsgType.AgentStart,
      runId: "summary",
      at: 0,
    });
    const wait = initial.runtime.getState().compaction.calls.$compact;
    if (wait?.phase !== "waiting_retry")
      throw new Error("Missing summary retry");
    await initial.runtime.dispatch(retryTimer("$compact", wait));
    await initial.runtime.stop();
    const saved = checkpoint(
      initial.checkpoints,
      (state) => state.compaction.calls.$compact?.phase === "running",
    );
    const payload = model.mock.calls[2]?.[0];
    expect(copies(JSON.stringify(payload))).toBe(2);
    expect(initial.started[2]).toEqual(payload);
    expect(model.mock.calls[3]?.[0]).toEqual(payload);
    expect(initial.started[3]).toEqual(payload);
    const resumedModel = modelSpy();
    const resumed = await open(resumedModel, true, saved.state);
    try {
      await resumed.runtime.dispatch({ _tag: MsgType.AgentBoot, at: 1 });
      expect(resumedModel.mock.calls[0]?.[0]).toEqual(payload);
      expect(resumed.started[0]).toEqual(payload);
      expectConversationCopies(saved, 2);
    } finally {
      await resumed.runtime.stop();
    }
  });
});

describe.each([
  ["structuredClone", (state: State) => structuredClone(state)],
  ["JSON round-trip", (state: State) => readState(JSON.stringify(state))],
] as const)("agent event projection after %s", (_name, cloneState) => {
  it("projects the prompt received by the model on first fire, retry, and summary", async () => {
    const model = modelSpy()
      .mockRejectedValueOnce(new Error("Retry the first call"))
      .mockResolvedValueOnce(ask("first"))
      .mockResolvedValueOnce(ask("second"));
    const { runtime, started } = await open(model, true, undefined, cloneState);
    try {
      await runtime.dispatch({
        _tag: MsgType.AgentStart,
        runId: "clone",
        at: 0,
      });
      await runtime.dispatch(brainRetry(runtime.getState()));
      // First fire, retry, the brain call between tools, the summary, and the
      // brain call after folding all report the prompt sent to the model.
      expect(model.mock.calls).toHaveLength(5);
      expect(
        started.map(
          (payload, i) =>
            JSON.stringify(payload) ===
            JSON.stringify(model.mock.calls[i]?.[0]),
        ),
      ).toEqual([true, true, true, true, true]);
    } finally {
      await runtime.stop();
    }
  });
});
