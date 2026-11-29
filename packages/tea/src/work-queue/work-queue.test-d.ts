// Type-level test for the one export of `@demlik/tea/work-queue` (ADR 0047, S1).
// Compiled by `pnpm typecheck` (tsc over `src/**`, which INCLUDES `*.test-d.ts`).
// No runtime assertions: each `@ts-expect-error` MUST sit on a line that
// genuinely fails to type-check, and every line without one must compile.
//
// The contract: `workQueue(store)` builds the queue; its types ride on it as a
// type-only namespace — `workQueue.Item<J>`, `workQueue.ItemStatus` and
// `workQueue.Queue<J>` — and the twelve old names are gone from the barrel.

import { memoryStore } from "../mem";
import {
  // @ts-expect-error `createQueue` is `workQueue` now.
  createQueue,
  // @ts-expect-error `QueueItem` is `workQueue.Item`.
  type QueueItem,
  workQueue,
} from "./index";

// `workQueue.Item<number>` resolves to the item record, `readonly` all through.
const item: workQueue.Item<number> = {
  id: "q1",
  status: "pending",
  input: 7,
  enqueuedAt: 0,
};
const input: number = item.input;
const status: workQueue.ItemStatus = item.status;
void input;
void status;

// @ts-expect-error `done` is a status, `finished` is not.
const unknownStatus: workQueue.ItemStatus = "finished";
void unknownStatus;

// @ts-expect-error a field of an item is `readonly`.
item.status = "running";

// A Job-typed queue: the store, the queue and every item agree on `Job`.
interface Job {
  readonly name: string;
}
const store = memoryStore<workQueue.Item<Job>[]>();
const queue: workQueue.Queue<Job> = workQueue<Job>(store);

async function drain(): Promise<workQueue.Item<Job>[]> {
  const queued: workQueue.Item<Job> = await queue.enqueue({ name: "resize" });
  const claimed: workQueue.Item<Job> | null = await queue.claimNext();
  await queue.markDone(queued.id);
  await queue.markFailed(queued.id, "boom");
  await queue.markCancelled(queued.id);
  await queue.retryItem(queued.id);
  await queue.resetRunningToPending();
  await queue.removeItem(queued.id);
  await queue.bindOutput(queued.id, "trace-1");
  void claimed;
  return queue.list();
}
void drain;

// @ts-expect-error the payload must be a `Job`.
void queue.enqueue({ title: "resize" });

// @ts-expect-error a queue of `Job` does not take a store of numbers.
workQueue<Job>(memoryStore<workQueue.Item<number>[]>());

void createQueue;
const gone: QueueItem<number> | undefined = undefined;
void gone;
