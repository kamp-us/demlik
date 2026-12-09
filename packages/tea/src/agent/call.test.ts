import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { cmdContractOver } from "../pure/core";
import type { RetryPolicy } from "../retry-backoff";
import {
  attempt,
  brainRun,
  type CallSlice,
  deadlines,
  errOf,
  initCalls,
  jitterOf,
  type LlmCall,
  type LlmFailMsg,
  onRetryTimer,
  settleErr,
  settleOk,
} from "./call";

// ---------------------------------------------------------------------------
// The brain call's slice and verbs. They are pure and emit no Cmd, so every
// case is data in, data out. A call is keyed by its purpose.
// ---------------------------------------------------------------------------

type Slice = CallSlice<LlmCall<"act">, string>;

const call: LlmCall<"act"> = { purpose: "act", payload: { prompt: "go" } };

const policy: RetryPolicy = {
  baseMs: 100,
  factor: 2,
  capMs: 10_000,
  maxAttempts: 3,
  jitter: "none",
};

const running = (): Slice =>
  attempt(initCalls<LlmCall<"act">, string>(), "act", call);

describe("the call slice", () => {
  it("starts with nothing in flight and no retry counted", () => {
    expect(initCalls()).toEqual({ retry: {}, calls: {} });
  });

  it("attempt marks the call running with the input a retry or boot re-issues", () => {
    expect(running().calls.act).toEqual({ phase: "running", input: call });
  });

  it("a distinct key tracks a second call of the same purpose on its own", () => {
    let s = initCalls<LlmCall<"act">, string>();
    s = attempt(s, "act:a", call);
    s = attempt(s, "act:b", call);
    expect(Object.keys(s.calls).sort()).toEqual(["act:a", "act:b"]);
  });

  it("a success settles succeeded and ends the key's failure streak", () => {
    const failed = settleErr(running(), "act", "boom", 10, policy, "r");
    expect(failed.retry.act?.attempt).toBe(1);
    const retried = attempt(failed, "act", call);
    const ok = settleOk(retried, "act", "answer");
    expect(ok.calls.act).toEqual({ phase: "succeeded", result: "answer" });
    expect(ok.retry).toEqual({});
  });
});

describe("a failed call", () => {
  it("backs off into waiting_retry when the policy allows another attempt", () => {
    const s = settleErr(running(), "act", "boom", 1_000, policy, "r");
    expect(s.calls.act).toEqual({
      phase: "waiting_retry",
      input: call,
      retryAtMs: 1_200,
    });
    expect(s.retry.act?.attempt).toBe(1);
  });

  it("climbs the ladder on each unbroken failure, then settles failed at the bound", () => {
    let s = running();
    const waits: number[] = [];
    for (const at of [0, 1_000, 2_000]) {
      s = settleErr(s, "act", "boom", at, policy, "r");
      const phase = s.calls.act;
      if (phase?.phase === "waiting_retry") {
        waits.push(phase.retryAtMs - at);
        s = attempt(s, "act", call);
      }
    }
    expect(waits).toEqual([200, 400]);
    expect(s.calls.act).toEqual({ phase: "failed", error: "boom" });
  });

  it("is terminal at once when no policy is given, carrying the error as sent", () => {
    const s = settleErr(running(), "act", { cause: 1 }, 0, undefined, "r");
    expect(s.calls.act).toEqual({ phase: "failed", error: { cause: 1 } });
    expect(s.retry).toEqual({});
  });

  it("a failure for a call that is not running has nothing to re-issue and settles failed", () => {
    const s = settleErr(
      initCalls<LlmCall<"act">, string>(),
      "act",
      "late",
      0,
      policy,
      "r",
    );
    expect(s.calls.act).toEqual({ phase: "failed", error: "late" });
  });
});

describe("the retry jitter", () => {
  const jittered: RetryPolicy = { ...policy, jitter: "full", maxAttempts: 9 };
  const waitAfter = (seed: string, key = "act") => {
    const s = settleErr(
      attempt(initCalls<LlmCall<"act">, string>(), key, call),
      key,
      "boom",
      1_000,
      jittered,
      seed,
    );
    const phase = s.calls[key];
    return phase?.phase === "waiting_retry" ? phase.retryAtMs - 1_000 : -1;
  };

  it("is fixed by the seed, the key and the attempt: the same failure waits the same", () => {
    expect(waitAfter("run-1")).toBe(waitAfter("run-1"));
    expect(waitAfter("run-1", "$compact")).toBe(waitAfter("run-1", "$compact"));
  });

  it("differs between runs, so runs spread out instead of retrying in step", () => {
    const waits = new Set(
      Array.from({ length: 20 }, (_, i) => waitAfter(`run-${i}`)),
    );
    expect(waits.size).toBeGreaterThan(10);
  });

  it("stays within the ladder's step: full jitter draws from zero up to the delay", () => {
    for (let i = 0; i < 50; i++) {
      const wait = waitAfter(`run-${i}`);
      expect(wait).toBeGreaterThanOrEqual(0);
      expect(wait).toBeLessThanOrEqual(200);
    }
  });

  it("jitterOf gives a number in [0, 1) for any seed", () => {
    fc.assert(
      fc.property(fc.string(), (seed) => {
        const n = jitterOf(seed);
        expect(n).toBeGreaterThanOrEqual(0);
        expect(n).toBeLessThan(1);
        expect(jitterOf(seed)).toBe(n);
      }),
    );
  });
});

