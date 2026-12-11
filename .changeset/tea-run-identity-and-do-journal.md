---
"@demlik/tea": minor
---

`doJournal` is exported from `@demlik/tea/do`: pass it a Durable Object's `ctx.storage` and hand it to `eventSourcedStore` from `@demlik/tea/persistence` to keep a run's log in the object's own SQLite storage. `eventSourcedStore` takes an optional `provenance`, a plain JSON value saying what the run is (which run, which code revision, which inputs). It is written once, on the birth record, in the same write as the first State, and read back on that record from `readLog`. A store opened on a log that already has a birth writes nothing.

**Additive (declaration only):** `EventSourcedOptions` gains the optional `provenance`, and the `birth` member of `LogRecord` gains the optional `provenance` it is read back on. Code that builds or reads these types compiles unchanged.
