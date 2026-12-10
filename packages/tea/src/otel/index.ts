/**
 * @packageDocumentation
 * @demlik/tea/otel — an agent run as OpenTelemetry spans.
 *
 * `traceAgent(runtime, { tracer })` listens to an agent runtime's semantic
 * events and writes one span tree per run: a run span, a `chat` span per model
 * call with a `chat.attempt` child per attempt, and a tool span per tool call.
 * Nothing here touches the reducer: the spans are a projection of the
 * `AgentEvent` stream.
 *
 * The attributes follow the OpenTelemetry GenAI semantic conventions
 * (`gen_ai.*`, `client-inference.md` in `open-telemetry/semantic-conventions-genai`),
 * plus Langfuse's observation attributes (`langfuse.*`), so Langfuse renders
 * the run as an agent with generations and tool calls without tea depending on
 * any Langfuse package. Any OTel backend reads the same spans.
 *
 * ## One call, its attempts beneath it
 *
 * The GenAI inference span covers the logical call as its caller sees it,
 * automatic retries included, until the answer arrives or the call fails or is
 * cancelled. So the `chat` span opens on a call's first attempt and closes on
 * its answer or its last failure, with the backoff waits inside it. It carries
 * the usage, the final status and `gen_ai.response.model`, and Langfuse reads
 * it as the generation. Its name is `chat <request model>` when
 * {@link TraceAgentOptions.model | model} names one, else `chat`: the agent's
 * call carries no model id, and the conventions name the span for the model
 * asked for, never the one that answered.
 *
 * Under it, each attempt is a `chat.attempt` client span, as the HTTP client
 * conventions draw a retried request: one span per attempt over the wire. It
 * carries `tea.agent.attempt`, from 1, and no `gen_ai.*` attribute or usage, so
 * nothing counts a call twice. A failed attempt ends in error with an
 * `error.type` — `deadline_exceeded`, `malformed_result`, the provider's status
 * or code, the thrown error's class, or `_OTHER` — and `tea.agent.retrying`.
 *
 * The summarize call a compaction makes has the same shape, with
 * `tea.agent.purpose` `$compact` where the agent's own turns have `act`.
 *
 * `@opentelemetry/api` is an optional peer. Only this entry imports it.
 *
 * ## One trace across a kill
 *
 * The trace id is derived from the run's `runId` — the SHA-256 of it, cut to
 * 32 hex characters, which is exactly Langfuse's `createTraceId(runId)` — and
 * the run span is parented to a detached span context carrying it. The id
 * lives on the durable Model, so a process that resumes the run from its
 * `Store` writes into the same trace as the one that was killed. Spans the
 * killed process never ended are never exported; OpenTelemetry exports a span
 * when it ends. What it did end is in the trace beside the resumed leg.
 * This holds only on the default path: a run started under a host's `parent`
 * is in the host's trace, and keeping it one trace across a kill is the host's.
 *
 * ## Time
 *
 * Every span starts and ends at the `at` of the event that opened or closed
 * it, and `at` is read as **epoch milliseconds** — the runtime's `clock`
 * contract. It reaches OpenTelemetry as an exact `HrTime`, never a bare
 * number, so a small clock value (a logical or test clock) stays the instant
 * it names instead of being rebased onto process start.
 */

import {
  type Attributes,
  type Context,
  type HrTime,
  ROOT_CONTEXT,
  type Span,
  SpanKind,
  type SpanOptions,
  SpanStatusCode,
  TraceFlags,
  type Tracer,
  trace,
} from "@opentelemetry/api";
import {
  AGENT_EVENT_TYPES,
  type AgentEndedStatus,
  type AgentEvent,
  type ToolFailure,
  type TurnUsage,
} from "../agent/index";

// The GenAI inference span's name: `{gen_ai.operation.name}
// {gen_ai.request.model}`, or the bare operation when no request model is
// known.
const chatName = (model: string | undefined): string =>
  model === undefined ? "chat" : `chat ${model}`;

// One attempt of a model call, under the call's span.
const ATTEMPT_SPAN = "chat.attempt";

// OpenTelemetry's `error.type` fallback.
const OTHER_ERROR = "_OTHER";

import { sha256Hex } from "./sha256";

/**
 * A mask over one exported input or output — the same shape as
 * `LangfuseSpanProcessor`'s `mask`, so one function serves both. `data` is the
 * value already serialized to JSON; return what should be exported instead.
 */
export type SpanMask = (params: { readonly data: unknown }) => unknown;

