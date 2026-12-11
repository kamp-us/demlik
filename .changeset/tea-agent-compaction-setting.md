---
"@demlik/tea": minor
---

**Breaking:** `createAgent`'s `compaction` is a plain optional setting, and the agent runs the summarize call itself with its own `model`.

- You no longer write a `compact_run` cell: `toMachine`'s `toolInterpret` names only your tool Cmds, and the wired table always carries the agent's own `compact_run` cell. It sends the model the messages from the policy's `loadMessages` (omit → none) and keeps the content of the turn it answers as the summary. A throw, or an answer that is not a turn, settles `compact_err`, and the agent's retry takes it from there, as before.
- `toMachine` takes an optional `clock` that stamps the summarize settle (omit → `Date.now`).
- `createAgent` has one signature instead of two. The compaction type parameter is gone: `AgentCmd<TC>`, `AgentKnob<R, TC, D>` and `AgentToMachine<R, TC, D>`. `CompactInterpret` and `AgentCompactionConfig` are removed; `AgentConfig` now holds an optional `compaction`.
- `defineAgent` is unchanged for callers. A `.with` overlay that names `compact_run` on an agent without the `compaction` knob no longer throws, because the cell is always there.
