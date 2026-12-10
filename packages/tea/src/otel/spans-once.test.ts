import {
  type Context,
  type Span,
  type SpanOptions,
  SpanStatusCode,
  type Tracer,
} from "@opentelemetry/api";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  type ReadableSpan,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  type AgentMessage,
  type AgentTurn,
  type DefinedAgentEvent,
  type DefinedAgentState,
  defineAgent,
  tool,
} from "../agent/index";
import type { Store } from "../index";
import { memoryStore } from "../mem";
import { agentSpans } from "./index";

// Every span the tracer starts ends exactly once, and nothing is written on a
// span after it ended — across runs traced at once, a cancel, a run out of
// retries, and a process killed while a retry waits or a summary is out and
// resumed from its store. Each attempt hangs under its own call, each call
// under its own run.

const INSTRUCTIONS = "Inspect the pages.";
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
type S = DefinedAgentState<typeof capture>;
type Event = DefinedAgentEvent<typeof capture>;

interface Life {
  readonly name: string;
  ends: number;
  lateWrites: number;
}

/** A tracer that counts each span's ends, and the writes after its first end. */
function counting() {
  const exporter = new InMemorySpanExporter();
  const provider = new BasicTracerProvider({
    spanProcessors: [new SimpleSpanProcessor(exporter)],
  });
  const inner = provider.getTracer("tea-test");
  const lives: Life[] = [];
  const WRITES = new Set([
    "setAttribute",
    "setAttributes",
    "setStatus",
    "updateName",
    "addEvent",
  ]);
  const tracer: Tracer = {
    startSpan(name: string, options?: SpanOptions, ctx?: Context): Span {
      const span = inner.startSpan(name, options, ctx);
      const life: Life = { name, ends: 0, lateWrites: 0 };
      lives.push(life);
      return new Proxy(span, {
        get(target, prop) {
          const value = Reflect.get(target, prop) as unknown;
          if (typeof value !== "function") return value;
          return (...args: unknown[]) => {
            if (prop === "end") life.ends += 1;
            else if (life.ends > 0 && WRITES.has(String(prop))) {
              life.lateWrites += 1;
            }
            return (value as (...a: unknown[]) => unknown).apply(target, args);
          };
        },
      });
    },
    startActiveSpan: (() => {
      throw new Error("not used by agentSpans");
    }) as Tracer["startActiveSpan"],
  };
  const wrong = () => lives.filter((l) => l.ends !== 1 || l.lateWrites > 0);
  return { exporter, tracer, lives, wrong };
}

const isSummary = (messages: readonly AgentMessage[]) => {
  const head = messages[0];
  return head?.role === "system" && head.content !== INSTRUCTIONS;
};

/**
 * Three turns of one capture each, then the answer. `failActs` failures before
 * the third turn's answer; `summaryFails` makes every summarize call throw.
 */
function flaky(opts: { failActs?: number; summaryFails?: boolean }) {
  let acts = 0;
  let failsLeft = opts.failActs ?? 0;
  return async (messages: readonly AgentMessage[]): Promise<AgentTurn> => {
    if (isSummary(messages)) {
      if (opts.summaryFails) throw new Error("summary down");
      return {
        content: "S",
        toolCalls: [],
        usage: { inputTokens: 5, outputTokens: 1 },
        model: "sum",
      };
    }
    if (acts === 2 && failsLeft > 0) {
      failsLeft -= 1;
      throw Object.assign(new Error("overloaded"), { status: 529 });
    }
    acts += 1;
    if (acts <= 3) {
      return {
        content: `c${acts}`,
        toolCalls: [
          { callId: `c${acts}`, name: "capture", args: { page: acts } },
        ],
        usage: { inputTokens: 10, outputTokens: 1 },
        model: "act",
      };
    }
    return { content: "done", toolCalls: [], model: "act" };
  };
}

const RETRY = {
  baseMs: 1,
  factor: 1,
  capMs: 1,
  maxAttempts: 3,
  jitter: "none",
} as const;

const parentName = (spans: readonly ReadableSpan[], span: ReadableSpan) =>
  spans.find((p) => p.spanContext().spanId === span.parentSpanContext?.spanId)
    ?.name;

/** Each attempt under a call, each call and tool under a run. */
function expectNested(spans: readonly ReadableSpan[]) {
  for (const span of spans) {
    if (span.name === "chat.attempt") {
      expect(parentName(spans, span)).toBe("chat");
    } else if (span.name === "chat" || span.name.startsWith("execute_tool")) {
      expect(parentName(spans, span)).toBe("invoke_agent agent");
    }
  }
}

