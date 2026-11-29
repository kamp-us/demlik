---
"@demlik/tea": patch
---

A host that answers its owed deliveries one by one on `eventSourcedStore`, `dispatch(msg, { answerTo: id })`, pays about the same per answer at 10,000 log records and 1,000 owed as at 100 of each. A boot reads the log at most once. It used to read it twice and copy the whole log again for every answer: at 10,000 records with 4 KB of State and 1,000 owed, an answer took about 48 ms and draining 1,000 took about a minute; it now takes about 0.07 ms.

The engine now asks the store for what it needs (the State to boot from, the admissions still to fold, the deliveries still owed, the decision for an answer) and the built-in store answers from the projection it already keeps. `readLog` stays the public full copy of history, and a custom `LoggedStore` that offers no such answers is read through `readLog` and folded by the same rules as the built-in store, so a `readLog` that returns an inconsistent log (a receipt for a delivery that was never owed, say) now makes `ready` reject with `StoreRefusedError` where it used to boot. A store that wraps `eventSourcedStore` with a spread and overrides `readLog` to change what the engine sees now has to drop the engine's capability too, or the engine never reads that override.

A run that `stop()` gave up on while its log was being read, or whose step landed after `stop()` gave up, now installs and tells the State the log holds, as a run on a snapshot store does: its `onBoot` handlers, listeners and observers hear it. It still starts no Sub, no handler and no store call. Before, a log run was silent there.

`foldLedger`, and so `logLedger(await store.readLog())`, no longer copies the whole ledger for every event: 22 ms to 2 ms at 1,000 owed.
