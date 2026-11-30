/**
 * `@demlik/tea/resilience` exports ONE name for rate limiting, `rateLimit`
 * (ADR 0047, slice S17), and the eight names it carried before are gone. The
 * verbs are its members; its types ride on it (`rateLimit.TokenBucket`,
 * `.SlidingWindow`, `.Config`).
 *
 * The user's job: keep three API keys under a rate, with `rateLimit` alone. A
 * noisy key is held to its burst and its refill rate, the two quiet keys are
 * never refused, and a stricter sliding window caps any one second. Every state
 * is plain data, so a run replays to the same answer.
 */

import { describe, expect, it } from "vitest";
import * as barrel from "./index";
import { rateLimit } from "./index";

const OLD_NAMES = [
  "initBucket",
  "initWindow",
  "record",
  "refill",
  "remaining",
  "SlidingWindow",
  "TokenBucket",
  "tryConsume",
  "RateLimitConfig",
] as const;

// @ts-expect-error `TokenBucket` is `rateLimit.TokenBucket`.
export type GoneBucket = barrel.TokenBucket;
// @ts-expect-error `SlidingWindow` is `rateLimit.SlidingWindow`.
export type GoneWindow = barrel.SlidingWindow;
// @ts-expect-error `tryConsume` is `rateLimit.tryConsume`.
export const goneConsume = barrel.tryConsume;
// @ts-expect-error `initWindow` is `rateLimit.initWindow`.
export const goneWindow = barrel.initWindow;

describe("@demlik/tea/resilience — rateLimit is one export", () => {
  it("exports rateLimit and none of its old names", () => {
    expect(barrel).toHaveProperty("rateLimit");
    for (const name of OLD_NAMES) expect(barrel).not.toHaveProperty(name);
  });

  it("carries the six members and no value for a type", () => {
    expect(Object.keys(rateLimit).sort()).toEqual([
      "initBucket",
      "initWindow",
      "record",
      "refill",
      "remaining",
      "tryConsume",
    ]);
    expect(rateLimit.initBucket(10, 5, 0)).toEqual({
      tokens: 10,
      capacity: 10,
      refillPerSec: 5,
      lastRefillMs: 0,
    });
    expect(rateLimit.initWindow(1_000, 3)).toEqual({
      hits: [],
      windowMs: 1_000,
      limit: 3,
    });
  });
});

// The knob a resilient call takes, typed on the limiter it configures.
export const knob: rateLimit.Config = { capacity: 10, refillPerSec: 5 };

const KEYS = ["noisy", "quiet-1", "quiet-2"] as const;

interface Run {
  readonly allowed: Record<string, number>;
  readonly refused: Record<string, number>;
  readonly buckets: Record<string, rateLimit.TokenBucket>;
}

/**
 * `noisy` asks 25 times at t=0 and then every 100 ms for 10 s (10 per second
 * against a refill of 5); the quiet keys ask once a second for 10 s.
 */
function drive(): Run {
  const buckets: Record<string, rateLimit.TokenBucket> = {};
  const allowed: Record<string, number> = {};
  const refused: Record<string, number> = {};
  for (const key of KEYS) {
    buckets[key] = rateLimit.initBucket(10, 5, 0);
    allowed[key] = 0;
    refused[key] = 0;
  }
  const ask = (key: string, at: number) => {
    const [next, ok] = rateLimit.tryConsume(
      buckets[key] as rateLimit.TokenBucket,
      at,
    );
    buckets[key] = next;
    if (ok) allowed[key] = (allowed[key] ?? 0) + 1;
    else refused[key] = (refused[key] ?? 0) + 1;
  };
  for (let i = 0; i < 25; i++) ask("noisy", 0);
  for (let at = 100; at <= 10_000; at += 100) {
    ask("noisy", at);
    if (at % 1_000 === 0) {
      ask("quiet-1", at);
      ask("quiet-2", at);
    }
  }
  return { allowed, refused, buckets };
}

describe("three keys behind one token bucket each", () => {
  it("holds the noisy key to its burst plus its refill, and never refuses a quiet one", () => {
    const run = drive();
    // 10 tokens of burst, then 5 per second for 10 s: 60 tokens in all, and the
    // key asks for far more than that, so it spends the whole budget.
    expect(run.allowed.noisy).toBeGreaterThanOrEqual(59);
    expect(run.allowed.noisy).toBeLessThanOrEqual(60);
    expect(run.refused.noisy).toBe(25 + 100 - (run.allowed.noisy ?? 0));
    expect(run.allowed["quiet-1"]).toBe(10);
    expect(run.allowed["quiet-2"]).toBe(10);
    expect(run.refused["quiet-1"]).toBe(0);
    expect(run.refused["quiet-2"]).toBe(0);
  });

  it("replays to the same answer, and a bucket survives a JSON round trip", () => {
    const first = drive();
    expect(drive()).toEqual(first);
    const bucket = first.buckets.noisy as rateLimit.TokenBucket;
    expect(JSON.parse(JSON.stringify(bucket))).toEqual(bucket);
    // `refill` alone tops the bucket up for the time since its last refill.
    expect(rateLimit.refill(bucket, 12_000).tokens).toBeGreaterThan(
      bucket.tokens,
    );
  });
});

describe("a sliding window of 3 hits per second on top", () => {
  it("never admits more than 3 hits in any second, and counts what is left", () => {
    let window: rateLimit.SlidingWindow = rateLimit.initWindow(1_000, 3);
    const admitted: number[] = [];
    for (let at = 0; at < 5_000; at += 100) {
      const [next, ok] = rateLimit.record(window, at);
      window = next;
      if (ok) admitted.push(at);
      expect(rateLimit.remaining(window, at)).toBe(
        Math.max(0, 3 - window.hits.length),
      );
    }
    for (const start of admitted) {
      const inSecond = admitted.filter((t) => t >= start && t < start + 1_000);
      expect(inSecond.length).toBeLessThanOrEqual(3);
    }
    // 3 per second over 5 s, and the first second is a fresh window.
    expect(admitted).toEqual([
      0, 100, 200, 1_000, 1_100, 1_200, 2_000, 2_100, 2_200, 3_000, 3_100,
      3_200, 4_000, 4_100, 4_200,
    ]);
    expect(rateLimit.remaining(window, 4_200)).toBe(0);
  });
});
