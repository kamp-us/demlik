---
"@demlik/tea": patch
---

`durableTimer.onAlarm` now re-arms the alarm when `onFire` throws, then rethrows the error. Before, a throw skipped the re-arm, so a host that retries a failed alarm and then drops its schedule (the Agents SDK does after three attempts) was left with no alarm and nothing to wake it. If the re-arm itself also throws, that error is the one thrown.
