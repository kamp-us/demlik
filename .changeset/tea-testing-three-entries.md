---
"@demlik/tea": minor
---

**Breaking:** the testing entries are three, split by the one optional peer each needs. `@demlik/tea/pbt` and `@demlik/tea/testing/promise` are removed; nothing in them is removed.

- `@demlik/tea/testing` needs `vitest`. It keeps its helpers and now also has `drive` for the Promise engine (with `DriveResult`, `DriveTraceEntry`, `DriveOptions`, `DriveCtxArg`, `DriveRoundsExceededError`, `DriveNoHandlerError`, `driveTraceOf` and `DEFAULT_MAX_ROUNDS`), `foldEvents` with `Fold` and `Step`, and the laws `lawTerminates`, `lawInvariant` and `lawTrace` with `LawBreak`.
- `@demlik/tea/testing/effect` needs `effect`. It keeps `drive` for the Effect engine and `arbSchemaGuidedSequence`. The laws and `foldEvents` are no longer exported here: import them from `@demlik/tea/testing`.
- `@demlik/tea/testing/pbt` needs `fast-check`. It has everything else `@demlik/tea/pbt` had: `arbMsg`, `arbMsgSequence`, `arbConstantMsg`, `arbRecordMsg`, `arbGuidedSequence`, `stubCtxThrowingProxy`, `msgTypeKeys`, `propertyTerminates`, `propertyInvariant`, `propertyTrace`, `PropertyFailure`, and `journalConformance` with its kit types.

Upgrade: replace `@demlik/tea/testing/promise` with `@demlik/tea/testing`; replace `@demlik/tea/pbt` with `@demlik/tea/testing/pbt`, except `foldEvents`, `Fold`, `Step`, `LawBreak` and the three laws, which come from `@demlik/tea/testing`.
