# Trace an agent run in Langfuse

This page gets an agent run into Langfuse as one trace. The trace holds a span
for the run, a generation for each model call, a span under it for each attempt
of that call, and a tool span for each tool call. `traceAgent` from `@demlik/tea/otel` writes the spans from the agent's
events, and Langfuse's own span processor exports them over OpenTelemetry.

Install the OpenTelemetry API, an SDK tracer provider and Langfuse's processor
beside tea:

```sh
pnpm add @opentelemetry/api @opentelemetry/sdk-trace-base @langfuse/otel
```

`@opentelemetry/api` is the optional peer `@demlik/tea/otel` imports. The other
two are *your* dependencies: tea names no Langfuse package. What ties the spans
to Langfuse is the attributes tea writes on them.

Set `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY` and `LANGFUSE_BASE_URL` in the
environment the agent runs in.

## 1. Point a tracer at Langfuse

```ts
import { LangfuseSpanProcessor } from "@langfuse/otel";
import { BasicTracerProvider } from "@opentelemetry/sdk-trace-base";
import { maskBase64DataUris } from "@demlik/tea/otel";

/**
 * A tracer whose spans go to Langfuse. The processor reads
 * `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY` and `LANGFUSE_BASE_URL` from
 * the environment. Build it once per process and share it.
 */
export function langfuseTracing(name: string) {
  const processor = new LangfuseSpanProcessor({ mask: maskBase64DataUris });
  const provider = new BasicTracerProvider({ spanProcessors: [processor] });
  return {
    tracer: provider.getTracer(name),
    flush: () => processor.forceFlush(),
  };
}
```

`traceAgent` already strips base64 `data:` URIs from the inputs and outputs it
writes, so a screenshot a tool returned is not exported as megabytes of base64.
Handing the same `maskBase64DataUris` to the processor applies that to every
other span it exports too, such as a model SDK's own telemetry. On Node,
`NodeTracerProvider` from `@opentelemetry/sdk-trace-node` takes the same
`spanProcessors`.

## 2. Trace a runtime

When you drive the agent with `run(wired.machine, { ...wired, ctx })`, or
through `createAgentHost` in a Durable Object, you hold its runtime. The
machine's `events` projector comes with `wired`, so the runtime delivers the
agent's events. Hand it to `traceAgent` before you dispatch the first Msg:

```ts
import { type AgentEventSource, traceAgent } from "@demlik/tea/otel";

/**
 * Trace every run a runtime drives. `runtime` is one built from
 * `agent.machine(input)`, spread whole into `run`. Returns the cleanup that
 * detaches the tracer.
 */
export function traced<R>(
  runtime: AgentEventSource<R>,
  langfuse: ReturnType<typeof langfuseTracing>,
): () => void {
  return traceAgent(runtime, { tracer: langfuse.tracer, name: "audit-agent" });
}
```

Spread `wired` whole. Its `events` is built over the agent's own tool router, so
a tool that succeeds reports `ToolSettled`. A runtime given an `agentEvents()`
of your own and no router never reports `ToolSettled`: a successful tool's span
stays open until the run ends, with no result on it.

## 3. Or trace a `defineAgent` run

`defineAgent` keeps its runtime to itself and hands its events to `onEvent`
instead. Put `agentSpans`, the span writer `traceAgent` uses, on that listener:

```ts
import { agentSpans } from "@demlik/tea/otel";

const langfuse = langfuseTracing("notebook-agent");

export async function runTraced(input: string) {
  const spans = agentSpans({ tracer: langfuse.tracer, name: "notebook-agent" });
  try {
    return await agent.run(input, { onEvent: spans.onEvent });
  } finally {
    // A run that threw leaves its spans open; end them so they export.
    spans.end();
    // The processor batches. Flush before a serverless handler returns.
    await langfuse.flush();
  }
}
```

`agent` is the tutorial's `defineAgent` agent, from
[Build a durable agent](../tutorial/build-a-durable-agent.md).

## What lands in Langfuse

| Span | Langfuse type | Opens on | Closes on | Input → output |
| --- | --- | --- | --- | --- |
| `invoke_agent <name>` | agent | the run's first event | `RunDone` | the terminal turn |
| `chat` or `chat <model>` | generation | a call's first `BrainStarted` | `TurnSettled`, `CompactionSettled`, or a `BrainFailed` with no retry | the call's `payload` → the turn, the summary or the last failure |
| `chat.attempt` | span | each `BrainStarted` | that attempt's answer or `BrainFailed` | → the failure, when it failed |
| `execute_tool <tool>` | tool | `ToolStarted` | `ToolSettled` or `ToolFailed` | the call's `args` → its result or failure |

