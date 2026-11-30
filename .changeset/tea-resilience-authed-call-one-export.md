---
"@demlik/tea": minor
---

**Breaking:** `@demlik/tea/resilience` exports one thing for an authed call, `authedCall`, and the eight names it carried are gone ([ADR 0047](https://github.com/kamp-us/demlik/blob/main/.decisions/0047-one-concept-one-export.md)). `authedCall(config)` builds the knob and its types ride on it as a type-only namespace.

- `createAuthedCall(config, rng?)` is `authedCall(config, rng?)`.
- `AuthedConfig` is `authedCall.Config`, `AuthedState<I, R>` is `authedCall.State<I, R>` and `AuthedCmd<I>` is `authedCall.Cmd<I>`.
- `AuthedCall` (the knob's type), `liftAuthed`, `Unauthorized` and `UnauthorizedError` are internal.

Before:

```ts
import { createAuthedCall, type AuthedState } from "@demlik/tea/resilience";

const ac = createAuthedCall<string, User>({ skewMs: 30_000 });
type Slice = AuthedState<string, User>;
```

After:

```ts
import { authedCall } from "@demlik/tea/resilience";

const ac = authedCall<string, User>({ skewMs: 30_000 });
type Slice = authedCall.State<string, User>;
```
