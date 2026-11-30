/**
 * `@demlik/tea/resilience` exports ONE name for a resilient call,
 * `resilientCall` (ADR 0047, slice S21), and the twenty-eight names it carried
 * before are gone. `resilientCall(config)` builds the knob; `cmd` and
 * `DEFAULT_NAME` are its members; its types ride on it (`resilientCall.Config`,
 * `.State`, `.Phase`, `.Budget`, `.RunCmd`, `.SettleResult`, `.TimerMsg`, ...).
 *
 * The user's guide test is `src/docs/how-to/hand-wire-resilient-call.test.ts`
 * (the page it mirrors reads `resilientCall`). This file is the same job with
 * the verbs alone: three keyed calls through one flaky port, with a cache, a
 * circuit breaker, a rate limit, retry and a deadline in one config.
 */

import { describe, expect, it } from "vitest";
import * as barrel from "./index";
import { resilientCall } from "./index";

const OLD_NAMES = [
  "CallBudget",
  "CallPhase",
  "createResilientCall",
  "DeadlineNameOf",
  "DEFAULT_RESILIENT_NAME",
  "DefaultResilientName",
  "FailMsg",
  "liftResilience",
  "ResilientConfig",
  "ResilientDeadlineType",
  "ResilientErrType",
  "ResilientOkType",
  "ResilientRunType",
  "ResilientState",
  "ResilientTimerMsg",
  "RunCmd",
  "runCmdDef",
  "RunCmdDef",
  "RunErr",
  "SettleMsg",
  "SettleOutcome",
  "SettleResult",
  "SucceedMsg",
  "CacheConfig",
  "CircuitConfig",
  "RateLimitConfig",
] as const;

// @ts-expect-error `CallPhase` is `resilientCall.Phase`.
export type GonePhase = barrel.CallPhase<string, string>;
// @ts-expect-error `SettleResult` is `resilientCall.SettleResult`.
export type GoneSettle = barrel.SettleResult<string, string>;
// @ts-expect-error `createResilientCall` is `resilientCall`.
export const goneCreate = barrel.createResilientCall;
// @ts-expect-error `runCmdDef` is `resilientCall.cmd`.
export const goneCmd = barrel.runCmdDef;

describe("@demlik/tea/resilience — resilientCall is one export", () => {
  it("exports resilientCall and none of its old names", () => {
    expect(barrel).toHaveProperty("resilientCall");
    for (const name of OLD_NAMES) expect(barrel).not.toHaveProperty(name);
  });

  it("is a function that carries cmd and DEFAULT_NAME", () => {
    expect(typeof resilientCall).toBe("function");
    expect(Object.keys(resilientCall).sort()).toEqual(["DEFAULT_NAME", "cmd"]);
    const name: "resilient" = resilientCall.DEFAULT_NAME;
    expect(name).toBe("resilient");
    const input = { key: "k", input: "i" };
    expect(resilientCall.cmd()(input)._tag).toBe("resilient_run");
    expect(resilientCall.cmd("jev")(input)._tag).toBe("jev_run");
  });

  it("types its config on the bricks it takes", () => {
    const config: resilientCall.Config = {
      cache: { ttlMs: 1_000 },
      circuit: { threshold: 2, cooldownMs: 500 },
      rateLimit: { capacity: 2, refillPerSec: 1 },
      deadline: { ms: 5_000 },
    };
    expect(resilientCall<string, string>(config).init().calls).toEqual({});
  });
});

type Call = "ok" | "fail";
const PORT: Readonly<Record<string, readonly Call[]>> = {
  // a: succeeds at once. b: fails twice, then succeeds. c: never succeeds.
  a: ["ok"],
  b: ["fail", "fail", "ok"],
  c: ["fail", "fail", "fail", "fail"],
};

interface Drive {
  readonly state: resilientCall.State<string, string>;
  readonly tries: Record<string, number>;
  readonly outcomes: Record<string, resilientCall.SettleOutcome<string>>;
  /** The instant each retry timer fired, per key. */
  readonly retriedAt: Record<string, number[]>;
}

