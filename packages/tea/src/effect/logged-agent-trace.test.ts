import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { Effect, Stream } from "effect";
import { expect, it } from "vitest";
import { z } from "zod";
import { defineAgent } from "../agent/index";
import { isSettled } from "../agent/status-table";
import { applyCell } from "../index";
import { memoryJournal } from "../mem";
import { type AgentEventSource, traceAgent } from "../otel";
import { eventSourcedStore } from "../persistence";
import { run } from "../promise";
import { run as runEffect } from "./index";

const START = 1;

// Both engines use the shared logged loop. Keep this test with Effect so the
// optional peer is imported only from its own directory.
it.each([
  "Promise",
  "Effect",
])("traces the owed model attempt when a logged %s run wakes", async (engine) => {
  const answer = { content: "answer", toolCalls: [] };
  const agent = defineAgent({
    instructions: "Answer the question.",
    tools: [],
    model: async () => answer,
  });
  const wired = agent.machine("hello");
  const [initial] = wired.machine.init(null, {});
  const start = { _tag: "agent_start", runId: "wake", at: START } as const;
  const [state, cmds] = applyCell(wired.machine, initial, start);
  const store = eventSourcedStore(memoryJournal(), {
    state: z.custom<typeof state>(),
    message: z.custom<Parameters<typeof wired.events>[0]>(),
    command: z.custom<(typeof cmds)[number]>(),
  });
  await store.commitStep({
    _tag: "birth",
    at: start.at,
    state: initial,
    cmds: [],
    timers: [],
  });
  await store.appendMessage({
    _tag: "message",
    id: "start",
    at: start.at,
    msg: start,
  });
  await store.commitStep({
    _tag: "applied",
    sourceId: "start",
    state,
    cmds,
    timers: [],
  });

  const exporter = new InMemorySpanExporter();
  const provider = new BasicTracerProvider({
    spanProcessors: [new SimpleSpanProcessor(exporter)],
  });
  const tracer = provider.getTracer("tea-test");
  const options = { store, events: wired.events, ctx: {}, terminal: isSettled };
  const traceWake = (handle: AgentEventSource<never>) =>
    traceAgent(handle, { tracer, model: "request-model" });

  if (engine === "Promise") {
    const handle = run(wired.machine, { ...wired, ...options });
    const detach = traceWake(handle);
    const runtime = await handle.ready;
    try {
      await runtime.done();
    } finally {
      detach();
      await runtime.stop();
    }
  } else {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const handle = yield* runEffect(wired.machine, {
            ...options,
            interpret: {
              resilient_run: (cmd) =>
                Effect.succeed({
                  key: cmd.key,
                  purpose: "act" as const,
                  output: answer,
                }),
              compact_run: () => Effect.die("unexpected compaction"),
              tool_rejected: () => Effect.die("unexpected tool call"),
            },
            subscribe: { deadline: () => Stream.never },
          });
          const detach = traceWake(handle);
          try {
            const runtime = yield* handle.ready;
            yield* runtime.done();
          } finally {
            detach();
          }
        }),
      ),
    );
  }
  const spans = exporter.getFinishedSpans();
  const call = spans.find((span) => span.name === "chat request-model");
  expect(call?.attributes).toMatchObject({
    "gen_ai.request.model": "request-model",
    "langfuse.observation.type": "generation",
  });
  const attempts = spans.filter((span) => span.name === "chat.attempt");
  expect(attempts.map((span) => span.parentSpanContext?.spanId)).toEqual([
    call?.spanContext().spanId,
  ]);
});
