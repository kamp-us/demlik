import { SpanStatusCode } from "@opentelemetry/api";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  type ReadableSpan,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { describe, expect, it, vi } from "vitest";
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
        throw Object.assign(new Error(`529 overloaded (${actCalls})`), {
          status: 529,
        });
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

/**
 * What a reader of the trace sees: each span that is not an attempt, in the
 * order they ended, with the attempts under it.
 */
const shown = (spans: readonly ReadableSpan[]) => {
  const attemptsOf = (parent: ReadableSpan) =>
    spans
      .filter(
        (span) =>
          span.parentSpanContext?.spanId === parent.spanContext().spanId &&
          span.name === "chat.attempt",
      )
      .map((span) => ({
        attempt: span.attributes["tea.agent.attempt"],
        error: span.status.code === SpanStatusCode.ERROR,
        type: span.attributes["error.type"],
      }));
  return spans
    .filter((span) => span.name !== "chat.attempt")
    .map((span) => ({
      name: span.name,
      purpose: span.attributes["tea.agent.purpose"],
      error: span.status.code === SpanStatusCode.ERROR,
      model: span.attributes["gen_ai.response.model"],
      attempts: attemptsOf(span),
    }));
};

const ok = (attempt: number) => ({ attempt, error: false, type: undefined });
const toolSpan = {
  name: "execute_tool capture",
  purpose: undefined,
  error: false,
  model: undefined,
  attempts: [],
};

