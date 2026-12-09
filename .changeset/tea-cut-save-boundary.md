---
"@demlik/tea": minor
---

**Breaking:** `Store.save` takes the State and the Msg, and no third argument. `SaveBoundary` is removed from `@demlik/tea`, and `writeTrace` is removed from `@demlik/tea/persistence`. Only the recording Durable Object store read the boundary, and it was removed earlier in this release; `writeTrace` wrote a trace into that store. A store that declared a third `save` parameter still type-checks and now receives nothing there. To keep a trace, use `recorder` and `replayTrace`, which are unchanged.
