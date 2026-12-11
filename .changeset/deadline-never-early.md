---
"@demlik/tea": patch
---

The default deadline runner now waits until `Date.now()` reaches the deadline. This keeps an agent's retry events in order and prevents a call's trace span from ending before its attempts. Tests that fake the scheduler must advance both the scheduler and the clock read by `Date.now()`.
