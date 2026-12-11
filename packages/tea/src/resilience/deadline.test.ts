/**
 * `@demlik/tea/resilience` exports ONE name for deadlines, `deadline` (ADR
 * 0047, slice S20), and the fifteen names it carried before are gone. The verbs
 * are its members; its types ride on it (`deadline.Sub`, `.Subs`, `.Exceeded`,
 * `.Opts`, `.Config`, ...). `@demlik/tea/agent` no longer re-exports the copies.
 *
 * The user's job: a machine holds five reminders at absolute times, scheduled
 * out of order, and arms them with `deadline` alone. Each fires exactly once,
 * in time order, as the clock passes it; a reminder that is removed before its
 * time never fires; and a host whose timer is not `setTimeout` plugs its own.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as agent from "../agent";
import { defineMachine } from "../index";
import { run } from "../promise";
import * as barrel from "./index";
import { deadline } from "./index";

const OLD_NAMES = [
  "ArmTimer",
  "deadlineExceeded",
  "DeadlineExceeded",
  "deadlineMsgType",
  "DeadlineMsgType",
  "DeadlineOpts",
  "deadlines",
  "deadlinesSub",
  "DeadlinesSub",
  "deadlineSub",
  "DeadlineSub",
  "nextTimer",
  "setTimeoutArmTimer",
  "subscribeDeadline",
  "subscribeWith",
  "ResilientCallDeadlineConfig",
  "DeadlineExceededError",
] as const;

// @ts-expect-error `DeadlinesSub` is `deadline.Subs`.
export type GoneSubs = barrel.DeadlinesSub;
// @ts-expect-error `DeadlineExceeded` is `deadline.Exceeded`.
export type GoneExceeded = barrel.DeadlineExceeded;
// @ts-expect-error `deadlineSub` is `deadline.sub`.
export const goneSub = barrel.deadlineSub;
// @ts-expect-error `subscribeDeadline` is `deadline.subscribe`.
export const goneSubscribe = barrel.subscribeDeadline;

describe("@demlik/tea/resilience — deadline is one export", () => {
  it("exports deadline and none of its old names", () => {
    expect(barrel).toHaveProperty("deadline");
    for (const name of OLD_NAMES) expect(barrel).not.toHaveProperty(name);
  });

  it("is no longer re-exported from @demlik/tea/agent", () => {
    for (const name of [
      "subscribeDeadline",
      "deadlineSub",
      "deadlinesSub",
      "DeadlineSub",
      "DeadlinesSub",
    ]) {
      expect(agent).not.toHaveProperty(name);
    }
  });

  it("carries the eight members and no value for a type", () => {
    expect(Object.keys(deadline).sort()).toEqual([
      "armTimer",
      "exceeded",
      "msgType",
      "nextTimer",
      "sub",
      "subs",
      "subscribe",
      "subscribeWith",
    ]);
  });

  it("names the Msg a deadline dispatches, bare or under a knob's name", () => {
    expect(deadline.msgType()).toBe("deadline_exceeded");
    expect(deadline.msgType("jev")).toBe("jev_deadline");
    expect(deadline.exceeded("a", 5)).toEqual({
      _tag: "deadline_exceeded",
      id: "a",
      atMs: 5,
    });
    expect(deadline.exceeded("a", 5, "jev")).toEqual({
      _tag: "jev_deadline",
      id: "a",
      atMs: 5,
    });
    const named: deadline.Opts<"jev"> = { name: "jev" };
    expect(deadline.sub("a", 5, named).name).toBe("jev");
  });
});

// The knob a resilient call takes, typed on the budget it configures.
export const knob: deadline.Config = { ms: 5_000 };

interface Reminder {
  readonly id: string;
  readonly atMs: number;
}
interface State {
  readonly due: readonly Reminder[];
  readonly fired: readonly string[];
}
type Msg =
  | { readonly _tag: "schedule"; readonly id: string; readonly atMs: number }
  | { readonly _tag: "cancel"; readonly id: string }
  | deadline.Exceeded;

const reminders = defineMachine({
  types: {
    model: {} as State,
    msg: {} as Msg,
    sub: {} as deadline.Subs,
  },
  init: (loaded) => [loaded ?? { due: [], fired: [] }, []],
  update: {
    schedule: (s, m) => [
      { ...s, due: [...s.due, { id: m.id, atMs: m.atMs }] },
      [],
    ],
    cancel: (s, m) => [{ ...s, due: s.due.filter((d) => d.id !== m.id) }, []],
    deadline_exceeded: (s, m) => [
      {
        due: s.due.filter((d) => d.id !== m.id),
        fired: [...s.fired, m.id],
      },
      [],
    ],
  },
  subs: [
    deadline.subs((s: State) => s.due.map((d) => deadline.sub(d.id, d.atMs))),
  ],
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("five reminders at absolute times", () => {
  it("fires each exactly once, in time order, as the clock passes it", async () => {
    const rt = await run(reminders, {
      subscribe: { deadline: deadline.subscribe },
    }).ready;
    // Scheduled out of order: the deadlines are absolute, not relative to the call.
    for (const [id, atMs] of [
      ["r3", 3_000],
      ["r1", 1_000],
      ["r5", 5_000],
      ["r2", 2_000],
      ["r4", 4_000],
    ] as const) {
      await rt.dispatch({ _tag: "schedule", id, atMs });
    }
    await vi.advanceTimersByTimeAsync(999);
    expect(rt.getState().fired).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(rt.getState().fired).toEqual(["r1"]);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(rt.getState().fired).toEqual(["r1", "r2", "r3", "r4", "r5"]);
    expect(rt.getState().due).toEqual([]);
    await rt.stop();
  });

  it("never fires a reminder that was removed before its time", async () => {
    const rt = await run(reminders, {
      subscribe: { deadline: deadline.subscribe },
    }).ready;
    for (const [id, atMs] of [
      ["r1", 1_000],
      ["r2", 2_000],
      ["r3", 3_000],
    ] as const) {
      await rt.dispatch({ _tag: "schedule", id, atMs });
    }
    await rt.dispatch({ _tag: "cancel", id: "r2" });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(rt.getState().fired).toEqual(["r1", "r3"]);
    await rt.stop();
  });

  it("arms on a host's own timer when setTimeout is the wrong backing", async () => {
    const armed = new Map<string, number>();
    const arm: deadline.ArmTimer<deadline.Exceeded> = (id, atMs) => {
      armed.set(id, atMs);
      return () => armed.delete(id);
    };
    const rt = await run(reminders, {
      subscribe: { deadline: deadline.subscribeWith(arm) },
    }).ready;
    await rt.dispatch({ _tag: "schedule", id: "a", atMs: 700 });
    await rt.dispatch({ _tag: "schedule", id: "b", atMs: 300 });
    expect(Object.fromEntries(armed)).toEqual({ a: 700, b: 300 });
    await vi.advanceTimersByTimeAsync(5_000);
    // No setTimeout backs it: nothing fires until the host does.
    expect(rt.getState().fired).toEqual([]);
    await rt.dispatch(deadline.exceeded("b", 300));
    expect(rt.getState().fired).toEqual(["b"]);
    expect([...armed.keys()]).toEqual(["a"]);
    await rt.stop();
  });

  it("hands the soonest of a list to the engine's timer, counted down from now", () => {
    const list = [
      deadline.sub("r3", 3_000),
      deadline.sub("r1", 1_000),
      deadline.sub("r2", 2_000),
    ];
    expect(deadline.nextTimer(list, 400)).toEqual({
      ms: 600,
      deadlineAtMs: 1_000,
      msg: deadline.exceeded("r1", 1_000),
    });
    expect(deadline.nextTimer(list, 5_000)?.ms).toBe(0);
    expect(deadline.nextTimer([], 0)).toBeNull();
  });
});
