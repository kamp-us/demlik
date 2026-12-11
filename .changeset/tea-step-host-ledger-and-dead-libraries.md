---
"@demlik/tea": patch
---

`stepHost` in `@demlik/tea/do` settles a re-POSTed result with one small ledger, and the internal work queue and idempotency libraries it was built on are deleted. No export changes and nothing a host sees changes: a `callId` is resumed once per run, a duplicate gets the same next step, a `resume` that throws leaves its `callId` open to be posted again, and two runs may share a `callId`. The ledger lives in the heap, as before, and an evicted object still settles a re-POST once more and leans on the durable checkpoint.

The doc comments on `stepHost` and `DeferResumeHook.enqueue` now say what the code does: `enqueue` is called for every post whose resume has not landed yet, so it must be idempotent per `callId`. The old text said it was called at most once per `callId`, which the deferred path never did.