/** How {@link traceAgent} writes spans. */
export interface TraceAgentOptions {
  /** The tracer the spans are started on — `provider.getTracer("…")`. */
  readonly tracer: Tracer;
  /**
   * Applied to every exported input and output. Omit → {@link maskBase64DataUris},
   * which keeps a screenshot a tool returned from being exported as megabytes
   * of base64.
   */
  readonly mask?: SpanMask;
  /**
   * The agent's name, on `gen_ai.agent.name`, the run span's name and
   * Langfuse's trace name. Omit → `"agent"`.
   */
  readonly name?: string;
  /**
   * The model the agent asks for: every `chat` span's `gen_ai.request.model`,
   * and its name, `chat <model>`. Omit → the span is named `chat`. The model
   * that answered, when the turn reports it as `AgentTurn.model`, goes on
   * `gen_ai.response.model` either way.
   */
  readonly model?: string;
  /**
   * The trace id a run writes into, from its `runId`. Omit → {@link runTraceId}.
   * Must return 32 lowercase hex characters, not all zero. Not called when
   * {@link TraceAgentOptions.parent | parent} is given.
   */
  readonly traceIdOf?: (runId: string) => string;
  /**
   * The context every run span starts under — a span the host already has
   * open, as `trace.setSpan(context.active(), span)`. The run then lands in the
   * host's trace as that span's child, and its brain and tool spans follow.
   *
   * `parent` wins over `traceIdOf`: when both are given, the run is in the
   * parent's trace and `traceIdOf` is never called. With a `parent`, the run's
   * trace is the host's, so keeping one trace across a kill is the host's job
   * too — a resumed run's spans go wherever the resuming host's `parent`
   * points. Omit → each run hangs off a detached parent in the trace
   * `traceIdOf(runId)` names, which a resumed process derives again.
   */
  readonly parent?: Context;
}

/** Anything that delivers an agent's events by type — a runtime built from a `defineAgent` machine. */
export interface AgentEventSource<R> {
  on<K extends AgentEvent<R>["_tag"]>(
    type: K,
    handler: (event: Extract<AgentEvent<R>, { _tag: K }>) => void,
  ): () => void;
}

/**
 * Trace an agent runtime into OpenTelemetry. Subscribes to every
 * `AgentEvent` type on `runtime` and returns a cleanup that detaches the
 * subscriptions and ends any span still open, at the `at` of the last event
 * its run folded.
 *
 * The runtime must project events — built from
 * `run(wired.machine, { ...wired, ctx })`, the `wired` that
 * `defineAgent(...).machine(input)` returns, which carries the projector. For
 * `agent.run`, which takes an `onEvent` listener instead of handing out its
 * runtime, wire {@link agentSpans}'s `onEvent` there.
 *
 * Each span is timed by its events' `at`, read as epoch milliseconds.
 *
 * @example
 * ```ts
 * import { type AgentEventSource, traceAgent } from "@demlik/tea/otel";
 * import type { TracerProvider } from "@opentelemetry/api";
 *
 * declare const provider: TracerProvider;
 * // Built with `run(wired.machine, { ...wired, ctx }).ready`.
 * declare const runtime: AgentEventSource<string>;
 *
 * const stop = traceAgent(runtime, { tracer: provider.getTracer("audit") });
 * ```
 */
export function traceAgent<R>(
  runtime: AgentEventSource<R>,
  opts: TraceAgentOptions,
): () => void {
  const spans = agentSpans<R>(opts);
  const offs = AGENT_EVENT_TYPES.map((type) => runtime.on(type, spans.onEvent));
  return () => {
    for (const off of offs) off();
    spans.end();
  };
}

/** The span writer {@link traceAgent} subscribes, for wiring to an `onEvent` listener. */
export interface AgentSpans<R> {
  /** Fold one event into the span tree. */
  readonly onEvent: (event: AgentEvent<R>) => void;
  /**
   * End every span still open — the leg this process ran, when it stops
   * before its run does. Each carries `tea.run.detached: true`.
   *
   * With `at`, every open span ends at `at`, used as given. Without it, each
   * run's spans end at the `at` of the last event that run folded — its own
   * clock, never wall time.
   */
  readonly end: (at?: number) => void;
}

