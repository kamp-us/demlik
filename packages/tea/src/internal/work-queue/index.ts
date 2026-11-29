/**
 * internal/work-queue — substrate-agnostic work-queue lifecycle on `Store<S>`.
 *
 * One public concept, one internal seam:
 *   - `workQueue(store)` (this file) is the public concept — the in-process
 *     adapter. It binds the pure ops to an injected `Store` and runs
 *     `load → mutate → save`. Its types ride on it (`workQueue.Item<J>`,
 *     `workQueue.ItemStatus`, `workQueue.Queue<J>`).
 *   - `internal/work-queue/ops` (`./ops`) and `internal/work-queue/adapter`
 *     (`./adapter`) are the pure ops and the verb seam over them. They are NOT
 *     public: L2 compositions that own their own Model slice (`monitored-run`,
 *     `idempotent-intake`, …) import them directly and delegate status flips
 *     to them instead of re-rolling the transitions.
 * Both routes call the identical ops, so the lifecycle rules live in exactly
 * one place.
 *
 * The package is generic in the input payload `J` (audit-specific fields go
 * here in the extension host). `output` is a free-form side-channel correlation
 * token (a backend id, URL, trace id) — typed as `string` because that's its
 * only honest type. Consumers that need structured per-item data persist it in
 * their own store and put the foreign-key string in `output`.
 */

import type { Store } from "../../index";
import { restore } from "../engine/restore";
import {
  claimNextOp,
  enqueueOp,
  markDoneOp,
  patchItemOp,
  removeOp,
  resetRunningOp,
} from "./ops";

/**
 * Generate a queue-item id at the adapter boundary. Reads `Date.now()` and
 * `Math.random()` — impure helpers belong in the adapter (`index.ts`),
 * never in `ops.ts` (which is purely-functional by contract). Uses native
 * UUID when available, falls back to timestamp + random for environments
 * without `crypto.randomUUID`.
 */
function genId(): string {
  return (
    globalThis.crypto?.randomUUID?.() ??
    `q_${Date.now()}_${Math.random().toString(36).slice(2)}`
  );
}

/**
 * A work queue bound to a `Store`: enqueue work, claim the next item, mark it
 * done, failed or cancelled, and reset whatever was running when the process
 * went away.
 *
 * `load → mutate → save` is the only durability discipline this package
 * imposes. The store decides what "save" means (chrome.storage, KV, DO
 * storage, in-memory) — that decision belongs at the caller.
 *
 * Ops that don't change the queue (e.g. `markDone` on an unknown id) skip the
 * save call so the underlying store doesn't observe a write churn.
 *
 * A queue the store holds but cannot read throws `StoreRefusedError`, and no
 * op saves over it.
 *
 * @example
 * ```ts
 * import { memoryStore } from "@demlik/tea/mem";
 * import { workQueue } from "@demlik/tea/work-queue";
 *
 * interface Job {
 *   readonly name: string;
 * }
 *
 * const q = workQueue<Job>(memoryStore<workQueue.Item<Job>[]>());
 * await q.enqueue({ name: "resize" });
 * const item = await q.claimNext();
 * if (item !== null) await q.markDone(item.id);
 * ```
 */
export function workQueue<J>(
  store: Store<workQueue.Item<J>[]>,
): workQueue.Queue<J> {
  // `Store<S>.load()` returns `unknown` (invariant 8 boundary). Route
  // through `store.migrate(raw)` to get the typed value before any
  // queue operation reads it — the same `restore` the substrate's `run()` uses
  // at boot, so a queue it cannot read throws `StoreRefusedError` and no op
  // saves over it. The work queue is a substrate-agnostic primitive on top of
  // `Store<S>`, so it honors the same contract.
  function loadParsed(): Promise<workQueue.Item<J>[] | null> {
    return restore(store);
  }

  async function list(): Promise<workQueue.Item<J>[]> {
    return (await loadParsed()) ?? [];
  }

  async function enqueue(input: J): Promise<workQueue.Item<J>> {
    const queue = await list();
    const { next, item } = enqueueOp<J>(queue, input, Date.now(), genId());
    await store.save(next);
    return item;
  }

  async function claimNext(): Promise<workQueue.Item<J> | null> {
    const queue = await list();
    const result = claimNextOp<J>(queue, Date.now());
    if (!result) return null;
    await store.save(result.next);
    return result.claimed;
  }

  // `markDone` ignores the optional second arg by design: completed runs leave
  // the queue, and the consumer is expected to persist any output (auditId,
  // etc.) wherever those completed records belong. Kept in the signature for
  // call-site readability and forward-compat with `bindOutput`.
  async function markDone(id: string): Promise<void> {
    const queue = await list();
    const { next, changed } = markDoneOp<J>(queue, id);
    if (changed) await store.save(next);
  }

  async function markFailed(id: string, error: string): Promise<void> {
    const queue = await list();
    const { next, changed } = patchItemOp<J>(queue, id, (item) => ({
      ...item,
      status: "failed",
      finishedAt: Date.now(),
      error,
    }));
    if (changed) await store.save(next);
  }

  async function markCancelled(id: string): Promise<void> {
    const queue = await list();
    const { next, changed } = patchItemOp<J>(queue, id, (item) => ({
      ...item,
      status: "cancelled",
      finishedAt: Date.now(),
    }));
    if (changed) await store.save(next);
  }

  async function resetRunningToPending(): Promise<void> {
    const queue = await list();
    const { next, changed } = resetRunningOp<J>(queue);
    if (changed) await store.save(next);
  }

  async function removeItem(id: string): Promise<void> {
    const queue = await list();
    const { next, changed } = removeOp<J>(queue, id);
    if (changed) await store.save(next);
  }

  async function retryItem(id: string): Promise<void> {
    const queue = await list();
    const { next, changed } = patchItemOp<J>(queue, id, (item) => ({
      ...item,
      status: "pending",
      startedAt: undefined,
      finishedAt: undefined,
      error: undefined,
      output: undefined,
    }));
    if (changed) await store.save(next);
  }

  // `bindOutput` attaches a side-channel correlation token (string) to a
  // running item without changing its status. The queue can't reach into
  // `J` to mutate it (the substrate is domain-agnostic), so callers that
  // need to thread a backend id / URL / trace id through the lifecycle
  // route it here. Consumers needing structured payloads should persist
  // them in their own store and put the foreign-key string in `output`.
  async function bindOutput(id: string, value: string): Promise<void> {
    const queue = await list();
    const { next, changed } = patchItemOp<J>(queue, id, (item) => ({
      ...item,
      output: value,
    }));
    if (changed) await store.save(next);
  }

  return {
    enqueue,
    claimNext,
    markDone,
    markFailed,
    markCancelled,
    resetRunningToPending,
    removeItem,
    retryItem,
    bindOutput,
    list,
  };
}

