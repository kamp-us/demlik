---
"@demlik/tea": minor
---

`logUpdates(machine, log, range?)` gives each row the Cmds its step started: `{ seq, event, state, cmds }`. They are the Cmds the log recorded for that step, read as written and never run again, so a machine that has changed since still shows what the run asked for at the time; a step that asked for nothing has an empty `cmds`, and so has every step `convertDoLog` wrote. Before this, a caller who wanted them read `log.records` and matched each applied record to its Msg by id.

**Additive (declaration only):** the rows `logUpdates` returns gain `cmds: readonly C[]`. Code that reads a row, or holds one in a type that names only `seq`, `event` and `state`, compiles unchanged.
