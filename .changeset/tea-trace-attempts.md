---
"@demlik/tea": minor
---

An agent trace now shows each model call attempt as its own span, names the model that answered, and includes the summarize call that a compaction makes.

Before this change, a model call that failed and was retried wrote one `chat` span. That span ran from the first attempt to the last, so the backoff waits fell inside it and the failures did not appear at all. A summarize call wrote no span, so its tokens were missing from the trace. No span carried a model name, which Langfuse needs to price a generation.

The new shape follows the published conventions. The OpenTelemetry HTTP client rule gives a retried request one span per attempt and no span around them; the GenAI conventions say nothing about retries. GenAI names an inference span `{operation} {model}` and puts the model that answered on `gen_ai.response.model`.

**Breaking:**

- **`@demlik/tea/agent`: `BrainStarted` now fires once per attempt, where it used to fire once per turn.** It fires on the first attempt, on each retry, and on a cold-wake re-fire. It now carries `attempt`, counting from 1, and it also fires for the summarize call, with `purpose: "$compact"`. A listener that counted turns by counting `BrainStarted` should count `TurnSettled` instead, or read `turn`.
- **`@demlik/tea/agent`: two new events, `BrainFailed` and `CompactionSettled`.**
  - `BrainFailed` carries `turn`, `purpose`, `attempt`, the `LlmErr` and `retrying`.
  - `CompactionSettled` carries `folded`, the `summary`, and the `usage` and `model` the summarize call reported.
  - Both are added to `AgentEvent` and `AGENT_EVENT_TYPES`, so a `switch` over `AgentEvent` that checks it covers every case fails to compile until it handles them.
  - `sseFromAgentEvents` (`@demlik/tea/do`) passes them to the host's `toFrame` too. A `toFrame` that returns `null` for them streams nothing new.
- **`@demlik/tea/agent`: the lifecycle notes on the agent's State changed.** `brain_started` gains `attempt`, and there are two new notes, `brain_failed` and `compaction_settled`. A recording made before this release no longer replays as an exact match of each step's State. Record it again.

**Fixed: the run's token total left out the summarize call.** `state.usage` was the sum of the brain turns only. A compaction's summarize call is a model call the run pays for, and its usage was never added. That undercounted three things: the total, `status(state)`'s `done` arm, and `RunDone`'s `done` status. It also undercounted a token budget written as a `stopWhen` over `state.usage`, which is the bound the docs recommend. That bound read less than was spent, so a run whose summaries pushed it over the budget made extra model calls before stopping. `state.usage` is now the sum of every model call that reported usage, the summarize call included. The latest context size, which `compactWhen` reads as `contextTokens` and `inputTokens`, is unchanged: it is still the latest brain turn's own reading, and a fold still clears it. A run that compacts now reports a higher total than before, and a budget over it stops sooner.

**Additive:**

- **`AgentTurn` takes an optional `model`,** the name the provider gave for the model that answered. `agentTurnSchema` accepts it when it is a string.
- **`CompactionSummary` takes optional `usage` and `model`.** The summarize cell fills them from the turn the model returned.
- **`@demlik/tea/otel`: `traceAgent` and `agentSpans` take `model`.** It is the model the agent asks for. It goes on every `chat` span as `gen_ai.request.model`, and it names the span until the model that answered reports its own name.
- **`@demlik/tea/otel`: every `chat` span carries `tea.agent.attempt`.**
  - A failed attempt ends in error, with `error.type` set to `llm`, the failure's reason as the status message, and `tea.agent.retrying`.
  - A summarize call is a `chat` span with `tea.agent.purpose: "$compact"`, and it carries its own usage and model.
- **Additive (declaration only): `recorder` (`@demlik/tea/persistence`) and `historyTracker` (`@demlik/tea`) take a runtime that projects events.** Each gains a third type parameter, `E`, which defaults to `never`, and takes a `BootingRuntime<S, M, E>`. Both read only `observe`. Before this change, a runtime built with `events` (every `defineAgent` runtime spread from `wired`) did not type-check as their argument, and needed a cast.
