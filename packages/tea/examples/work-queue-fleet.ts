// Three workers drain a queue of 25 jobs through the one export,
// `workQueue(store)`. Some jobs fail once and are retried, one is cancelled,
// and halfway through the process "restarts": whatever the workers held is
// `running` in the store and no worker holds it any more, so the fleet calls
// `resetRunningToPending()` and the jobs go back in line.
//
// The fleet records what happened as events and judges nothing; the test beside
// it (`src/examples-work-queue-fleet.test.ts`) reads the events and the final
// queue and decides whether the queue did its job.
import { memoryStore } from "@demlik/tea/mem";
import { workQueue } from "@demlik/tea/work-queue";

export interface Job {
  readonly name: string;
  /** Fails its first attempt, as a flaky upstream would. */
  readonly flaky: boolean;
}

export type FleetEvent =
  | {
      readonly kind: "claimed" | "done" | "failed" | "cancelled";
      readonly round: number;
      readonly worker: number;
      readonly id: string;
      readonly name: string;
    }
  | {
      readonly kind: "retried";
      readonly round: number;
      readonly id: string;
      readonly name: string;
    }
  | {
      readonly kind: "restart";
      readonly round: number;
      readonly interrupted: number;
    };

export interface Fleet {
  readonly events: readonly FleetEvent[];
  /** The queue as the store holds it when the fleet stops. */
  readonly final: workQueue.Item<Job>[];
}

export const WORKERS = 3;
export const CANCELLED_JOB = "job-07";

/** 25 jobs: every fifth one is flaky, and `job-07` will be cancelled. */
export const jobs: readonly Job[] = Array.from({ length: 25 }, (_, i) => ({
  name: `job-${String(i).padStart(2, "0")}`,
  flaky: i % 5 === 0,
}));

const MAX_ROUNDS = 100;
const RESTART_AFTER_DONE = 8;

const countByStatus = (
  items: readonly workQueue.Item<Job>[],
  status: workQueue.ItemStatus,
): number => items.filter((item) => item.status === status).length;

export async function runFleet(): Promise<Fleet> {
  const queue = workQueue<Job>(memoryStore<workQueue.Item<Job>[]>());
  for (const job of jobs) await queue.enqueue(job);

  const events: FleetEvent[] = [];
  const held: (workQueue.Item<Job> | null)[] = Array.from(
    { length: WORKERS },
    () => null,
  );
  const attempts = new Map<string, number>();
  let done = 0;
  let restarted = false;

  for (let round = 1; round <= MAX_ROUNDS; round++) {
    // Each worker takes a turn: an idle one claims, a busy one finishes.
    for (let worker = 0; worker < WORKERS; worker++) {
      const item = held[worker] ?? null;
      if (item === null) {
        const claimed = await queue.claimNext();
        if (claimed === null) continue;
        held[worker] = claimed;
        attempts.set(claimed.id, (attempts.get(claimed.id) ?? 0) + 1);
        events.push({
          kind: "claimed",
          round,
          worker,
          id: claimed.id,
          name: claimed.input.name,
        });
        continue;
      }
      held[worker] = null;
      const { id } = item;
      const { name, flaky } = item.input;
      if (name === CANCELLED_JOB) {
        await queue.markCancelled(id);
        events.push({ kind: "cancelled", round, worker, id, name });
      } else if (flaky && attempts.get(id) === 1) {
        await queue.markFailed(id, "upstream timed out");
        events.push({ kind: "failed", round, worker, id, name });
      } else {
        await queue.markDone(id);
        done += 1;
        events.push({ kind: "done", round, worker, id, name });
      }
    }

    // The operator sends every failed job back to the line.
    for (const item of await queue.list()) {
      if (item.status !== "failed") continue;
      await queue.retryItem(item.id);
      events.push({
        kind: "retried",
        round,
        id: item.id,
        name: item.input.name,
      });
    }

    // Once, halfway: the process restarts while workers hold jobs.
    const interrupted = held.filter((item) => item !== null).length;
    if (!restarted && done >= RESTART_AFTER_DONE && interrupted > 0) {
      held.fill(null);
      await queue.resetRunningToPending();
      restarted = true;
      events.push({ kind: "restart", round, interrupted });
    }

    const items = await queue.list();
    const live =
      countByStatus(items, "pending") + countByStatus(items, "running");
    if (live === 0 && held.every((item) => item === null)) {
      return { events, final: items };
    }
  }
  throw new Error(`the fleet did not drain in ${MAX_ROUNDS} rounds`);
}
