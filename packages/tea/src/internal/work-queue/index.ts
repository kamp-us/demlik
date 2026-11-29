/**
 * internal/work-queue — substrate-agnostic work-queue lifecycle on `Store<S>`.
 *
 * One public concept, one internal seam:
 *   - `workQueue(store)` (this file) is the public concept — the in-process
 *     adapter. It binds the pure ops to an injected `Store` and runs
 *     `load → mutate → save` as one `update` per verb, one at a time. Its types
 *     ride on it (`workQueue.Item<J>`, `workQueue.ItemStatus`,
 *     `workQueue.Queue<J>`).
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

import {
  type FencedStore,
  isFencedStore,
  type Store,
  StoreConflictError,
} from "../../runtime-types";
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
 * What one operation decides about the list it was handed: the `next` list to
 * save, or `null` when nothing changed (so the store sees no write), and the
 * `result` its caller gets back.
 */
interface Change<J, R> {
  readonly next: workQueue.Item<J>[] | null;
  readonly result: R;
}

/** The ops' `{ next, changed }` as a {@link Change}: no change, no save. */
function ifChanged<J>({
  next,
  changed,
}: {
  readonly next: workQueue.Item<J>[];
  readonly changed: boolean;
}): Change<J, void> {
  return { next: changed ? next : null, result: undefined };
}

/** How many times a fenced `update` reads, changes and tries to swap before it gives up. */
const FENCED_ATTEMPTS = 8;

/**
 * Read a fenced store's queue with the version it was read at. The bytes go
 * through the same `restore` the unfenced read uses, so a queue the store holds
 * but cannot read throws `StoreRefusedError` and nothing is saved over it.
 */
async function restoreFenced<J>(
  store: FencedStore<workQueue.Item<J>[]>,
): Promise<{ list: workQueue.Item<J>[]; version: number }> {
  let version = 0;
  const saved = await restore({
    async load() {
      const read = await store.loadFenced();
      version = read.version;
      return read.raw;
    },
    migrate: (raw) => store.migrate(raw),
  });
  return { list: saved ?? [], version };
}

/**
 * One `change` over a fenced store: read the list and its version, change it,
 * and compare-and-swap the result in. When the swap is lost it reads again and
 * runs `change` again on the fresh list, up to {@link FENCED_ATTEMPTS} times,
 * then throws the last conflict.
 *
 * ADR 0017 (`.decisions/0017-fencing-is-an-optional-store-widening.md`) names
 * the fix: "The fix direction was never in doubt — a version plus a
 * compare-and-swap." And what a lost swap is: "A lost compare-and-swap throws
 * `StoreConflictError`" (its decision 3). `run` has no way to carry on after
 * that, so it stops. A queue does: its operation is a pure function of the list,
 * so running it again on the list the other writer left is the correct way to
 * continue, and nothing but a conflict is retried.
 */
async function updateFenced<J, R>(
  store: FencedStore<workQueue.Item<J>[]>,
  change: (list: workQueue.Item<J>[]) => Change<J, R>,
): Promise<R> {
  for (let attempt = 1; ; attempt++) {
    const { list, version } = await restoreFenced(store);
    const { next, result } = change(list);
    if (next === null) return result;
    try {
      await store.saveFenced(next, version);
      return result;
    } catch (error) {
      if (
        !(error instanceof StoreConflictError) ||
        attempt >= FENCED_ATTEMPTS
      ) {
        throw error;
      }
    }
  }
}

