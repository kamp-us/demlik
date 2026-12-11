---
"@demlik/tea": minor
---

**Breaking:** the agent's model no longer streams. A model is `async (messages) => turn`, and nothing else. `defineAgent` no longer reads a model's arity.

- Removed from `@demlik/tea/agent`: `StreamingModel`, `ModelStream`, `TurnChunk`, `isStreamingModel` and `DefinedAgentModel`. Write `PlainModel<AgentMessage, AgentTurn>` where you wrote `DefinedAgentModel`.
- Removed the `onChunk` run option of `defineAgent(...).run`. A run option that names it does not compile.
- A model that declares a second parameter, `async (messages, { onChunk }) => turn`, is no longer handed a sink. Take the one parameter and resolve the settled turn. Read what the run is doing from `onEvent`, which fires when a turn settles.
- Saved Models are untouched: a chunk was never state.
