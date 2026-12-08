---
"@demlik/tea": minor
---

**Breaking:** `doEventSourcedStore` is removed from `@demlik/tea/do`, with what only it used: `doEventLogReader`, `readTrace`, `RecordingUnavailableError`, `RestoreInterruptedError`, and the types `EventSourcedOptions`, `EventSourcedStore`, `EventLogHead`, `EventLogRange`, `EventLogReader`, `EventLogReaderOptions`, `FrameReadOptions`, `PersistedEvent`, `RecordedTrace`, `RecordingBreak`, `RestoreAttempt`, `StoredEvent`, `StoredFrame`, `EvidenceEncoding`, `FrameEvidence`, `FrameRefusal` and `LogFormat`. A Durable Object keeps a logged run with `eventSourcedStore(doJournal(ctx.storage), options)`. One whose run the old store kept calls `convertDoLog(ctx.storage, machine, options)` before `run`, on every activation: it moves the old run into the new log once, and answers `none` after. `ConvertDoLogOptions`, `ConvertDoLogStorage` and `DoLogConversion` are `@experimental`, like `convertDoLog`.
