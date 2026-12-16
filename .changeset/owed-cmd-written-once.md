---
"@demlik/tea": minor
---

An agent's log writes each model call's prompt once, as the messages it is built from, and takes a checkpoint when the bytes written since the last one say so, not only when the step count does. A run of 100 turns reading 1 KB documents wrote 6,395,165 bytes of log and now writes 312,209; the log grew with the square of the turns and now grows with the turns, plus a checkpoint every `snapshotEvery` steps.

A `Cmd.define`d def takes `loggedCmd: { keep, restore }`, beside `settledCmd`. `keep(cmd)` is the Cmd a durable log writes while it is owed. `restore(kept, state)` is the Cmd the handler runs, built from the State the run holds when it hands the Cmd out, right after the step and on a wake. It returns `null` when that State no longer asks for the Cmd, and the run then confirms the delivery without running it. `defineAgent` uses it for the model call: the log keeps the Cmd with `payload: null`, and the prompt is built again from the saved conversation. A log written by 0.42, with prompts in its Cmds, reads and runs as before. The summarize call, `compact_run`, is still written whole, once per fold.

`eventSourcedStore` takes `snapshotEveryBytes` (default 8,000,000, a positive safe integer; `Number.MAX_SAFE_INTEGER` turns it off). A step whose log since the last checkpoint holds that many bytes carries a checkpoint, so a run of a few very large messages no longer outgrows a Durable Object's memory before it reaches `snapshotEvery`. `convertDoLog` opens its bare-log stores with the bytes row off, as with `snapshotEvery`.

**Breaking:** A log written by this version does not run on an older one. Its owed model calls carry `payload: null`, and an older version would send that to the model. Do not downgrade a deployment that has written a log.

**Breaking:** Your store's `command` schema must accept an owed model call with `payload: null`. The settle Msg's `cmd` already has that shape, so a schema written from it is enough.

**Breaking:** `readLog()` and `logLedger()` return an owed Cmd as the log holds it. A host that read a brain call's prompt from the surviving ledger now gets `null`. `logUpdates(machine, log)` gives each step's Cmds whole again, built from the State after the step, and the handler and `observe` are handed the whole Cmd.

A call the State no longer waits on, because the run was cancelled, finished or started again before the wake, is confirmed on the wake and not sent to the model. It was sent before and its answer dropped.
