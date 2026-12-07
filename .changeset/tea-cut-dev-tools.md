---
"@demlik/tea": minor
---

**Breaking:** removed the `@demlik/tea/devtools`, `@demlik/tea/devtools/styles.css`,
`@demlik/tea/machine-viz` and `@demlik/tea/parity` subpaths.

They were tools beside the kernel, not part of it. To inspect a run, read `observe`'s (msg, state)
pairs. To check a refactor against a recorded run, record it with `recorder` and replay it with
`replayTrace` from `@demlik/tea/persistence`.
