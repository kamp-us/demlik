---
"@demlik/tea": minor
---

An agent run no longer takes in answers that belong to another run, turn, attempt or an ended run. Five things were wrong, and each is fixed where it started.

- **A late model or summary answer was applied to the turn in flight.** A model call now carries an id (the run, the turn, the call and the attempt) on its Cmd, and the answer carries it back. The agent's machine drops an answer that is not the one it waits for, before any verb sees it. A run that was restarted, or a turn that already settled, can no longer be finished by an earlier answer. A late model answer that arrives while the run awaits its tools is now reported to `onError` as `identity-drop`, where it used to be dropped without a word.
- **A failed model call that was not the one in flight still changed the run.** A second copy of a failure ended a run that still had retries. A failure after `done` turned a finished run `failed`. A late failure of the summary call could wedge compaction. The failure verbs now ignore a failure the run is not waiting for.
- **A run that had ended still armed timers and still called the model.** Its safety deadline and retry timers stayed armed after a cancel, `maxTurns`, `maxElapsedMs` or a spent retry, so a Durable Object kept waking for it. A retry timer that fired anyway called the model again. An ended run now arms nothing and ignores a late timer.
- **A tool that finished after the run ended still reported `ToolSettled`.** Only a cancelled run was closed to it, not one that ended on a guard. `ToolSettled` and `TurnSettled` are now projected only when the run took the Msg in.
- **A model error was lost when a run was replayed.** An `Error` is `{}` once it has been through the JSON log, so a replayed run read its failure as "[object Object]" and diverged. The model call now writes the error's text beside the cause, and a replay reads it back. A log written before this has no text and reads as it did.

A run that was restarted after it spent its retries also gave the next run none of its own; a restart now clears the retry count.

**Breaking:** `AgentLifecycleNote` has two more kinds, `turn_settled` and `tool_settled`, so a `switch` on `kind` that lists every case needs them. `AgentLlmRunCmd`, `AgentCompactRunCmd`, `AgentCompactOkMsg` and `AgentCompactErrMsg` have an optional `id`. A run recorded by an earlier version replays with a divergence, because its Cmds have no `id` and its States have no settled notes. Record such a run again.
