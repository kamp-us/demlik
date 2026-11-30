import * as fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defineMachine, replay } from "../../../index";
import { run } from "../../../promise";
import type {
  DurationRetryPolicy,
  RetryPolicy,
  TimedRetryState,
} from "../../../retry-backoff";
import { bindMachine } from "../../../testing";
import { type deadline, deadlineExceeded, deadlineSub } from "../deadline";
import { createResilientCall, type resilientCall } from "./index";

// ---------------------------------------------------------------------------
// A minimal host machine that wires the knob's slice as a single `resilience`
// field. Input is `string`, result is `string` — the resilient-fetch shape.
// Every Msg carries `at` so the reducer never reads a clock (invariant 2).
// ---------------------------------------------------------------------------

interface HostState {
  readonly resilience: resilientCall.State<string, string>;
}
type HostMsg =
  | { _tag: "attempt"; key: string; input: string; at: number }
  | resilientCall.SucceedMsg<string>
  | resilientCall.FailMsg<"resilient", unknown, unknown>
  | resilientCall.TimerMsg;
type HostCmd = resilientCall.RunCmd<string>;

// rng pinned to 0 → "full" jitter collapses the backoff delay to exactly 0,
// so retryAtMs == at: deterministic, observable timer targets in assertions.
const rngZero = () => 0;

// The `[slice, cmds]` view of a `settle` result, for the assertions below that
// read the slice and the Cmds positionally.
function pair<S, C>(r: {
  readonly call: S;
  readonly cmds: C;
}): readonly [S, C] {
  return [r.call, r.cmds];
}

const fullConfig = {
  cache: { ttlMs: 1_000 },
  circuit: { threshold: 2, cooldownMs: 500 },
  rateLimit: { capacity: 2, refillPerSec: 1 },
  retry: {
    baseMs: 100,
    factor: 2,
    capMs: 10_000,
    maxAttempts: 3,
    jitter: "full" as const,
  },
  deadline: { ms: 5_000 },
};

function makeMachine(
  config: Parameters<typeof createResilientCall>[0],
  rng = rngZero,
) {
  const rc = createResilientCall<string, string>(config, rng);
  const machine = defineMachine({
    types: {
      model: {} as HostState,
      msg: {} as HostMsg,
      cmd: {} as HostCmd,
      ctx: {} as object,
    },
    init: (loaded) =>
      loaded !== null ? [loaded, []] : [{ resilience: rc.init() }, []],
    update: {
      attempt: (s, m) => {
        const [slice, cmds] = rc.attempt(s.resilience, m.key, m.input, m.at);
        return [{ resilience: slice }, cmds];
      },
      resilient_run_ok: (s, m) => {
        const [slice, cmds] = pair(rc.settle(s.resilience, m));
        return [{ resilience: slice }, cmds];
      },
      resilient_run_err: (s, m) => {
        const [slice, cmds] = pair(rc.settle(s.resilience, m));
        return [{ resilience: slice }, cmds];
      },
      deadline_exceeded: (s, m) => {
        const [slice, cmds] = rc.onTimer(s.resilience, m);
        return [{ resilience: slice }, cmds];
      },
    },
    subs: [{ _tag: "timer", deps: (s: HostState) => rc.timer(s.resilience) }],
  });
  return { rc, machine };
}

const ctx = {} as object;

describe("createResilientCall — init", () => {
  it("starts with empty calls, closed breaker, full bucket, empty cache/retry", () => {
    const rc = createResilientCall<string, string>(fullConfig, rngZero);
    const s = rc.init();
    expect(s.calls).toEqual({});
    expect(s.circuit).toEqual({ phase: "closed", failures: 0 });
    expect(s.bucket.tokens).toBe(2);
    expect(s.bucket.capacity).toBe(2);
    expect(s.cache.entries).toEqual({});
    expect(s.retry).toEqual({});
  });

  it("omitting the rateLimit brick skips the gate — every attempt passes", () => {
    const rc = createResilientCall<string, string>({}, rngZero);
    // With no rateLimit brick the bucket is never consulted, so any number of
    // attempts emit the effect — no throttling, no token accounting.
    let st = rc.init();
    for (let i = 0; i < 100; i++) {
      const [next, cmds] = rc.attempt(st, "k", "in", i);
      st = next;
      expect(cmds).toEqual([{ _tag: "resilient_run", key: "k", input: "in" }]);
    }
  });
});

describe("createResilientCall — settle hands back how the call ended (#271)", () => {
  const retryTwice = {
    retry: {
      baseMs: 100,
      factor: 2,
      capMs: 10_000,
      maxAttempts: 2,
      jitter: "full" as const,
    },
  };
  const err = (at: number): resilientCall.FailMsg => ({
    _tag: "resilient_run_err",
    cmd: { key: "k" },
    error: { _tag: "backend_down" },
    at,
  });

  it("a success settles `done` with the port's value", () => {
    const rc = createResilientCall<string, string>(retryTwice, rngZero);
    const [running] = rc.attempt(rc.init(), "k", "in", 0);
    const r = rc.settle(running, {
      _tag: "resilient_run_ok",
      cmd: { key: "k" },
      value: "VALUE",
      at: 1,
    });
    expect(r.outcome).toEqual({ kind: "done", value: "VALUE" });
    expect(r.call.calls.k).toEqual({ phase: "succeeded", result: "VALUE" });
    expect(r.cmds).toEqual([]);
  });

  it("a failure with retries left settles `retrying`, and the retry timer re-issues the run Cmd", () => {
    const rc = createResilientCall<string, string>(retryTwice, rngZero);
    const [running] = rc.attempt(rc.init(), "k", "in", 0);
    const r = rc.settle(running, err(10));
    expect(r.outcome).toEqual({ kind: "retrying" });
    expect(r.call.calls.k?.phase).toBe("waiting_retry");
    // The re-issue rides the retry timer `subs` arms, not the settle Cmds.
    const [timer] = rc.deadlines(r.call);
    expect(timer?.id).toBe("resilient:retry:k");
    const [, reissued] = rc.onTimer(r.call, {
      _tag: "deadline_exceeded",
      id: "resilient:retry:k",
      atMs: 10,
    });
    expect(reissued).toEqual([
      { _tag: "resilient_run", key: "k", input: "in" },
    ]);
  });

  it("a failure with retries used up settles `failed` with the error", () => {
    const rc = createResilientCall<string, string>(retryTwice, rngZero);
    let [s] = rc.attempt(rc.init(), "k", "in", 0);
    s = rc.settle(s, err(10)).call;
    [s] = rc.onTimer(s, {
      _tag: "deadline_exceeded",
      id: "resilient:retry:k",
      atMs: 10,
    });
    const r = rc.settle(s, err(20));
    expect(r.outcome).toEqual({
      kind: "failed",
      error: { _tag: "backend_down" },
    });
    expect(r.call.calls.k).toEqual({
      phase: "failed",
      error: { _tag: "backend_down" },
    });
    expect(r.cmds).toEqual([]);
  });

  it("with no retry brick the first failure settles `failed`", () => {
    const rc = createResilientCall<string, string>({}, rngZero);
    const [running] = rc.attempt(rc.init(), "k", "in", 0);
    expect(rc.settle(running, err(1)).outcome).toEqual({
      kind: "failed",
      error: { _tag: "backend_down" },
    });
  });

  it("the knob exposes `settle` and no longer exposes `succeed` / `fail`", () => {
    const rc = createResilientCall<string, string>({}, rngZero);
    expect(typeof rc.settle).toBe("function");
    expect("succeed" in rc).toBe(false);
    expect("fail" in rc).toBe(false);
  });
});