/** Run three keys to the end: execute each run Cmd against the port, honour each retry timer. */
function drive(): Drive {
  const rc = resilientCall<string, string>(
    {
      cache: { ttlMs: 1_000 },
      circuit: { threshold: 50, cooldownMs: 500 },
      rateLimit: { capacity: 100, refillPerSec: 100 },
      retry: {
        baseMs: 100,
        factor: 2,
        capMs: 10_000,
        maxAttempts: 3,
        jitter: "none",
      },
      deadline: { ms: 5_000 },
    },
    () => 0,
  );
  let state = rc.init();
  const tries: Record<string, number> = { a: 0, b: 0, c: 0 };
  const outcomes: Record<string, resilientCall.SettleOutcome<string>> = {};
  const retriedAt: Record<string, number[]> = { a: [], b: [], c: [] };

  const exec = (cmds: readonly resilientCall.RunCmd<string>[], at: number) => {
    for (const cmd of cmds) {
      const key = cmd.key;
      const call = PORT[key]?.[tries[key] ?? 0] ?? "fail";
      tries[key] = (tries[key] ?? 0) + 1;
      const r =
        call === "ok"
          ? rc.settle(state, {
              _tag: "resilient_run_ok",
              cmd: { key },
              value: key.toUpperCase(),
              at,
            })
          : rc.settle(state, {
              _tag: "resilient_run_err",
              cmd: { key },
              error: { _tag: "port_rejected" },
              at,
            });
      state = r.call;
      outcomes[key] = r.outcome;
      exec(r.cmds, at);
    }
  };

  for (const key of ["a", "b", "c"]) {
    const [next, cmds] = rc.attempt(state, key, `in-${key}`, 0);
    state = next;
    exec(cmds, 0);
  }
  // The engine's `timer` Sub: count down to the soonest deadline, fire it, repeat.
  for (let guard = 0; guard < 20; guard++) {
    const timer = rc.timer(state);
    if (timer === null) break;
    const at = timer.msg.atMs;
    const id = timer.msg.id;
    const key = id.split(":").at(-1) ?? "";
    if (id.includes(":retry:")) retriedAt[key]?.push(at);
    const [next, cmds] = rc.onTimer(state, timer.msg);
    state = next;
    exec(cmds, at);
  }
  return { state, tries, outcomes, retriedAt };
}

describe("three keyed calls through one flaky port", () => {
  it("retries with backoff, and settles each call by how it ended", () => {
    const run = drive();
    expect(run.tries).toEqual({ a: 1, b: 3, c: 3 });
    expect(run.outcomes.a).toEqual({ kind: "done", value: "A" });
    expect(run.outcomes.b).toEqual({ kind: "done", value: "B" });
    expect(run.outcomes.c?.kind).toBe("failed");
    // Backoff doubles from baseMs x factor: the first retry waits 200 ms, the
    // second 400 more, on the engine's timer clock.
    expect(run.retriedAt.b).toEqual([200, 600]);
    expect(run.retriedAt.c).toEqual([200, 600]);
    expect(run.state.calls.a?.phase).toBe("succeeded");
    expect(run.state.calls.b?.phase).toBe("succeeded");
    expect(run.state.calls.c?.phase).toBe("failed");
  });

  it("serves a repeat from the cache until it expires, then calls the port again", () => {
    const rc = resilientCall<string, string>({ cache: { ttlMs: 1_000 } });
    const [started, run] = rc.attempt(rc.init(), "a", "in-a", 0);
    expect(run).toHaveLength(1);
    const done = rc.settle(started, {
      _tag: "resilient_run_ok",
      cmd: { key: "a" },
      value: "A",
      at: 10,
    });
    expect(rc.attempt(done.call, "a", "in-a", 500)[1]).toEqual([]);
    expect(rc.attempt(done.call, "a", "in-a", 1_500)[1]).toHaveLength(1);
  });

  it("replays to the same state, and the slice survives a JSON round trip", () => {
    const first = drive();
    expect(drive().state).toEqual(first.state);
    expect(JSON.parse(JSON.stringify(first.state))).toEqual(first.state);
  });
});
