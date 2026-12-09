---
"@demlik/tea": minor
---

New experimental subpaths for the debugging tools:

- `@demlik/tea/devtools`: `toMermaid` draws a machine by running its pure update cells on sample States, and `diffState` and `formatDiff` list every cell two States differ at, in `replayTrace`'s path grammar.
- `@demlik/tea/devtools/react`: `useMsgHistory`, `MsgLog`, `StateInspector` and `StateDiff`, React views over a run. React stays an optional peer; `./devtools` never imports it.
- `@demlik/tea/devtools/styles.css`: the views' stylesheet.

`package.json` now marks `*.css` as having side effects, so a bundler keeps the stylesheet import.
