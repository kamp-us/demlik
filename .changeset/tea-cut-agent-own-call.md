---
"@demlik/tea": minor
---

**Breaking:** the agent's Model keeps only the model-call and tool-batch fields it reads, and a retry's wait is the same on every replay.

- Changed in `@demlik/tea/agent`: `AgentState`. Its `resilience` and `compaction` slices no longer carry `circuit`, `bucket`, `cache` or `clockMs`, and a call in flight no longer carries `budget`. Its `tools` ledger no longer carries `items`, `waveDoneFrom`, `waveFailedFrom` or `joined`. What stays: `resilience.calls`, `resilience.retry`, and `tools.pending`, `running`, `done` and `failed`. Code that read a removed field no longer compiles; the agent never set any of them to anything but their starting value.
- Changed with it, because their types hold `AgentState`: `AgentHost`, `AgentHostConfig`, `AgentHostWiring`, `agentIsResumable`, `autoBoot` and `createAgentHost` in `@demlik/tea/do`. Their names and calls are the same.
- A saved Model that still has the removed fields loads, and drops them on its next step. A logged run's Msgs are unchanged, so an event-sourced run replays as before.
- Fixed: the brain-call and summarize-call retry jitter was drawn from `Math.random` inside the reducer, so replaying a run computed a different `retryAtMs` than the run had. The jitter now comes from the run id, the call and the attempt, so a replay waits as the run did. Different runs still wait different amounts. The wait stays inside the same bounds as before: `jitter: "none"` waits are untouched, and `"full"` and `"equal"` waits still fall inside the same range.
- Declaration only, same shape: `AgentTimerMsg`, `LlmFailMsg`, `LlmRunCmd` and `LlmSucceedMsg` in `@demlik/tea/agent` are now written out in the agent instead of through the internal resilient-call.
