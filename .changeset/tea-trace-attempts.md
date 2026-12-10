---
"@demlik/tea": minor
---

An agent trace now shows every model call, including the summarize call a compaction makes. Each attempt of a call is its own span under it, and each call carries the model that answered.

**Before this change:**

- A model call that failed and was retried wrote one `chat` span. That span did not show the failures.
- A summarize call wrote no span, so its tokens were missing from the trace.
- No span carried a model name, which Langfuse needs to price a generation.

**The new shape follows two published conventions:**

- **The GenAI client inference conventions** ([`client-inference.md`](https://github.com/open-telemetry/semantic-conventions-genai/blob/main/docs/gen-ai/client-inference.md), in `open-telemetry/semantic-conventions-genai`).
  - They say the inference span "SHOULD cover the logical operation as observed by the caller, including automatic retries", until the answer arrives or the call fails or is cancelled.
  - They name the span `{gen_ai.operation.name} {gen_ai.request.model}`, or just the operation when no request model is known.
  - They put the model that answered on `gen_ai.response.model`.
- **The [HTTP client spans](https://opentelemetry.io/docs/specs/semconv/http/http-spans/) rule:** one span for each attempt over the wire.

So each model call is one `chat` span, which Langfuse shows as a generation. It runs from the first attempt to the answer or to the last failure, with the backoff waits inside it. Each attempt is a `chat.attempt` child span under it.

**Breaking:**

- **`@demlik/tea/agent`: `BrainStarted` now fires once per attempt.** It used to fire once per turn.
  - It fires on the first attempt, on each retry, and when a restarted process fires the call again.
  - It now carries `attempt`, counting from 1.
  - It also fires for the summarize call, with `purpose: "$compact"`.
  - A listener that counted turns by counting `BrainStarted` should count `TurnSettled` instead, or read `turn`.
- **`@demlik/tea/agent`: two new events.**
  - `BrainFailed` carries `turn`, `purpose`, `attempt`, the `LlmErr` and `retrying`.
  - `CompactionSettled` carries `folded`, the `summary`, and the `usage` and `model` the summarize call reported.
  - Both are added to `AgentEvent` and `AGENT_EVENT_TYPES`. A `switch` over `AgentEvent` that the compiler checks for every case fails to compile until it handles them.
  - `sseFromAgentEvents` (`@demlik/tea/do`) passes them to the host's `toFrame` too. A `toFrame` that returns `null` for them streams nothing new.
- **`@demlik/tea/agent`: the lifecycle notes on the agent's State changed.**
  - `brain_started` gains `attempt`.
  - There are two new notes: `brain_failed` and `compaction_settled`.
  - A recording made before this release no longer replays as an exact match of each step's State. Record it again.

**Fixed: the run's token total left out the summarize call.**

- `state.usage` used to add up the brain turns only. A compaction's summarize call is a model call the run pays for, and its usage was never added.
- That made too low:
  - the total
  - the `done` arm of `status(state)`
  - the `done` status on `RunDone`
  - a token budget written as a `stopWhen` over `state.usage`, which is the bound the docs recommend
- `state.usage` is now the sum of every model call that reported usage, including the summarize call.
- The latest context size is unchanged. `compactWhen` reads it as `contextTokens` and `inputTokens`. It is still the latest brain turn's own reading, and a fold still clears it.
- A run that compacts now reports a higher total than before, and a budget over it stops sooner.

**Fixed: a token budget let one more brain call out after a summary went over it.**

- The stop conditions were read only at turn boundaries, before the summary was made.
- A summary that took the run over a `stopWhen` budget, or over `maxElapsedMs`, was followed by one more brain call.
- The stop conditions are now read again once the summary is folded in, so the run stops there.

**Fixed: a summarize call that gave up left its retry counter behind.**

- After a summarize call ran out of retries, the next compaction started at the old attempt number and retried less, or not at all.
- The counter now resets when a summarize call gives up, as it does when one succeeds. Every compaction starts at attempt 1 with its full retry budget.

**Additive:**

- **`AgentTurn` takes an optional `model`:** the name the provider gave for the model that answered. `agentTurnSchema` accepts it when it is a string. The tutorial's Anthropic adapter returns `response.model`. The OpenAI-compatible adapter in "Supply the agent's model" returns `completion.model`, and it now maps `completion.usage` too.
- **`CompactionSummary` takes optional `usage` and `model`.** The summarize cell fills them from the turn the model returned.
- **`LlmErr` takes an optional `type`:** a low-cardinality class of the failure.
  - It is written where the failure is caught, because the thrown error does not survive the log.
  - Its value is the first that applies: `deadline_exceeded`; `malformed_result` when the answer is not a turn or a summary; the thrown error's numeric `status` (for example `429`); its string `code` (for example `ECONNRESET`); its class name, when it is a named subclass of `Error`; otherwise `_OTHER`.
  - A failure logged before this release has no `type`, and reads as `_OTHER`.
- **`@demlik/tea/otel`: the `chat` span is one model call.**
  - It carries the usage, the final status and `gen_ai.response.model`.
  - Its name is `chat`. It is `chat <model>` when `traceAgent` and `agentSpans` are given the new `model` option, the model the agent asks for, which also goes on `gen_ai.request.model`.
  - It is never renamed to the model that answered.
  - `tea.agent.attempts` counts the attempts this process saw.
- **`@demlik/tea/otel`: each attempt is a `chat.attempt` client span under its call.**
  - Langfuse shows it as a `span`. It carries `tea.agent.attempt` and no `gen_ai.*` attribute or usage, so nothing is counted twice.
  - A failed attempt ends in error at Langfuse level `ERROR`, with the `error.type` above, the failure's reason as its status message, and `tea.agent.retrying`.
  - A call out of attempts ends in error with its last failure's `error.type`.
- **`@demlik/tea/otel`: the summarize call has the same shape,** with `tea.agent.purpose: "$compact"` and its own usage and model.
- **Additive (declaration only): `recorder` (`@demlik/tea/persistence`) and `historyTracker` (`@demlik/tea`) accept a runtime that projects events.**
  - Each gains a third type parameter, `E`, which defaults to `never`, and takes a `BootingRuntime<S, M, E>`.
  - Both read only `observe`.
  - Before this change, a runtime built with `events` (every `defineAgent` runtime spread from `wired`) was rejected as their argument by the type checker, and needed a cast.
