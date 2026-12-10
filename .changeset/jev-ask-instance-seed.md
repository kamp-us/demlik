---
"@demlik/tea": minor
---

**Breaking** `createJevAsk` on `@demlik/tea/jev` now requires a string `seed`.
Supply a stable seed that differs across independent host instances to spread
retry waits after shared transient failures. Reuse the original seed when
restoring or replaying a run to reproduce its retry schedule.