/**
 * The span writer behind {@link traceAgent}, as a listener. Use it where the
 * events arrive through a callback rather than a runtime:
 *
 * @example
 * ```ts
 * import { defineAgent } from "@demlik/tea/agent";
 * import { agentSpans } from "@demlik/tea/otel";
 * import { trace } from "@opentelemetry/api";
 *
 * const agent = defineAgent({
 *   model: async () => ({ content: "done", toolCalls: [] }),
 *   tools: [],
 *   instructions: "Summarise the page.",
 * });
 *
 * const spans = agentSpans({ tracer: trace.getTracer("audit") });
 * await agent.run("https://example.com", { onEvent: spans.onEvent });
 * ```
 */
export function agentSpans<R>(opts: TraceAgentOptions): AgentSpans<R> {
  const { tracer } = opts;
  const mask = opts.mask ?? maskBase64DataUris;
  const name = opts.name ?? "agent";
  const traceIdOf = opts.traceIdOf ?? runTraceId;
  const { parent, model: requested } = opts;
  const parentOf = (runId: string): Context =>
    parent ?? detachedParent(traceIdOf(runId), runId);
  const runs = new Map<string, OpenRun>();

  const exported = (value: unknown): string => {
    const masked = mask({ data: json(value) });
    return typeof masked === "string" ? masked : json(masked);
  };

  const openRun = (runId: string, at: number): OpenRun => {
    const known = runs.get(runId);
    if (known !== undefined) return known;
    const parent = parentOf(runId);
    const span = startSpan(
      tracer,
      `invoke_agent ${name}`,
      at,
      {
        kind: SpanKind.INTERNAL,
        attributes: {
          "gen_ai.operation.name": "invoke_agent",
          "gen_ai.agent.name": name,
          "gen_ai.conversation.id": runId,
          "langfuse.observation.type": "agent",
          "langfuse.trace.name": name,
          "tea.run.id": runId,
        },
      },
      parent,
    );
    const opened: OpenRun = {
      span,
      context: trace.setSpan(parent, span),
      call: null,
      tools: new Map(),
      lastAt: at,
    };
    runs.set(runId, opened);
    return opened;
  };

  const onEvent = (event: AgentEvent<R>): void => {
    const run = openRun(event.runId, event.at);
    run.lastAt = event.at;
    switch (event._tag) {
      case "BrainStarted": {
        // A boot in the same process re-issues the attempt already open.
        if (run.call !== null && run.call.attempt !== null) return;
        const call = run.call ?? openCall(run, event);
        call.attempt = startSpan(
          tracer,
          ATTEMPT_SPAN,
          event.at,
          {
            kind: SpanKind.CLIENT,
            attributes: {
              "langfuse.observation.type": "span",
              "tea.agent.attempt": event.attempt,
            },
          },
          call.context,
        );
        call.attempts += 1;
        return;
      }
      case "BrainFailed": {
        const call = run.call;
        if (call === null) return;
        const type = event.error.type ?? OTHER_ERROR;
        if (call.attempt !== null) {
          call.attempt.setAttributes({
            "langfuse.observation.output": exported(event.error),
            "tea.agent.retrying": event.retrying,
          });
          failed(call.attempt, event.error.reason, type);
          endSpan(call.attempt, event.at);
          call.attempt = null;
        }
        // A retry follows: the call goes on, and its span with it.
        if (event.retrying) return;
        call.span.setAttributes({
          "langfuse.observation.output": exported(event.error),
          "tea.agent.attempts": call.attempts,
        });
        failed(call.span, event.error.reason, type);
        endSpan(call.span, event.at);
        run.call = null;
        return;
      }
      case "TurnSettled":
        settleCall(run, event.at, event.turn, event.usage, event.turn.model);
        return;
      case "CompactionSettled":
        settleCall(
          run,
          event.at,
          { summary: event.summary, folded: event.folded },
          event.usage,
          event.model,
        );
        return;
      case "ToolStarted": {
        if (run.tools.has(event.callId)) return;
        run.tools.set(
          event.callId,
          startSpan(
            tracer,
            `execute_tool ${event.name}`,
            event.at,
            {
              kind: SpanKind.INTERNAL,
              attributes: {
                "gen_ai.operation.name": "execute_tool",
                "gen_ai.tool.name": event.name,
                "gen_ai.tool.call.id": event.callId,
                "langfuse.observation.type": "tool",
                "langfuse.observation.input": exported(event.args),
              },
            },
            run.context,
          ),
        );
        return;
      }
      case "ToolSettled": {
        const span = run.tools.get(event.callId);
        if (span === undefined) return;
        span.setAttribute(
          "langfuse.observation.output",
          exported(event.result),
        );
        endSpan(span, event.at);
        run.tools.delete(event.callId);
        return;
      }
      case "ToolFailed": {
        const span = run.tools.get(event.callId);
        if (span === undefined) return;
        span.setAttribute(
          "langfuse.observation.output",
          exported(event.failure),
        );
        failed(span, event.failure.reason, errorType(event.failure));
        endSpan(span, event.at);
        run.tools.delete(event.callId);
        return;
      }
      case "CompactionDisabled":
        return;
      case "RunDone":
        closeRun(run, event.status, event.at, exported);
        runs.delete(event.runId);
        return;
    }
  };

  // The span of one logical model call, open from its first attempt to its
  // answer or its last failure, every retry and wait inside it.
  const openCall = (
    run: OpenRun,
    started: {
      readonly at: number;
      readonly turn: number;
      readonly purpose: string;
      readonly payload: unknown;
    },
  ): OpenCall => {
    const span = startSpan(
      tracer,
      chatName(requested),
      started.at,
      {
        kind: SpanKind.CLIENT,
        attributes: {
          "gen_ai.operation.name": "chat",
          ...(requested === undefined
            ? {}
            : { "gen_ai.request.model": requested }),
          "langfuse.observation.type": "generation",
          "langfuse.observation.input": exported(started.payload),
          "tea.agent.turn": started.turn,
          "tea.agent.purpose": started.purpose,
        },
      },
      run.context,
    );
    const call: OpenCall = {
      span,
      context: trace.setSpan(run.context, span),
      attempt: null,
      attempts: 0,
    };
    run.call = call;
    return call;
  };

  // End the open call on the answer it got: what it said, what it cost and,
  // when the model reported it, which model answered. The name stays the
  // request's: the conventions name the span for the model asked for.
  const settleCall = (
    run: OpenRun,
    at: number,
    output: unknown,
    usage: TurnUsage | undefined,
    answered: string | undefined,
  ): void => {
    const call = run.call;
    const span =
      call?.span ??
      startSpan(
        tracer,
        chatName(requested),
        at,
        { kind: SpanKind.CLIENT },
        run.context,
      );
    run.call = null;
    try {
      span.setAttributes({
        ...(answered === undefined
          ? {}
          : { "gen_ai.response.model": answered }),
        "langfuse.observation.output": exported(output),
        ...(call === null ? {} : { "tea.agent.attempts": call.attempts }),
        ...usageAttributes(usage),
      });
    } finally {
      if (call !== null && call.attempt !== null) endSpan(call.attempt, at);
      endSpan(span, at);
    }
  };

  const end = (at?: number): void => {
    for (const run of runs.values()) {
      const endAt = at ?? run.lastAt;
      for (const span of [...openChildren(run), run.span]) {
        span.setAttribute("tea.run.detached", true);
        endSpan(span, endAt);
      }
    }
    runs.clear();
  };

  return { onEvent, end };
}

