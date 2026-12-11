---
"@demlik/tea": minor
---

Cut the parts of two internal bricks that nothing uses. The `./jev` saved State and its behaviour are unchanged: a run of `createClassifyBatch` over several batches saves byte-for-byte the same State as before. Fan-out lost its `join` Cmd, its `completion` Port and its `FanOutPorts` type; its one user, `createClassifyBatch`, never set a `join`. Resilient-call lost the `resilientCall` value with its `.cmd` and `.DEFAULT_NAME`, which only its own test read; `resilientCall` stays as the name of the knob's types. The `./jev` page now names the slice a Model keeps as `JevSlice`, not a name from `@demlik/tea/resilience` that was never exported there. `FanOutState` still carries `items`, `waveDoneFrom`, `waveFailedFrom` and `joined`, because a saved `./jev` State holds them.

**Additive (declaration only):** `resilientCall.DefaultName` is now written `typeof DEFAULT_RESILIENT_NAME`, because the `resilientCall` value it was read from is gone. It is the same string type, so `JevFailMsg` in `./jev` and the other declarations that default to it compile unchanged.