describe("the retry timer", () => {
  const waiting = (): Slice =>
    settleErr(running(), "act", "boom", 1_000, policy, "r");

  it("is armed while a call waits, and only then", () => {
    expect(deadlines(running())).toEqual([]);
    expect(deadlines(waiting()).map((d) => [d.id, d.atMs])).toEqual([
      ["resilient:retry:act", 1_200],
    ]);
  });

  it("firing puts the waiting call back to running and hands back what to re-issue", () => {
    const [s, due] = onRetryTimer(waiting(), "resilient:retry:act");
    expect(s.calls.act).toEqual({ phase: "running", input: call });
    expect(due).toEqual({ key: "act", input: call });
  });

  it("a stale fire, or another slice's timer, changes nothing", () => {
    const before = waiting();
    expect(onRetryTimer(running(), "resilient:retry:act")).toEqual([
      running(),
      null,
    ]);
    expect(onRetryTimer(before, "resilient:retry:$compact")).toEqual([
      before,
      null,
    ]);
    expect(onRetryTimer(before, "monitored:safety")).toEqual([before, null]);
  });
});

describe("errOf", () => {
  const fail = (cause: unknown): LlmFailMsg<"act"> => ({
    _tag: "resilient_run_err",
    cmd: { _tag: "resilient_run", key: "act", input: call },
    error: { _tag: "port_rejected", cause },
    at: 5,
  });

  it("reads a settled failure back as the typed, purpose-tagged LlmErr", () => {
    const boom = new Error("provider 503");
    expect(errOf(fail(boom))).toEqual({
      key: "act",
      purpose: "act",
      reason: "provider 503",
      error: boom,
    });
  });
});

describe("the run Cmd", () => {
  it("is Cmd.define'd: the engine mints resilient_run_ok / _err from the handler's outcome", () => {
    expect(brainRun.cmdType).toBe("resilient_run");
    expect(brainRun.okType).toBe("resilient_run_ok");
    expect(brainRun.errType).toBe("resilient_run_err");
    expect(brainRun.errTags).toContain("port_rejected");
  });

  it("settles carrying the call, not its prompt, and is checked against the full issued Cmd", () => {
    const contract = cmdContractOver([brainRun], () => 0);
    const prompt = { history: "x".repeat(10_000) };
    const issued = {
      _tag: "resilient_run",
      key: "act",
      input: { purpose: "act", payload: prompt },
    } as const;
    const answer = {
      _tag: "resilient_run_err",
      cmd: issued,
      error: { _tag: "port_rejected", cause: "x" },
      at: 4,
    };
    const settled = contract.answer(issued, answer);
    expect(settled).toEqual({
      ...answer,
      cmd: {
        _tag: "resilient_run",
        key: "act",
        input: { purpose: "act", payload: null },
      },
    });
    expect(JSON.stringify(settled).length).toBeLessThan(1_000);
    expect(issued.input.payload).toEqual(prompt);
    expect(() =>
      contract.answer(issued, {
        ...answer,
        cmd: { ...issued, input: { ...issued.input, payload: null } },
      }),
    ).toThrow("Answer Cmd mismatch");
  });
});

describe("the slice as data", () => {
  const verbs = fc.constantFrom("ok", "err", "timer", "attempt");

  it("no verb mutates the slice it was given, and every slice survives JSON unchanged", () => {
    fc.assert(
      fc.property(
        fc.array(verbs, { maxLength: 12 }),
        fc.string(),
        (steps, seed) => {
          let s = running();
          let at = 0;
          for (const step of steps) {
            const before = s;
            const frozen = JSON.stringify(before);
            at += 10;
            if (step === "ok") s = settleOk(before, "act", "answer");
            else if (step === "err")
              s = settleErr(before, "act", "boom", at, policy, seed);
            else if (step === "timer")
              s = onRetryTimer(before, "resilient:retry:act")[0];
            else s = attempt(before, "act", call);
            expect(JSON.stringify(before)).toBe(frozen);
            expect(JSON.parse(JSON.stringify(s))).toEqual(s);
          }
        },
      ),
    );
  });
});