/**
 * The default {@link SpanMask}: every base64 `data:` URI in a string becomes
 * `[base64 data URI stripped before export]`. Anything that is not a string
 * passes through untouched.
 */
export const maskBase64DataUris: SpanMask = ({ data }) =>
  typeof data === "string"
    ? data.replace(BASE64_DATA_URI, STRIPPED_DATA_URI)
    : data;

/**
 * The trace id a run's spans are written into: the SHA-256 of `runId` as
 * lowercase hex, cut to 32 characters. It equals Langfuse's
 * `createTraceId(runId)`, so a trace can be looked up by the run it traced.
 */
export function runTraceId(runId: string): string {
  return sha256Hex(runId).slice(0, 32);
}

// ---------------------------------------------------------------------------

const BASE64_DATA_URI = /data:[^;]+;base64,[A-Za-z0-9+/=]+/g;
const STRIPPED_DATA_URI = "[base64 data URI stripped before export]";

interface OpenRun {
  readonly span: Span;
  readonly context: Context;
  /** The model call in flight: brain and summarize calls never overlap. */
  call: OpenCall | null;
  readonly tools: Map<string, Span>;
  /** The `at` of the last event this run folded — where a detach ends it. */
  lastAt: number;
}

// The one place a run's clock becomes OpenTelemetry time. `at` is epoch
// milliseconds. A bare number is ambiguous to the SDK: one no bigger than
// `performance.now()` is read as milliseconds since process start and rebased
// onto `performance.timeOrigin`, so a small clock value would silently move by
// however long the process has been up (#367). An `HrTime` is taken as-is.
function spanTime(at: number): HrTime {
  const seconds = Math.floor(at / 1_000);
  const nanos = Math.round((at - seconds * 1_000) * 1_000_000);
  return nanos === 1_000_000_000 ? [seconds + 1, 0] : [seconds, nanos];
}

