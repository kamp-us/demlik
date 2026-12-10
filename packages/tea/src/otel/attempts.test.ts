import { SpanStatusCode } from "@opentelemetry/api";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  type ReadableSpan,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  AGENT_EVENT_TYPES,
  type AgentMessage,
  type AgentTurn,
  type DefinedAgentEvent,
  type DefinedAgentMsg,
  type DefinedAgentState,
  defineAgent,
  tool,
} from "../agent/index";
import { parseJSONL, recorder, replayTrace } from "../persistence";
import { driveToDone, run } from "../promise";
import { MsgType } from "../protocol";
import type { BootingRuntime } from "../runtime-types";
import { agentSpans, type TraceAgentOptions } from "./index";

// One span per model call attempt, the model that answered on each, and the
// summarize call told apart from the agent's own turns. The retry shape follows
// the OpenTelemetry HTTP client rule (one span per attempt over the wire, no
// span wrapping them); the GenAI conventions name the span `{operation} {model}`.

const INSTRUCTIONS = "Inspect the pages.";
const ACT_MODEL = "claude-sonnet-5-5";
const SUMMARY_MODEL = "claude-haiku-5-5";

const capture = tool(
  "capture",
  {
    description: "Capture a page.",
    input: z.object({ page: z.number() }),
    ok: z.string(),
    err: [],
  },
  async ({ page }, _ctx, { ok }) => ok(`page ${page} captured`),
);

const ask = (page: number): AgentTurn => ({
  content: `capture page ${page}`,
  toolCalls: [{ callId: `c${page}`, name: "capture", args: { page } }],
  usage: { inputTokens: 100 * page, outputTokens: 10 },
  model: ACT_MODEL,
});

/**
 * Three turns: page 1, page 2, then the answer. The model throws on the first
 * two attempts of turn 2, and the conversation is summarized once before the
 * last turn.
 */
function scenario(opts: { readonly reportModel?: boolean } = {}) {
  const report = opts.reportModel ?? true;
  let actCalls = 0;
  const model = async (
    messages: readonly AgentMessage[],
  ): Promise<AgentTurn> => {
    const head = messages[0];
    const named = (turn: AgentTurn, name: string): AgentTurn =>
      report ? { ...turn, model: name } : { ...turn, model: undefined };
    if (head?.role === "system" && head.content !== INSTRUCTIONS) {
      return named(
        {
          content: "pages 1 and 2 captured",
          toolCalls: [],
          usage: { inputTokens: 300, outputTokens: 20 },
        },
        SUMMARY_MODEL,
      );
    }
    actCalls += 1;
    switch (actCalls) {
      case 1:
        return named(ask(1), ACT_MODEL);
      case 2:
      case 3:
        throw new Error(`529 overloaded (${actCalls})`);
      case 4:
        return named(ask(2), ACT_MODEL);
      default:
        return named(
          { content: "both pages are fine", toolCalls: [] },
          ACT_MODEL,
        );
    }
  };
  return defineAgent({
    model,
    tools: [capture],
    instructions: INSTRUCTIONS,
    retry: { baseMs: 1, factor: 1, capMs: 1, maxAttempts: 4, jitter: "none" },
    compaction: { compactWhen: (facts) => facts.turns >= 2 },
  });
}

function exporterAndTracer() {
  const exporter = new InMemorySpanExporter();
  const provider = new BasicTracerProvider({
    spanProcessors: [new SimpleSpanProcessor(exporter)],
  });
  return { exporter, tracer: provider.getTracer("tea-test") };
}

async function traced(
  agent: ReturnType<typeof scenario>,
  opts: Omit<TraceAgentOptions, "tracer"> = {},
) {
  const { exporter, tracer } = exporterAndTracer();
  const spans = agentSpans({ tracer, ...opts });
  const result = await agent.run("pages 1 and 2", {
    ctx: {},
    onEvent: spans.onEvent,
  });
  spans.end();
  expect(result.output?.content).toBe("both pages are fine");
  return exporter.getFinishedSpans();
}

/** What a reader of the trace sees of each span, in the order they ended. */
const shown = (spans: readonly ReadableSpan[]) =>
  spans.map((span) => ({
    name: span.name,
    purpose: span.attributes["tea.agent.purpose"],
    attempt: span.attributes["tea.agent.attempt"],
    error: span.status.code === SpanStatusCode.ERROR,
    model: span.attributes["gen_ai.response.model"],
  }));

