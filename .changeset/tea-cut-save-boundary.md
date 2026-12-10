---
"@demlik/tea": minor
---

**Breaking:** `Store.save` takes the State and the Msg, and no third argument. `SaveBoundary` is removed from `@demlik/tea`, and `writeTrace` is removed from `@demlik/tea/persistence`. Only the recording Durable Object store read the boundary, and it was removed earlier in this release; `writeTrace` wrote a trace into that store. A store whose `save` declares a third parameter type-checks only when that parameter is optional, and then receives nothing there; one with a required third parameter, or one that imports `SaveBoundary`, no longer compiles. To keep a trace, use `recorder` and `replayTrace`, which are unchanged.
