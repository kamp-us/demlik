---
"@demlik/tea": minor
---

**Breaking:** an agent runs one loop. Stages and per-purpose schemas are removed; a pipeline is agents run one after another.

- `createAgent` drops `stages`, `turnOf` and `schemas`. Every model call parses its answer with `agentTurnSchema`. `payloadOf` is now `(conversation, instructions, input)`, without the stage. The new `input` option is the user's request; it is stored on the State as `state.input` at `init` and at every `start`, beside `instructions`.
- The `Stage`, purpose and outputs type parameters are gone: `AgentState<R>`, `AgentStateOf<R, D>`, `AgentMachineMsg<R>`, `AgentCmd<TC, Compact>`, `AgentKnob<R, TC, Compact, D>`, `AgentToMachine<R, TC, Compact, D>`, `AgentConfig<R, TC, Msg, D>`, `AgentConfigCore<R, TC, Msg, D>`, `agentEvents<R, T>()`, `createAgent<R, TC, Msg, D>()`, `AgentHost<R, Frame, M, D>`, `AgentHostConfig` and `AgentHostWiring` (both now start at `R`), and `createAgentHost<R, …>()`. `AgentStatus`, `AgentEndedStatus`, `AgentTerminalFailure`, `RunFailure`, `EndedRun`, `AgentLlmRunCmd`, `AgentLlmOkMsg` and `AgentLlmErrMsg` take no type parameters.
- The handle loses `currentStage`. `LidPurpose` is removed. The brain call's purpose is always `"act"`, as it already was under `defineAgent`.
- A run fails only by its own guards or the watchdog: `RunFailure`'s `stage` reason is removed.
- The State's `run` no longer carries a stage queue (`stepStates`). A State saved before this version loads and runs: on its next step, the running stage it kept (the input, under `defineAgent`) moves to `state.input` and the queue is dropped.
