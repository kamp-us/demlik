---
"@demlik/tea": minor
---

**Breaking:** a model call no longer carries a model id. The `model` field is gone from the request, from the `BrainStarted` event and from the `brain_started` lifecycle note, and a trace no longer names the model. `defineAgent` never set the id, so it was always `null`.

- Removed fields on `@demlik/tea/agent` types: `LlmCall.model`, the `model` field of the `BrainStarted` arm of `AgentEvent`, and the `model` field of the `brain_started` arm of `AgentLifecycleNote`. Read the model's name from your own config instead.
- `@demlik/tea/otel`: `traceAgent` names each generation span `chat`, and no longer sets `gen_ai.request.model` or `langfuse.observation.model.name`, because there was never a name to set. If you filter on the old span name `chat <model>`, filter on `chat`.
- A Model saved by an earlier version loads and runs: the `model` field is dropped from each in-flight call and each `brain_started` note on the next step. A logged run's old records carry the field too; a schema that reads them can drop it (the retained-case example's record schema does).
- Nothing else about `defineAgent`'s `model` changes: it is still `async (messages) => turn`.
