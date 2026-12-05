---
"@demlik/tea": patch
---

A retried `appendMessage` after a won conflict runs the message's cell again, as it did before 0.40.0.

When a fenced store's `appendMessage` lands on the journal but answers with a conflict, and the store's owner retries the call once, the retry answers `appended: false` with the same entry. 0.40.0 read every `appended: false` as a repeat and skipped the fold, so the message stayed the first pending source: its cell never ran, and the next dispatch failed with `StoreFailed ... Commit requires the first pending source`.

The engine now asks the store whether that message is still pending, and folds it when it is. A message the log already applied is still skipped, so a true repeat runs no cell. No published type changed.