describe("a traced run whose model fails twice and is summarized once", () => {
  it("writes one chat span per attempt, each named for the model that answered", async () => {
    const spans = await traced(scenario());

    expect(shown(spans)).toEqual([
      {
        name: `chat ${ACT_MODEL}`,
        purpose: "act",
        attempt: 1,
        error: false,
        model: ACT_MODEL,
      },
      {
        name: "execute_tool capture",
        purpose: undefined,
        attempt: undefined,
        error: false,
        model: undefined,
      },
      {
        name: "chat",
        purpose: "act",
        attempt: 1,
        error: true,
        model: undefined,
      },
      {
        name: "chat",
        purpose: "act",
        attempt: 2,
        error: true,
        model: undefined,
      },
      {
        name: `chat ${ACT_MODEL}`,
        purpose: "act",
        attempt: 3,
        error: false,
        model: ACT_MODEL,
      },
      {
        name: "execute_tool capture",
        purpose: undefined,
        attempt: undefined,
        error: false,
        model: undefined,
      },
      {
        name: `chat ${SUMMARY_MODEL}`,
        purpose: "$compact",
        attempt: 1,
        error: false,
        model: SUMMARY_MODEL,
      },
      {
        name: `chat ${ACT_MODEL}`,
        purpose: "act",
        attempt: 1,
        error: false,
        model: ACT_MODEL,
      },
      {
        name: "invoke_agent agent",
        purpose: undefined,
        attempt: undefined,
        error: false,
        model: undefined,
      },
    ]);
  });

  it("says why each failed attempt failed, and that a retry followed", async () => {
    const spans = await traced(scenario());
    const failures = spans.filter(
      (span) => span.status.code === SpanStatusCode.ERROR,
    );

    expect(
      failures.map((span) => ({
        message: span.status.message,
        type: span.attributes["error.type"],
        retried: span.attributes["tea.agent.retrying"],
      })),
    ).toEqual([
      { message: "529 overloaded (2)", type: "llm", retried: true },
      { message: "529 overloaded (3)", type: "llm", retried: true },
    ]);
    // The run itself recovered.
    const runSpan = spans.at(-1);
    expect(runSpan?.status.code).not.toBe(SpanStatusCode.ERROR);
  });

  it("records the summarize call's usage on its own span", async () => {
    const spans = await traced(scenario());
    const summary = spans.find(
      (span) => span.attributes["tea.agent.purpose"] === "$compact",
    );

    expect(summary?.attributes).toMatchObject({
      "gen_ai.operation.name": "chat",
      "gen_ai.usage.input_tokens": 300,
      "gen_ai.usage.output_tokens": 20,
      "langfuse.observation.type": "generation",
    });
  });

  it("names the spans for the model traceAgent was given when the model reports none", async () => {
    const spans = await traced(scenario({ reportModel: false }), {
      model: "the-configured-model",
    });
    const chats = spans.filter((span) => span.name.startsWith("chat"));

    expect(chats).toHaveLength(6);
    for (const chat of chats) {
      expect(chat.name).toBe("chat the-configured-model");
      expect(chat.attributes["gen_ai.request.model"]).toBe(
        "the-configured-model",
      );
      expect(chat.attributes["gen_ai.response.model"]).toBeUndefined();
    }
  });
});

describe("the events of a run with retries and a summary", () => {
  type S = DefinedAgentState<typeof capture>;
  type M = DefinedAgentMsg<typeof capture>;

  it("are the same when the recorded run is replayed", async () => {
    const wired = scenario().machine("pages 1 and 2");
    const handle = run(wired.machine, {
      interpret: wired.interpret,
      subscribe: wired.subscribe,
      events: wired.events,
      ctx: {},
    });
    const live: DefinedAgentEvent<typeof capture>[] = [];
    const runtime = await handle.ready;
    for (const type of AGENT_EVENT_TYPES) {
      runtime.on(type, (event) => {
        live.push(event as DefinedAgentEvent<typeof capture>);
      });
    }
    // `recorder` reads only `observe`; its type takes a runtime without events.
    const rec = recorder(handle as unknown as BootingRuntime<S, M>, {
      captureSteps: true,
    });
    await driveToDone(
      handle,
      { _tag: MsgType.AgentStart, runId: "run-1", at: Date.now() },
      (s) => s.run.phase === "done",
    );
    await runtime.stop();
    const trace = parseJSONL<S, M>(rec.toJSONL());

    const again = scenario().machine("pages 1 and 2");
    const replayed = replayTrace(again.machine, trace);
    expect(replayed.divergence).toBeUndefined();
    const project = again.events;
    const projected = trace.msgs.flatMap((msg, i) => {
      const state = replayed.states[i];
      if (state === undefined) throw new Error(`no replayed state ${i}`);
      return project(msg, state);
    });

    const tags = live.map((event) => event._tag);
    expect(tags).toContain("BrainFailed");
    expect(tags).toContain("CompactionSettled");
    // A thrown `Error` is `{}` once it has been through the log, as it is in
    // every replay; the reason written beside it is what survives.
    expect(projected).toEqual(JSON.parse(JSON.stringify(live)));
  });
});
