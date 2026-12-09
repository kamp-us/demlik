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
import { createAgent } from "../agent/create-agent";
import type {
  AgentMachineMsg,
  AgentState,
  Schema,
  ToolCall,
} from "../agent/index";
import type { Interpret, Store } from "../index";
import { run } from "../promise";
import { createAgentHost } from "./agent-host";

type ToolCmd = { readonly _tag: "run_tool" } & ToolCall;
const toolOf = (call: ToolCall): ToolCmd => ({ _tag: "run_tool", ...call });

function fakeModel(invoke: () => Promise<unknown>) {
  return () => ({
    withStructuredOutput<T>(_s: Schema<T>) {
      return { invoke: invoke as () => Promise<T> };
    },
  });
}

const retry = {
  baseMs: 100,
  factor: 2,
  capMs: 10_000,
  maxAttempts: 3,
  jitter: "full" as const,
};

type S = AgentState<string>;
type M = AgentMachineMsg<string>;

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
  const agent = createAgent<string, ToolCmd, string>({
    model,
    retry,
    toolOf,
  });
  const toolInterpret: Interpret<M, ToolCmd, object> = {
    run_tool: async (cmd) => ({
      _tag: "agent_tool_ok",
      callId: cmd.callId,
      result: `done:${cmd.callId}`,
      at: 0,
    }),
  };

  let builds = 0;
  const host = createAgentHost<string, null>({
    run,
    buildMachine: () => {
      builds += 1;
      return agent.toMachine<object>({ toolInterpret });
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
