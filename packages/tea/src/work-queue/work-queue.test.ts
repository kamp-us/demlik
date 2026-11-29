/**
 * The barrel of `@demlik/tea/work-queue` exports ONE thing, `workQueue` (ADR
 * 0047, slice S1), and the twelve names it carried before are gone. A pin for
 * this barrel only: the repo has no export pin, and this adds none.
 *
 * The compile-time half is `work-queue.test-d.ts`; the user's job on the queue
 * is `examples/work-queue-fleet.ts`, run by `src/examples-work-queue-fleet.test.ts`.
 */

import { describe, expect, it } from "vitest";
import { memoryStore } from "../mem";
import * as barrel from "./index";
import { workQueue } from "./index";

const OLD_NAMES = [
  "claimNextOp",
  "createQueue",
  "EnqueueInput",
  "enqueueOp",
  "markDoneOp",
  "patchItemOp",
  "queueAdapter",
  "QueueAdapter",
  "QueueItem",
  "QueueItemStatus",
  "removeOp",
  "resetRunningOp",
] as const;

describe("@demlik/tea/work-queue — one concept, one export", () => {
  it("exports workQueue and nothing else", () => {
    expect(Object.keys(barrel)).toEqual(["workQueue"]);
  });

  it("no longer exports any of the twelve old names", () => {
    for (const name of OLD_NAMES) expect(barrel).not.toHaveProperty(name);
  });

  it("carries no value on the workQueue namespace: the types are type-only", () => {
    // `workQueue` is a function and nothing hangs off it at run time; its
    // verbs are the members of the queue it returns.
    expect(typeof workQueue).toBe("function");
    expect(Object.keys(workQueue)).toEqual([]);
  });

  it("returns a queue whose members are today's createQueue members", async () => {
    const queue = workQueue<string>(memoryStore<workQueue.Item<string>[]>());
    expect(Object.keys(queue).sort()).toEqual(
      [
        "bindOutput",
        "claimNext",
        "enqueue",
        "list",
        "markCancelled",
        "markDone",
        "markFailed",
        "removeItem",
        "resetRunningToPending",
        "retryItem",
      ].sort(),
    );
    const item = await queue.enqueue("a");
    expect(await queue.list()).toEqual([item]);
  });
});