// A span opened at `at`. The options carry no `startTime`, so no call site
// can hand OpenTelemetry a raw clock value.
function startSpan(
  tracer: Tracer,
  spanName: string,
  at: number,
  options: Omit<SpanOptions, "startTime">,
  context: Context,
): Span {
  return tracer.startSpan(
    spanName,
    { ...options, startTime: spanTime(at) },
    context,
  );
}

// The one place a span ends. Every `Span#end` in this module goes through it,
// which `span-end.test.ts` holds, so no end reaches OpenTelemetry off the
// run's clock.
function endSpan(span: Span, at: number): void {
  span.end(spanTime(at));
}

// The detached parent a run span hangs off when the host gives none. Its span
// id is derived from the run rather than a constant so two runs never share a
// phantom parent; it is never exported itself, only named as a parent.
function detachedParent(traceId: string, runId: string): Context {
  return trace.setSpanContext(ROOT_CONTEXT, {
    traceId,
    spanId: sha256Hex(runId).slice(32, 48),
    traceFlags: TraceFlags.SAMPLED,
    isRemote: true,
  });
}

interface OpenCall {
  readonly span: Span;
  /** Where the call's attempts hang. */
  readonly context: Context;
  /** The attempt out now; `null` while a retry waits. */
  attempt: Span | null;
  /** How many attempts this process saw start. */
  attempts: number;
}

// A child is listed before its parent, so an ending walks inside out.
function openChildren(run: OpenRun): readonly Span[] {
  const call = run.call;
  return [
    ...(call === null
      ? []
      : [...(call.attempt === null ? [] : [call.attempt]), call.span]),
    ...run.tools.values(),
  ];
}

// End the run span and whatever it still holds open, with the ending the run
// reached. A child still open when a run fails or is cancelled did not
// finish, and says so.
function closeRun(
  run: OpenRun,
  status: AgentEndedStatus,
  at: number,
  exported: (value: unknown) => string,
): void {
  switch (status.kind) {
    case "done":
      // Nothing is still open on a run that finished, unless a settle never
      // reached the events — end it rather than leave it unexported.
      for (const span of openChildren(run)) endSpan(span, at);
      run.span.setAttribute(
        "langfuse.observation.output",
        exported(status.output),
      );
      break;
    case "failed": {
      const reason = status.failure.reason;
      for (const span of openChildren(run)) {
        failed(
          span,
          `run failed (${reason}) before this settled`,
          "run_failed",
        );
        endSpan(span, at);
      }
      run.span.setAttribute(
        "langfuse.observation.output",
        exported(status.failure),
      );
      failed(run.span, `run failed: ${reason}`, reason);
      break;
    }
    case "cancelled":
      for (const span of openChildren(run)) {
        cancelled(span);
        endSpan(span, at);
      }
      cancelled(run.span);
      break;
  }
  endSpan(run.span, at);
}

function failed(span: Span, message: string, type: string): void {
  span.setStatus({ code: SpanStatusCode.ERROR, message });
  span.setAttributes({
    "error.type": type,
    "langfuse.observation.level": "ERROR",
    "langfuse.observation.status_message": message,
  });
}

// Cancelled is not an error — the caller asked — so the status stays unset
// and Langfuse reads it as a warning.
function cancelled(span: Span): void {
  span.setAttributes({
    "langfuse.observation.level": "WARNING",
    "langfuse.observation.status_message": "cancelled",
  });
}

function errorType(failure: ToolFailure): string {
  return failure._tag ?? "tool_error";
}

// The token usage the provider reported for the turn (#332), as the GenAI
// usage attributes Langfuse reads into the generation's usage. A turn with no
// reported usage contributes nothing, rather than a zero that reads as free.
function usageAttributes(usage: TurnUsage | undefined): Attributes {
  if (usage === undefined) return {};
  return {
    "gen_ai.usage.input_tokens": usage.inputTokens,
    "gen_ai.usage.output_tokens": usage.outputTokens,
    ...(usage.cachedInputTokens === undefined
      ? {}
      : { "gen_ai.usage.cache_read.input_tokens": usage.cachedInputTokens }),
    ...(usage.reasoningTokens === undefined
      ? {}
      : { "gen_ai.usage.reasoning.output_tokens": usage.reasoningTokens }),
  };
}

function json(value: unknown): string {
  try {
    return JSON.stringify(value) ?? "null";
  } catch {
    return JSON.stringify(String(value));
  }
}
