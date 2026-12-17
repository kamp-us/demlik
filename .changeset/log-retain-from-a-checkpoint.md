---
"@demlik/tea": minor
---

`logRetainFrom(store)` gives the first frame a restart of the store's log reads: the lowest frame its two newest checkpoints read from (a checkpoint's own frame, or the frame of the oldest commit it still answers a repeated step from), and 1 for a log with no checkpoint. A wake, `logState`, `logOwed` and the repeat check of a message id start there, so a host whose journal can delete may drop every frame below it and keep a long-lived log small. A wake whose newest checkpoint does not decode now starts from the checkpoint before it, and only then reads from the first frame. A store that is not made by `eventSourcedStore` answers 1.
