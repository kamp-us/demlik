---
"@demlik/tea": minor
---

A defined agent's in-flight model and compaction calls keep no copy of the conversation. The resilient slices used to save each in-flight call's input with its payload, which for a defined agent is the whole prompt: the conversation, with every tool result in it. So a checkpoint taken while a call was in flight held the conversation two or three times, once in `conversation`, once in `resilience.calls.*.input` and once in `compaction.calls.$compact.input`. A long run with screenshots reached megabytes per checkpoint.

Now `resilience.calls.*.input.payload` and `compaction.calls.$compact.input.payload` are `null` while the call is `running` or `waiting_retry`. The agent builds the payload from its state with `payloadOf` (or the compaction policy's `payloadOf`) when it emits the `resilient_run` or `compact_run` Cmd: on the first attempt, on a retry timer and on a boot re-fire. While a call is in flight no Msg changes the stage, the conversation or the instructions, so a retry or a boot sends the payload the first attempt sent. `payloadOf` must stay a pure function of its arguments, as its contract already says.

A recording made before this change replays with a divergence at the first in-flight call, because its saved states hold the payload. A Model saved before it wakes and runs as before: a `waiting_retry` call's saved payload is replaced by the rebuilt one when it is re-sent.

**Breaking:** `agentEvents` takes an optional `payloadOf`, and `BrainStarted.payload` is rebuilt with it from the post-transition state. A runtime built with `agentEvents()` and no `payloadOf` now projects `BrainStarted.payload` as `null`; pass the agent's `payloadOf`, `agentEvents({ tools, payloadOf })`, to keep it. `defineAgent`'s `onEvent` passes its own. `traceAgent` reads that field for a generation span's input.
