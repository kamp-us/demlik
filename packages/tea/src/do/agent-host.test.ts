/**
 * createAgentHost — the build-once cell must be race-safe (#313).
 *
 * The bug: the memo cell held only the SETTLED runtime, assigned after the boot
 * await. Two concurrent activations (an `/sse` open + an inbound dispatch in the
 * same wake) both passed the empty fast-path guard and each built a runtime —
 * a double boot with duplicate SSE wiring against one storage. The fix memoizes
 * the IN-FLIGHT build promise, assigned synchronously before the first await, so
 * concurrent callers share the one build.
 *
 * The load-bearing property here: N concurrent `runtime()` calls invoke
 * `buildMachine` (and thus `run` + SSE wiring + autoBoot) exactly once and all
 * resolve to the SAME runtime handle. `reset()` then lets the next call rebuild.
 *
 * Globals are NOT enabled in vitest.config.ts — describe/it/expect are imported.
 * The agent fixture mirrors `agent-events.test.ts`: a real agent wired
 * through `toMachine`, driven by a fresh in-memory store.
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createAgent } from "../agent/create-agent";
import { type AgentState, tool, toolRouter } from "../agent/index";
import type { Store } from "../index";
import { run } from "../promise";
import { createAgentHost } from "./agent-host";

const lookup = tool(
  "lookup",
  {
    description: "Look a thing up.",
    input: z.object({ q: z.string() }),
    ok: z.string(),
    err: [],
  },
  async ({ q }, _ctx, { ok }) => ok(`done:${q}`),
);

function fakeModel(invoke: () => Promise<unknown>) {
  return () => invoke();
}

const retry = {
  baseMs: 100,
  factor: 2,
  capMs: 10_000,
  maxAttempts: 3,
  jitter: "full" as const,
};

type S = AgentState<string>;

// A tiny in-memory `Store<S>` — always fresh (`load` → null), so every build is
// an independent cold boot. Mirrors `boot-resume.test.ts`'s `memStore`.
function freshStore(): Store<S> {
  let cell: S | null = null;
  return {
    async load() {
      return cell;
    },
    async save(state) {
      cell = state;
    },
    migrate(raw) {
      return (raw as S | null) ?? null;
    },
  };
}

/**
 * A host over a real (fresh) agent whose `buildMachine` counts its invocations —
 * one call per host build. `builds` is the observable the race turns on.
 */
function makeHost(
  overrides: Partial<Parameters<typeof createAgentHost>[0]> = {},
) {
  const model = fakeModel(async () => ({ content: "idle", toolCalls: [] }));
  const agent = createAgent<typeof lookup>({
    model,
    retry,
    tools: toolRouter([lookup]),
  });

  let builds = 0;
  const host = createAgentHost<string, null>({
    run,
    buildMachine: () => {
      builds += 1;
      return agent.toMachine();
    },
    store: freshStore(),
    ctx: {} as object,
    toSseFrame: () => null,
    now: () => 0,
    ...overrides,
  });
  return { host, builds: () => builds };
}

describe("createAgentHost — onError (ADR 0031)", () => {
  it("hands its `onError` to the engine's run", async () => {
    const onError = () => {};
    const seen: unknown[] = [];
    const { host } = makeHost({
      onError,
      run: (machine, opts) => {
        seen.push(opts.onError);
        return run(machine, opts);
      },
    });

    await host.runtime();

    expect(seen).toEqual([onError]);
    await host.reset();
  });
});

describe("createAgentHost — build-once cell is race-safe (#313)", () => {
  it("concurrent runtime() calls share one build and one runtime handle", async () => {
    const { host, builds } = makeHost();

    // Two activations racing BEFORE the first settles — the exact shape #313
    // describes (an `/sse` open + an inbound dispatch in the same wake).
    const [a, b, c] = await Promise.all([
      host.runtime(),
      host.runtime(),
      host.runtime(),
    ]);

    expect(builds()).toBe(1);
    expect(a).toBe(b);
    expect(b).toBe(c);

    await host.reset();
  });

  it("caches the settled runtime for a later call", async () => {
    const { host, builds } = makeHost();

    const first = await host.runtime();
    const second = await host.runtime();

    expect(builds()).toBe(1);
    expect(first).toBe(second);

    await host.reset();
  });

  it("rebuilds after reset() drops the cell", async () => {
    const { host, builds } = makeHost();

    const first = await host.runtime();
    await host.reset();
    const second = await host.runtime();

    expect(builds()).toBe(2);
    expect(first).not.toBe(second);

    await host.reset();
  });
});

describe("createAgentHost — model prompt events", () => {
  it.each([
    true,
    false,
  ])("projects the sent prompt with wired events: %s", async (wiredEvents) => {
    const sent: unknown[] = [];
    const projected: unknown[] = [];
    const agent = createAgent<typeof lookup>({
      model: async (call) => {
        sent.push(call.payload);
        return { content: "done", toolCalls: [] };
      },
      tools: toolRouter([lookup]),
      payloadOf: () => ({ prompt: "Look up the open invoices." }),
    });
    const host = createAgentHost<string, null>({
      run,
      buildMachine: () => {
        const wired = agent.toMachine();
        const { machine, interpret, subscribe } = wired;
        return wiredEvents ? wired : { machine, interpret, subscribe };
      },
      store: freshStore(),
      ctx: {},
      toSseFrame: (event) => {
        if (event._tag === "BrainStarted") projected.push(event.payload);
        return null;
      },
      now: () => 0,
    });
    try {
      const runtime = await host.runtime();
      await runtime.dispatch({ _tag: "agent_start", runId: "prompt", at: 0 });
      expect(sent).toEqual([{ prompt: "Look up the open invoices." }]);
      expect(projected).toEqual(sent);
    } finally {
      await host.reset();
    }
  });
});