describe("createResilientCall — the gate (attempt)", () => {
  it("serves a fresh cache hit without emitting any effect", () => {
    const rc = createResilientCall<string, string>(fullConfig, rngZero);
    // Seed the cache via a real success first.
    const [s1] = rc.attempt(rc.init(), "k", "in", 0);
    const [s2] = pair(
      rc.settle(s1, {
        _tag: "resilient_run_ok",
        cmd: { key: "k" },
        value: "VALUE",
        at: 0,
      }),
    );
    // Re-attempt while still fresh (ttl 1000ms) → cache hit, no effect.
    const [s3, cmds] = rc.attempt(s2, "k", "in", 500);
    expect(cmds).toEqual([]);
    expect(s3.calls.k).toEqual({ phase: "succeeded", result: "VALUE" });
  });

  it("misses the cache once the entry expires and re-issues the effect", () => {
    const rc = createResilientCall<string, string>(fullConfig, rngZero);
    const [s1] = rc.attempt(rc.init(), "k", "in", 0);
    const [s2] = pair(
      rc.settle(s1, {
        _tag: "resilient_run_ok",
        cmd: { key: "k" },
        value: "V",
        at: 0,
      }),
    );
    // ttlMs 1000 → expired at exactly 1000 (half-open cutoff).
    const [, cmds] = rc.attempt(s2, "k", "in", 1_000);
    expect(cmds).toEqual([{ _tag: "resilient_run", key: "k", input: "in" }]);
  });

  it("emits the run effect and enters `running` when all gates pass", () => {
    const rc = createResilientCall<string, string>(fullConfig, rngZero);
    const [s, cmds] = rc.attempt(rc.init(), "k", "payload", 42);
    expect(cmds).toEqual([
      { _tag: "resilient_run", key: "k", input: "payload" },
    ]);
    expect(s.calls.k).toEqual({
      phase: "running",
      input: "payload",
      budget: { remainingMs: 5_000, chargingSinceMs: 42 },
    });
    expect(s.bucket.tokens).toBe(1); // one token consumed
  });

  it("fast-fails into circuit_open while the breaker is open", () => {
    // A roomy bucket (cap 10) so the rate-limit gate — which now runs BEFORE the
    // circuit probe — never interferes here; this test isolates the circuit
    // gate. The "other" attempt must therefore reach the (open) breaker with a
    // token in hand and still be inside the cooldown window (10ms < 500ms), so
    // it fast-fails rather than being admitted as a half-open probe.
    const rc = createResilientCall<string, string>(
      { ...fullConfig, rateLimit: { capacity: 10, refillPerSec: 1 } },
      rngZero,
    );
    // Trip the breaker: threshold 2 consecutive failures.
    let s = rc.init();
    [s] = rc.attempt(s, "k", "in", 0);
    [s] = pair(
      rc.settle(s, {
        _tag: "resilient_run_err",
        cmd: { key: "k" },
        error: "e1",
        at: 0,
      }),
    );
    // waiting_retry now; force a re-attempt and fail again to reach threshold.
    [s] = rc.attempt(s, "k", "in", 0);
    [s] = pair(
      rc.settle(s, {
        _tag: "resilient_run_err",
        cmd: { key: "k" },
        error: "e2",
        at: 0,
      }),
    );
    expect(s.circuit.phase).toBe("open");
    // A NEW key attempt now fast-fails the shared breaker (still cooling down).
    const [s2, cmds] = rc.attempt(s, "other", "in", 10);
    expect(cmds).toEqual([]);
    expect(s2.calls.other).toEqual({ phase: "circuit_open" });
  });

  it("rate-limit exhaustion backs off into waiting_retry (not an effect)", () => {
    const rc = createResilientCall<string, string>(fullConfig, rngZero);
    let s = rc.init();
    // capacity 2 → two attempts pass, the third is throttled.
    let cmds: readonly resilientCall.RunCmd<string>[];
    [s, cmds] = rc.attempt(s, "a", "in", 0);
    expect(cmds.length).toBe(1);
    [s, cmds] = rc.attempt(s, "b", "in", 0);
    expect(cmds.length).toBe(1);
    [s, cmds] = rc.attempt(s, "c", "in", 0);
    expect(cmds).toEqual([]);
    expect(s.calls.c.phase).toBe("waiting_retry");
  });
});

describe("createResilientCall — succeed / fail", () => {
  it("succeed closes the breaker, fills the cache, drops the retry counter", () => {
    const rc = createResilientCall<string, string>(fullConfig, rngZero);
    let s = rc.init();
    [s] = rc.attempt(s, "k", "in", 0);
    [s] = pair(
      rc.settle(s, {
        _tag: "resilient_run_err",
        cmd: { key: "k" },
        error: "e",
        at: 0,
      }),
    );
    expect(s.retry.k?.attempt).toBe(1); // one failure recorded
    [s] = rc.attempt(s, "k", "in", 0);
    [s] = pair(
      rc.settle(s, {
        _tag: "resilient_run_ok",
        cmd: { key: "k" },
        value: "OK",
        at: 0,
      }),
    );
    expect(s.calls.k).toEqual({ phase: "succeeded", result: "OK" });
    expect(s.circuit).toEqual({ phase: "closed", failures: 0 });
    expect(s.retry.k).toBeUndefined(); // retry counter dropped
    // Cached: a re-attempt before ttl serves the cache.
    const [, cmds] = rc.attempt(s, "k", "in", 100);
    expect(cmds).toEqual([]);
  });

  it("fail schedules a retry when the policy permits, with rng-pinned delay", () => {
    const rc = createResilientCall<string, string>(fullConfig, rngZero);
    let s = rc.init();
    [s] = rc.attempt(s, "k", "in", 100);
    [s] = pair(
      rc.settle(s, {
        _tag: "resilient_run_err",
        cmd: { key: "k" },
        error: "boom",
        at: 100,
      }),
    );
    // rngZero → full jitter delay 0 → retryAtMs == at.
    expect(s.calls.k).toEqual({
      phase: "waiting_retry",
      input: "in",
      retryAtMs: 100,
      // One budget across attempts: attempt and failure both at 100, so
      // nothing is charged yet and the full 5s carries into the retry.
      budget: { remainingMs: 5_000, chargingSinceMs: 100 },
    });
  });

  it("fail settles `failed` once retries are exhausted", () => {
    const rc = createResilientCall<string, string>(fullConfig, rngZero);
    let s = rc.init();
    // maxAttempts 3 → attempts 0,1,2 retry; the 3rd recorded failure gives up.
    for (let i = 0; i < 3; i++) {
      [s] = rc.attempt(s, "k", "in", 0);
      [s] = pair(
        rc.settle(s, {
          _tag: "resilient_run_err",
          cmd: { key: "k" },
          error: `e${i}`,
          at: 0,
        }),
      );
    }
    expect(s.calls.k).toEqual({ phase: "failed", error: "e2" });
  });

  it("with no retry brick, the first failure is terminal", () => {
    const rc = createResilientCall<string, string>(
      { circuit: { threshold: 5, cooldownMs: 100 } },
      rngZero,
    );
    let s = rc.init();
    [s] = rc.attempt(s, "k", "in", 0);
    const [s2, cmds] = pair(
      rc.settle(s, {
        _tag: "resilient_run_err",
        cmd: { key: "k" },
        error: "x",
        at: 0,
      }),
    );
    expect(cmds).toEqual([]);
    expect(s2.calls.k).toEqual({ phase: "failed", error: "x" });
  });
});

