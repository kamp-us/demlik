---
"@demlik/tea": minor
---

**Breaking:** `@demlik/tea/resilience` exports one thing for TTL caches, `ttlCache`, and the fifteen names it carried are gone ([ADR 0047](https://github.com/kamp-us/demlik/blob/main/.decisions/0047-one-concept-one-export.md)). A cache's verbs are the members of `ttlCache`, and its types ride on it as a type-only namespace.

- `initCache()` is `ttlCache.init()`.
- `get`, `has`, `set`, `remove` and `evictExpired` are `ttlCache.get`, `ttlCache.has`, `ttlCache.set`, `ttlCache.remove` and `ttlCache.evictExpired`.
- `cacheEvictionSub(name, everyMs)` is `ttlCache.evictionSub(name, everyMs)`.
- `TtlCache<V>` is `ttlCache.State<V>`, `CacheEntry<V>` is `ttlCache.Entry<V>`, `CacheConfig` (the knob of a resilient call) is `ttlCache.Config`, `CacheEvictionSub` is `ttlCache.EvictionSub` and `CacheEvictionDeps` is `ttlCache.EvictionDeps`.
- `cacheEvictionSubscribe` is `ttlCache.subscribe` (the runner you hand `run` for the eviction Sub) and `CacheEvictMsg` is `ttlCache.EvictMsg`. `cacheEvictMsg` is internal: the tick builds the Msg, a machine only matches on `cache_evict`.

Before:

```ts
import { get, initCache, set, type TtlCache } from "@demlik/tea/resilience";

let cache: TtlCache<string> = initCache();
cache = set(cache, "k", "v", Date.now(), 60_000);
```

After:

```ts
import { ttlCache } from "@demlik/tea/resilience";

let cache: ttlCache.State<string> = ttlCache.init();
cache = ttlCache.set(cache, "k", "v", Date.now(), 60_000);
```
