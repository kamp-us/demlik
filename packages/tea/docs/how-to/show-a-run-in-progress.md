# Show a run's progress while it runs

`agent.run` resolves once, with the final Model. That is the wrong shape for a
chat window, a progress line, or a log that shows what the agent is doing — those
need to hear from the run while it is still running.

Pass `onEvent`. It is the progress seam on `defineAgent`'s run options: without
it, the only way to see anything mid-run is to drop to `agent.machine(input)` and
drive the raw kernel loop yourself.

## 1. Attach a listener

```ts
import { defineAgent } from "@demlik/tea/agent";

const agent = defineAgent({ model, tools: [note], instructions });

const final = await agent.run(input, {
  store,
  onEvent: (event) => {
    if (event._tag === "TurnSettled") console.log("thinking:", event.turn.content);
    if (event._tag === "ToolSettled") console.log("tool:", event.callId);
    if (event._tag === "RunDone") console.log("ended:", event.status.kind);
  },
});
```

Eight events arrive in the order the kernel produces them, each carrying the run's
`runId` and the `at` of the transition behind it:

| Event | When | Carries |
| --- | --- | --- |
| `BrainStarted` | a model call attempt went out | `turn`, the request's `purpose` (`act`, or `$compact` for a summary) and `payload`, and `attempt` from 1 |
| `BrainFailed` | that attempt failed | `turn`, `purpose`, `attempt`, the `error`, and `retrying` |
| `TurnSettled` | the model produced a turn | `turn` — the narration, the tool calls it asked for, and `model` when the provider named it — and `usage` when the provider reported it |
| `CompactionSettled` | a summary replaced the oldest turns | `folded`, the `summary`, and its `usage` and `model` when reported |
| `ToolStarted` | a tool call went out | `callId`, `name`, `args` |
| `ToolSettled` | a tool call came back OK | `callId`, and `result` typed against your tool set |
| `ToolFailed` | a tool call ended on a failure | `callId`, `name`, and the `failure` the model reads |
| `RunDone` | the run ended, however it ended | `status` — `done` with `output`, `failed` with `failure`, or `cancelled` |

Each attempt is its own start. A turn whose model call fails twice and then
answers reads `BrainStarted`, `BrainFailed`, `BrainStarted`, `BrainFailed`,
`BrainStarted`, `TurnSettled`, with `attempt` 1, 2 and 3. To count turns, count
`TurnSettled`, or read `turn` off a start.

They are the same `AgentEvent`s `run(wired.machine, { ...wired, ctx })` projects
to `runtime.on(...)`, because `agent.machine(input)` carries its own `events`
projector; `onEvent` forwards that stream rather than minting a second
vocabulary. The type is `DefinedAgentEvent<typeof yourTools>`, so a
`switch` on `event._tag` narrows to exactly the fields above.

## 2. Know what it does not give you

**Turn granularity, not tokens.** `onEvent` fires when a turn has settled, so it
answers "what is it doing now", not "print the answer as it is typed". tea has no
hook for the tokens inside a turn.

**Only this process's steps.** Events are projected off the transitions this
process applies, so a run resumed from a `Store` reports the steps it actually
takes — the turn and the tool the killed process already settled are not
replayed to your listener. See
[Build a durable agent](../tutorial/build-a-durable-agent.md) for what a resume
is.

**Nothing about the run's outcome changes.** With `onEvent` omitted, the run is
byte for byte the one it always was. With it attached, `run` still resolves with
the terminal Model and still rejects with `DriveFailedError` — a listener that
throws is caught and warned about, never allowed to take the run down. Your
progress code cannot fail the agent.

## 3. Keep the turns

A finished run's Model clears `conversation` to `null` on purpose, so storage
kept for a run's state does not accumulate its history
([What a finished agent run keeps](../explanation/durability-model.md#what-a-finished-agent-run-keeps)).
To keep the turns, read `state.conversation` while the run is live, or listen to
`onEvent` and keep what you need.
