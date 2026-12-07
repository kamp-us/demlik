---
"@demlik/tea": minor
---

**Breaking:** removed the `@demlik/tea/timing` subpath: `debounce`, `throttle` and the throttled input.

Nothing in tea or its own examples called them besides a demo. Debounce a bursty source at the
host before it becomes a Msg, or keep the last-seen time in State and compare it in `update`.
