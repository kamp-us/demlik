/**
 * `@demlik/tea/resilience` exports ONE name for the circuit breaker,
 * `circuitBreaker` (ADR 0047, slice S16), and the seven names it carried before
 * are gone. The verbs and the default policy are its members; its types ride on
 * it (`circuitBreaker.State`, `.Policy`, `.Config`).
 *
 * The user's job: guard three backends behind one breaker each, for 100 ticks,
 * while one of them is down for a stretch, using `circuitBreaker` alone. The
 * healthy two are never touched, the broken one stops receiving load while it
 * is open, is probed once per cooldown, and closes again when a probe succeeds.
 */

import { describe, expect, it } from "vitest";
import * as barrel from "./index";
import { circuitBreaker } from "./index";

const OLD_NAMES = [
  "canPass",
  "CircuitPolicy",
  "CircuitState",
  "defaultCircuitPolicy",
  "initCircuit",
  "onFailure",
  "onSuccess",
  "CircuitConfig",
] as const;

// The old names fail to compile: a removed name is a type error, not a stale alias.
// @ts-expect-error `CircuitState` is `circuitBreaker.State`.
export type GoneState = barrel.CircuitState;
// @ts-expect-error `CircuitPolicy` is `circuitBreaker.Policy`.
export type GonePolicy = barrel.CircuitPolicy;
// @ts-expect-error `canPass` is `circuitBreaker.canPass`.
export const gonePass = barrel.canPass;
// @ts-expect-error `initCircuit` is `circuitBreaker.init`.
export const goneInit = barrel.initCircuit;

describe("@demlik/tea/resilience — circuitBreaker is one export", () => {
  it("exports circuitBreaker and none of its old names", () => {
    expect(barrel).toHaveProperty("circuitBreaker");
    for (const name of OLD_NAMES) expect(barrel).not.toHaveProperty(name);
  });

  it("carries the five members and no value for a type", () => {
    expect(Object.keys(circuitBreaker).sort()).toEqual([
      "canPass",
      "defaultPolicy",
      "init",
      "onFailure",
      "onSuccess",
    ]);
    expect(circuitBreaker.defaultPolicy).toEqual({
      failureThreshold: 5,
      cooldownMs: 30_000,
      halfOpenMaxProbes: 1,
    });
    expect(circuitBreaker.init()).toEqual({ phase: "closed", failures: 0 });
  });
});

const policy: circuitBreaker.Policy = {
  failureThreshold: 3,
  cooldownMs: 1_000,
  halfOpenMaxProbes: 1,
};
// The knob a resilient call takes, typed on the breaker it configures.
export const knob: circuitBreaker.Config = { threshold: 3, cooldownMs: 1_000 };

const TARGETS = ["a", "b", "c"] as const;
const TICK_MS = 100;
const TICKS = 100;
/** `b` is down for [1_000, 4_000) and healthy before and after. */
const bIsDown = (at: number) => at >= 1_000 && at < 4_000;

interface Trace {
  readonly downstream: Record<string, number>;
  readonly rejected: Record<string, number>;
  readonly probes: readonly number[];
  readonly final: Record<string, circuitBreaker.State>;
}

/** One breaker per target, driven by `circuitBreaker` alone. */
function drive(): Trace {
  const states: Record<string, circuitBreaker.State> = {};
  const downstream: Record<string, number> = {};
  const rejected: Record<string, number> = {};
  const probes: number[] = [];
  for (const target of TARGETS) {
    states[target] = circuitBreaker.init();
    downstream[target] = 0;
    rejected[target] = 0;
  }
  for (let tick = 0; tick < TICKS; tick++) {
    const at = tick * TICK_MS;
    for (const target of TARGETS) {
      const before = states[target] as circuitBreaker.State;
      const [next, allowed] = circuitBreaker.canPass(before, policy, at);
      if (!allowed) {
        states[target] = next;
        rejected[target] = (rejected[target] ?? 0) + 1;
        continue;
      }
      downstream[target] = (downstream[target] ?? 0) + 1;
      if (target === "b" && before.phase === "open") probes.push(at);
      const healthy = target !== "b" || !bIsDown(at);
      states[target] = healthy
        ? circuitBreaker.onSuccess(next, policy)
        : circuitBreaker.onFailure(next, policy, at);
    }
  }
  return { downstream, rejected, probes, final: states };
}

describe("three backends, one breaker each, one of them down for 3 seconds", () => {
  it("never touches the healthy two and sheds the broken one's load", () => {
    const trace = drive();
    expect(trace.downstream).toEqual({ a: 100, b: 73, c: 100 });
    expect(trace.rejected).toEqual({ a: 0, b: 27, c: 0 });
  });

  it("probes the broken one once per cooldown and closes on the probe that succeeds", () => {
    const trace = drive();
    expect(trace.probes).toEqual([2_200, 3_200, 4_200]);
    expect(trace.final).toEqual({
      a: { phase: "closed", failures: 0 },
      b: { phase: "closed", failures: 0 },
      c: { phase: "closed", failures: 0 },
    });
  });

  it("replays to the same trace, and every state survives a JSON round trip", () => {
    const first = drive();
    expect(drive()).toEqual(first);
    for (const state of Object.values(first.final)) {
      expect(JSON.parse(JSON.stringify(state))).toEqual(state);
    }
    const open: circuitBreaker.State = circuitBreaker.onFailure(
      circuitBreaker.onFailure(
        circuitBreaker.onFailure(circuitBreaker.init(), policy, 5),
        policy,
        5,
      ),
      policy,
      5,
    );
    expect(open).toEqual({ phase: "open", openedAtMs: 5 });
    expect(JSON.parse(JSON.stringify(open))).toEqual(open);
  });
});
