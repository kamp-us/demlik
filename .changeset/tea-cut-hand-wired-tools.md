---
"@demlik/tea": minor
---

**Breaking:** an agent's tools are always the `tool()`s you declare. The hand-wired tool path is gone, and so are the names only it used.

- Removed from `@demlik/tea/agent`: `fanOutInterpret`, `WiredToolCmd` and `WiredToolMsg`. `toolConcurrency` still overlaps a turn's tools; the agent does it for you.
- `AgentMachineMsg` takes no type parameter now, and `agent_tool_ok` and `agent_tool_err` are no longer Msgs of an agent's machine. A tool settles through its own `<name>_ok` / `<name>_err`, which `tool()` declares. Write `AgentMachineMsg` where you wrote `AgentMachineMsg<R>`. A host that names the whole Msg union uses `DefinedAgentMsg<typeof yourTools>`, which is `AgentMachineMsg | ToolMsg<typeof yourTools>`; an agent with no tools now includes the router's `tool_rejected_ok` / `tool_rejected_err` in it.
- `agentEvents` no longer projects a `ToolSettled` from `agent_tool_ok`. It reads a tool's own `<name>_ok` once you pass the agent's router: `agentEvents({ tools })`.
- `agent_tool` is no longer a reserved tool name; it was reserved only for the settle Msg that is gone.
- A State saved by an earlier version loads and runs unchanged. A host that dispatches `agent_tool_ok` or `agent_tool_err` now gets a refusal, and so does a replay of a recorded log that holds one.
