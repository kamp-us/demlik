/**
 * `deferredGateway` and the durable carrier over it, for a reply that arrives BEFORE the call is awaited.
 *
 * A Durable Object that restarts mid-call loses its waiters. The hands still hold the reply of the call
 * that was in flight, and the first request after the restart can carry it, before the machine has been
 * replayed to that call and has awaited it again. The gateway keeps that reply for the first await of the
 * call, so the replay finds its answer instead of waiting for a second one that never comes.
 */

import { describe, expect, it, vi } from "vitest";
import { pendingEffectsLedger } from "../internal/persistence/durable-log/durable-effects";
import { deferredGateway, durableCommandCarrier } from "./deferred-gateway";
import { stepHost } from "./step-host";

const LONG = 1_000_000;

describe("deferredGateway — a reply before the call is awaited", () => {
  it("is kept for the first await of the call, which does not send the call again", async () => {
    const gateway = deferredGateway<string>();
    const send = vi.fn();

    gateway.settle("c1", "early");
    expect(gateway.held()).toEqual(["c1"]);

    await expect(gateway.await("c1", send, LONG)).resolves.toBe("early");
    expect(send).not.toHaveBeenCalled();
    expect(gateway.inFlight()).toEqual([]);
    expect(gateway.held()).toEqual([]);
  });

  it("is taken once: a second await of the call waits for a new reply", async () => {
    const gateway = deferredGateway<string>();
    gateway.settle("c1", "early");
    await gateway.await("c1", () => {}, LONG);

    const send = vi.fn();
    const again = gateway.await("c1", send, LONG);
    expect(send).toHaveBeenCalledTimes(1);
    gateway.settle("c1", "second");
    await expect(again).resolves.toBe("second");
  });

  it("keeps a reply whose value is undefined", async () => {
    const gateway = deferredGateway<undefined>();
    const send = vi.fn();
    gateway.settle("c1", undefined);

    await expect(gateway.await("c1", send, LONG)).resolves.toBeUndefined();
    expect(send).not.toHaveBeenCalled();
  });

  it("does not keep a second reply for a call that was answered", async () => {
    const gateway = deferredGateway<string>();
    const answered = gateway.await("c1", () => {}, LONG);
    gateway.settle("c1", "first");
    await answered;

    gateway.settle("c1", "duplicate");

    const send = vi.fn();
    const again = gateway.await("c1", send, LONG);
    expect(send).toHaveBeenCalledTimes(1);
    gateway.settle("c1", "next");
    await expect(again).resolves.toBe("next");
  });

  it("does not keep a reply for a call that failed or ran past its deadline", async () => {
    vi.useFakeTimers();
    try {
      const gateway = deferredGateway<string>();
      const failed = gateway.await("failed", () => {}, LONG);
      failed.catch(() => {});
      gateway.fail("failed", "stopped");
      const late = gateway.await("late", () => {}, 10);
      late.catch(() => {});
      await vi.advanceTimersByTimeAsync(10);

      gateway.settle("failed", "after the failure");
      gateway.settle("late", "after the deadline");

      const sent: string[] = [];
      void gateway.await("failed", () => sent.push("failed"), LONG);
      void gateway.await("late", () => sent.push("late"), LONG);
      expect(sent).toEqual(["failed", "late"]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a stepHost over a deferredGateway — a result before the replay awaits it", () => {
  // The engine of a restarted object: the posted result settles the gateway, and the next step is the
  // call the replay has put on offer, if it has.
  function restarted() {
    const gateway = deferredGateway<string>();
    let offer: { callId: string; tool: string; input: string } | null = null;
    const host = stepHost<string, string, string>(
      { storage: { setAlarm: () => {} } },
      {
        tokenFor: () => "token",
        resume: (_runId, posted) =>
          gateway.settle(posted.callId, posted.result),
        nextStep: () => offer,
        terminalOutput: () => "done",
      },
    );
    // The replay reaches the call: it awaits the result and offers the call only when none is held.
    const replay = (callId: string) =>
      gateway.await(
        callId,
        () => {
          offer = { callId, tool: "click", input: "e1" };
        },
        LONG,
      );
    return { host, replay, offer: () => offer };
  }
  const request = (callId: string) => ({
    token: "token",
    runId: "run",
    posted: { callId, result: `result of ${callId}` },
  });

  it("answers the replay's await, and the call is not offered to the hands again", async () => {
    const { host, replay, offer } = restarted();

    const first = await host.handle(request("c1"), 1);
    expect(first).toEqual({
      status: 200,
      body: { done: true, output: "done" },
    });

    await expect(replay("c1")).resolves.toBe("result of c1");
    expect(offer()).toBeNull();
  });

  it("answers the replay's await when it was already waiting, as before", async () => {
    const { host, replay } = restarted();
    const answered = replay("c1");

    await host.handle(request("c1"), 1);

    await expect(answered).resolves.toBe("result of c1");
  });
});

describe("durableCommandCarrier — a reply before the call is awaited", () => {
  type Owed = { callId: string };
  const survivor = {
    _tag: "effect_owed" as const,
    id: 1,
    effect: { callId: "c1" },
  };
  function carrierOver(
    events: Parameters<typeof pendingEffectsLedger<Owed>>[0],
  ) {
    const recorder = pendingEffectsLedger<Owed>(events);
    const log: unknown[] = [];
    const carrier = durableCommandCarrier(deferredGateway<string>(), recorder, {
      recordOwed: (_callId, event) => log.push(event),
      recordConfirmed: (_callId, event) => log.push(event),
    });
    return { carrier, recorder, log };
  }

  it("is kept for the call's first await, and the call is not owed afterwards", async () => {
    const { carrier, recorder } = carrierOver(undefined);
    const send = vi.fn();

    carrier.settle("c1", "early");

    await expect(carrier.await("c1", send, LONG)).resolves.toBe("early");
    expect(send).not.toHaveBeenCalled();
    expect(recorder.surviving()).toEqual([]);
  });

  it("confirms the call a woken carrier still owed, and does not owe it a second time", async () => {
    const { carrier, recorder, log } = carrierOver({ events: [survivor] });
    expect(recorder.surviving().map((owed) => owed.effect.callId)).toEqual([
      "c1",
    ]);

    carrier.settle("c1", "early");
    await expect(carrier.await("c1", () => {}, LONG)).resolves.toBe("early");

    expect(recorder.surviving()).toEqual([]);
    expect(
      log.filter((event) => (event as { _tag: string })._tag === "effect_owed"),
    ).toEqual([]);
  });

  it("does not owe a call a second time when a woken carrier awaits it again", () => {
    const { carrier, recorder } = carrierOver({ events: [survivor] });

    void carrier.await("c1", () => {}, LONG);

    expect(recorder.surviving()).toHaveLength(1);
  });
});
