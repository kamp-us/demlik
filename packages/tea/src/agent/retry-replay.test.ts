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
function flaky(failures: number, thrown: () => unknown) {
  let calls = 0;
  return async (_messages: readonly AgentMessage[]): Promise<AgentTurn> => {
    calls += 1;
    if (calls <= failures) throw thrown();
    return { content: "answered", toolCalls: [] };
  };
}

const MESSAGE = "429 from the provider";

function flakyAgent(
  failures: number,
  thrown: () => unknown = () => MESSAGE,
  maxAttempts: number = POLICY.maxAttempts,
) {
  return defineAgent({
    model: flaky(failures, thrown),
    tools: [],
    instructions: "Answer.",
    retry: { ...POLICY, maxAttempts },
  });
}

async function record(
  runId: string,
  failures: number,
  thrown: () => unknown = () => MESSAGE,
  maxAttempts: number = POLICY.maxAttempts,
) {
  const wired = flakyAgent(failures, thrown, maxAttempts).machine("go");
  const handle = run(wired.machine, {
    interpret: wired.interpret,
    subscribe: wired.subscribe,
    ctx: {},
  });
  const rec = recorder(handle, { captureSteps: true });
  // A run that spends its retries ends `failed`, which the drive reports by
  // throwing; the recording is what is under test either way.
  await driveToDone(
    handle,
    { _tag: MsgType.AgentStart, runId, at: Date.now() },
    (s) => s.run.phase === "done",
    { failed: (s) => s.failure !== null },
  ).catch(() => undefined);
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

describe("a recorded run whose model threw an Error", () => {
  // The log is JSON, and an `Error` is `{}` once it has been through it. What the
  // run recorded about the failure has to be readable from the log alone.
  const thrown = () => new Error(MESSAGE);

  it("replays to the identical state, the failure's reason included", async () => {
    const trace = await record("run-1", 2, thrown);
    expect(waits(trace)).toHaveLength(2);

    const replayed = replayTrace(
      flakyAgent(2, thrown).machine("go").machine,
      trace,
    );

    expect(replayed.divergence).toBeUndefined();
    expect(replayed.matches).toBe(true);
    const retried = replayed.states.flatMap((state) => {
      const last = state.resilience.retry.act?.lastError;
      return last === undefined ? [] : [last];
    });
    expect(retried.length).toBeGreaterThan(0);
    for (const lastError of retried) {
      expect(lastError).toMatchObject({ reason: MESSAGE });
    }
  });

  it("a run that spent its retries ends on the same reason when replayed", async () => {
    const trace = await record("run-2", 9, thrown, 3);
    const recorded = trace.finalState;
    expect(recorded.failure).toMatchObject({
      reason: "llm",
      error: { reason: MESSAGE },
    });

    const replayed = replayTrace(
      flakyAgent(9, thrown, 3).machine("go").machine,
      trace,
    );

    expect(replayed.divergence).toBeUndefined();
    expect(replayed.matches).toBe(true);
    expect(replayed.actual.failure).toMatchObject({
      reason: "llm",
      error: { reason: MESSAGE },
    });
  });

  it("still reads a log written before the reason was recorded", async () => {
    const trace = await record("run-3", 2);
    // The same run as an older version logged it: the failure Msg carries only
    // the `cause`, a string that survives the log.
    const older = {
      ...trace,
      msgs: trace.msgs.map((msg) => {
        if (msg._tag !== "resilient_run_err") return msg;
        const { reason: _reason, ...error } = msg.error as {
          readonly reason?: string;
        };
        return { ...msg, error };
      }),
    } as typeof trace;

    const replayed = replayTrace(flakyAgent(2).machine("go").machine, older);

    expect(replayed.divergence).toBeUndefined();
    expect(replayed.matches).toBe(true);
  });
});
