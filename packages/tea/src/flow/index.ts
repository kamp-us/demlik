/**
 * @packageDocumentation
 * @demlik/tea/flow — the multi-step control-flow batteries: fan a batch out,
 * coalesce items into batches, run ordered stages under a no-progress deadline,
 * and await a machine's terminal state.
 *
 * A SUBPATH, not a module. Every name here is declared under `src/internal/flow/`
 * and re-exported unchanged; nothing moved and nothing was renamed to open it.
 * The modules behind it:
 *
 * - `await-terminal` — drive a one-shot machine to a terminal state and hand
 *   the caller a `Promise<State>` that resolves the moment it first arrives.
 * - `batch-window` — coalesce a stream of items into size- or time-bounded
 *   batches, then flush each batch as a single Cmd.
 * - `fan-out` — scatter-gather over a work list at bounded concurrency, with
 *   an optional `join` once every item has settled.
 * - `monitored-run` — an ordered stage pipeline whose position survives
 *   eviction, under a no-progress deadline and an optional durable checkpoint.
 *
 * `battery` tier (MAINTAINING.md): a published named pattern over the kernel,
 * which may break in a minor provided the changelog for that minor says so.
 *
 * `monitored-run` re-exports the deadline primitives (`deadline.Sub`,
 * `deadline.Subs`, `deadlineSub`, `deadlinesSub`, `subscribeDeadline`) from the
 * one declaration in `internal/resilience/deadline`.
 */

export * from "../internal/flow/await-terminal";
export * from "../internal/flow/batch-window";
export * from "../internal/flow/fan-out";
export * from "../internal/flow/monitored-run";