The generation and tool spans are children of the run span, and each attempt
is a child of its generation. Each span carries
the OpenTelemetry GenAI attributes, such as `gen_ai.operation.name`,
`gen_ai.tool.name` and `gen_ai.tool.call.id`, beside
Langfuse's `langfuse.observation.*` ones. A span's start and end times are the
`at` of the transitions that opened and closed it.

- **A failed attempt** is an error span. When a retry follows, its generation
  stays open and is not an error. A call out of attempts ends its generation as
  an error too: for the agent's own call that fails the run, and for a summary
  the run goes on without the fold.
- **A failed tool call** is an error span, with the failure's `reason` as the
  status message and its `_tag` as `error.type`. The run goes on, so its span is
  not an error.
- **A run that fails** ends its span as an error, and every span it still held
  open with it.
- **A cancelled run** ends its span, and any it held open, at level `WARNING`
  rather than as errors. Nothing went wrong; the caller stopped it.

## One generation per call, one span per attempt

The OpenTelemetry GenAI conventions
([`client-inference.md`](https://github.com/open-telemetry/semantic-conventions-genai/blob/main/docs/gen-ai/client-inference.md))
say the inference span covers the logical call as its caller sees it,
automatic retries included, until the answer arrives or the call fails or is
cancelled. So a call whose model fails twice and then answers is one `chat`
generation, from its first attempt to its answer, the backoff waits inside it.
It carries the usage, the final status and the model that answered.

Under it, each attempt is a `chat.attempt` span, the way the
[HTTP client conventions](https://opentelemetry.io/docs/specs/semconv/http/http-spans/)
draw a retried request: one span per attempt over the wire. It carries
`tea.agent.attempt`, counting from 1, and no `gen_ai.*` attribute or usage, so
nothing counts a call or its tokens twice. A failed attempt ends as an error,
with the failure's reason as its status message, `tea.agent.retrying` saying
whether another attempt follows, and an `error.type`:

| `error.type` | When |
| --- | --- |
| `deadline_exceeded` | the attempt ran out of time |
| `malformed_result` | the model answered something that is not a turn or a summary |
| the provider's status, such as `429` or `529` | the thrown error carries a numeric `status`, as the Anthropic and OpenAI SDKs' errors do |
| the error's `code`, such as `ECONNRESET` | the thrown error carries a string `code` |
| the error's class, such as `TypeError` | the thrown error is a named subclass of `Error` |
| `_OTHER` | none of the above |

The summarize call a compaction makes has the same shape, with
`tea.agent.purpose` `$compact` where the agent's own calls have `act`, and its
own usage and model.

## Name the model

Langfuse prices a generation by its model name. Two places give it one:

- **The model reports it.** Return `model` on the turn, beside `usage`, with the
  name the provider's response gave, as the
  [tutorial's adapter](../tutorial/build-a-durable-agent.md#give-the-agent-a-brain)
  does: `{ content, toolCalls, usage, model: response.model }`. It lands on
  `gen_ai.response.model`.
- **You configure it.** `traceAgent(runtime, { tracer, model: "claude-sonnet-5-5" })`
  puts the model you ask for on every generation's `gen_ai.request.model`, and
  names the span `chat claude-sonnet-5-5`.

The span is named for the model asked for, never the one that answered, as the
conventions say. The agent's call carries no model id, so without `model` the
span is plain `chat`, with the answering model on the attribute beside it.

## Usage

When the model reported a turn's token usage, its generation carries it as
`gen_ai.usage.input_tokens` and `gen_ai.usage.output_tokens`, plus the cached
and reasoning counts when the provider gave them. Langfuse reads those as the
generation's usage. Only the generation carries them, never an attempt, so a
retried call's tokens count once.

## A resumed run stays one trace

The trace id is the run's `runId` hashed: `runTraceId(runId)`, which equals
Langfuse's `createTraceId(runId)` from `@langfuse/tracing`. So you can look a
run's trace up by its id. The `runId` lives on the durable Model. A process that
resumes the run from its `Store` writes into the same trace as the process that
was killed.

What a killed process started and never ended is not in the trace, because
OpenTelemetry exports a span only when it ends. What it did end is there, beside
the resumed process's spans. The resumed process reports each model call and
tool call it re-issues as started again, so its spans open and close normally.
With `eventSourcedStore`, these events come from the deliveries the engine
reissues from the log, including calls whose start transition was already committed.
A call it resumes while a retry waits opens a generation in the resumed leg,
whose first attempt span carries the attempt number it re-fires, such as 2.

## Any OpenTelemetry backend

Any OpenTelemetry backend reads the same spans. Swap `LangfuseSpanProcessor` for
your backend's processor, such as `BatchSpanProcessor` over an OTLP exporter,
and nothing else changes. The `gen_ai.*` attributes are the standard GenAI
conventions, and a backend that does not know the `langfuse.*` ones ignores
them.