describe("createResilientCall — onTimer (retry + deadline)", () => {
  it("retry timer re-runs the gate for the waiting key", () => {
    const rc = createResilientCall<string, string>(fullConfig, rngZero);
    let s = rc.init();
    [s] = rc.attempt(s, "k", "in", 0);
    [s] = pair(
      rc.settle(s, {
        _tag: "resilient_run_err",
        cmd: { key: "k" },
        error: "e",
        at: 0,
      }),
    );
    expect(s.calls.k.phase).toBe("waiting_retry");
    // Fire the retry timer → re-attempt → effect emitted again.
    const [s2, cmds] = rc.onTimer(s, {
      _tag: "deadline_exceeded",
      id: "resilient:retry:k",
      atMs: 0,
    });
    expect(cmds).toEqual([{ _tag: "resilient_run", key: "k", input: "in" }]);
    expect(s2.calls.k.phase).toBe("running");
  });

  it("deadline timer fails the call regardless of phase", () => {
    const rc = createResilientCall<string, string>(fullConfig, rngZero);
    let s = rc.init();
    [s] = rc.attempt(s, "k", "in", 0);
    const [s2, cmds] = rc.onTimer(s, {
      _tag: "deadline_exceeded",
      id: "resilient:deadline:k",
      atMs: 5_000,
    });
    expect(cmds).toEqual([]);
    expect(s2.calls.k.phase).toBe("failed");
  });

  it("a stale timer for a settled key is a no-op", () => {
    const rc = createResilientCall<string, string>(fullConfig, rngZero);
    let s = rc.init();
    [s] = rc.attempt(s, "k", "in", 0);
    [s] = pair(
      rc.settle(s, {
        _tag: "resilient_run_ok",
        cmd: { key: "k" },
        value: "OK",
        at: 0,
      }),
    );
    const before = s;
    const [after, cmds] = rc.onTimer(s, {
      _tag: "deadline_exceeded",
      id: "resilient:retry:k",
      atMs: 0,
    });
    expect(cmds).toEqual([]);
    expect(after).toBe(before); // identity unchanged — pure no-op
  });
});

