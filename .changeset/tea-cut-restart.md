---
"@demlik/tea": minor
---

**Breaking:** the `restart` supervision strategy is removed. `supervision` takes `"stop"` (the default) or `"escalate"`, and `Supervision` and `SupervisionStrategy` lose `restart` and its `rehydrate` callback. `Supervision` no longer takes type parameters.

`restart` replaced the State with one the host supplied after `update` threw. No message produces that State, so a log cannot replay it ([ADR 0049](https://github.com/kamp-us/demlik/blob/main/.decisions/0049-a-log-store-keeps-messages-and-the-state-only-where-they-cannot-rebuild-it.md)). In Elm, `update` does not throw and nothing outside it sets the State. In Akka, a restart rebuilds the actor from its journal, which a tea wake already does.

To upgrade: use `"escalate"`. The dispatch rejects with the throw, the run stays live, and the host decides what to do next. To move the run to a known State, dispatch a Msg that `update` handles.
