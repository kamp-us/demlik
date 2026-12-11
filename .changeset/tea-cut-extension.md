---
"@demlik/tea": minor
---

**Breaking:** removed `@demlik/tea/extension`: `chromeStorageStore`, the `bridgeRuntime` / `bridgeClient` / `bridgeTabClient` bridge, the chrome-event Subs, `useBackgroundRuntime` and `createBackgroundRuntimeContext`, and `fakeChrome`. It had no user (ADR 0048). An extension that runs a machine writes its own `Store` over `chrome.storage` against the `Store` interface, and relays State to its popup or side panel with `observe`.