/** The types of a work queue. A type-only namespace: no value lives here (ADR 0047, R3 and R4). */
export declare namespace workQueue {
  /**
   * Where a queue item is in its lifecycle: `pending`, `running`, `done`,
   * `failed` or `cancelled`.
   */
  type ItemStatus = "pending" | "running" | "done" | "failed" | "cancelled";

  /**
   * A single queue entry. Every field is `readonly`: a persisted slice is
   * immutable, so a transition returns a NEW item (the ops always spread —
   * `{ ...item, status: … }`) rather than mutating in place. This type-enforces
   * the durability invariant the consumers already honor by convention, and
   * keeps a slice round-trippable through JSON unchanged across a reload.
   */
  interface Item<J> {
    readonly id: string;
    readonly status: ItemStatus;
    readonly input: J;
    readonly enqueuedAt: number;
    readonly startedAt?: number;
    readonly finishedAt?: number;
    readonly output?: string;
    readonly error?: string;
  }

  /** What `workQueue(store)` returns: the queue's verbs over one `Store`. */
  interface Queue<J> {
    /** Every item in the queue, in the order it was enqueued. */
    list(): Promise<Item<J>[]>;
    /** Append `input` as a new `pending` item and return it. */
    enqueue(input: J): Promise<Item<J>>;
    /**
     * Claim the first `pending` item: flip it to `running` and stamp
     * `startedAt`. Resolves `null` when nothing is pending.
     */
    claimNext(): Promise<Item<J> | null>;
    /** Done items leave the queue. An unknown `id` changes nothing. */
    markDone(id: string): Promise<void>;
    /** Stamp the item `failed`, with `finishedAt` and `error`. */
    markFailed(id: string, error: string): Promise<void>;
    /** Stamp the item `cancelled`, with `finishedAt`. */
    markCancelled(id: string): Promise<void>;
    /**
     * Send the item back to `pending`, with `startedAt`, `finishedAt`, `error`
     * and `output` cleared.
     */
    retryItem(id: string): Promise<void>;
    /**
     * Flip every `running` item back to `pending`, clearing `startedAt`. Call
     * it at boot: whatever was running when the process went away is not
     * running now.
     */
    resetRunningToPending(): Promise<void>;
    /** Hard-delete the item, whatever its status. */
    removeItem(id: string): Promise<void>;
    /**
     * Attach a side-channel correlation token (a backend id, URL or trace id)
     * to an item without changing its status.
     */
    bindOutput(id: string, value: string): Promise<void>;
  }
}

/**
 * Internal short name of `workQueue.ItemStatus`, for the compositions that own
 * a queue slice (`saga`, `fan-out`, `monitored-run`, `idempotent-intake`). Not
 * public: the one name a consumer sees is `workQueue.ItemStatus`.
 */
export type QueueItemStatus = workQueue.ItemStatus;

/**
 * Internal short name of `workQueue.Item`, for the compositions that own a
 * queue slice. Not public: the one name a consumer sees is `workQueue.Item`.
 */
export type QueueItem<I> = workQueue.Item<I>;

/**
 * Caller-facing enqueue payload. Just `I` today — kept named so future
 * variants (priority, deferUntil, …) can grow without breaking callers. Not
 * public: `workQueue(store).enqueue` takes the payload itself.
 */
export type EnqueueInput<I> = I;
