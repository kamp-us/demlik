---
"@demlik/tea": minor
---

**Breaking:** removed the `@demlik/tea/flow` subpath, and with it `runToTerminal` and `TerminalTimeoutError`.

Write fan-out, batching and monitored steps as State and Msgs in your own machine's
`update`. To wait for a machine to finish in a script, `observe` it until its State is terminal.