describe("createResilientCall — subs", () => {
  it("arms a retry timer while waiting_retry and a deadline timer while active", () => {
    const rc = createResilientCall<string, string>(fullConfig, rngZero);
    let s = rc.init();
    [s] = rc.attempt(s, "k", "in", 100);
    // running → only the deadline timer.
    expect(rc.deadlines(s)).toEqual([
      deadlineSub("resilient:deadline:k", 5_100),
    ]);
    [s] = pair(
      rc.settle(s, {
        _tag: "resilient_run_err",
        cmd: { key: "k" },
        error: "e",
        at: 100,
      }),
    );
    // waiting_retry → both retry and deadline timers.
    expect(rc.deadlines(s)).toEqual([
      deadlineSub("resilient:retry:k", 100),
      deadlineSub("resilient:deadline:k", 5_100),
    ]);
    [s] = pair(
      rc.settle(s, {
        _tag: "resilient_run_ok",
        cmd: { key: "k" },
        value: "OK",
        at: 100,
      }),
    );
    // settled → no timers.
    expect(rc.deadlines(s)).toEqual([]);
  });

  it("omitting the deadline brick arms only retry timers", () => {
    const rc = createResilientCall<string, string>(
      {
        retry: {
          baseMs: 100,
          factor: 2,
          capMs: 1_000,
          maxAttempts: 3,
          jitter: "none",
        },
      },
      rngZero,
    );
    let s = rc.init();
    [s] = rc.attempt(s, "k", "in", 0);
    [s] = pair(
      rc.settle(s, {
        _tag: "resilient_run_err",
        cmd: { key: "k" },
        error: "e",
        at: 0,
      }),
    );
    const subs = rc.deadlines(s);
    expect(subs.every((sub) => sub.id.startsWith("resilient:retry:"))).toBe(
      true,
    );
    expect(subs.length).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// The deadline budget — charged in in-process elapsed time, read before the
// effect is emitted (#144). The bug this pins was an absolute wall-clock stamp
// on the phase: it kept running while no process existed, so a resumed ladder
// re-issued an attempt it had no budget for and discarded the result.
// ---------------------------------------------------------------------------

describe("createResilientCall — the deadline budget", () => {
  it("charges only the time between transitions, and settles when it is gone", () => {
    const rc = createResilientCall<string, string>(fullConfig, rngZero);
    let s = rc.init();
    [s] = rc.attempt(s, "k", "in", 0);
    // The attempt burns 4_900 of the 5_000ms budget before failing.
    [s] = pair(
      rc.settle(s, {
        _tag: "resilient_run_err",
        cmd: { key: "k" },
        error: "e",
        at: 4_900,
      }),
    );
    expect(s.calls.k).toMatchObject({
      phase: "waiting_retry",
      budget: { remainingMs: 100, chargingSinceMs: 4_900 },
    });

    // The retry timer fires 200ms later — past what is left. The gate settles
    // there, BEFORE the effect: no run Cmd, so the port is never reached for a
    // result the call could not use.
    const [spent, cmds] = rc.onTimer(s, {
      _tag: "deadline_exceeded",
      id: "resilient:retry:k",
      atMs: 5_100,
    });
    expect(cmds).toEqual([]);
    expect(spent.calls.k).toEqual({
      phase: "failed",
      error: {
        _tag: "deadline_exceeded",
        id: "resilient:deadline:k",
        atMs: 5_100,
      },
    });
  });

  it("resume re-anchors a live call without spending or refunding its budget", () => {
    const rc = createResilientCall<string, string>(fullConfig, rngZero);
    let s = rc.init();
    [s] = rc.attempt(s, "k", "in", 0);
    [s] = pair(
      rc.settle(s, {
        _tag: "resilient_run_err",
        cmd: { key: "k" },
        error: "e",
        at: 1_000,
      }),
    );
    // An hour of downtime, then a wake. `remainingMs` is untouched — the gap is
    // time in which no attempt ran — and the anchor moves to the wake, so the
    // deadline Sub arms for what is left rather than for an instant long past.
    const woken = rc.resume(JSON.parse(JSON.stringify(s)), 3_600_000);
    expect(woken.calls.k).toMatchObject({
      phase: "waiting_retry",
      budget: { remainingMs: 4_000, chargingSinceMs: 3_600_000 },
    });
    expect(rc.deadlines(woken)).toContainEqual(
      deadlineSub("resilient:deadline:k", 3_600_000 + 4_000),
    );
  });

  it("leaves a call with no deadline brick unbudgeted forever", () => {
    const rc = createResilientCall<string, string>(
      {
        retry: {
          baseMs: 1,
          factor: 1,
          capMs: 1,
          maxAttempts: 3,
          jitter: "none",
        },
      },
      rngZero,
    );
    let s = rc.init();
    [s] = rc.attempt(s, "k", "in", 0);
    // A budget of 0 means "no cap", never "spent": a huge elapsed gap neither
    // pushes it negative nor settles the call.
    [s] = pair(
      rc.settle(s, {
        _tag: "resilient_run_err",
        cmd: { key: "k" },
        error: "e",
        at: 9_999_999,
      }),
    );
    expect(s.calls.k).toMatchObject({
      phase: "waiting_retry",
      budget: { remainingMs: 0 },
    });
  });
});

describe("createResilientCall — wired in a machine (replay)", () => {
  const { machine, rc: wiredRc } = makeMachine(fullConfig);
  const bound = bindMachine(machine, ctx);

  it("init produces an empty resilience slice with no subs", () => {
    const { state, subs } = bound.replay({ msgs: [] });
    expect(state.resilience.calls).toEqual({});
    expect(subs).toEqual([]);
  });

  it("an attempt msg emits the run cmd through the reducer", () => {
    bound.expectCmdSequence(
      { msgs: [{ _tag: "attempt", key: "k", input: "in", at: 0 }] },
      [{ _tag: "resilient_run", key: "k", input: "in" }],
    );
  });

  it("attempt → fail → leaves the retry timer armed at the final state", () => {
    const { state, subs } = bound.replay({
      msgs: [
        { _tag: "attempt", key: "k", input: "in", at: 0 },
        {
          _tag: "resilient_run_err",
          cmd: wiredRc.run({ key: "k", input: "in" }),
          error: { _tag: "port_rejected" },
          at: 0,
        },
      ],
    });
    // Both deadlines the failed call left are listed; the built-in `timer`
    // arms the soonest of them — the retry, due now.
    expect(wiredRc.deadlines(state.resilience)).toEqual([
      deadlineSub("resilient:retry:k", 0),
      deadlineSub("resilient:deadline:k", 5_000),
    ]);
    expect(subs.map((sub) => sub._tag)).toEqual(["timer"]);
    expect(subs[0]?.deps).toEqual({
      ms: 0,
      msg: deadlineExceeded("resilient:retry:k", 0),
    });
  });

  it("attempt → ok → settles succeeded with no further subs", () => {
    const { state, subs } = bound.replay({
      msgs: [
        { _tag: "attempt", key: "k", input: "in", at: 0 },
        wiredRc.run.ok(wiredRc.run({ key: "k", input: "in" }), "DONE", 0),
      ],
    });
    expect(state.resilience.calls.k).toEqual({
      phase: "succeeded",
      result: "DONE",
    });
    expect(subs).toEqual([]);
  });
});

describe("createResilientCall — timer (the built-in `timer` Sub's deps)", () => {
  const retryOnce = {
    retry: {
      baseMs: 100,
      factor: 2,
      capMs: 10_000,
      maxAttempts: 3,
      jitter: "none" as const,
    },
    deadline: { ms: 5_000 },
  };
  const rejected = { _tag: "port_rejected" } as const;

  it("is null while nothing waits", () => {
    const rc = createResilientCall<string, string>(retryOnce, rngZero);
    expect(rc.timer(rc.init())).toBeNull();
    const [s] = rc.attempt(rc.init(), "k", "in", 0);
    const cmd = rc.run({ key: "k", input: "in" });
    const done = rc.settle(s, rc.run.ok(cmd, "v", 5)).call;
    expect(rc.timer(done)).toBeNull();
  });

  it("counts the soonest deadline down from the slice's clock", () => {
    const rc = createResilientCall<string, string>(retryOnce, rngZero);
    const [s] = rc.attempt(rc.init(), "k", "in", 1_000);
    expect(s.clockMs).toBe(1_000);
    // Running: only the overall deadline, 5s after the attempt.
    expect(rc.timer(s)).toEqual({
      ms: 5_000,
      msg: deadlineExceeded("resilient:deadline:k", 6_000),
    });
    // A failure at 1_200 backs off 200ms (jitter none, attempt 1) — the retry
    // is now the soonest, counted from the failure's instant.
    const cmd = rc.run({ key: "k", input: "in" });
    const failed = rc.settle(s, rc.run.err(cmd, rejected, 1_200)).call;
    expect(failed.clockMs).toBe(1_200);
    expect(rc.timer(failed)).toEqual({
      ms: 200,
      msg: deadlineExceeded("resilient:retry:k", 1_400),
    });
  });

  it("clamps a deadline already past to 0", () => {
    const rc = createResilientCall<string, string>(retryOnce, rngZero);
    const [s] = rc.attempt(rc.init(), "k", "in", 0);
    const cmd = rc.run({ key: "k", input: "in" });
    const failed = rc.settle(s, rc.run.err(cmd, rejected, 0)).call;
    // A stale fire for another id ticks the clock past the retry's instant.
    const [later] = rc.onTimer(failed, {
      id: "resilient:retry:other",
      atMs: 900,
    });
    expect(later.clockMs).toBe(900);
    expect(rc.timer(later)?.ms).toBe(0);
  });

  it("a moved clock is new deps, so the engine restarts the countdown", () => {
    const rc = createResilientCall<string, string>(retryOnce, rngZero);
    const [a] = rc.attempt(rc.init(), "k", "in", 0);
    const [b] = rc.attempt(a, "j", "in", 1_000);
    expect(rc.timer(b)).not.toEqual(rc.timer(a));
    // Same soonest deadline, counted from the later instant.
    expect(rc.timer(b)).toEqual({
      ms: 4_000,
      msg: deadlineExceeded("resilient:deadline:k", 5_000),
    });
  });
});

describe("createResilientCall — a hand-written outcome handler (ADR 0021)", () => {
  // The run Cmd is `Cmd.define`d: the handler returns an outcome, and the
  // engine mints `resilient_run_ok` / `resilient_run_err` from it.
  async function settleOnce(
    handler: (
      cmd: resilientCall.RunCmd<string>,
      helpers: {
        ok: (v: string) => unknown;
        err: (e: { _tag: "port_rejected"; cause?: unknown }) => unknown;
      },
    ) => Promise<unknown>,
  ) {
    const { rc, machine } = makeMachine({});
    const runtime = await run(
      defineMachine({ ...machine, cmds: [rc.run] } as typeof machine),
      { ctx, interpret: { resilient_run: handler as never } },
    ).ready;
    await runtime.dispatch({ _tag: "attempt", key: "k", input: "hi", at: 0 });
    for (let i = 0; i < 10; i++) await Promise.resolve();
    const call = runtime.getState().resilience.calls.k;
    await runtime.stop();
    return call;
  }

  it("an `ok` outcome settles the call with the handler's value", async () => {
    const call = await settleOnce(async (cmd, { ok }) =>
      ok(`result:${cmd.input}`),
    );
    expect(call).toEqual({ phase: "succeeded", result: "result:hi" });
  });

  it("an `err` outcome settles the call failed with the declared error", async () => {
    const boom = new Error("backend down");
    const call = await settleOnce(async (_cmd, { err }) =>
      err({ _tag: "port_rejected", cause: boom }),
    );
    expect(call).toEqual({
      phase: "failed",
      error: { _tag: "port_rejected", cause: boom },
    });
  });
});

// ---------------------------------------------------------------------------
// Properties — invariants that must hold over arbitrary verb sequences.
// ---------------------------------------------------------------------------

describe("createResilientCall — properties", () => {
  it("verbs never mutate their input state (immutability)", () => {
    const rc = createResilientCall<string, string>(fullConfig, rngZero);
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 100_000 }),
        fc.string(),
        (at, input) => {
          const s0 = rc.init();
          const frozen = Object.freeze(s0);
          // attempt off a frozen slice must not throw (no in-place writes).
          const [s1, cmds] = rc.attempt(frozen, "k", input, at);
          expect(s1).not.toBe(frozen);
          // succeed / fail likewise return fresh slices.
          const [s2] = pair(
            rc.settle(s1, {
              _tag: "resilient_run_ok",
              cmd: { key: "k" },
              value: input,
              at,
            }),
          );
          const [s3] = pair(
            rc.settle(s1, {
              _tag: "resilient_run_err",
              cmd: { key: "k" },
              error: "e",
              at,
            }),
          );
          expect(s2).not.toBe(s1);
          expect(s3).not.toBe(s1);
          return Array.isArray(cmds);
        },
      ),
    );
  });

  it("at most one run cmd is ever emitted per verb call (the gate is single-shot)", () => {
    const rc = createResilientCall<string, string>(fullConfig, rngZero);
    type Action =
      | { kind: "attempt"; key: string; at: number }
      | { kind: "ok"; key: string; at: number }
      | { kind: "err"; key: string; at: number }
      | { kind: "retry"; key: string; at: number };
    const action = fc.oneof(
      fc.record({
        kind: fc.constant("attempt" as const),
        key: fc.constantFrom("a", "b"),
        at: fc.nat(20_000),
      }),
      fc.record({
        kind: fc.constant("ok" as const),
        key: fc.constantFrom("a", "b"),
        at: fc.nat(20_000),
      }),
      fc.record({
        kind: fc.constant("err" as const),
        key: fc.constantFrom("a", "b"),
        at: fc.nat(20_000),
      }),
      fc.record({
        kind: fc.constant("retry" as const),
        key: fc.constantFrom("a", "b"),
        at: fc.nat(20_000),
      }),
    );
    fc.assert(
      fc.property(fc.array(action, { maxLength: 30 }), (actions: Action[]) => {
        let s = rc.init();
        for (const a of actions) {
          let cmds: readonly resilientCall.RunCmd<string>[] = [];
          switch (a.kind) {
            case "attempt":
              [s, cmds] = rc.attempt(s, a.key, "in", a.at);
              break;
            case "ok":
              [s, cmds] = pair(
                rc.settle(s, {
                  _tag: "resilient_run_ok",
                  cmd: { key: a.key },
                  value: "r",
                  at: a.at,
                }),
              );
              break;
            case "err":
              [s, cmds] = pair(
                rc.settle(s, {
                  _tag: "resilient_run_err",
                  cmd: { key: a.key },
                  error: "e",
                  at: a.at,
                }),
              );
              break;
            case "retry":
              [s, cmds] = rc.onTimer(s, {
                _tag: "deadline_exceeded",
                id: `resilient:retry:${a.key}`,
                atMs: a.at,
              });
              break;
          }
          // The gate is single-shot: zero or one effect, never a fan-out.
          if (cmds.length > 1) return false;
        }
        return true;
      }),
    );
  });

  it("replay is deterministic: the same msg sequence yields the same final state", () => {
    const { machine } = makeMachine(fullConfig);
    const msgArb = fc.array(
      fc.oneof(
        fc.record({
          _tag: fc.constant("attempt" as const),
          key: fc.constantFrom("a", "b"),
          input: fc.constant("in"),
          at: fc.nat(10_000),
        }),
        fc.record({
          _tag: fc.constant("resilient_run_err" as const),
          cmd: fc.record({ key: fc.constantFrom("a", "b") }),
          error: fc.constant("e"),
          at: fc.nat(10_000),
        }),
      ),
      { maxLength: 20 },
    );
    fc.assert(
      fc.property(msgArb, (msgs) => {
        const a = replay(machine, { msgs: msgs as HostMsg[], ctx });
        const b = replay(machine, { msgs: msgs as HostMsg[], ctx });
        expect(a.state).toEqual(b.state);
        return true;
      }),
    );
  });

  // -------------------------------------------------------------------------
  // DEFECT 2 — durability. A deadline-failed slice must round-trip through
  // JSON unchanged. The pre-fix code settled `error: new Error(...)`, which
  // JSON.stringify renders to `{}` (losing the message) and which carries a
  // non-serializable stack trace — so the persisted slice ≠ the in-memory
  // slice, breaking the "Durable" canon (a DO eviction/reload would resurrect
  // a different slice than was saved). The plain-data `{_tag,...}` sentinel
  // round-trips equal. This property fails against the buggy code.
  // -------------------------------------------------------------------------
  it("a deadline-failed slice round-trips through JSON unchanged (durable)", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("k", "other", "page:1"),
        fc.string(),
        fc.integer({ min: 0, max: 1_000_000 }),
        (key, input, at) => {
          const rc = createResilientCall<string, string>(fullConfig, rngZero);
          let s = rc.init();
          [s] = rc.attempt(s, key, input, at);
          // Fire the overall deadline timer for the in-flight call → settles
          // `failed` with the deadline sentinel.
          const [settled] = rc.onTimer(s, {
            _tag: "deadline_exceeded",
            id: `resilient:deadline:${key}`,
            atMs: at + 5_000,
          });
          const call = settled.calls[key];
          // The call really did settle failed via the deadline path.
          expect(call?.phase).toBe("failed");
          // The whole slice is JSON-stable: stringify → parse → deep-equal.
          const roundTripped = JSON.parse(JSON.stringify(settled));
          expect(roundTripped).toEqual(settled);
          // And the error is the plain-data sentinel, not a wiped `{}`.
          if (call?.phase === "failed") {
            expect(call.error).toEqual({
              _tag: "deadline_exceeded",
              id: `resilient:deadline:${key}`,
              atMs: at + 5_000,
            } satisfies deadline.ExceededError);
          }
          return true;
        },
      ),
    );
  });
});

