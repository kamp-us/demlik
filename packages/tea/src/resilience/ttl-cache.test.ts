/**
 * `@demlik/tea/resilience` exports ONE name for the TTL cache, `ttlCache` (ADR
 * 0047, slice S18), and the fourteen names it carried before are gone. The
 * verbs are its members; its types ride on it (`ttlCache.State`, `.Entry`,
 * `.Config`).
 *
 * The user's job: cache 200 profile lookups under three different lifetimes
 * with `ttlCache` alone, read them back as the clock moves, and sweep what has
 * lapsed. A fresh entry is a hit, a lapsed one is a miss before the sweep and
 * gone after it, `remove` drops one key, and the cache is plain data that
 * survives a JSON round trip.
 */

import { describe, expect, it, vi } from "vitest";
import { defineMachine } from "../index";
import { run } from "../promise";
import * as barrel from "./index";
import { ttlCache } from "./index";

const OLD_NAMES = [
  "CacheEntry",
  "CacheEvictionDeps",
  "cacheEvictionSub",
  "CacheEvictionSub",
  "cacheEvictionSubscribe",
  "cacheEvictMsg",
  "CacheEvictMsg",
  "evictExpired",
  "get",
  "has",
  "initCache",
  "remove",
  "set",
  "TtlCache",
  "CacheConfig",
] as const;

// @ts-expect-error `TtlCache` is `ttlCache.State`.
export type GoneCache = barrel.TtlCache<string>;
// @ts-expect-error `CacheEntry` is `ttlCache.Entry`.
export type GoneEntry = barrel.CacheEntry<string>;
// @ts-expect-error `initCache` is `ttlCache.init`.
export const goneInit = barrel.initCache;
// @ts-expect-error `cacheEvictionSub` is `ttlCache.evictionSub`.
export const goneSub = barrel.cacheEvictionSub;

describe("@demlik/tea/resilience — ttlCache is one export", () => {
  it("exports ttlCache and none of its old names", () => {
    expect(barrel).toHaveProperty("ttlCache");
    for (const name of OLD_NAMES) expect(barrel).not.toHaveProperty(name);
  });

  it("carries the eight members and no value for a type", () => {
    expect(Object.keys(ttlCache).sort()).toEqual([
      "evictExpired",
      "evictionSub",
      "get",
      "has",
      "init",
      "remove",
      "set",
      "subscribe",
    ]);
    expect(ttlCache.init<string>()).toEqual({ entries: {} });
  });

  it("builds the periodic eviction Sub from a cache name and a period", () => {
    const sub = ttlCache.evictionSub("profiles", 5_000);
    expect(sub._tag).toBe("cache");
    expect(sub.deps(undefined)).toEqual({
      name: "profiles",
      intervalMs: 5_000,
    });
  });
});

// The knob a resilient call takes, typed on the cache it configures.
export const knob: ttlCache.Config = { ttlMs: 60_000 };

const USERS = 200;
/** Users 0..199 live 1 s, 5 s or 60 s by `id % 3`. */
const ttlOf = (id: number) => [1_000, 5_000, 60_000][id % 3] as number;

function fill(): ttlCache.State<string> {
  let cache = ttlCache.init<string>();
  for (let id = 0; id < USERS; id++) {
    cache = ttlCache.set(cache, `user:${id}`, `name-${id}`, 0, ttlOf(id));
  }
  return cache;
}

const hits = (cache: ttlCache.State<string>, at: number): number[] =>
  Array.from({ length: USERS }, (_, id) => id).filter((id) =>
    ttlCache.has(cache, `user:${id}`, at),
  );

