---
"@demlik/tea": minor
---

**Additive (declaration only):** the function form of `driveToDone`'s `start` (`@demlik/tea/promise`) keeps every literal of the Msg it builds, so `driveToDone(handle, (booted) => ({ _tag: "start", worker: booted._tag }), isDone)` compiles with no return annotation. It used to widen the literals it returned to their base types (`"start"` to `string`, `1` to `number`) and fail. The builder is now its own type parameter, `B extends (booted: S) => M`, declared last with a default, so a call that passes the first type arguments explicitly is unchanged. A builder that returns a wrong tag, a wrong literal or a missing field is still refused, a class Msg keeps its private members, and the plain-Msg form is unchanged.

**Breaking (an unreleased name only):** `driveOne` (`@demlik/tea/promise`), merged after 0.38.0, is removed before any release carries it, so no published version changes. It hosted one stored request on `run`, the long-running engine; a one-request step over a fenced store is planned as its own primitive that does not boot the engine.