// ---------------------------------------------------------------------------
// DEFECT 3 — settleFailed: a terminal failure that is NOT a downstream-health
// signal. Settles `failed` WITHOUT tripping the breaker or advancing the retry
// counter, so a caller (authed-call's unfixable 401, paginated-walk's terminal
// page error) can end a call without poisoning the shared breaker or the
// per-key backoff run.
// ---------------------------------------------------------------------------

describe("createResilientCall — settleFailed (terminal, breaker-neutral)", () => {
  it("settles `failed` and emits no cmd", () => {
    const rc = createResilientCall<string, string>(fullConfig, rngZero);
    let s = rc.init();
    [s] = rc.attempt(s, "k", "in", 0);
    const [s2, cmds] = rc.settleFailed(s, "k", { _tag: "unauthorized" }, 0);
    expect(cmds).toEqual([]);
    expect(s2.calls.k).toEqual({
      phase: "failed",
      error: { _tag: "unauthorized" },
    });
  });

  it("does NOT trip the breaker, even at the failure threshold", () => {
    // threshold 2: two `fail`s would open the breaker. Two `settleFailed`s must
    // leave it exactly where it started.
    const rc = createResilientCall<string, string>(fullConfig, rngZero);
    let s = rc.init();
    [s] = rc.attempt(s, "k", "in", 0);
    [s] = rc.settleFailed(s, "k", "x1", 0);
    [s] = rc.attempt(s, "k", "in", 0);
    [s] = rc.settleFailed(s, "k", "x2", 0);
    expect(s.circuit).toEqual({ phase: "closed", failures: 0 });
  });

  it("does NOT advance this key's retry counter", () => {
    const rc = createResilientCall<string, string>(fullConfig, rngZero);
    let s = rc.init();
    [s] = rc.attempt(s, "k", "in", 0);
    // Seed a real failure so a retry counter exists.
    [s] = pair(
      rc.settle(s, {
        _tag: "resilient_run_err",
        cmd: { key: "k" },
        error: "e",
        at: 0,
      }),
    );
    expect(s.retry.k?.attempt).toBe(1);
    const before = s.retry.k;
    [s] = rc.settleFailed(s, "k", "terminal", 0);
    // Phase is now terminal `failed`, but the retry counter is byte-identical.
    expect(s.calls.k).toEqual({ phase: "failed", error: "terminal" });
    expect(s.retry.k).toBe(before);
  });

  it("property: settleFailed never touches circuit or retry, only the call phase", () => {
    const rc = createResilientCall<string, string>(fullConfig, rngZero);
    fc.assert(
      fc.property(
        fc.constantFrom("a", "b"),
        fc.array(fc.constantFrom("a", "b"), { maxLength: 6 }),
        fc.string(),
        (target, failedKeys, error) => {
          // Build up arbitrary circuit/retry state via real fails, then settle.
          let s = rc.init();
          for (const k of failedKeys) {
            [s] = rc.attempt(s, k, "in", 0);
            [s] = pair(
              rc.settle(s, {
                _tag: "resilient_run_err",
                cmd: { key: k },
                error: "e",
                at: 0,
              }),
            );
          }
          const circuitBefore = s.circuit;
          const retryBefore = s.retry;
          const [s2] = rc.settleFailed(s, target, error, 0);
          // circuit + retry references are preserved untouched.
          expect(s2.circuit).toBe(circuitBefore);
          expect(s2.retry).toBe(retryBefore);
          // only the target key's phase changed to failed.
          expect(s2.calls[target]).toEqual({ phase: "failed", error });
          return true;
        },
      ),
    );
  });
});

// ===========================================================================
// DEFECT 1 — the SYSTEMIC root test that was missing.
//
// The replay-through-helpers blocks above hand-feed Msgs and assert the Cmds
// those exact Msgs emit. That is why the gate-order bug shipped green: nobody
// ran the REAL dispatch lifecycle end to end — through `interpret` re-entry —
// and asserted the END STATE of the shared breaker.
//
// Here we build an actual `run()` Runtime from the knob's verbs + handlers and
// wire the `run` port into `interpret` as an outcome handler, so the engine mints
// the settle Msg exactly as production does: attempt → (Cmd) resilient_run →
// port → (outcome) → (minted Msg) resilient_run_ok / resilient_run_err →
// succeed / fail. We then drive the precise
// half-open + rate-limit-reject scenario and assert the breaker RECOVERS.
//
// Pre-fix (circuit probe consumed BEFORE the rate-limit gate): a rate-limited
// attempt while the breaker is `half_open` burns the lone probe slot without
// ever emitting a Cmd — no backend call, so no settle Msg moves the breaker out
// of `half_open`. The breaker wedges open forever; the final recovery attempt
// fast-fails into `circuit_open` and the end state is NOT `closed`. The
// assertion below FAILS against the buggy code and PASSES after the reorder.
// ===========================================================================

