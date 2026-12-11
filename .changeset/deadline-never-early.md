---
"@demlik/tea": patch
---

Deadline timers now wait until their time has arrived. This keeps an agent's retry events in order and prevents a call's trace span from ending before its attempts.