describe("a traced run whose model fails twice and is summarized once", () => {
  it("writes one chat span per call, with one attempt span per attempt beneath it", async () => {
    const spans = await traced(scenario());

    expect(shown(spans)).toEqual([
      {
        name: "chat",
        purpose: "act",
        error: false,
        model: ACT_MODEL,
        attempts: [ok(1)],
      },
      toolSpan,
      {
        name: "chat",
        purpose: "act",
        error: false,
        model: ACT_MODEL,
        attempts: [
          { attempt: 1, error: true, type: "529" },
          { attempt: 2, error: true, type: "529" },
          ok(3),
        ],
      },
      toolSpan,
      {
        name: "chat",
        purpose: "$compact",
        error: false,
        model: SUMMARY_MODEL,
        attempts: [ok(1)],
      },
      {
        name: "chat",
        purpose: "act",
        error: false,
        model: ACT_MODEL,
        attempts: [ok(1)],
      },
      {
        name: "invoke_agent agent",
        purpose: undefined,
        error: false,
        model: undefined,
        attempts: [],
      },
    ]);
  });

  it("covers the retried call from its first attempt to its answer, the waits inside it", async () => {
    const spans = await traced(scenario());
    const retried = spans.find(
      (span) => span.attributes["tea.agent.attempts"] === 3,
    );
    if (retried === undefined) throw new Error("no retried call");
    const under = spans.filter(
      (span) => span.parentSpanContext?.spanId === retried.spanContext().spanId,
    );
    const ns = ([s, n]: readonly [number, number]) => s * 1e9 + n;

    expect(under).toHaveLength(3);
    expect(ns(retried.startTime)).toBe(
      Math.min(...under.map((span) => ns(span.startTime))),
    );
    expect(ns(retried.endTime)).toBe(
      Math.max(...under.map((span) => ns(span.endTime))),
    );
    // The answer's usage is on the call, never on an attempt.
    expect(retried.attributes["gen_ai.usage.input_tokens"]).toBe(200);
    for (const span of under) {
      expect(
        Object.keys(span.attributes).filter((key) => key.startsWith("gen_ai.")),
      ).toEqual([]);
    }
  });

  it("keeps retries and their spans in order when a timeout wakes early", async () => {
    vi.useFakeTimers();
    let wallTime = Date.now();
    const wallClock = vi.spyOn(Date, "now").mockImplementation(() => wallTime);
    const events: DefinedAgentEvent<typeof capture>[] = [];
    const { exporter, tracer } = exporterAndTracer();
    const spans = agentSpans({ tracer });

    try {
      const result = scenario().run("pages 1 and 2", {
        ctx: {},
        onEvent(event) {
          events.push(event);
          spans.onEvent(event);
        },
      });
      for (let retry = 0; retry < 2; retry++) {
        await vi.advanceTimersByTimeAsync(1);
        wallTime += 1;
        await vi.advanceTimersByTimeAsync(1);
      }
      expect((await result).output?.content).toBe("both pages are fine");

      const times = events.map(({ at }) => at);
      expect.soft(times).toEqual([...times].sort((a, b) => a - b));
      const finished = exporter.getFinishedSpans();
      const retried = finished.find(
        (span) => span.attributes["tea.agent.attempts"] === 3,
      );
      if (retried === undefined) throw new Error("no retried call");
      const attempts = finished.filter(
        (span) =>
          span.parentSpanContext?.spanId === retried.spanContext().spanId,
      );
      const ns = ([s, n]: readonly [number, number]) =>
        BigInt(s) * 1_000_000_000n + BigInt(n);
      expect(attempts).toHaveLength(3);
      expect(
        attempts.every((span) => ns(span.endTime) <= ns(retried.endTime)),
      ).toBe(true);
    } finally {
      wallClock.mockRestore();
      vi.useRealTimers();
    }
  });

  it("marks each failed attempt an error-level span that says why, and that a retry followed", async () => {
    const spans = await traced(scenario());
    const failures = spans.filter(
      (span) => span.status.code === SpanStatusCode.ERROR,
    );

    expect(
      failures.map((span) => ({
        name: span.name,
        message: span.status.message,
        type: span.attributes["error.type"],
        level: span.attributes["langfuse.observation.level"],
        observation: span.attributes["langfuse.observation.type"],
        retried: span.attributes["tea.agent.retrying"],
      })),
    ).toEqual(
      [2, 3].map((n) => ({
        name: "chat.attempt",
        message: `529 overloaded (${n})`,
        type: "529",
        level: "ERROR",
        observation: "span",
        retried: true,
      })),
    );
    // The call and the run both recovered.
    const runSpan = spans.at(-1);
    expect(runSpan?.status.code).not.toBe(SpanStatusCode.ERROR);
  });

  it("is a Langfuse generation per call, with its input, output and usage, counted once", async () => {
    const spans = await traced(scenario());
    const generations = spans.filter(
      (span) => span.attributes["langfuse.observation.type"] === "generation",
    );

    expect(
      generations.map((span) => span.attributes["tea.agent.purpose"]),
    ).toEqual(["act", "act", "$compact", "act"]);
    for (const span of generations) {
      expect(span.attributes["langfuse.observation.input"]).toBeTypeOf(
        "string",
      );
      expect(span.attributes["langfuse.observation.output"]).toBeTypeOf(
        "string",
      );
    }
    const summary = generations[2];
    expect(summary?.attributes).toMatchObject({
      "gen_ai.operation.name": "chat",
      "gen_ai.usage.input_tokens": 300,
      "gen_ai.usage.output_tokens": 20,
    });
    // Every input token reported is on exactly one span.
    const input = spans.reduce(
      (sum, span) =>
        sum + Number(span.attributes["gen_ai.usage.input_tokens"] ?? 0),
      0,
    );
    expect(input).toBe(100 + 200 + 300);
  });

  it("names every call for the request model traceAgent was given, and the answer's model beside it", async () => {
    const spans = await traced(scenario(), { model: "the-requested-model" });
    const calls = spans.filter(
      (span) => span.attributes["gen_ai.operation.name"] === "chat",
    );

    expect(calls).toHaveLength(4);
    for (const call of calls) {
      expect(call.name).toBe("chat the-requested-model");
      expect(call.attributes["gen_ai.request.model"]).toBe(
        "the-requested-model",
      );
    }
    expect(
      calls.map((call) => call.attributes["gen_ai.response.model"]),
    ).toEqual([ACT_MODEL, ACT_MODEL, SUMMARY_MODEL, ACT_MODEL]);
  });

  it("leaves the response model off when the model reports none", async () => {
    const spans = await traced(scenario({ reportModel: false }));
    const calls = spans.filter(
      (span) => span.attributes["gen_ai.operation.name"] === "chat",
    );

    expect(calls).toHaveLength(4);
    for (const call of calls) {
      expect(call.name).toBe("chat");
      expect(call.attributes["gen_ai.request.model"]).toBeUndefined();
      expect(call.attributes["gen_ai.response.model"]).toBeUndefined();
    }
  });
});

