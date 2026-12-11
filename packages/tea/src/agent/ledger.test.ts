import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { emptyLedger, isComplete, scatter, settle } from "./ledger";
import type { ToolCall, ToolOutcome } from "./types";

// ---------------------------------------------------------------------------
// The tool ledger: one turn's calls, scattered at most `concurrency` at a time.
// ---------------------------------------------------------------------------

const call = (callId: string): ToolCall => ({
  callId,
  name: "navigate",
  args: { id: callId },
});
const calls = (n: number) => Array.from({ length: n }, (_, i) => call(`c${i}`));
const ok: ToolOutcome<string> = { kind: "ok", result: "fine" };
const failed: ToolOutcome<string> = {
  kind: "error",
  _tag: "thrown",
  reason: "thrown",
};
const ids = (list: readonly ToolCall[]) => list.map((c) => c.callId);

describe("the tool ledger", () => {
  it("scatters up to the cap and holds the rest back", () => {
    const [ledger, launched] = scatter<string>(calls(5), 2);
    expect(ids(launched)).toEqual(["c0", "c1"]);
    expect(ids(ledger.running)).toEqual(["c0", "c1"]);
    expect(ids(ledger.pending)).toEqual(["c2", "c3", "c4"]);
    expect(isComplete(ledger)).toBe(false);
  });

  it("a cap below one still launches one, so a batch never wedges", () => {
    for (const cap of [0, -3, 0.4]) {
      const [ledger, launched] = scatter<string>(calls(3), cap);
      expect(ids(launched)).toEqual(["c0"]);
      expect(ids(ledger.pending)).toEqual(["c1", "c2"]);
    }
  });

  it("each settle frees a slot, which the next pending call takes", () => {
    const [start] = scatter<string>(calls(4), 2);
    const first = settle(start, call("c0"), ok, 2);
    expect(ids(first[1])).toEqual(["c2"]);
    expect(ids(first[0].running)).toEqual(["c1", "c2"]);
    expect(first[0].done).toEqual([{ item: call("c0"), result: ok }]);
    const second = settle(first[0], call("c1"), failed, 2);
    expect(ids(second[1])).toEqual(["c3"]);
    expect(second[0].failed).toEqual([{ item: call("c1"), error: failed }]);
  });

  it("is complete once the last call settles, in either outcome", () => {
    let [ledger] = scatter<string>(calls(3), 1);
    expect(isComplete(emptyLedger<string>())).toBe(true);
    for (const [i, outcome] of [ok, failed, ok].entries()) {
      expect(isComplete(ledger)).toBe(false);
      [ledger] = settle(ledger, call(`c${i}`), outcome, 1);
    }
    expect(isComplete(ledger)).toBe(true);
    expect(ledger.done).toHaveLength(2);
    expect(ledger.failed).toHaveLength(1);
  });

  it("a large batch drains in order, never above the cap, and keeps every call once", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 40 }),
        fc.integer({ min: 1, max: 8 }),
        fc.array(fc.boolean(), { minLength: 40, maxLength: 40 }),
        (n, cap, failures) => {
          const batch = calls(n);
          let [ledger, launched] = scatter<string>(batch, cap);
          const order = ids(launched);
          while (!isComplete(ledger)) {
            expect(ledger.running.length).toBeLessThanOrEqual(cap);
            const next = ledger.running[0] as ToolCall;
            const i = batch.indexOf(next);
            [ledger, launched] = settle(
              ledger,
              next,
              failures[i] ? failed : ok,
              cap,
            );
            order.push(...ids(launched));
          }
          expect(order).toEqual(ids(batch));
          expect(ledger.done.length + ledger.failed.length).toBe(n);
        },
      ),
    );
  });
});
