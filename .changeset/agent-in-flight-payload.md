---
"@demlik/tea": minor
---

Agent checkpoints stop saving a duplicate prompt while a model or summary call is running or waiting to retry. Retries and resumed calls rebuild the prompt from the saved conversation, including when loading older checkpoints.

**Breaking:** A recording made before this version diverges on replay at its first in-flight model or summary call. The recording has a prompt in that saved State where this version stores `null`. Re-record the run to update the trace.

The wired event projector rebuilds `BrainStarted.payload` from State, even after the host copies it. Standalone calls to `agentEvents` accept an optional `payloadOf(state, purpose)` builder for live prompt input.