describe("createResilientCall — wired end-to-end: breaker recovers (defect 1)", () => {
  // The clock the interpret boundary stamps onto settle Msgs. Pinned so the
  // breaker's trip stamp + cooldown math are deterministic across the run.
  let nowBox = { value: 0 };
  afterEach(() => {
    vi.restoreAllMocks();
  });

  // The wired host: input string, result string. Drives the real verbs.
  interface WState {
    readonly resilience: resilientCall.State<string, string>;
  }
  type WMsg =
    | { _tag: "attempt"; key: string; input: string; at: number }
    | { _tag: "nop" }
    | resilientCall.SucceedMsg<string>
    | resilientCall.FailMsg
    | resilientCall.TimerMsg;
  type WCmd = resilientCall.RunCmd<string>;

  // The single downstream port. A queue of outcomes the worker pops per call —
  // the ONLY place a "backend call" happens, so its length is the ground-truth
  // "did the attempt actually reach the backend".
  interface WCtx {
    readonly outcomes: ("ok" | "fail")[];
    readonly calls: { count: number };
  }

  function wiredMachine(
    config: Parameters<typeof createResilientCall>[0],
    ctx: WCtx,
  ) {
    const rc = createResilientCall<string, string>(config, rngZero);
    const machine = defineMachine({
      types: {
        model: {} as WState,
        msg: {} as WMsg,
        cmd: {} as WCmd,
        ctx: {} as WCtx,
      },
      init: (loaded) =>
        loaded !== null ? [loaded, []] : [{ resilience: rc.init() }, []],
      update: {
        attempt: (s, m) => {
          const [slice, cmds] = rc.attempt(s.resilience, m.key, m.input, m.at);
          return [{ resilience: slice }, cmds];
        },
        resilient_run_ok: (s, m) => {
          const [slice, cmds] = pair(rc.settle(s.resilience, m));
          return [{ resilience: slice }, cmds];
        },
        resilient_run_err: (s, m) => {
          const [slice, cmds] = pair(rc.settle(s.resilience, m));
          return [{ resilience: slice }, cmds];
        },
        deadline_exceeded: (s, m) => {
          const [slice, cmds] = rc.onTimer(s.resilience, m);
          return [{ resilience: slice }, cmds];
        },
        nop: (s) => [s, []],
      },
    });
    // A hand-written outcome handler (ADR 0021): the engine mints
    // resilient_run_ok / resilient_run_err from what it returns, because the
    // machine lists the run Cmd's def, and dispatches the minted Msg back in.
    const interpret = {
      resilient_run: async (
        _cmd: WCmd,
        h: {
          ok: (v: string) => unknown;
          err: (e: { _tag: "port_rejected"; cause: unknown }) => unknown;
        },
      ) => {
        ctx.calls.count += 1;
        const outcome = ctx.outcomes.shift() ?? "ok";
        if (outcome === "fail") {
          return h.err({ _tag: "port_rejected", cause: "backend_down" });
        }
        return h.ok("VALUE");
      },
    } as never;
    return {
      machine: defineMachine({ ...machine, cmds: [rc.run] } as typeof machine),
      interpret,
    };
  }

  // Drain the re-entrant follow-up chain: each `await dispatch` settles only its
  // own transition; the settle Msg the engine mints is enqueued on the tail.
  // Pump `nop` until the backend-call ledger stops moving — same pattern the
  // idempotent-intake wired test uses.
  async function drain(
    runtime: { dispatch(m: WMsg): Promise<void> },
    ctx: WCtx,
  ): Promise<void> {
    let prev = -1;
    let guard = 0;
    while (guard++ < 50) {
      const before = ctx.calls.count;
      await runtime.dispatch({ _tag: "nop" });
      const after = ctx.calls.count;
      if (after === before && after === prev) return;
      prev = after;
    }
  }

  it("a rate-limited attempt while half-open does not wedge the breaker open", async () => {
    nowBox = { value: 0 };
    vi.spyOn(Date, "now").mockImplementation(() => nowBox.value);

    const ctx: WCtx = { outcomes: [], calls: { count: 0 } };
    // threshold 1 → one failure opens the breaker. cooldown 100ms. A bucket of
    // capacity 1 refilling at 1/sec (≈0.001 token/ms) so a second attempt soon
    // after the first is rate-limited, but a full token is back by t=1000. NO
    // retry brick → a failure (real or rate-limited) settles terminally without
    // re-arming a timer, keeping the scenario hand-driven and deterministic.
    const config = {
      circuit: { threshold: 1, cooldownMs: 100, halfOpenMaxProbes: 1 },
      rateLimit: { capacity: 1, refillPerSec: 1 },
    };
    const { machine, interpret } = wiredMachine(config, ctx);
    const runtime = await run(machine, { ctx, interpret }).ready;

    // (1) t=0 — first attempt reaches the backend and FAILS. threshold 1 → the
    // breaker trips OPEN. Bucket now empty.
    ctx.outcomes = ["fail"];
    await runtime.dispatch({ _tag: "attempt", key: "k", input: "in", at: 0 });
    await drain(runtime, ctx);
    expect(runtime.getState().resilience.circuit.phase).toBe("open");
    expect(ctx.calls.count).toBe(1); // backend hit exactly once so far

    // (2) t=100 — cooldown has elapsed, so the breaker is willing to half-open.
    // But the bucket has only ~0.1 token, so the RATE-LIMIT gate rejects this
    // attempt. Under the BUGGY order this consumes the half-open probe with no
    // backend call; under the fix the circuit is never touched. Either way the
    // backend is NOT hit (no token).
    const callsBefore = ctx.calls.count;
    await runtime.dispatch({ _tag: "attempt", key: "k", input: "in", at: 100 });
    await drain(runtime, ctx);
    expect(ctx.calls.count).toBe(callsBefore); // backend NOT reached — rate-limited

    // (3) t=1000 — a full token is back AND the cooldown is long elapsed. This
    // attempt must reach the backend as the half-open probe and SUCCEED, closing
    // the breaker. Under the buggy code the probe budget was already spent in
    // (2), so this attempt fast-fails into circuit_open, never reaches the
    // backend, and the breaker stays wedged open.
    ctx.outcomes = ["ok"];
    await runtime.dispatch({
      _tag: "attempt",
      key: "k",
      input: "in",
      at: 1000,
    });
    await drain(runtime, ctx);

    // END STATE — the systemic assertion: the breaker recovered.
    expect(runtime.getState().resilience.circuit).toEqual({
      phase: "closed",
      failures: 0,
    });
    expect(runtime.getState().resilience.calls.k).toEqual({
      phase: "succeeded",
      result: "VALUE",
    });
    // And the recovery probe actually reached the backend (proving it was not
    // fast-failed by a wedged half-open breaker).
    expect(ctx.calls.count).toBe(2);

    await runtime.stop();
  });
});

// ---------------------------------------------------------------------------
// DURATION-BOUNDED RETRY — the outage budget reaches the knob.
//
// Every path that records a failure already holds the instant it was observed
// as DATA: `fail`'s `msg.at` (stamped by `handlers` at the interpret boundary)
// and `gate`'s `at` (the caller's `attempt`, or the retry timer's `atMs`). That
// instant is now fed to `recordFailure` / `shouldRetry`, so `config.retry` may
// declare a wall-clock outage budget instead of an attempt count — with no new
// verb argument and no clock read inside a verb.
//
// Failure ladder (jitter "none", origin `T`): T+0, +500, +1500, +3500, +7500,
// then every 4000ms (the cap). The 18th failure lands at T+59500 (inside the
// 60s budget → another retry armed); the 19th at T+63500 (outside → settled
// `failed`). A count bound on the SAME curve quits at 3.
// ---------------------------------------------------------------------------

const outageBudget: DurationRetryPolicy = {
  baseMs: 250,
  factor: 2,
  capMs: 4_000,
  maxElapsedMs: 60_000,
  jitter: "none",
};

