---
"@demlik/tea": patch
---

The default deadline runner, and a timer that carries an absolute deadline (such as the batch classifier's window, on both the Promise and Effect engines), now waits until the clock reaches the deadline instead of firing up to a millisecond early. This keeps an agent's retry events in order and prevents a call's trace span from ending before its attempts. Tests that fake the scheduler must advance both the scheduler and the clock read by `Date.now()`.