describe("error.type on a failed attempt", () => {
  async function failingOnce(failure: () => Promise<AgentTurn>) {
    let calls = 0;
    const agent = defineAgent({
      model: async () => {
        calls += 1;
        return calls === 1 ? failure() : { content: "done", toolCalls: [] };
      },
      tools: [],
      instructions: INSTRUCTIONS,
      retry: { baseMs: 1, factor: 1, capMs: 1, maxAttempts: 2, jitter: "none" },
    });
    const { exporter, tracer } = exporterAndTracer();
    const spans = agentSpans({ tracer });
    await agent.run("go", { ctx: {}, onEvent: spans.onEvent });
    spans.end();
    return exporter
      .getFinishedSpans()
      .find((span) => span.status.code === SpanStatusCode.ERROR)?.attributes[
      "error.type"
    ];
  }

  it.each([
    [
      "an answer that is not a turn",
      async () => ({ content: 42 }) as unknown as AgentTurn,
      "malformed_result",
    ],
    [
      "a provider error with a status",
      async () => {
        throw Object.assign(new Error("rate limited"), { status: 429 });
      },
      "429",
    ],
    [
      "a network error with a code",
      async () => {
        throw Object.assign(new Error("reset"), { code: "ECONNRESET" });
      },
      "ECONNRESET",
    ],
    [
      "an error of a named class",
      async () => {
        throw new TypeError("bad");
      },
      "TypeError",
    ],
    [
      "a bare Error",
      async () => {
        throw new Error("down");
      },
      "_OTHER",
    ],
    [
      "a thrown string",
      async () => {
        throw "down";
      },
      "_OTHER",
    ],
  ] as const)("%s is %s", async (_what, failure, type) => {
    expect(await failingOnce(failure)).toBe(type);
  });
});

describe("a call out of attempts", () => {
  it("ends its call span in error on the last failure's type, and a summary that gives up does not fail the run", async () => {
    let actCalls = 0;
    const agent = defineAgent({
      model: async (messages: readonly AgentMessage[]) => {
        const head = messages[0];
        if (head?.role === "system" && head.content !== INSTRUCTIONS) {
          throw Object.assign(new Error("summary down"), { status: 503 });
        }
        actCalls += 1;
        return actCalls <= 2
          ? ask(actCalls)
          : { content: "done", toolCalls: [] };
      },
      tools: [capture],
      instructions: INSTRUCTIONS,
      retry: { baseMs: 1, factor: 1, capMs: 1, maxAttempts: 2, jitter: "none" },
      compaction: { compactWhen: (f) => f.turns >= 2 },
    });
    const { exporter, tracer } = exporterAndTracer();
    const spans = agentSpans({ tracer });
    const result = await agent.run("go", { ctx: {}, onEvent: spans.onEvent });
    spans.end();
    expect(result.output?.content).toBe("done");
    const finished = exporter.getFinishedSpans();

    const summary = shown(finished).find((span) => span.purpose === "$compact");
    expect(summary).toEqual({
      name: "chat",
      purpose: "$compact",
      error: true,
      model: undefined,
      attempts: [
        { attempt: 1, error: true, type: "503" },
        { attempt: 2, error: true, type: "503" },
      ],
    });
    const call = finished.find(
      (span) => span.attributes["tea.agent.purpose"] === "$compact",
    );
    expect(call?.attributes["error.type"]).toBe("503");
    expect(call?.attributes["langfuse.observation.level"]).toBe("ERROR");
    expect(finished.at(-1)?.status.code).not.toBe(SpanStatusCode.ERROR);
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
    const rec = recorder(handle, { captureSteps: true });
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
