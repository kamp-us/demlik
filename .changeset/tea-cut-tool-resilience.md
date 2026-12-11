---
"@demlik/tea": minor
---

**Breaking:** a tool no longer has a durable timeout or retry. Bound or retry a tool inside its own handler instead. The model call keeps its `retry` option on `defineAgent`.

- Removed from `@demlik/tea/agent`: `ToolResilience`, `ToolTimedOut`, `ToolRetryExhausted`, `ToolResilienceError`, `TOOL_TIMEOUT_TAG` and `TOOL_RETRY_EXHAUSTED_TAG`.
- `tool()` no longer takes `timeoutMs` or `retry`. A spec that names one does not compile. Move the limit into the handler, for example by passing the call it makes `AbortSignal.timeout(ms)`, and `fail` with a tag you declared when you give up.
- `timeout` and `retry_exhausted` are no longer in `ToolError`. An `onToolError` that handled them drops those two cases. `onToolError` now fires once per failed call, at the point the handler settles.
- `ToolDef` loses its `resilience` field and `ToolRouter` loses `resilienceOf`. `AgentState` loses `toolResilience`.
- A State saved by an earlier version loads and runs: its `toolResilience` is dropped on the next step. A call that was waiting for one of those retries is started again by the next `boot`, like any other call still in flight.
