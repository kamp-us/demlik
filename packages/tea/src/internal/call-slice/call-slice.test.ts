import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { RetryPolicy } from "../../retry-backoff";
import {
  attempt,
  type CallSlice,
  deadlines,
  initCalls,
  jitterOf,
  onRetryTimer,
  retryTimerId,
  settleErr,
  settleFailed,
  settleOk,
} from "./index";

// ---------------------------------------------------------------------------
// The call slice and its verbs. They are pure and emit no Cmd, so every case is
// data in, data out. A call is keyed by what the caller names it.
// ---------------------------------------------------------------------------

type Call = { readonly purpose: "act"; readonly payload: unknown };

type Slice = CallSlice<Call, string>;

const call: Call = { purpose: "act", payload: { prompt: "go" } };

const policy: RetryPolicy = {
  baseMs: 100,
  factor: 2,
  capMs: 10_000,
  maxAttempts: 3,
  jitter: "none",
};

const running = (): Slice => attempt(initCalls<Call, string>(), "act", call);

/** The Msg a retry timer fires: its `id`, and the instant it was armed for. */
const fire = (id: string, atMs: number) => ({ id, atMs });

describe("the call slice", () => {
  it("starts with nothing in flight and no retry counted", () => {
    expect(initCalls()).toEqual({ retry: {}, calls: {} });
  });

  it("attempt marks the call running with the input a retry or boot re-issues", () => {
    expect(running().calls.act).toEqual({ phase: "running", input: call });
  });

  it("a distinct key tracks a second call of the same purpose on its own", () => {
    let s = initCalls<Call, string>();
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
      initCalls<Call, string>(),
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
      attempt(initCalls<Call, string>(), key, call),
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
    const [s, due] = onRetryTimer(
      waiting(),
      fire("resilient:retry:act", 1_200),
    );
    expect(s.calls.act).toEqual({ phase: "running", input: call });
    expect(due).toEqual({ key: "act", input: call });
  });

  it("a stale fire, or another slice's timer, changes nothing", () => {
    const before = waiting();
    expect(onRetryTimer(running(), fire("resilient:retry:act", 1_200))).toEqual(
      [running(), null],
    );
    expect(
      onRetryTimer(before, fire("resilient:retry:$compact", 1_200)),
    ).toEqual([before, null]);
    expect(onRetryTimer(before, fire("monitored:safety", 1_200))).toEqual([
      before,
      null,
    ]);
  });

  it("a fire for an earlier wait of the same call changes nothing", () => {
    // The call waited until 1_200, ran again, failed again and now waits until
    // 21_400. The first wait's timer arrives a second time.
    let s = waiting();
    s = onRetryTimer(s, fire("resilient:retry:act", 1_200))[0];
    s = settleErr(s, "act", "boom", 21_000, policy, "r");
    const second = s.calls.act;
    expect(second?.phase === "waiting_retry" && second.retryAtMs).toBe(21_400);

    expect(onRetryTimer(s, fire("resilient:retry:act", 1_200))).toEqual([
      s,
      null,
    ]);
    const [again, due] = onRetryTimer(s, fire("resilient:retry:act", 21_400));
    expect(again.calls.act).toEqual({ phase: "running", input: call });
    expect(due).toEqual({ key: "act", input: call });
  });

  it("a fire that is early or late for its wait is not that wait's timer", () => {
    const before = waiting();
    for (const atMs of [0, 1_199, 1_201, 9_999]) {
      expect(onRetryTimer(before, fire("resilient:retry:act", atMs))).toEqual([
        before,
        null,
      ]);
    }
  });
});

describe("a failure no second attempt can clear", () => {
  it("settleFailed ends the call now and leaves the key's failure streak alone", () => {
    const failedOnce = settleErr(running(), "act", "boom", 0, policy, "r");
    const again = attempt(failedOnce, "act", call);
    const s = settleFailed(again, "act", { _tag: "terminal" });
    expect(s.calls.act).toEqual({
      phase: "failed",
      error: { _tag: "terminal" },
    });
    expect(s.retry).toEqual(again.retry);
  });
});

describe("a named slice", () => {
  const waiting = (): Slice =>
    settleErr(running(), "act", "boom", 1_000, policy, "r");

  it("scopes its retry timers by name, so two slices on one key never answer each other", () => {
    expect(deadlines(waiting(), "judge")).toEqual([
      { _tag: "deadline", id: "judge:retry:act", atMs: 1_200, name: "judge" },
    ]);
    expect(retryTimerId("act", "judge")).toBe("judge:retry:act");
    expect(retryTimerId("act")).toBe("resilient:retry:act");

    const [s, due] = onRetryTimer(
      waiting(),
      fire("judge:retry:act", 1_200),
      "judge",
    );
    expect(s.calls.act).toEqual({ phase: "running", input: call });
    expect(due).toEqual({ key: "act", input: call });
    expect(
      onRetryTimer(waiting(), fire("resilient:retry:act", 1_200), "judge")[1],
    ).toBeNull();
  });

  it("an unnamed slice's timers carry no name, so they fire the bare deadline_exceeded Msg", () => {
    const [timer] = deadlines(waiting());
    expect(timer).toEqual({
      _tag: "deadline",
      id: "resilient:retry:act",
      atMs: 1_200,
    });
    expect(timer !== undefined && "name" in timer).toBe(false);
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
              s = onRetryTimer(
                before,
                fire(
                  "resilient:retry:act",
                  before.calls.act?.phase === "waiting_retry"
                    ? before.calls.act.retryAtMs
                    : at,
                ),
              )[0];
            else s = attempt(before, "act", call);
            expect(JSON.stringify(before)).toBe(frozen);
            expect(JSON.parse(JSON.stringify(s))).toEqual(s);
          }
        },
      ),
    );
  });
});