// The ladder derived from the curve, so the fold and the wired run assert the
// same schedule rather than two hand-copied number lists.
const OUTAGE_LADDER: readonly number[] = (() => {
  const out = [0];
  let delay = 500; // 250 * 2**1 — the delay after the FIRST failure
  for (;;) {
    const next = (out[out.length - 1] as number) + delay;
    out.push(next);
    delay = Math.min(outageBudget.capMs, delay * outageBudget.factor);
    if (next > 70_000) break;
  }
  return out;
})();
const LAST_INSIDE = OUTAGE_LADDER.filter(
  (t) => t < outageBudget.maxElapsedMs,
).length; // 18
const GIVE_UP_AT = OUTAGE_LADDER[LAST_INSIDE] as number; // 63500

describe("createResilientCall — duration-bounded retry (the outage budget)", () => {
  // Fold one failure at `at` through `fail`, returning the new slice.
  const failAt = (
    rc: ReturnType<typeof createResilientCall<string, string>>,
    s: resilientCall.State<string, string>,
    at: number,
  ) =>
    pair(
      rc.settle(s, {
        _tag: "resilient_run_err",
        cmd: { key: "k" },
        error: "peer_unreachable",
        at,
      }),
    )[0];

  it("keeps retrying past where a count bound would have quit, then settles at the declared duration", () => {
    const rc = createResilientCall<string, string>(
      { retry: outageBudget },
      rngZero,
    );
    let s = rc.attempt(rc.init(), "k", "in", 0)[0];

    let failures = 0;
    for (const at of OUTAGE_LADDER) {
      if (s.calls.k?.phase !== "running") break;
      s = failAt(rc, s, at);
      failures += 1;
      if (s.calls.k?.phase !== "waiting_retry") break;
      // The armed retry timer IS the next rung of the ladder.
      expect(s.calls.k.retryAtMs).toBe(OUTAGE_LADDER[failures] as number);
      // Re-enter the gate exactly when that timer fires (what `onTimer` does).
      s = rc.onTimer(s, {
        _tag: "deadline_exceeded",
        id: `resilient:retry:k`,
        atMs: s.calls.k.retryAtMs,
      })[0];
    }

    // Settled on the DURATION, not on a count.
    expect(s.calls.k).toEqual({ phase: "failed", error: "peer_unreachable" });
    expect(failures).toBe(LAST_INSIDE + 1);
    expect(s.retry.k?.attempt).toBe(LAST_INSIDE + 1);
    expect((s.retry.k as TimedRetryState).firstFailureAtMs).toBe(0);
    expect(GIVE_UP_AT).toBeGreaterThanOrEqual(outageBudget.maxElapsedMs);
  });

  it("the same curve under a COUNT bound quits after maxAttempts — the bound is what differs", () => {
    const counted: RetryPolicy = {
      baseMs: outageBudget.baseMs,
      factor: outageBudget.factor,
      capMs: outageBudget.capMs,
      maxAttempts: 3,
      jitter: "none",
    };
    const rc = createResilientCall<string, string>({ retry: counted }, rngZero);
    let s = rc.attempt(rc.init(), "k", "in", 0)[0];
    let failures = 0;
    for (const at of OUTAGE_LADDER) {
      if (s.calls.k?.phase !== "running") break;
      s = failAt(rc, s, at);
      failures += 1;
      if (s.calls.k?.phase !== "waiting_retry") break;
      s = rc.onTimer(s, {
        _tag: "deadline_exceeded",
        id: `resilient:retry:k`,
        atMs: s.calls.k.retryAtMs,
      })[0];
    }
    expect(s.calls.k?.phase).toBe("failed");
    expect(failures).toBe(3);
  });

  it("a success drops the key's streak origin, so intermittent failures never accumulate outage", () => {
    const rc = createResilientCall<string, string>(
      { retry: outageBudget },
      rngZero,
    );
    let s = rc.init();
    for (let i = 0; i < 40; i++) {
      const at = i * 5_000;
      s = rc.attempt(s, "k", "in", at)[0];
      s = failAt(rc, s, at);
      // Each streak is exactly one failure long, so the budget is never neared.
      expect(s.calls.k?.phase).toBe("waiting_retry");
      expect((s.retry.k as TimedRetryState).firstFailureAtMs).toBe(at);
      s = pair(
        rc.settle(s, {
          _tag: "resilient_run_ok",
          cmd: { key: "k" },
          value: "VALUE",
          at: at + 1,
        }),
      )[0];
      expect(s.retry.k).toBeUndefined(); // origin dropped with the streak
    }
  });
});

// ---------------------------------------------------------------------------
// WIRED END-TO-END — a duration-bounded knob driven by the REAL retry-timer Sub
// across a REAL (fake-clock) 63.5-second outage. Nothing hand-steps the loop:
// the port throws, `handlers` stamps the failure `at` at the interpret
// boundary, `fail` backs off, the deadline Sub re-fires, `onTimer` re-gates.
// ---------------------------------------------------------------------------

describe("createResilientCall — wired end-to-end: duration-bounded outage", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const flush = async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve();
  };

  it("retries a 63.5s outage far past any count bound, and settles failed at the 60s budget", async () => {
    const callAt: number[] = [];

    interface DState {
      readonly resilience: resilientCall.State<string, string>;
    }
    type DMsg =
      | { _tag: "attempt"; key: string; input: string; at: number }
      | resilientCall.SucceedMsg<string>
      | resilientCall.FailMsg
      | resilientCall.TimerMsg;

    const rc = createResilientCall<string, string>(
      { retry: outageBudget },
      rngZero,
    );
    const machine = defineMachine({
      types: {
        model: {} as DState,
        msg: {} as DMsg,
        cmd: {} as resilientCall.RunCmd<string>,
        ctx: {} as object,
      },
      init: (loaded) =>
        loaded !== null ? [loaded, []] : [{ resilience: rc.init() }, []],
      update: {
        attempt: (s, m) => {
          const [slice, cmds] = rc.attempt(s.resilience, m.key, m.input, m.at);
          return [{ resilience: slice }, cmds];
        },
        resilient_run_ok: (s, m) => {
          const [slice, cmds] = pair(rc.settle(s.resilience, m));
          return [{ resilience: slice }, cmds];
        },
        resilient_run_err: (s, m) => {
          const [slice, cmds] = pair(rc.settle(s.resilience, m));
          return [{ resilience: slice }, cmds];
        },
        deadline_exceeded: (s, m) => {
          const [slice, cmds] = rc.onTimer(s.resilience, m);
          return [{ resilience: slice }, cmds];
        },
      },
      // The engine's built-in `timer` — the retry actually arms a setTimeout
      // against the (fake) wall clock, so the outage advances by itself.
      subs: [{ _tag: "timer", deps: (s: DState) => rc.timer(s.resilience) }],
    });

    const runtime = await run(
      defineMachine({ ...machine, cmds: [rc.run] } as typeof machine),
      {
        ctx: {},
        interpret: {
          resilient_run: async (
            _cmd: resilientCall.RunCmd<string>,
            h: { err: (e: { _tag: "port_rejected" }) => unknown },
          ) => {
            callAt.push(Date.now());
            return h.err({ _tag: "port_rejected" });
          },
        } as never,
      },
    ).ready;
    await runtime.dispatch({ _tag: "attempt", key: "k", input: "in", at: 0 });
    await flush();

    for (let i = 0; i < 80; i++) {
      await vi.advanceTimersByTimeAsync(1_000);
      await flush();
    }

    // END STATE — settled on the DURATION, with no timer left armed.
    const end = runtime.getState();
    expect(end.resilience.calls.k?.phase).toBe("failed");
    expect(rc.deadlines(end.resilience)).toEqual([]);

    // The observed ladder — read off the backend ledger, not the slice.
    expect(callAt).toEqual(OUTAGE_LADDER.slice(0, LAST_INSIDE + 1));
    expect(callAt.length).toBe(LAST_INSIDE + 1);
    expect(callAt.length).toBeGreaterThan(3); // a count bound quits at 3
    expect(callAt[callAt.length - 1]).toBe(GIVE_UP_AT);

    // And it STOPPED: no further backend call however long we wait.
    const settled = callAt.length;
    await vi.advanceTimersByTimeAsync(600_000);
    await flush();
    expect(callAt.length).toBe(settled);

    await runtime.stop();
  });
});

