---
"@demlik/tea": minor
---

**Breaking:** `defineAgent` is the one agent builder. `createAgent` and the types only it used are no longer exported from `@demlik/tea/agent`.

- Removed: `createAgent`, `AgentConfig`, `AgentConfigCore`, `AgentKnob`, `AgentToMachine`, `CompactionPolicy`, `mergeInterpret`, `liftAgent`, `ModelPort`, `ModelFactory`, `Llm`, `MessageLoader`, `plainModel` and `PLAIN_MODEL_MISROUTE_REASON`. A hand-wired agent (`toolOf`, `toolInterpret`, `payloadOf`, `loadMessages`) moves to `defineAgent({ model, tools, instructions })`: declare each tool with `tool()`, and its settles become `<name>_ok` / `<name>_err`.
- A host that drives the machine itself, such as `createAgentHost`, takes `agent.machine(input)` as its `buildMachine`.
- `defineAgent` runs a model that returns a promise without being declared `async`. Telling a plain model from a factory by its `async` tag was needed only because `createAgent` also took factories, so the run no longer fails with the misroute reason.
