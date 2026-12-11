---
"@demlik/tea": minor
---

**Breaking:** an agent can no longer be run as a tool with `agentTool`. To hand a job to another agent, call its `run(input)` inside an ordinary `tool()` handler and return what it answers.

- Removed from `@demlik/tea/agent`: `agentTool`, `AgentToolSpec`, `AgentToolError`, `ChildFailureReason` and `ToolThrown`. `ToolThrown` was only `agentTool`'s return type; the `thrown` failure every tool can settle with is unchanged, and is part of `ToolError`.
- The `child_failed` and `child_cancelled` failures are gone with it. A handler that calls a sub-agent decides what its own failure looks like: declare a tag in `err` and `fail` with it, or let a rejected `run` settle as `thrown`.
- What `agentTool` added is not replaced: the sub-agent's run is no longer keyed by the parent call's `callId` under its own Store. A resumed parent re-runs the handler, which starts the sub-agent again unless the handler gives its `run` a Store it keys itself.
- No saved Model changes.