// ---------------------------------------------------------------------------
// Two knobs, one machine (#229). Unnamed, both settle through `resilient_run_ok` /
// `resilient_run_err`: one cell per name, carrying the UNION of both payloads, and
// the consumer discriminates by hand on `key` — a switch the type checker
// cannot grade. Named apart, each knob owns a cell already narrowed to its own
// payload, which is what these tests pin.
// ---------------------------------------------------------------------------

describe("createResilientCall — two named knobs in one machine", () => {
  interface Answer {
    readonly verdict: "yes" | "no";
  }
  interface Draft {
    readonly text: string;
  }

  interface TwoState {
    readonly jev: resilientCall.State<string, Answer>;
    readonly llm: resilientCall.State<string, Draft>;
  }
  type TwoMsg =
    | { _tag: "ask"; key: string; input: string; at: number }
    | { _tag: "draft"; key: string; input: string; at: number }
    | resilientCall.SucceedMsg<Answer, "jev">
    | resilientCall.FailMsg<"jev", unknown, unknown>
    | resilientCall.SucceedMsg<Draft, "llm">
    | resilientCall.FailMsg<"llm", unknown, unknown>
    | resilientCall.TimerMsg<"jev">
    | resilientCall.TimerMsg<"llm">;
  type TwoCmd =
    | resilientCall.RunCmd<string, "jev">
    | resilientCall.RunCmd<string, "llm">;

  const jev = createResilientCall<string, Answer, "jev">(
    { name: "jev", ...fullConfig },
    rngZero,
  );
  const llm = createResilientCall<string, Draft, "llm">(
    { name: "llm", ...fullConfig },
    rngZero,
  );

  const twoMachine = defineMachine({
    types: {
      model: {} as TwoState,
      msg: {} as TwoMsg,
      cmd: {} as TwoCmd,
      ctx: {} as object,
    },
    init: (loaded) =>
      loaded !== null
        ? [loaded, []]
        : [{ jev: jev.init(), llm: llm.init() }, []],
    update: {
      ask: (s, m) => {
        const [slice, cmds] = jev.attempt(s.jev, m.key, m.input, m.at);
        return [{ ...s, jev: slice }, cmds];
      },
      draft: (s, m) => {
        const [slice, cmds] = llm.attempt(s.llm, m.key, m.input, m.at);
        return [{ ...s, llm: slice }, cmds];
      },
      // No `key` switch anywhere below: the cell's name already says which
      // knob settled, so `m.value` is `Answer` here and `Draft` two cells
      // down. Under one shared `resilient_run_ok` cell both would be a union.
      jev_run_ok: (s, m) => {
        const verdict: Answer["verdict"] = m.value.verdict;
        void verdict;
        const [slice, cmds] = pair(jev.settle(s.jev, m));
        return [{ ...s, jev: slice }, cmds];
      },
      jev_run_err: (s, m) => {
        const [slice, cmds] = pair(jev.settle(s.jev, m));
        return [{ ...s, jev: slice }, cmds];
      },
      llm_run_ok: (s, m) => {
        const text: string = m.value.text;
        void text;
        const [slice, cmds] = pair(llm.settle(s.llm, m));
        return [{ ...s, llm: slice }, cmds];
      },
      llm_run_err: (s, m) => {
        const [slice, cmds] = pair(llm.settle(s.llm, m));
        return [{ ...s, llm: slice }, cmds];
      },
      // Each knob's timer dispatches its own tag, so each has its own cell.
      jev_deadline: (s, m) => {
        const [slice, cmds] = jev.onTimer(s.jev, m);
        return [{ ...s, jev: slice }, cmds];
      },
      llm_deadline: (s, m) => {
        const [slice, cmds] = llm.onTimer(s.llm, m);
        return [{ ...s, llm: slice }, cmds];
      },
    },
    subs: [
      { _tag: "timer", deps: (s: TwoState) => jev.timer(s.jev) },
      { _tag: "timer", deps: (s: TwoState) => llm.timer(s.llm) },
    ],
  });

  const two = bindMachine(twoMachine, ctx);
  const jevCmd = jev.run({ key: "k", input: "q" });
  const llmCmd = llm.run({ key: "k", input: "p" });

  it("each knob emits its own run Cmd, not one shared `resilient_run`", () => {
    two.expectCmdSequence(
      {
        msgs: [
          { _tag: "ask", key: "k", input: "q", at: 0 },
          { _tag: "draft", key: "k", input: "p", at: 0 },
        ],
      },
      [
        { _tag: "jev_run", key: "k", input: "q" },
        { _tag: "llm_run", key: "k", input: "p" },
      ],
    );
  });

  it("each knob settles into its own cell with its own payload", () => {
    const { state } = two.replay({
      msgs: [
        { _tag: "ask", key: "k", input: "q", at: 0 },
        { _tag: "draft", key: "k", input: "p", at: 0 },
        jev.run.ok(jevCmd, { verdict: "yes" }, 1),
        llm.run.ok(llmCmd, { text: "hello" }, 1),
      ],
    });
    expect(state.jev.calls.k).toEqual({
      phase: "succeeded",
      result: { verdict: "yes" },
    });
    expect(state.llm.calls.k).toEqual({
      phase: "succeeded",
      result: { text: "hello" },
    });
  });

  it("one knob's failure leaves the sibling sharing its key untouched", () => {
    const { state, subs } = two.replay({
      msgs: [
        { _tag: "ask", key: "k", input: "q", at: 0 },
        { _tag: "draft", key: "k", input: "p", at: 0 },
        jev.run.err(jevCmd, { _tag: "port_rejected" }, 0),
        llm.run.ok(llmCmd, { text: "hello" }, 0),
      ],
    });
    expect(state.jev.calls.k).toMatchObject({ phase: "waiting_retry" });
    expect(state.llm.calls.k).toEqual({
      phase: "succeeded",
      result: { text: "hello" },
    });
    // The retry timer is the failed knob's alone — timers route by id, so the
    // name has to lead the id or the two knobs would answer each other's timer
    // on `k`. It leads the Msg too (#238): the deadline carries the name, so
    // what fires is `jev_deadline`, not a `deadline_exceeded` both knobs claim.
    expect(jev.deadlines(state.jev)).toEqual([
      deadlineSub("jev:retry:k", 0, { name: "jev" }),
      deadlineSub("jev:deadline:k", 5_000, { name: "jev" }),
    ]);
    expect(llm.deadlines(state.llm)).toEqual([]);
    expect(subs.map((sub) => sub.deps)).toEqual([
      { ms: 0, msg: deadlineExceeded("jev:retry:k", 0, "jev") },
    ]);
  });

  it("each knob's run Cmd def is its own, so each mints its own settle Msgs", () => {
    expect(jev.run.cmdType).toBe("jev_run");
    expect(jev.run.okType).toBe("jev_run_ok");
    expect(jev.run.errType).toBe("jev_run_err");
    expect(llm.run.cmdType).toBe("llm_run");
    expect(llm.run.okType).toBe("llm_run_ok");
  });
});

describe("createResilientCall — the unnamed default is unchanged", () => {
  it("omitting `name` keeps the `resilient_*` vocabulary verbatim", () => {
    const rc = createResilientCall<string, string>(fullConfig, rngZero);
    const [, cmds] = rc.attempt(rc.init(), "k", "in", 0);
    expect(cmds[0]?._tag).toBe("resilient_run");
    expect(rc.run.okType).toBe("resilient_run_ok");
    expect(rc.run.errType).toBe("resilient_run_err");
  });

  it("passing the default name explicitly is the same knob", () => {
    const named = createResilientCall<string, string, "resilient">(
      { name: "resilient", ...fullConfig },
      rngZero,
    );
    const [, cmds] = named.attempt(named.init(), "k", "in", 0);
    expect(cmds[0]?._tag).toBe("resilient_run");
  });
});
