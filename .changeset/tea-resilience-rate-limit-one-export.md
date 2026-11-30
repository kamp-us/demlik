---
"@demlik/tea": minor
---

**Breaking:** `@demlik/tea/resilience` exports one thing for rate limits, `rateLimit`, and the nine names it carried are gone ([ADR 0047](https://github.com/kamp-us/demlik/blob/main/.decisions/0047-one-concept-one-export.md)). The token bucket's and the sliding window's verbs are the members of `rateLimit`, and their types ride on it as a type-only namespace.

- `initBucket`, `refill`, `tryConsume`, `initWindow`, `record` and `remaining` are `rateLimit.initBucket`, `rateLimit.refill`, `rateLimit.tryConsume`, `rateLimit.initWindow`, `rateLimit.record` and `rateLimit.remaining`.
- `TokenBucket` is `rateLimit.TokenBucket`, `SlidingWindow` is `rateLimit.SlidingWindow`, and `RateLimitConfig` (the knob of a resilient call) is `rateLimit.Config`.

Before:

```ts
import { initBucket, tryConsume } from "@demlik/tea/resilience";

let bucket = initBucket(10, 5, 0);
const [next, allowed] = tryConsume(bucket, Date.now());
```

After:

```ts
import { rateLimit } from "@demlik/tea/resilience";

let bucket = rateLimit.initBucket(10, 5, 0);
const [next, allowed] = rateLimit.tryConsume(bucket, Date.now());
```
