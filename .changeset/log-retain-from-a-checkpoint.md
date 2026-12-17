---
"@demlik/tea": minor
---

`logRetainFrom(store)` gives the first frame a restart of the store's log reads: the frame of its newest checkpoint, or the frame of the oldest commit that checkpoint still answers a repeated step from, whichever comes first, and 1 for a log with no checkpoint. A wake, `logState`, `logOwed` and the repeat check of a message id start there, so a host whose journal can delete may drop every frame below it and keep a long-lived log small. A store that is not made by `eventSourcedStore` answers 1.
