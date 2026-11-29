/**
 * A hosted agent that a guard stops has ENDED, and every reader says so.
 *
 * `maxTurns`, `maxElapsedMs` and an exhausted brain retry end a run `failed`
 * while `run.phase` stays `running`. `status()` and the `RunDone` event already
 * read that as an ending; `host.result()` read only `run.phase`, so for such a
 * run it answered `undefined` forever, on this wake and on every later one.
 *
 * One host runs one agent, so the fixture is four hosts: one agent finishes, one
 * hits `maxTurns`, one hits `maxElapsedMs` (on the run's injected clock, so
 * nothing waits), and one is stopped. Each reader must give the same answer for
 * each of them. The last block is keyed by every status kind, so a new kind
 * cannot ship without a row here saying whether a run in it has ended.
 */
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  type AgentEndedStatus,
  type AgentMessage,
  type AgentStatus,
  type DefinedAgentState,
  defineAgent,
  status,
  tool,
} from "../agent/index";
import { DriveFailedError } from "../index";
import { memoryStore } from "../mem";
import { run } from "../promise";
import { createAgentHost } from "./index";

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
const stuck = tool(
  "stuck",
  {
    description: "Never answers",
    input: z.object({}),
    ok: z.string(),
    err: [],
  },
  async () => new Promise<never>(() => {}),
);
type S = DefinedAgentState<typeof echo | typeof stuck>;

const call = (name: string, id: number) => ({
  callId: `c${id}`,
  name,
  args: name === "echo" ? { value: "x" } : {},
});
/** Asks for `name` on every turn, so only a guard or a stop can end the run. */
const asking = (name = "echo") => {
  let n = 0;
  return async (_m: readonly AgentMessage[]) => ({
    content: "again",
    toolCalls: [call(name, n++)],
  });
};
/** Asks once, then answers. */
const askingOnce = () => {
  let n = 0;
  return async (_m: readonly AgentMessage[]) =>
    n++ === 0
      ? { content: "once", toolCalls: [call("echo", 0)] }
      : { content: "Finished", toolCalls: [] };
};
/** Every settle lands 100ms after the last: the run's clock, never the wall's. */
const ticking = () => {
  let t = 0;
  return () => {
    t += 100;
    return t;
  };
};

type Ending = {
  readonly model: () => (m: readonly AgentMessage[]) => Promise<unknown>;
  readonly guards: Record<string, unknown>;
  readonly kind: AgentEndedStatus["kind"];
  readonly reason?: string;
};
const ENDINGS = {
  finishes: { model: askingOnce, guards: {}, kind: "done" },
  maxTurns: {
    model: asking,
    guards: { maxTurns: 2 },
    kind: "failed",
    reason: "turn_limit",
  },
  maxElapsedMs: {
    model: asking,
    guards: { maxElapsedMs: 250 },
    kind: "failed",
    reason: "elapsed_limit",
  },
  stopped: {
    model: asking,
    guards: { stopWhen: () => true },
    kind: "cancelled",
  },
} as const satisfies Record<string, Ending>;

function hosted(model: ReturnType<Ending["model"]>, guards: object) {
  const ended: AgentEndedStatus[] = [];
  const modelCalls = vi.fn(model);
  const host = createAgentHost({
    buildMachine: () =>
      defineAgent({
        instructions: "",
        tools: [echo, stuck],
        model: modelCalls as never,
        ...guards,
      }).machine("go"),
    ctx: {},
    // `disposeTimeoutMs: 0`: a parked model or tool call is given up on at once.
    run: (machine, options) =>
      run(machine, { ...options, clock: ticking(), disposeTimeoutMs: 0 }),
    store: memoryStore<S>(),
    toSseFrame: (event) => {
      if (event._tag === "RunDone") ended.push(event.status);
      return null;
    },
    onError: vi.fn(),
  });
  const start = async () =>
    (await host.runtime()).dispatch({ _tag: "agent_start", runId: "r", at: 0 });
  return { host, ended, modelCalls, start };
}

