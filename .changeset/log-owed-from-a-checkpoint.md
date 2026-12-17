---
"@demlik/tea": minor
---

`logOwed(store)` gives the deliveries a log still owes, the same entries `logLedger(await store.readLog()).surviving()` gives and a wake hands back to their handlers, read from the newest checkpoint and the frames after it instead of from the whole log. A host that asks on every alarm or poll whether a run owes anything pays what a wake costs, not the length of the log. A store that is not made by `eventSourcedStore` reads its whole log, and a log nothing has written to owes nothing.
