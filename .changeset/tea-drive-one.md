---
"@demlik/tea": minor
---

feat(tea): `driveOne` on `@demlik/tea/promise` is one stateless request against a stored run. It boots the run, applies one Msg, waits for the work that Msg started, stops the run, and resolves with the State, or rejects with what failed: the boot error, `NoCellError`, `StoreConflictError`, or the first Cmd handler throw, which `onError` then does not also hear.

**Additive (declaration only):** the function form of `driveToDone`'s `start` (and of `driveOne`'s `msg`) keeps the literals of the Msg it builds, so `driveToDone(handle, (booted) => ({ _tag: "start", worker: booted._tag }), isDone)` compiles with no return annotation. It used to widen `_tag` to `string` and fail. A builder that returns a wrong tag or misses a field is still refused, and the plain-Msg form is unchanged.
