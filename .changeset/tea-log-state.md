---
"@demlik/tea": minor
---

`logState(machine, store)` reads a stored run's current State in one call, without waking it. It makes the read a wake makes: the newest checkpoint, then the messages applied after it through `update`. So it costs the same on a log of ten steps and of ten thousand, and a message `update` no longer handles, from before the checkpoint, is never run (a history read with `logUpdates` can still encounter it). A log nothing has written to answers `null`; messages admitted and not yet applied are not folded. A store that is not `eventSourcedStore` reads its whole log. Until now a caller folded `readLog()` from birth or woke the run to read its State.

The "make a machine durable" how-to and the convert-once how-to name it, and `AGENTS.md` routes to it. The error a log store's `load()` throws now names it.
