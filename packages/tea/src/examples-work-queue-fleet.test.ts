/**
 * `examples/work-queue-fleet.ts` is the user's job on the work queue (ADR 0047,
 * slice S1): 25 jobs, three workers taking turns, some jobs failed then retried,
 * one cancelled, and a restart that resets the running jobs to pending.
 *
 * `pnpm typecheck:consumers` proves the example compiles against `dist` through
 * `workQueue` alone. This test runs it and reads the events and the final queue
 * for the outcome the user cares about: every job done or cancelled, and no job
 * claimed twice while it was running.
 */

import { describe, expect, it } from "vitest";
import {
  CANCELLED_JOB,
  type FleetEvent,
  jobs,
  runFleet,
  WORKERS,
} from "../examples/work-queue-fleet";

/** Replay the events: which ids were running at once, and what broke the rules. */
function replay(events: readonly FleetEvent[]) {
  const running = new Set<string>();
  const claimedWhileRunning: string[] = [];
  const finishedWhileNotRunning: string[] = [];
  let peak = 0;
  for (const event of events) {
    if (event.kind === "claimed") {
      if (running.has(event.id)) claimedWhileRunning.push(event.name);
      running.add(event.id);
      peak = Math.max(peak, running.size);
    } else if (
      event.kind === "done" ||
      event.kind === "failed" ||
      event.kind === "cancelled"
    ) {
      if (!running.delete(event.id)) finishedWhileNotRunning.push(event.name);
    } else if (event.kind === "restart") {
      running.clear();
    }
  }
  return { claimedWhileRunning, finishedWhileNotRunning, peak };
}

const namesOf = (events: readonly FleetEvent[], kind: FleetEvent["kind"]) =>
  events.flatMap((e) => (e.kind === kind && "name" in e ? [e.name] : []));

describe("examples/work-queue-fleet.ts — 25 jobs, 3 workers", () => {
  it("ends with every job done or cancelled", async () => {
    const { events, final } = await runFleet();
    const done = new Set(namesOf(events, "done"));
    const cancelled = new Set(namesOf(events, "cancelled"));

    expect(jobs).toHaveLength(25);
    expect([...cancelled]).toEqual([CANCELLED_JOB]);
    expect(done.size + cancelled.size).toBe(25);
    for (const job of jobs) {
      expect(done.has(job.name) || cancelled.has(job.name)).toBe(true);
    }
    // A job that is done leaves the queue; what stays is the cancelled one.
    expect(final.map((item) => [item.input.name, item.status])).toEqual([
      [CANCELLED_JOB, "cancelled"],
    ]);
  });

  it("never claims a job twice while it is running", async () => {
    const { events } = await runFleet();
    const { claimedWhileRunning, finishedWhileNotRunning, peak } =
      replay(events);
    expect(claimedWhileRunning).toEqual([]);
    expect(finishedWhileNotRunning).toEqual([]);
    expect(peak).toBe(WORKERS);
  });

  it("retries a failed job until it is done", async () => {
    const { events } = await runFleet();
    const failed = namesOf(events, "failed");
    expect(failed.length).toBeGreaterThan(0);
    for (const name of failed) {
      const at = (kind: FleetEvent["kind"], after: number) =>
        events.findIndex(
          (e, i) =>
            i > after && e.kind === kind && "name" in e && e.name === name,
        );
      const failedAt = at("failed", -1);
      const retriedAt = at("retried", failedAt);
      const doneAt = at("done", retriedAt);
      expect(failedAt).toBeGreaterThanOrEqual(0);
      expect(retriedAt).toBeGreaterThan(failedAt);
      expect(doneAt).toBeGreaterThan(retriedAt);
    }
  });

  it("puts the jobs a restart interrupted back in line, and runs them again", async () => {
    const { events } = await runFleet();
    const restarts = events.flatMap((e, i) =>
      e.kind === "restart" ? [{ at: i, interrupted: e.interrupted }] : [],
    );
    expect(restarts).toHaveLength(1);
    const [restart] = restarts;
    expect(restart?.interrupted).toBe(WORKERS);

    // The jobs running at the restart were claimed before it and claimed again after.
    const before = events.slice(0, restart?.at);
    const after = events.slice((restart?.at ?? 0) + 1);
    const settledBefore = new Set(
      before.flatMap((e) =>
        e.kind === "done" || e.kind === "failed" || e.kind === "cancelled"
          ? [e.id]
          : [],
      ),
    );
    const interrupted = before.flatMap((e) =>
      e.kind === "claimed" && !settledBefore.has(e.id) ? [e.id] : [],
    );
    expect(interrupted).toHaveLength(WORKERS);
    for (const id of interrupted) {
      expect(after.some((e) => e.kind === "claimed" && e.id === id)).toBe(true);
    }
  });
});
