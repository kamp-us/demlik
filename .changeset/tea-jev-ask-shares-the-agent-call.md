---
"@demlik/tea": minor
---

**Breaking:** `createJevAsk` runs on the same call code as the agent's model call, so its retry wait is the same on every replay, and its slice is smaller.

- Changed in `@demlik/tea/jev`: `createJevAsk` no longer takes a second `rng` argument, and no export is removed. A retry's jitter was drawn from `Math.random` inside the reducer, so replaying a run computed a different `retryAtMs` than the run had. The jitter now comes from the knob's `name`, the call's key and the attempt number, so a replay waits as the run did. Different keys still wait different amounts, and the wait stays in the same range: `jitter: "none"` waits are untouched, and `"full"` and `"equal"` waits fall inside the same bounds as before. A test that pinned the wait with `() => 0` now sets `jitter: "none"` in `retry` and reads the exact ladder step (200 ms, then 400 ms).
- Changed with it: `JevSlice`. It keeps `calls`, `retry` and `clockMs`, and no longer carries `circuit`, `bucket` or `cache`; a call that is running or waiting no longer carries `budget`, and a call is never `idle` or `circuit_open`. Jev never set a breaker, a rate limit, a cache or a deadline, so none of them did anything. Code that read one of those fields no longer compiles.
- A saved Model that still has the removed fields loads. The fields drop on the ask's next step, and a waiting call is re-issued at its saved time. A run's logged Msgs are unchanged, so an event-sourced run replays as before.
- Declaration only, same shape: `JevAskCmd`, `JevSucceedMsg`, `JevFailMsg`, `JevTimerMsg`, `JevAskConfig` and `JevCmd` are now written out in `./jev` instead of through the internal resilient-call.
