---
"@demlik/tea": minor
---

- **Additive (declaration only): the batch classifier gets `boot`, and a plain Store's State no longer leaks slots.** A batch in `running` has a Cmd out, and the Cmd does not survive the process. A store that logs re-issues what it owes on a wake, but a store that keeps only the State loads batches that nothing will settle, each holding a slot for good, so at `concurrency: 1` the classifier never answered again. `classify.boot(state)` returns Cmds for saved work under its original launch numbers, up to the current concurrency cap. Call it from `init` on a loaded State and run the Cmds it returns; a log store never calls `init` on a wake, so it needs nothing. A host on a plain Store that does not call it keeps the old behavior. The docstring that said the State "survives a Store rehydrate unchanged" now says what does not.
- The batch classifier limits cache writes to keys in the matched launch. An offline fallback that returns unrequested keys rejects the batch with `malformed_body` and names the extra keys. Other batches keep their own pending, failed, or cached results.
- **Breaking: classifier window timers match both namespace and window number.** When you supply an id to `classify.subs` or `classify.subEntries`, pass it as the third argument to `classify.onWindow`. The default namespace requires no change.
- The classifier keeps partial windows on schedule across restarts. Boot respects a lower concurrency cap and requeues the excess work in order. Prototype-named item keys can now be classified and cached.
- An admitted inline `stepHost` duplicate replays its first successful response within the same activation, even after the checkpoint advances. Cold and deferred requests read the durable checkpoint.
