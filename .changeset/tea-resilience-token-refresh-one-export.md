---
"@demlik/tea": minor
---

**Breaking:** `@demlik/tea/resilience` exports one thing for a credential's lifecycle, `tokenRefresh`, and the twelve names it carried are gone ([ADR 0047](https://github.com/kamp-us/demlik/blob/main/.decisions/0047-one-concept-one-export.md)). `tokenRefresh(config)` builds the knob, `init`, `cmd` and `refreshToken` are its members, and its types ride on it as a type-only namespace.

- `createTokenRefresh(config)` is `tokenRefresh(config)`.
- `initTokenRefresh()` is `tokenRefresh.init()`, `refreshTokenCmd()` is `tokenRefresh.cmd()`, and the `refreshToken` Cmd def is `tokenRefresh.refreshToken`.
- `TokenState` is `tokenRefresh.State`, `TokenRefreshConfig` is `tokenRefresh.Config`, `Token` is `tokenRefresh.Token`, `RefreshTokenCmd` is `tokenRefresh.Cmd` and `TokenRefreshMsg` is `tokenRefresh.Msg`.
- `TokenRefresh` (the knob's type), `TokenRefreshedMsg` and `TokenRefreshFailedMsg` (the two halves of `tokenRefresh.Msg`) are internal.
- `npx @demlik/tea-codemod one-export` rewrites `createTokenRefresh` and `TokenState`.

Before:

```ts
import { createTokenRefresh, type TokenState } from "@demlik/tea/resilience";

const tr = createTokenRefresh({ skewMs: 30_000 });
const auth: TokenState = tr.init();
```

After:

```ts
import { tokenRefresh } from "@demlik/tea/resilience";

const tr = tokenRefresh({ skewMs: 30_000 });
const auth: tokenRefresh.State = tr.init();
```
