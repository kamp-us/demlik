/**
 * @packageDocumentation
 * @demlik/tea/resilience — `deadline`: absolute wall-clock deadlines kept in
 * State, and `nextTimer`, which arms the soonest of a list through the engine's
 * built-in `timer` Sub. A host that ends its call reads the same deadlines to
 * set its platform alarm.
 *
 * The call-hardening patterns that used to ship here (circuit breaker, rate
 * limit, TTL cache, token refresh, the composed resilient and authed calls,
 * retry-to-success) were removed by ADR 0048: write the state your program
 * needs in its own `update`, with `@demlik/tea/retry-backoff` for the backoff
 * arithmetic.
 *
 * `battery` tier (MAINTAINING.md): it may break in a minor provided the
 * changelog for that minor says so.
 */

export { deadline } from "../internal/resilience/deadline";
