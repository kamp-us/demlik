---
"@demlik/tea": patch
---

`durableTimer.onAlarm` now re-arms the alarm when `onFire` throws, then rethrows the error. Before, a throw skipped the re-arm, so a host that retries a failed alarm and then drops its schedule (the Agents SDK does after three attempts) was left with no alarm and nothing to wake it. If the re-arm itself also throws, that error is the one thrown.

After a throw the re-arm waits at least `retryAfterThrowMs` (new option, default `defaultRetryPolicy.capMs`, 30 s) from the throw, so a deadline that is already overdue and a fire that keeps throwing are retried once per period and not as fast as the host can run them. A fire that returns arms its deadline as before. `durableTimer` also takes an optional `now` clock, defaulting to `Date.now`.
