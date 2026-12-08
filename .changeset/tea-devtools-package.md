---
"@demlik/tea-devtools": minor
---

First release. `toMermaid`, `diffState` and `formatDiff`, and on `/react` the `MsgLog`, `StateInspector` and `StateDiff` views, moved out of `@demlik/tea`'s removed `./devtools` and `./machine-viz` subpaths. They import only `@demlik/tea`'s public exports. `useMsgHistory(runtime)` now records through the run's `observe`, so it sees the Msgs handlers and Subs send back, and no longer wraps `dispatch`. `StateInspector` renders React elements instead of injecting HTML.
