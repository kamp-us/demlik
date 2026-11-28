---
"@demlik/tea": minor
---

feat(tea): `driveOne` on `@demlik/tea/promise` is one stateless request against a stored run. It boots the run, applies one Msg, waits for the work that Msg started, stops the run, and resolves with the State, or rejects with what failed: the boot error, `NoCellError`, `StoreConflictError`, or the first Cmd handler throw, which `onError` then does not also hear.
