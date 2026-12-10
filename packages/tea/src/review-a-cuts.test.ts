import { expect, it, vi } from "vitest";
import {
  resilientFetch,
  startResilientFetch,
} from "../examples/resilient-fetch";
import { diffState, toMermaid } from "./devtools";
import { Cmd, defineMachine, replay } from "./index";
import { replayTrace } from "./persistence";
import { desiredSub, desiredSubs } from "./pure/core";

const rng = vi.hoisted(() => vi.spyOn(Math, "random"));
const ctx = { http: async () => "" };

it("replays the same retry deadline from the same messages", () => {
  const fold = () =>
    replay(resilientFetch, {
      ctx,
      msgs: [
        { _tag: "fetch", url: "/feed", at: 0 },
        { _tag: "fetch_err", request: 1, error: "503", at: 10 },
      ],
    }).state.retryAtMs;
  try {
    rng.mockReturnValue(0.25);
    const first = fold();
    rng.mockReturnValue(0.75);
    expect(fold()).toBe(first);
  } finally {
    rng.mockRestore();
  }
});

it("ignores stale successes and failures across three same-URL fetches", () => {
  const { state } = replay(resilientFetch, {
    ctx,
    msgs: [
      { _tag: "fetch", url: "/feed", at: 0 },
      { _tag: "fetch", url: "/feed", at: 1 },
      { _tag: "fetch", url: "/feed", at: 2 },
      { _tag: "fetch_err", request: 2, error: "old", at: 3 },
      { _tag: "fetch_ok", request: 1, body: "old", at: 4 },
      { _tag: "fetch_ok", request: 3, body: "new", at: 5 },
    ],
  });
  expect(state.body).toBe("new");
});

it("ignores the old retry timer while a new retry is waiting", () => {
  const first = replay(resilientFetch, {
    ctx,
    msgs: [
      { _tag: "fetch", url: "/a", at: 0 },
      { _tag: "fetch_err", request: 1, error: "503", at: 1 },
    ],
  }).state;
  const { state } = replay(resilientFetch, {
    ctx,
    msgs: [
      { _tag: "fetch", url: "/a", at: 0 },
      { _tag: "fetch_err", request: 1, error: "503", at: 1 },
      { _tag: "fetch", url: "/b", at: 1000 },
      { _tag: "fetch_err", request: 2, error: "503", at: 1001 },
      { _tag: "retry_due", request: 1, atMs: first.retryAtMs },
    ],
  });
  expect(state.phase).toBe("waiting_retry");
});

it("resumes a waiting retry from a snapshot and ignores duplicate deliveries", () => {
  const waiting = replay(resilientFetch, {
    ctx,
    msgs: [
      { _tag: "fetch", url: "/feed", at: 0 },
      { _tag: "fetch_err", request: 1, error: "503", at: 10 },
    ],
  });
  const [timer] = waiting.subs;
  if (timer?._tag !== "timer") throw new Error("missing retry timer");

  const resumed = replay(resilientFetch, {
    ctx,
    loaded: { ...waiting.state },
    msgs: [
      timer.deps.msg,
      timer.deps.msg,
      { _tag: "fetch_err" as const, request: 1, error: "duplicate", at: 20 },
      { _tag: "fetch_ok" as const, request: 2, body: "recovered", at: 30 },
    ],
  });
  expect(resumed.cmds).toEqual([
    { _tag: "do_fetch", url: "/feed", request: 2 },
  ]);
  expect(resumed.state).toMatchObject({
    phase: "succeeded",
    body: "recovered",
  });
  expect(resumed.subs).toEqual([]);
});

it("sends a resolved HTTP 503 into backoff", async () => {
  vi.stubGlobal(
    "fetch",
    async () => new Response("Unavailable", { status: 503 }),
  );
  const runtime = startResilientFetch();
  try {
    const live = await runtime.ready;
    await live.dispatch({ _tag: "fetch", url: "/feed", at: 0 });
    expect(live.getState().phase).toBe("waiting_retry");
  } finally {
    await runtime.stop();
    vi.unstubAllGlobals();
  }
});

it.each([
  {
    expected: ["a", "b"],
    actual: ["a", "b", "c", "d"],
    path: "state.items[2]",
  },
  { expected: ["a", "b", "c"], actual: ["a"], path: "state.items[1]" },
  { expected: ["a"], actual: ["a", undefined], path: "state.items[1]" },
])("locates a replay divergence at $path after an array changes length", ({
  expected,
  actual,
  path,
}) => {
  const cart = defineMachine({
    types: {
      model: {} as { items: (string | undefined)[] },
      msg: {} as { _tag: "replace"; items: (string | undefined)[] },
    },
    init: (loaded) => [loaded ?? { items: [] }, Cmd.none],
    update: { replace: (_s, m) => [{ items: m.items }, Cmd.none] },
  });
  const result = replayTrace(cart, {
    loaded: { items: expected },
    msgs: [{ _tag: "replace" as const, items: actual }],
    finalState: { items: expected },
  });
  expect(result.divergence?.path).toBe(path);
  expect(diffState(result.expected, result.actual)[0]?.path).toBe(path);
});

it("keeps similarly spelled state tags distinct in a diagram", () => {
  type State =
    | { _tag: "in-review" }
    | { _tag: "in_review" }
    | { _tag: "in_review_2" };
  const machine = defineMachine({
    types: { model: {} as State, msg: {} as { _tag: "advance" } },
    init: (loaded) => [loaded ?? { _tag: "in-review" }, Cmd.none],
    update: {
      "in-review": { advance: (_s) => [{ _tag: "in_review" }, Cmd.none] },
      in_review: { advance: (_s) => [{ _tag: "in_review_2" }, Cmd.none] },
      in_review_2: { advance: (s) => [s, Cmd.none] },
    },
  });
  const diagram = toMermaid(machine, {
    samples: {
      states: {
        "in-review": { _tag: "in-review" },
        in_review: { _tag: "in_review" },
      },
      ctx: undefined,
      msgs: { advance: { _tag: "advance" } },
    },
  });
  expect(diagram).toContain("[*] --> in_review\n");
  expect(diagram).toContain("in_review --> in_review_2 : advance\n");
  expect(diagram).toContain("in_review_2 --> in_review_2_2 : advance\n");
});

it("derives the same signed-zero dependency that the live engine starts", () => {
  const subs = [
    { _tag: "sample", deps: () => ({ delta: -0 }) },
    { _tag: "sample", deps: () => ({ delta: 0 }) },
  ];
  const live = new Map();
  for (const entry of subs) {
    const sub = desiredSub(entry, {});
    if (sub !== null) live.set(sub.id, sub);
  }
  expect([...desiredSubs({ subs }, {}).values()]).toEqual([...live.values()]);
});