describe("every span ends once", () => {
  it("three runs traced at once through one agentSpans, with retries and summaries", async () => {
    const { exporter, tracer, wrong } = counting();
    const spans = agentSpans({ tracer });
    const agent = () =>
      defineAgent({
        model: flaky({ failActs: 2 }),
        tools: [capture],
        instructions: INSTRUCTIONS,
        retry: RETRY,
        compaction: { compactWhen: (f) => f.turns >= 2 },
      });
    const results = await Promise.all(
      [1, 2, 3].map(() =>
        agent().run("go", { ctx: {}, onEvent: spans.onEvent }),
      ),
    );
    spans.end();

    expect(results.map((r) => r.output?.content)).toEqual([
      "done",
      "done",
      "done",
    ]);
    expect(wrong()).toEqual([]);
    const finished = exporter.getFinishedSpans();
    expectNested(finished);
    expect(
      finished.filter((s) => s.name.startsWith("invoke_agent")),
    ).toHaveLength(3);
    // Each run's retried call: three attempts, the first two failed.
    const retried = finished.filter(
      (s) => s.attributes["tea.agent.attempts"] === 3,
    );
    expect(retried).toHaveLength(3);
    for (const call of retried) {
      const attempts = finished.filter(
        (s) => s.parentSpanContext?.spanId === call.spanContext().spanId,
      );
      expect(attempts.map((s) => s.status.code)).toEqual([
        SpanStatusCode.ERROR,
        SpanStatusCode.ERROR,
        SpanStatusCode.UNSET,
      ]);
    }
  });

  it("a run out of retries, and a run cancelled while its call is out", async () => {
    const { exporter, tracer, wrong } = counting();
    const spans = agentSpans({ tracer });
    const failing = defineAgent({
      model: async () => {
        throw new Error("down");
      },
      tools: [capture],
      instructions: INSTRUCTIONS,
      retry: RETRY,
    });
    await failing
      .run("go", { ctx: {}, onEvent: spans.onEvent })
      .catch(() => undefined);
    const abort = new AbortController();
    const hanging = defineAgent({
      model: () => new Promise<AgentTurn>(() => {}),
      tools: [capture],
      instructions: INSTRUCTIONS,
    });
    const pending = hanging.run("go", {
      ctx: {},
      onEvent: spans.onEvent,
      signal: abort.signal,
    });
    setTimeout(() => abort.abort(), 20);
    await pending;
    spans.end();

    expect(wrong()).toEqual([]);
    const finished = exporter.getFinishedSpans();
    expectNested(finished);
    const [failedCall, cancelledCall] = finished.filter(
      (s) => s.name === "chat",
    );
    // Out of retries: three failed attempts, and the call fails with them.
    expect(failedCall?.status.code).toBe(SpanStatusCode.ERROR);
    expect(
      finished
        .filter(
          (s) =>
            s.parentSpanContext?.spanId === failedCall?.spanContext().spanId,
        )
        .map((s) => [s.attributes["tea.agent.attempt"], s.status.code]),
    ).toEqual([
      [1, SpanStatusCode.ERROR],
      [2, SpanStatusCode.ERROR],
      [3, SpanStatusCode.ERROR],
    ]);
    // Cancelled: a warning, not an error, on the call and its attempt.
    expect(cancelledCall?.status.code).toBe(SpanStatusCode.UNSET);
    expect(cancelledCall?.attributes["langfuse.observation.level"]).toBe(
      "WARNING",
    );
  });
});

