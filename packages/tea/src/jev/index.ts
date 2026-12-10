/**
 * @packageDocumentation
 * @demlik/tea/jev — ask TypeSafe **Jev** (System One) a map of typed questions
 * and get a typed answer back under each name: the wire contract, the one Cmd
 * that issues the call, and the batching composition over it.
 *
 * A SUBPATH, not a module. Every name here is declared under `src/internal/jev/`
 * and re-exported unchanged; nothing moved and nothing was renamed to open it.
 * The three modules behind it:
 *
 * - `protocol` — the wire contract as types plus two pure functions
 *   (`parseAnswers`, `classifyStatus`) and no I/O. A `choice` question's
 *   `criteria` keys ARE its answer's `choice` domain, so writing the rubric
 *   once buys the narrowing at the call site.
 * - `ask` — one `Cmd.define`d Cmd over the call slice the agent's model call
 *   also keeps (`internal/call-slice`), the pure functions that turn Jev's HTTP
 *   reply into that Cmd's outcome, and a pure `JevFallback` behind it. The HTTP
 *   call is the handler you write; the subpath owns no key, no clock, no I/O
 *   and no retry loop of its own. A retry's jitter is drawn from the knob's
 *   name, the call's key and the attempt, so a replay waits as the run did.
 * - `classify-batch` — a stream of items turned into Jev calls: a window
 *   that flushes at `maxItems` or after `maxMs`, at most `concurrency` batches
 *   asked at once through `ask`, and each answer kept for `ttlMs`. Plain State
 *   and Msgs; it has no timer, clock or retry of its own.
 *
 * No name is declared twice behind this subpath, so every module is starred and
 * nothing is enumerated by hand. The slice `ask` keeps in your Model is
 * `JevSlice<Questions>`, named from this subpath.
 *
 * `battery` tier (MAINTAINING.md): a published named pattern over the kernel,
 * which may break in a minor provided the changelog for that minor says so.
 * The tier is the honest one here for a second reason: the subpath speaks a
 * third-party wire contract, and a break upstream is a break here.
 *
 * `src/battery-subpaths.test.ts` walks every module behind every subpath and fails
 * when a name it exports is not reachable through the subpath.
 */

export * from "../internal/jev/ask";
export * from "../internal/jev/classify-batch";
export * from "../internal/jev/protocol";
