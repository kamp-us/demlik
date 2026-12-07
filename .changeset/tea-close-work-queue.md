---
"@demlik/tea": minor
---

**Breaking:** removed the `@demlik/tea/work-queue` subpath (`workQueue`).

The queue stays inside the package only because the agent's fan-out and monitored run are built on
it, and it leaves with them. Keep a queue as a list in your machine's State and change each item's
status in `update`.