describe("200 profile lookups under three lifetimes", () => {
  it("serves a fresh entry, misses a lapsed one, and reads the value it stored", () => {
    const cache = fill();
    expect(hits(cache, 999)).toHaveLength(USERS);
    expect(ttlCache.get(cache, "user:3", 999)).toBe("name-3");
    // At 1_000 ms the one-second group is past its expiry (the edge is half-open).
    expect(hits(cache, 1_000)).toHaveLength(USERS - 67);
    expect(ttlCache.get(cache, "user:0", 1_000)).toBeUndefined();
    expect(ttlCache.get(cache, "user:1", 1_000)).toBe("name-1");
    expect(hits(cache, 5_000)).toHaveLength(66);
    expect(hits(cache, 60_000)).toEqual([]);
  });

  it("sweeps what has lapsed and leaves what is fresh, without touching its input", () => {
    const cache = fill();
    const swept = ttlCache.evictExpired(cache, 5_000);
    expect(Object.keys(swept.entries)).toHaveLength(66);
    expect(Object.keys(cache.entries)).toHaveLength(USERS);
    expect(ttlCache.has(swept, "user:2", 5_000)).toBe(true);
    expect(ttlCache.has(swept, "user:1", 5_000)).toBe(false);
  });

  it("drops one key, and replays and round-trips as plain data", () => {
    const cache = fill();
    const without = ttlCache.remove(cache, "user:7");
    expect(ttlCache.has(without, "user:7", 0)).toBe(false);
    expect(ttlCache.has(cache, "user:7", 0)).toBe(true);
    expect(fill()).toEqual(cache);
    const entry: ttlCache.Entry<string> | undefined = cache.entries["user:5"];
    expect(entry).toEqual({ value: "name-5", expiresAtMs: 60_000 });
    expect(JSON.parse(JSON.stringify(cache))).toEqual(cache);
  });
});

// The periodic sweep, driven only through `ttlCache`: a machine declares the eviction Sub, `run`
// takes `ttlCache.subscribe` for it, and each tick folds `ttlCache.EvictMsg` into a sweep.
type Sweeping = { cache: ttlCache.State<string>; sweeps: number };
type SweepMsg = ttlCache.EvictMsg | { _tag: "put"; key: string; ttlMs: number };
const sweeping = defineMachine({
  types: {
    model: {} as Sweeping,
    msg: {} as SweepMsg,
    sub: {} as ttlCache.EvictionSub,
  },
  init: (loaded) => [
    loaded ?? { cache: ttlCache.init<string>(), sweeps: 0 },
    [],
  ],
  update: {
    put: (s, m) => [
      { ...s, cache: ttlCache.set(s.cache, m.key, m.key, Date.now(), m.ttlMs) },
      [],
    ],
    cache_evict: (s) => [
      {
        cache: ttlCache.evictExpired(s.cache, Date.now()),
        sweeps: s.sweeps + 1,
      },
      [],
    ],
  },
  subs: [ttlCache.evictionSub("profiles", 1_000)],
});

describe("the periodic sweep, wired through run", () => {
  it("evicts lapsed entries on each tick of ttlCache.subscribe and keeps fresh ones", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    try {
      const rt = await run(sweeping, {
        subscribe: { cache: ttlCache.subscribe },
      }).ready;
      for (let id = 0; id < USERS; id++) {
        await rt.dispatch({ _tag: "put", key: `user:${id}`, ttlMs: ttlOf(id) });
      }
      await vi.advanceTimersByTimeAsync(999);
      expect(rt.getState().sweeps).toBe(0);
      await vi.advanceTimersByTimeAsync(1);
      // At 1 s the 1 s entries have lapsed and the sweep drops them.
      expect(rt.getState().sweeps).toBe(1);
      expect(Object.keys(rt.getState().cache.entries)).toHaveLength(
        USERS - Math.ceil(USERS / 3),
      );
      await vi.advanceTimersByTimeAsync(4_000);
      expect(rt.getState().sweeps).toBe(5);
      expect(Object.keys(rt.getState().cache.entries)).toHaveLength(
        Math.floor(USERS / 3),
      );
      await rt.stop();
    } finally {
      vi.useRealTimers();
    }
  });
});