describe("a hosted agent that ends is read as ended by every reader", () => {
  for (const [name, ending] of Object.entries(ENDINGS) as [string, Ending][]) {
    it(`${name}: status(), result() and RunDone give one answer`, async () => {
      const { host, ended, start } = hosted(ending.model(), ending.guards);
      try {
        await start();
        const answer = await host.status();
        expect(answer.kind).toBe(ending.kind);
        const result = await host.result();
        expect(result, "host.result() reads the run as ended").toBeDefined();
        expect(status(result as S)).toEqual(answer);
        expect(ended).toEqual([answer]);
        if (answer.kind === "failed") {
          expect(answer.failure.reason).toBe(ending.reason);
          // The injected clock tripped the guard, not the wall clock.
          expect((answer.failure as { at: number }).at).toBeLessThan(10_000);
        }
      } finally {
        await host.reset();
      }
    });

    it(`${name}: the lid's run agrees`, async () => {
      const agent = defineAgent({
        instructions: "",
        tools: [echo, stuck],
        model: ending.model() as never,
        ...ending.guards,
      });
      const outcome = await agent.run("go", { ctx: {}, clock: ticking() }).then(
        (state) => ({ state, rejected: false }),
        (error: unknown) => ({ error, rejected: true }),
      );
      if (ending.kind === "failed") {
        expect(outcome.rejected).toBe(true);
        const error = (outcome as { error: unknown }).error;
        expect(error).toBeInstanceOf(DriveFailedError);
        const failed = status((error as DriveFailedError<S>).state);
        expect(failed).toMatchObject({
          kind: "failed",
          failure: { reason: ending.reason },
        });
      } else {
        expect(outcome.rejected).toBe(false);
        expect(status((outcome as { state: S }).state).kind).toBe(ending.kind);
      }
    });
  }

  for (const name of ["maxTurns", "maxElapsedMs"] as const) {
    it(`${name}: a later wake still reads it ended, and runs nothing`, async () => {
      const ending = ENDINGS[name];
      const { host, modelCalls, start } = hosted(ending.model(), ending.guards);
      try {
        await start();
        const before = modelCalls.mock.calls.length;
        await host.reset();
        expect((await host.status()).kind).toBe("failed");
        expect(await host.result()).toBeDefined();
        expect(modelCalls.mock.calls.length).toBe(before);
      } finally {
        await host.reset();
      }
    });
  }
});

// One row per status kind, so a new kind is a compile error here until it has
// a way to be reached and an answer. A row says how to reach the kind and
// whether a run in it has ended.
const KINDS = {
  idle: { reach: "never", ended: false },
  running: { reach: "model hangs", ended: false },
  suspended: { reach: "tool hangs", ended: false },
  done: { reach: "finishes", ended: true },
  failed: { reach: "maxTurns", ended: true },
  cancelled: { reach: "stopped", ended: true },
} satisfies Record<
  AgentStatus<unknown>["kind"],
  { reach: string; ended: boolean }
>;

describe("host.result() answers by status kind, for every kind", () => {
  for (const [kind, row] of Object.entries(KINDS)) {
    it(`${kind}: result() is ${row.ended ? "defined" : "undefined"}`, async () => {
      const model =
        row.reach === "model hangs"
          ? () => async () => new Promise<never>(() => {})
          : row.reach === "tool hangs"
            ? () => asking("stuck")
            : (ENDINGS[row.reach as keyof typeof ENDINGS]?.model ?? asking);
      const guards = ENDINGS[row.reach as keyof typeof ENDINGS]?.guards ?? {};
      const { host, start } = hosted(model(), guards);
      try {
        if (row.reach !== "never") {
          // Parked work never quiesces, so the dispatch is not awaited.
          void start().catch(() => {});
          await vi.waitFor(async () =>
            expect((await host.status()).kind).toBe(kind),
          );
        }
        expect((await host.status()).kind).toBe(kind);
        expect((await host.result()) !== undefined).toBe(row.ended);
      } finally {
        await host.reset();
      }
    });
  }
});
