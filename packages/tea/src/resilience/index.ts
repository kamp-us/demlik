/**
 * @packageDocumentation
 * @demlik/tea/resilience — the call-hardening batteries: deadlines, retries,
 * circuit breakers, rate limits, TTL caches and credential refresh, as plain
 * functions and `Cmd.define`d Cmds you call from your own `update` (ADR 0022).
 *
 * One concept, one export (ADR 0047): each battery is one name you import, its
 * verbs are its members and its types ride on it as `name.Type`. Every name is
 * declared under `src/internal/resilience/` and the modules behind it:
 *
 * - `authedCall` — a resilient call plus a bearer credential minted before it
 *   goes out and re-minted when the server says it is no longer good.
 * - `circuitBreaker` — per-target failure tracking as pure state + ops.
 * - `deadline` — absolute wall-clock deadlines, and `nextTimer`, which arms the
 *   soonest of a list through the engine's built-in `timer` Sub.
 * - `rateLimit` — a token bucket and a sliding window, both as pure state.
 * - `resilientCall` — cache → breaker → rate limit → retry around one
 *   `Cmd.define`d run Cmd, as pure verbs over a slice you own.
 * - `tokenRefresh` — a credential's lifecycle as pure state + verbs, with the
 *   fetch as one `Cmd.define`d Cmd.
 * - `ttlCache` — a TTL cache as pure state, plus a periodic eviction Sub.
 * - `retry-to-success` — run a fallible port through bounded retry + backoff to
 *   success or a checkable `RetryExhaustedError`. The one battery here that
 *   still carries its old names.
 *
 * `battery` tier (MAINTAINING.md): a published named pattern over the kernel,
 * which may break in a minor provided the changelog for that minor says so.
 */

export { authedCall } from "../internal/resilience/authed-call";
export { ttlCache } from "../internal/resilience/cache";
export { circuitBreaker } from "../internal/resilience/circuit-breaker";
export { deadline } from "../internal/resilience/deadline";
export { rateLimit } from "../internal/resilience/rate-limit";
export { resilientCall } from "../internal/resilience/resilient-call";
export * from "../internal/resilience/retry-to-success";
export { tokenRefresh } from "../internal/resilience/token-refresh";
