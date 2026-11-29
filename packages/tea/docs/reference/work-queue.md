# @demlik/tea/work-queue

> a substrate-agnostic work-queue lifecycle over `Store<S>`: enqueue, claim the next item, mark it done, failed or cancelled, and reset whatever was running when the process went away.

Tier: `battery`

```ts
import { … } from "@demlik/tea/work-queue";
```

## Exports (1)

| Symbol | Kind | Tier | Summary |
| --- | --- | --- | --- |
| [`workQueue`](#workQueue) | Function and namespace | battery | A work queue bound to a `Store`: enqueue work, claim the next item, mark it done, failed or cancelled, and reset whatever was running when the process went away. |

## Declarations

<a id="workQueue"></a>

### `workQueue`

```ts
function workQueue<J>(store: Store<workQueue.Item<J>[]>): workQueue.Queue<J>

namespace workQueue {
  /**
   * Where a queue item is in its lifecycle: `pending`, `running`, `done`,
   * `failed` or `cancelled`.
   */
  type ItemStatus = "cancelled" | "done" | "failed" | "pending" | "running"

  /**
   * A single queue entry. Every field is `readonly`: a persisted slice is
   * immutable, so a transition returns a NEW item (the ops always spread —
   * `{ ...item, status: … }`) rather than mutating in place. This type-enforces
   * the durability invariant the consumers already honor by convention, and
   * keeps a slice round-trippable through JSON unchanged across a reload.
   */
  interface Item<J> {
    readonly enqueuedAt: number;
    readonly error?: string;
    readonly finishedAt?: number;
    readonly id: string;
    readonly input: J;
    readonly output?: string;
    readonly startedAt?: number;
    readonly status: workQueue.ItemStatus;
  }

  /** What `workQueue(store)` returns: the queue's verbs over one `Store`. */
  interface Queue<J> {
    /**
     * Attach a side-channel correlation token (a backend id, URL or trace id)
     * to an item without changing its status.
     */
    bindOutput(id: string, value: string): Promise<void>;
    /**
     * Claim the first `pending` item: flip it to `running` and stamp
     * `startedAt`. Resolves `null` when nothing is pending.
     */
    claimNext(): Promise<workQueue.Item<J> | null>;
    /** Append `input` as a new `pending` item and return it. */
    enqueue(input: J): Promise<workQueue.Item<J>>;
    /** Every item in the queue, in the order it was enqueued. */
    list(): Promise<workQueue.Item<J>[]>;
    /** Stamp the item `cancelled`, with `finishedAt`. */
    markCancelled(id: string): Promise<void>;
    /** Done items leave the queue. An unknown `id` changes nothing. */
    markDone(id: string): Promise<void>;
    /** Stamp the item `failed`, with `finishedAt` and `error`. */
    markFailed(id: string, error: string): Promise<void>;
    /** Hard-delete the item, whatever its status. */
    removeItem(id: string): Promise<void>;
    /**
     * Flip every `running` item back to `pending`, clearing `startedAt`. Call
     * it at boot: whatever was running when the process went away is not
     * running now.
     */
    resetRunningToPending(): Promise<void>;
    /**
     * Send the item back to `pending`, with `startedAt`, `finishedAt`, `error`
     * and `output` cleared.
     */
    retryItem(id: string): Promise<void>;
  }
}
```
