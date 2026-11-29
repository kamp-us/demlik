/**
 * @packageDocumentation
 * @demlik/tea/work-queue — a substrate-agnostic work-queue lifecycle over
 * `Store<S>`: enqueue, claim the next item, mark it done, failed or cancelled,
 * and reset whatever was running when the process went away.
 *
 * ONE concept, ONE export (ADR 0047): `workQueue(store)` builds the queue, its
 * verbs are the members of what it returns, and its types ride on it as
 * `workQueue.Item<J>`, `workQueue.ItemStatus` and `workQueue.Queue<J>`.
 *
 * The pure ops and the verb seam over them stay in `src/internal/work-queue/`,
 * where tea's own compositions (`saga`, `fan-out`, `monitored-run`,
 * `idempotent-intake`) import them. Both routes call the identical ops, so the
 * lifecycle rules live in exactly one place.
 *
 * `battery` tier (MAINTAINING.md): a published named pattern over the kernel,
 * which may break in a minor provided the changelog for that minor says so.
 */

export { workQueue } from "../internal/work-queue";
