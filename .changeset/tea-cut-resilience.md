---
"@demlik/tea": minor
---

**Breaking:** removed `circuitBreaker`, `rateLimit`, `ttlCache`, `tokenRefresh`, `resilientCall`,
`authedCall`, `retryToSuccess` and `RetryExhaustedError` from `@demlik/tea/resilience`. Only
`deadline` stays there.

The audit found that `resilientCall` draws `Math.random` inside `update` by default, can leave its
breaker in `half_open` for good and advances on a late answer, and that `authedCall` starts one
token refresh per concurrent 401. Keep the state your program needs in its own Model and fold it in
`update`, with `@demlik/tea/retry-backoff` for the backoff arithmetic.

`@demlik/tea/jev` adds `JevSlice<Q>`, the slice a jev ask owns in your Model, in place of
`resilientCall.State<JevRequest<Q>, JevOk<Q>>`.