/**
 * A work queue bound to a `Store`: enqueue work, claim the next item, mark it
 * done, failed or cancelled, and reset whatever was running when the process
 * went away.
 *
 * Many workers can share one queue. Its operations run one after another, so
 * each job is claimed exactly once and no enqueue or status change is lost.
 * Over a fenced store (`{ fenced: true }` on `memoryStore` and `fileStore`) the
 * same holds across processes: a save that lost the compare-and-swap is retried
 * on the fresh list, up to 8 times, and then throws its `StoreConflictError`.
 * An unfenced store shared by several processes stays single-writer, as ADR 0017
 * states: pass `{ fenced: true }` to `memoryStore` or `fileStore` to share a queue
 * across processes.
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
  // The end of this queue's chain: the next operation starts when it settles.
  // A failed operation rejects its own caller, and the chain moves on.
  let tail: Promise<unknown> = Promise.resolve();

  // The one place a queue reads, changes and saves. Every verb, `list` too,
  // goes through it, so no two operations on this queue interleave their load
  // and their save. `Store<S>.load()` returns `unknown` (invariant 8 boundary):
  // the list is read through `restore` — the same one the substrate's `run()`
  // uses at boot — so a queue it cannot read throws `StoreRefusedError` and no
  // op saves over it.
  function update<R>(
    change: (list: workQueue.Item<J>[]) => Change<J, R>,
  ): Promise<R> {
    const run = tail.then(async () => {
      if (isFencedStore(store)) return updateFenced(store, change);
      const { next, result } = change((await restore(store)) ?? []);
      if (next !== null) await store.save(next);
      return result;
    });
    tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  function list(): Promise<workQueue.Item<J>[]> {
    return update((items) => ({ next: null, result: items }));
  }

  function enqueue(input: J): Promise<workQueue.Item<J>> {
    // One id per call, so a fenced retry saves the same item it first tried.
    const id = genId();
    return update((items) => {
      const { next, item } = enqueueOp<J>(items, input, Date.now(), id);
      return { next, result: item };
    });
  }

  function claimNext(): Promise<workQueue.Item<J> | null> {
    return update((items) => {
      const claim = claimNextOp<J>(items, Date.now());
      return claim === null
        ? { next: null, result: null }
        : { next: claim.next, result: claim.claimed };
    });
  }

  // `markDone` ignores the optional second arg by design: completed runs leave
  // the queue, and the consumer is expected to persist any output (auditId,
  // etc.) wherever those completed records belong. Kept in the signature for
  // call-site readability and forward-compat with `bindOutput`.
  function markDone(id: string): Promise<void> {
    return update((items) => ifChanged(markDoneOp<J>(items, id)));
  }

  function markFailed(id: string, error: string): Promise<void> {
    return update((items) =>
      ifChanged(
        patchItemOp<J>(items, id, (item) => ({
          ...item,
          status: "failed",
          finishedAt: Date.now(),
          error,
        })),
      ),
    );
  }

  function markCancelled(id: string): Promise<void> {
    return update((items) =>
      ifChanged(
        patchItemOp<J>(items, id, (item) => ({
          ...item,
          status: "cancelled",
          finishedAt: Date.now(),
        })),
      ),
    );
  }

  function resetRunningToPending(): Promise<void> {
    return update((items) => ifChanged(resetRunningOp<J>(items)));
  }

  function removeItem(id: string): Promise<void> {
    return update((items) => ifChanged(removeOp<J>(items, id)));
  }

  function retryItem(id: string): Promise<void> {
    return update((items) =>
      ifChanged(
        patchItemOp<J>(items, id, (item) => ({
          ...item,
          status: "pending",
          startedAt: undefined,
          finishedAt: undefined,
          error: undefined,
          output: undefined,
        })),
      ),
    );
  }

  // `bindOutput` attaches a side-channel correlation token (string) to a
  // running item without changing its status. The queue can't reach into
  // `J` to mutate it (the substrate is domain-agnostic), so callers that
  // need to thread a backend id / URL / trace id through the lifecycle
  // route it here. Consumers needing structured payloads should persist
  // them in their own store and put the foreign-key string in `output`.
  function bindOutput(id: string, value: string): Promise<void> {
    return update((items) =>
      ifChanged(
        patchItemOp<J>(items, id, (item) => ({
          ...item,
          output: value,
        })),
      ),
    );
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
