---
"@demlik/tea": minor
---

Agent checkpoints stop saving a duplicate prompt while a model or summary call is running or waiting to retry. Retries and resumed calls rebuild the prompt from the saved conversation, including when loading older checkpoints.

**Breaking:** A recording made before this version that captured an in-flight model or summary call diverges on replay at the first such call. The recording has a prompt in that saved State where this version stores `null`. Re-record the run to update the trace.

**Breaking:** If you call a hand-wired `agentEvents()` projector directly with only a Msg and State, `BrainStarted.payload` is now `null` for live calls unless you pass a pure `payloadOf(state, purpose)` builder to `agentEvents`. For events projected by the runtime, including the Durable Object host fallback, the prompt comes from the outgoing command.
