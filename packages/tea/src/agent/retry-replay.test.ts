import { describe, expect, it } from "vitest";
import { parseJSONL, recorder, replayTrace } from "../persistence";
import { driveToDone, run } from "../promise";
import { MsgType } from "../protocol";
import {
  type AgentMessage,
  type AgentTurn,
  type DefinedAgentMsg,
  type DefinedAgentState,
  defineAgent,
} from "./index";

// A jittered retry decides its own wait inside the reducer. A replay of the log
// must decide the same one, or `retryAtMs` (and the timer armed from it) differs
// from the run that was recorded.

const POLICY = {
  baseMs: 20,
  factor: 2,
  capMs: 200,
  maxAttempts: 4,
  jitter: "full",
} as const;

type S = DefinedAgentState<never>;
type M = DefinedAgentMsg<never>;

/** A model that throws `failures` times, then answers. */
function flaky(failures: number) {
  let calls = 0;
  return async (_messages: readonly AgentMessage[]): Promise<AgentTurn> => {
    calls += 1;
    // A string, not an `Error`: the log is JSON, and an `Error` is `{}` once it
    // has been through it.
    if (calls <= failures) throw "429 from the provider";
    return { content: "answered", toolCalls: [] };
  };
}

function flakyAgent(failures: number) {
  return defineAgent({
    model: flaky(failures),
    tools: [],
    instructions: "Answer.",
    retry: POLICY,
  });
}

async function record(runId: string, failures: number) {
  const wired = flakyAgent(failures).machine("go");
  const handle = run(wired.machine, {
    interpret: wired.interpret,
    subscribe: wired.subscribe,
    ctx: {},
  });
  const rec = recorder(handle, { captureSteps: true });
  await driveToDone(
    handle,
    { _tag: MsgType.AgentStart, runId, at: Date.now() },
    (s) => s.run.phase === "done",
    { failed: (s) => s.failure !== null },
  );
  await (await handle.ready).stop();
  return parseJSONL<S, M>(rec.toJSONL());
}

const waits = (trace: Awaited<ReturnType<typeof record>>) =>
  (trace.steps ?? []).flatMap((step) => {
    const call = step.state.resilience.calls.act;
    return call?.phase === "waiting_retry" ? [call.retryAtMs] : [];
  });

describe("a jittered brain-call retry", () => {
  it("replays a recorded run to the identical state, retry wait included", async () => {
    const trace = await record("run-1", 2);
    expect(waits(trace)).toHaveLength(2);

    const replayed = replayTrace(flakyAgent(2).machine("go").machine, trace);

    expect(replayed.divergence).toBeUndefined();
    expect(replayed.matches).toBe(true);
  });

  it("waits the same for the same run and attempt, and differently for another run", async () => {
    const [a, again, other] = await Promise.all([
      record("run-a", 1),
      record("run-a", 1),
      record("run-b", 1),
    ]);
    // Same run, same attempt: the same wait from the same failure instant.
    const offset = (t: typeof a) => {
      const fail = t.steps?.find(
        (step) => step.state.resilience.calls.act?.phase === "waiting_retry",
      );
      const call = fail?.state.resilience.calls.act;
      const failedAt = (fail?.msg as { at?: number } | undefined)?.at;
      if (call?.phase !== "waiting_retry" || failedAt === undefined) {
        throw new Error("no retry recorded");
      }
      return call.retryAtMs - failedAt;
    };
    expect(offset(again)).toBe(offset(a));
    expect(offset(other)).not.toBe(offset(a));
  });
});
