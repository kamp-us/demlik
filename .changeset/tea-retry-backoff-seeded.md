---
"@demlik/tea": minor
---

- **Breaking: `nextDelayMs` takes a seed or an `Rng`, and no longer falls back to `Math.random`.** A reducer that called it with no third argument drew its jitter from `Math.random`, so replaying the same Msgs scheduled a different retry. A reducer now passes a stable seed from State or a Msg; an effect handler that wants a fresh draw passes `defaultRng`.
- **Fixed: the resilient-fetch example ignores a reply or retry tick for an older request.** Each fetch carries its attempt, so a late answer for an earlier fetch of the same URL no longer settles or releases the newer one, and a resolved non-ok response such as a 503 is a failure, not a success with the error page as its body. The React snippet copies the fix.
- **Fixed: `drive` keeps the same descriptor the live engine keeps** when two subscriptions share an id, so a test and production produce the same Msgs.
- **Fixed: devtools.** A State diff names the array index `replayTrace` names when an array grows or shrinks, and two phases whose tags sanitize to the same Mermaid id get distinct nodes.
