---
"@demlik/tea": minor
---

- **Breaking: each retry wait gets its own timer ID.** Consecutive zero-delay waits can share a due time. The shared call slice records a sequence in State and includes it in the timer ID, so an earlier fire changes neither State nor commands. Hosts and tests that fire retry timers by hand should echo both `id` and `atMs` from the armed timer. Waits saved with the previous format can still resume.