describe("a process killed mid-call, its run resumed from the store", () => {
  /**
   * Run until a saved State matches `parked`, then stop listening — the
   * process is gone. A second process resumes the run from that State with a
   * model that no longer fails.
   */
  async function killAndResume(
    parked: (s: S) => boolean,
    opts: { failActs?: number; summaryFails?: boolean; retryMs?: number },
  ) {
    const recordingStore = (initial?: S) => {
      const base = memoryStore<S>(initial);
      const saved: S[] = [];
      const store: Store<S> = {
        ...base,
        save: async (s) => {
          saved.push(JSON.parse(JSON.stringify(s)) as S);
          await base.save(s);
        },
      };
      return { store, saved };
    };
    const agent = (model: ReturnType<typeof flaky>, retryMs = 1) =>
      defineAgent({
        model,
        tools: [capture],
        instructions: INSTRUCTIONS,
        retry: { ...RETRY, baseMs: retryMs, capMs: retryMs },
        compaction: { compactWhen: (f) => f.turns >= 2 },
      });

    const first = recordingStore();
    const killed = counting();
    const killedSpans = agentSpans({ tracer: killed.tracer });
    const firstEvents: Event[] = [];
    let dead = false;
    const abandoned = agent(flaky(opts), opts.retryMs).run("go", {
      ctx: {},
      store: first.store,
      runId: "run-X",
      onEvent: (event) => {
        if (dead) return;
        firstEvents.push(event);
        killedSpans.onEvent(event);
      },
    });
    const until = Date.now() + 5_000;
    while (!first.saved.some(parked) && Date.now() < until) {
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    dead = true;
    const state = first.saved.find(parked);
    if (state === undefined) throw new Error("never reached the parked State");
    // The killed process ends what it had open, as a host's shutdown does.
    killedSpans.end();
    void abandoned.catch(() => undefined);

    const second = recordingStore(state);
    const resumed = counting();
    const resumedSpans = agentSpans({ tracer: resumed.tracer });
    const resumedEvents: Event[] = [];
    const out = await agent(flaky({ ...opts, failActs: 0 })).run("go", {
      ctx: {},
      store: second.store,
      runId: "run-X",
      onEvent: (event) => {
        resumedEvents.push(event);
        resumedSpans.onEvent(event);
      },
    });
    resumedSpans.end();
    return { out, killed, resumed, firstEvents, resumedEvents };
  }

  const brainEvents = (events: readonly Event[]) =>
    events.flatMap((e) =>
      e._tag === "BrainStarted" || e._tag === "BrainFailed"
        ? [`${e._tag}:${e.purpose}:${e.attempt}`]
        : e._tag === "CompactionSettled"
          ? ["CompactionSettled"]
          : [],
    );

  it("while a brain retry waits: the resumed process opens the call at the attempt it re-fires", async () => {
    const r = await killAndResume(
      (s) => s.resilience.calls.act?.phase === "waiting_retry",
      { failActs: 2, retryMs: 50 },
    );

    expect(r.out.output?.content).toBe("done");
    expect(r.killed.wrong()).toEqual([]);
    expect(r.resumed.wrong()).toEqual([]);
    // The killed process saw the first attempt fail and a retry armed.
    expect(brainEvents(r.firstEvents).slice(-1)).toEqual(["BrainFailed:act:1"]);
    // The resumed one re-fires the call at attempt 2, which answers.
    expect(brainEvents(r.resumedEvents)[0]).toBe("BrainStarted:act:2");
    const resumedSpans = r.resumed.exporter.getFinishedSpans();
    expectNested(resumedSpans);
    const call = resumedSpans.find(
      (s) =>
        s.name === "chat" &&
        resumedSpans.some(
          (a) =>
            a.parentSpanContext?.spanId === s.spanContext().spanId &&
            a.attributes["tea.agent.attempt"] === 2,
        ),
    );
    expect(call?.status.code).toBe(SpanStatusCode.UNSET);
    expect(call?.attributes["tea.run.detached"]).toBeUndefined();
    // The killed leg's call is in its trace too, ended as detached.
    const killedCall = r.killed.exporter
      .getFinishedSpans()
      .filter((s) => s.name === "chat")
      .at(-1);
    expect(killedCall?.attributes["tea.run.detached"]).toBe(true);
  });

  it("while a summary is out: the resumed process re-fires it as a call of its own", async () => {
    const r = await killAndResume(
      (s) => s.conversation?.awaiting.kind === "compacting",
      {},
    );

    expect(r.out.output?.content).toBe("done");
    expect(r.killed.wrong()).toEqual([]);
    expect(r.resumed.wrong()).toEqual([]);
    expect(brainEvents(r.resumedEvents).slice(0, 2)).toEqual([
      "BrainStarted:$compact:1",
      "CompactionSettled",
    ]);
    const resumedSpans = r.resumed.exporter.getFinishedSpans();
    expectNested(resumedSpans);
    expect(
      resumedSpans.filter(
        (s) =>
          s.name === "chat" && s.attributes["tea.agent.purpose"] === "$compact",
      ),
    ).not.toHaveLength(0);
  });

  it("while a summary's retry waits: every span still ends once", async () => {
    const r = await killAndResume(
      (s) => s.compaction.calls.$compact?.phase === "waiting_retry",
      { summaryFails: true, retryMs: 50 },
    );

    expect(r.out.output?.content).toBe("done");
    expect(r.killed.wrong()).toEqual([]);
    expect(r.resumed.wrong()).toEqual([]);
    expectNested(r.resumed.exporter.getFinishedSpans());
  });
});
