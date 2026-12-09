---
"@demlik/tea": minor
---

An agent run no longer applies a tool's answer to a call of another turn. A model may reuse a call id from one turn to the next, and some providers restart at `call_0` every turn. The agent matched an answer to its call by that id alone, so a copy of turn 1's answer that arrived during turn 2 settled turn 2's call of the same id. The result of the wrong turn went to the model, and `ToolSettled` was projected for it.

Every tool Cmd the agent issues now carries an `id` (the run and the turn the call was asked in), and the `<name>_ok` / `<name>_err` Msg carries the Cmd back. The agent's machine drops an answer addressed to another run or turn before any verb sees it, the same way it already drops a late model answer. A drop is reported to `onError` as `identity-drop` and projects nothing. Within one turn the ledger still matches an answer to its call by `callId`, so a second copy of an answer in its own turn is ignored as before.

**Breaking:** the Cmd of a tool, and so the `cmd` on `<name>_ok` and `<name>_err`, has an optional `id`. This shows in `ToolInput`, in the Cmd `ToolRejectedCmd` stands for, and in `ToolSettlement`, which `outcomeOf` returns. `ToolRouter.toolOf` takes an optional second argument, `id`, which it writes on the Cmd. Code that builds a tool Cmd or Msg by hand needs no change: a Msg without an `id` is not addressed and still answers the call of its `callId` that is in flight. A test that compares the Cmds an agent issued to `toolOf(call)` now compares to `toolOf(call, id)`, with the `id` the agent wrote. A run recorded by an earlier version still folds, but `replayTrace` reports a divergence at the `id` of its first tool Cmd, because the Cmd the agent issues now has one. Record such a run again.
