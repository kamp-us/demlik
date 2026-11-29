---
"@demlik/tea": minor
---

**Breaking:** `@demlik/tea/work-queue` exports one thing, `workQueue`, and the twelve names it carried are gone ([ADR 0047](https://github.com/kamp-us/demlik/blob/main/.decisions/0047-one-concept-one-export.md)). `workQueue(store)` builds the queue, its verbs are the members of what it returns, and its types ride on it as a type-only namespace. A queue's verbs are the same ten as before: `enqueue`, `claimNext`, `markDone`, `markFailed`, `markCancelled`, `retryItem`, `resetRunningToPending`, `removeItem`, `list` and `bindOutput`.

- `createQueue(store)` is `workQueue(store)`.
- `QueueItem<I>` is `workQueue.Item<I>`.
- `QueueItemStatus` is `workQueue.ItemStatus`.
- The type of the object `createQueue` returned is now named: `workQueue.Queue<J>`.
- `EnqueueInput<I>` is gone: it was `I`, and `enqueue` takes the payload itself.
- `enqueueOp`, `claimNextOp`, `markDoneOp`, `patchItemOp`, `removeOp` and `resetRunningOp` are internal. Call the queue's verbs instead: `q.enqueue`, `q.claimNext`, `q.markDone`, `q.markFailed`, `q.markCancelled`, `q.retryItem`, `q.bindOutput`, `q.removeItem` and `q.resetRunningToPending`.
- The states that hold queue items (`SagaState`, `FanOutState`, `MonitoredRunState` and `IntakeState`) hold `workQueue.Item<I>`, where they held `QueueItem<I>`. The fields are the same; their declarations, and the declarations of the types that reach them (`AgentState`, `EndedRun`, `AgentHost`, `ClassifyBatchState`, `createIntake`), show the new name.
- `queueAdapter` and `QueueAdapter<I>` are internal. They were the verb seam tea's own compositions fold a queue slice through, and no consumer or guide used them.

Before:

```ts
import { createQueue, type QueueItem } from "@demlik/tea/work-queue";

const queue = createQueue<Job>(store); // store: Store<QueueItem<Job>[]>
```

After:

```ts
import { workQueue } from "@demlik/tea/work-queue";

const queue = workQueue<Job>(store); // store: Store<workQueue.Item<Job>[]>
```
