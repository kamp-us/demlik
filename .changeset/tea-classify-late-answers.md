---
"@demlik/tea": minor
---

`createClassifyBatch` (`@demlik/tea/jev`) no longer takes in an answer for a batch that is not running. `onBatchOk` wrote the answers of any settle it was given, so three things went wrong. A second copy of an answer, from a Cmd whose handler ran twice, kept the answers for another `ttlMs`. An answer that arrived after the batch was refused turned the refusal into an answer. An answer for an old batch answered keys that a newer batch was still asking.

A batch is running from the flush that launched its Cmd until the first settle that answers it. `onBatchOk` and `onBatchErr` now return the same State and no Cmds for a settle whose batch is not running. No type changes. If you relied on a late answer overturning a refusal, add the keys again: a refused key stays re-addable.
