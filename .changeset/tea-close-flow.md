---
"@demlik/tea": minor
---

**Breaking:** removed the `@demlik/tea/flow` subpath, and with it `runToTerminal` and `TerminalTimeoutError`.

`fan-out`, `batch-window` and `monitored-run` are no longer published. They stay inside the
package only because the agent and jev are built on them. The audit found that `batch-window`
flushes a newer window on an old timer, and that `monitored-run` advances on a late answer.
Write the steps as State and Msgs in your own machine's `update`. To wait for a machine to finish
in a script, `observe` it until its State is terminal.
