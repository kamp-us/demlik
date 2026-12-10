---
"@demlik/tea": minor
---

- `convertDoLog` refuses a run when it cannot decode a stored message and keeps every old cell, including when a bare message has a legacy `type` discriminant.
- `convertDoLog` retains a moved bare snapshot as the new birth, resumes only its own writes, and passes recorded State and messages to the destination schemas in their stored form. It reads one legacy frame at a time, including multipart recordings.
- **Additive (declaration only): `EventLogReaderOptions` gains an optional `streamCells`.** The old-log reader can yield multipart frames one at a time instead of assembling a whole page; `convertDoLog` turns it on. It shows in `ConvertDoLogOptions` through the `oldKeys` type it borrows, and nothing that already compiles changes.
