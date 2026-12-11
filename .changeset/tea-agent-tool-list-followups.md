---
"@demlik/tea": minor
---

**Breaking:** `AgentState` loses its `refusedCalls` field. It guarded a tool's late success after its failure, which only a per-tool timeout could cause, and that timeout is gone. Code that read or built `refusedCalls` drops it.

- `defineAgent(...).machine(input)` now returns `events` beside `machine`, `interpret` and `subscribe`: the projector for that machine's run, built over the agent's own tool router. `run(wired.machine, { ...wired, ctx })` delivers `ToolSettled` to `runtime.on(...)` with no router to pass. `defineAgent`'s own `run` uses the same projector.
- Fixed: an agent hosted by `createAgentHost` now reports `ToolSettled` to `toSseFrame`. It had been built with an `agentEvents()` that had no tool router, so no settled tool ever reached the frame. The host runs the machine under the `events` its `buildMachine` returns, and falls back to `agentEvents()` for a machine that brings none.
- A State saved by an earlier version loads and runs: its `refusedCalls` is dropped on the next step.
