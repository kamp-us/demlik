---
"@demlik/tea": minor
---

**Breaking:** the saved State of `createClassifyBatch` in `@demlik/tea/jev` is smaller, and a saved classify-batch run from before this release does not resume.

- Changed in `@demlik/tea/jev`: `ClassifyBatchState`. It is now `window`, `pending`, `running`, `answers` and `failed`, and nothing else. `fanOut` and `cache` are gone: `fanOut.pending` and `fanOut.running` are `pending` and `running`, and `cache.entries` is `answers`, a record of `{ answer, expiresAtMs }` by key. The fan-out's `done` and `failed` lists (every settled batch, with its whole answer, kept forever), its `items` ledger, `waveDoneFrom`, `waveFailedFrom` and `joined` are not kept: nothing read them, and the answers they held are already in `answers`. Code that read one of the removed fields no longer compiles.
- A classify-batch State saved by the previous release does not resume. It has no `pending`, `running` or `answers`, so the first verb that reads one throws, and its `fanOut` and `cache` would not be read anyway. Start the run again and add its items again. A run replayed from its first Msg rebuilds the new shape; a run restored from a saved State or checkpoint does not.
- The verbs, the Cmd (`resilient_run`), the settle Msgs, the window timer (`deadline_exceeded`), the eviction tick (`cache_evict`) and `answerFor` are the same, and so is what they do: the same batches are asked in the same order, at most `concurrency` at once, an answered or in-flight key is never asked again, a failed key stays re-addable, and answers expire after `ttlMs`.
- No export is removed.
