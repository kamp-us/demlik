---
"@demlik/tea": minor
---

**Breaking:** removed the `@demlik/tea/machine-viz` and `@demlik/tea/parity` subpaths.
Import `toMermaid` from `@demlik/tea/devtools`. To check a refactor against a recorded
run, record it with `recorder` and replay it with `replayTrace` from `@demlik/tea/persistence`.
