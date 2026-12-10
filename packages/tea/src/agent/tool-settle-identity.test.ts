import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  applyCell,
  IdentityDropNotice,
  logState,
  StoreRefusedError,
} from "../index";
import { memoryJournal } from "../mem";
import { eventSourcedStore } from "../persistence";
import { run as runMachine } from "../promise";
import { createAgent } from "./create-agent";
import {
  answer,
  brainCmdOf,
  brainOk,
  type Driven,
  drive,
  type Msg,
  type SearchCmd,
  settledView,
  start,
  type Tools,
  toolCmdsOf,
  toolErr,
  toolOk,
  tools,
  unaddressedTool,
} from "./fixtures/by-hand";
import { type AgentTurn, status, type ToolCall } from "./index";

// ---------------------------------------------------------------------------
// A tool answer is for the turn that asked for it.
//
// The model names its tool calls, and nothing makes it name them uniquely
// across turns: a model may reuse an id, and some providers restart at
// `call_0` on every turn. A tool's answer is then matched to the call it
// belongs to by more than that id, or an answer left over from an earlier turn
// (a duplicate, or one that was re-fired by a cold wake and finished twice)
// settles the call of the same name in the turn that is in flight.
// ---------------------------------------------------------------------------

/** A turn that asks for `count` tools, named `call_0`, `call_1` ... as every turn does. */
const askAgain = (turn: number, count: number): AgentTurn => ({
  content: `turn ${turn}`,
  toolCalls: Array.from(
    { length: count },
    (_, i): ToolCall => ({
      callId: `call_${i}`,
      name: "search",
      args: { q: `${turn}:${i}` },
    }),
  ),
});

/** What the tool behind `cmd` answers: the turn and call it was asked about. */
const resultOf = (cmd: SearchCmd): string => `result ${cmd.args.q}`;

const records = (run: Driven) =>
  (run.state.conversation?.toolRecords ?? []).map((r) => ({
    turn: r.turn,
    callId: r.call.callId,
    outcome: r.outcome,
  }));

/** The run changed nothing and said nothing: no Cmd, no event, the same Model. */
function expectIgnored(run: Driven, msg: Msg): void {
  const before = settledView(run.state);
  const seen = run.seen.length;
  const sent = run.send(msg);
  expect(sent.cmds).toEqual([]);
  expect(sent.events).toEqual([]);
  expect(run.seen).toHaveLength(seen);
  expect(settledView(run.state)).toEqual(before);
}

it("refuses to replay a pre-upgrade three-tool turn and names its first unaddressed answer", async () => {
  const { agent } = drive({ toolConcurrency: 3 });
  const { machine, interpret, subscribe } = agent.toMachine();
  type State = ReturnType<typeof agent.init>;
  type Message = Parameters<NonNullable<typeof machine.identity>["ofMsg"]>[0];
  type Command = ReturnType<typeof machine.init>[1][number];
  const oldMachine = { ...machine, identity: undefined };
  const journal = memoryJournal();
  const open = () =>
    eventSourcedStore(journal, {
      state: z.custom<State>(),
      message: z.custom<Message>(),
      command: z.custom<Command>(),
      snapshotEvery: 100,
    });
  const store = open();
  let state = agent.init();
  await store.commitStep({ _tag: "birth", at: 0, state, cmds: [], timers: [] });
  const step = async (msg: Message, at: number, answerTo?: number) => {
    const id = String(at);
    const admission = await store.appendMessage({
      _tag: "message",
      at,
      id,
      msg,
      answerTo,
    });
    const [next, cmds] = applyCell<State, Message, Command>(
      oldMachine,
      state,
      msg,
    );
    state = next;
    const commit = await store.commitStep({
      _tag: "applied",
      sourceId: id,
      state,
      timers: [],
      cmds: cmds.map((cmd) => {
        if (cmd._tag !== "search") return cmd;
        const { id: _id, ...unaddressed } = cmd;
        return unaddressed;
      }),
    });
    return { seq: admission.entry.seq, owed: commit.owed };
  };
  const started = await step(
    { _tag: "agent_start", runId: "archived", at: 1 },
    1,
  );
  await store.checkpoint();
  const turn = await step(
    brainOk(
      brainCmdOf(started.owed.map(({ effect }) => effect)),
      askAgain(0, 3),
      2,
    ),
    2,
    started.owed[0]?.id,
  );
  expect(turn.owed).toHaveLength(3);
  expect(
    (await store.readLog()).snapshot?.state.conversation?.awaiting.kind,
  ).toBe("tools");

  const recorded = [];
  for (const [index, { effect, id }] of turn.owed.entries()) {
    if (effect._tag !== "search") throw new Error("expected a tool command");
    expect(effect.id).toBeUndefined();
    const at = index + 3;
    recorded.push(await step(toolOk(effect, resultOf(effect), at), at, id));
  }
  expect(state.conversation?.toolRecords).toHaveLength(3);
  const first = recorded[0];
  if (first === undefined) throw new Error("expected a recorded answer");
  for (const reading of [
    () => logState(machine, open()),
    () =>
      runMachine(machine, {
        store: open(),
        ctx: {},
        interpret,
        subscribe,
        onError: () => {},
      }).ready,
  ]) {
    const result = reading();
    await expect(result).rejects.toBeInstanceOf(StoreRefusedError);
    await expect(result).rejects.toThrow(
      new RegExp(`seq ${first.seq}.*earlier version mid-call`),
    );
  }
});

it("drops a live model answer without a call id while waiting for that call", () => {
  const run = drive();
  const { id: _id, ...unaddressed } = brainCmdOf(start(run, "run-1", 0).cmds);
  expectIgnored(run, brainOk(unaddressed, answer("unaddressed"), run.tick()));
});

describe("a model that reuses a call id in every turn", () => {
  /** Two turns in: turn 0's `call_0` settled, turn 1's `call_0` is in flight. */
  function secondTurnInFlight() {
    const run = drive();
    const brain0 = brainCmdOf(start(run, "run-1", 0).cmds);
    const [first] = toolCmdsOf(
      run.send(brainOk(brain0, askAgain(0, 1), run.tick())).cmds,
    );
    if (first === undefined) throw new Error("turn 0 launched no tool");
    const settled = toolOk(first, resultOf(first), run.tick());
    const brain1 = brainCmdOf(run.send(settled).cmds);
    const [second] = toolCmdsOf(
      run.send(brainOk(brain1, askAgain(1, 1), run.tick())).cmds,
    );
    if (second === undefined) throw new Error("turn 1 launched no tool");
    return { run, first, second, settled };
  }

  it("drops turn 0's late success while turn 1's call of the same id is in flight", () => {
    const { run, first, second } = secondTurnInFlight();
    expect(first.callId).toBe(second.callId);

    expectIgnored(run, toolOk(first, "late from turn 0", run.tick()));

    // Turn 1's call is still the one the run waits on, and its own answer lands.
    expect(run.state.conversation?.awaiting.kind).toBe("tools");
    expect(run.state.tools.running.map((c) => c.args)).toEqual([{ q: "1:0" }]);
    run.send(toolOk(second, resultOf(second), run.tick()));
    expect(records(run).map((r) => [r.turn, r.callId, r.outcome])).toEqual([
      [0, "call_0", { kind: "ok", result: "result 0:0" }],
      [1, "call_0", { kind: "ok", result: "result 1:0" }],
    ]);
  });

  it("drops turn 0's late failure the same way", () => {
    const { run, first, second } = secondTurnInFlight();

    expectIgnored(run, toolErr(first, "late failure from turn 0", run.tick()));

    expect(run.state.tools.running).toHaveLength(1);
    run.send(toolOk(second, resultOf(second), run.tick()));
    expect(records(run).map((r) => r.outcome.kind)).toEqual(["ok", "ok"]);
  });

  it("applies a settle once, however often it is delivered", () => {
    const { run, second, settled } = secondTurnInFlight();
    const before = records(run);
    expect(before).toHaveLength(1);

    // The settle that closed turn 0 arrives twice more, while turn 1's call of
    // the same id is out.
    expectIgnored(run, settled);
    expectIgnored(run, settled);

    run.send(toolOk(second, resultOf(second), run.tick()));
    expect(records(run).map((r) => r.outcome)).toEqual([
      { kind: "ok", result: "result 0:0" },
      { kind: "ok", result: "result 1:0" },
    ]);
    expect(
      run.seen.filter((e) => e._tag === "ToolSettled").map((e) => e.result),
    ).toEqual(["result 0:0", "result 1:0"]);
  });

  it("settles a call once within a turn, whichever copy comes first", () => {
    const run = drive();
    const brain = brainCmdOf(start(run, "run-1", 0).cmds);
    const [a] = toolCmdsOf(
      run.send(brainOk(brain, askAgain(0, 2), run.tick())).cmds,
    );
    if (a === undefined) throw new Error("no tool");

    // At serial concurrency only `call_0` is out; `call_1` launches on its settle.
    const [launched] = toolCmdsOf(
      run.send(toolOk(a, "first copy", run.tick())).cmds,
    );
    expect(launched?.callId).toBe("call_1");
    expectIgnored(run, toolOk(a, "second copy", run.tick()));
    expect(records(run).map((r) => r.outcome)).toEqual([
      { kind: "ok", result: "first copy" },
    ]);
  });

  it("drops a call's answer once its run was replaced by one that asks the same id", () => {
    const run = drive();
    const brainA = brainCmdOf(start(run, "run-a", 0).cmds);
    const [oldCall] = toolCmdsOf(
      run.send(brainOk(brainA, askAgain(0, 1), run.tick())).cmds,
    );
    if (oldCall === undefined) throw new Error("no tool");

    const brainB = brainCmdOf(start(run, "run-b").cmds);
    const [newCall] = toolCmdsOf(
      run.send(brainOk(brainB, askAgain(0, 1), run.tick())).cmds,
    );
    if (newCall === undefined) throw new Error("no tool");

    expectIgnored(run, toolOk(oldCall, "from run-a", run.tick()));

    run.send(toolOk(newCall, "from run-b", run.tick()));
    expect(records(run).map((r) => r.outcome)).toEqual([
      { kind: "ok", result: "from run-b" },
    ]);
  });

  it("drops a tool settle whose Cmd names no turn, and takes the call's own answer after it", () => {
    const run = drive();
    const brain = brainCmdOf(start(run, "run-1", 0).cmds);
    const [asked] = toolCmdsOf(
      run.send(brainOk(brain, askAgain(0, 1), run.tick())).cmds,
    );
    if (asked === undefined) throw new Error("no tool");

    // `unaddressedTool` builds its Cmd from the call alone, as a Msg written by
    // hand has it. It says which call it is, and not which turn.
    const unnamed = unaddressedTool("call_0", run.tick());
    expect(unnamed.cmd).toEqual({
      _tag: "search",
      callId: "call_0",
      args: { q: "call_0" },
    });
    expectIgnored(run, unnamed);
    expect(run.state.conversation?.awaiting.kind).toBe("tools");
    expect(run.state.tools.running.map((c) => c.callId)).toEqual(["call_0"]);

    const next = run.send(toolOk(asked, resultOf(asked), run.tick()));
    expect(brainCmdOf(next.cmds)).toBeDefined();
    expect(records(run).map((r) => r.outcome)).toEqual([
      { kind: "ok", result: "result 0:0" },
    ]);
    expect(run.seen.filter((e) => e._tag === "ToolSettled")).toHaveLength(1);
  });

  it("drops a tool failure whose Cmd names no turn the same way", () => {
    const run = drive();
    const brain = brainCmdOf(start(run, "run-1", 0).cmds);
    run.send(brainOk(brain, askAgain(0, 1), run.tick()));
    const unnamed = unaddressedTool("call_0", run.tick());

    expectIgnored(run, {
      _tag: "search_err",
      cmd: unnamed.cmd,
      error: { _tag: "thrown", message: "no turn" },
      at: unnamed.at,
    });
    expect(run.state.tools.running).toHaveLength(1);
  });

  it("does not fold a result of the run that was replaced into the run that asked the same call id", () => {
    const run = drive();
    const brainA = brainCmdOf(start(run, "run-a", 0).cmds);
    run.send(brainOk(brainA, askAgain(0, 1), run.tick()));
    // Run A's `call_0` is out when run B replaces it and asks for its own.
    const brainB = brainCmdOf(start(run, "run-b").cmds);
    const [own] = toolCmdsOf(
      run.send(brainOk(brainB, askAgain(0, 1), run.tick())).cmds,
    );
    if (own === undefined) throw new Error("no tool");

    // A late result for run A's arguments, carrying no turn.
    expectIgnored(run, {
      ...unaddressedTool("call_0", run.tick()),
      value: "RESULT-OF-RUN-A",
    });

    expect(records(run)).toEqual([]);
    run.send(toolOk(own, resultOf(own), run.tick()));
    expect(records(run).map((r) => r.outcome)).toEqual([
      { kind: "ok", result: "result 0:0" },
    ]);
  });
});

// ---------------------------------------------------------------------------
// Every path that issues a tool Cmd names the turn on it, so every answer that
// comes back is for a turn. Dropping the answers that name none is only safe if
// the agent never issues one.
// ---------------------------------------------------------------------------

describe("every tool Cmd the agent issues names its turn", () => {
  it("a launch, a backfill and a boot's re-fire each carry the turn's id", () => {
    const run = drive();
    const brain = brainCmdOf(start(run, "run-1", 0).cmds);
    // Two calls at serial concurrency: the first launches now, the second on a settle.
    const [launch] = toolCmdsOf(
      run.send(brainOk(brain, askAgain(0, 2), run.tick())).cmds,
    );
    if (launch === undefined) throw new Error("no tool");
    const [backfill] = toolCmdsOf(
      run.send(toolOk(launch, resultOf(launch), run.tick())).cmds,
    );
    if (backfill === undefined) throw new Error("no backfill");
    // The run is lost with the second tool out, and wakes.
    const [refired] = toolCmdsOf(run.send({ _tag: "agent_boot", at: 50 }).cmds);
    if (refired === undefined) throw new Error("no re-fire");

    expect(launch.id).toBe("run-1:0:tools");
    expect(backfill.id).toBe("run-1:0:tools");
    expect(refired.id).toBe("run-1:0:tools");
    // The re-fired Cmd's answer lands, and the run goes on.
    const next = run.send(toolOk(refired, resultOf(refired), run.tick()));
    expect(brainCmdOf(next.cmds)).toBeDefined();
    expect(records(run)).toHaveLength(2);
  });

  it("a run under the engine takes the answers its own interpreter settles, and drops nothing", async () => {
    const turns: AgentTurn[] = [askAgain(0, 3), askAgain(1, 2), answer("done")];
    const agent = createAgent<Tools>({
      model: async () => turns.shift() ?? answer("out of turns"),
      tools,
      toolConcurrency: 2,
    });
    const wired = agent.toMachine();
    const dropped: unknown[] = [];
    const rt = await runMachine(wired.machine, {
      ctx: {},
      interpret: wired.interpret,
      subscribe: wired.subscribe,
      terminal: (s) => agent.isSettled(s),
      onError: (error, { phase }) => {
        if (phase === "identity-drop") dropped.push(error);
      },
    }).ready;
    void rt.dispatch({ _tag: "agent_start", runId: "run-1", at: 1 });

    const final = await rt.done();
    await rt.stop();

    const ended = status(final);
    expect(ended.kind === "done" && ended.output?.content).toBe("done");
    expect(dropped.filter((e) => e instanceof IdentityDropNotice)).toEqual([]);
    expect(turns).toEqual([]);
  });
});

it.each([
  2, 5,
])("the last of %i runs settles before any replaced run's slow tool returns", async (runCount) => {
  let release!: () => void;
  const slow = new Promise<void>((resolve) => {
    release = resolve;
  });
  const finished: string[] = [];
  const settled: string[] = [];
  const turns = Array.from({ length: runCount }, (_, i) => askAgain(i, 3));
  const agent = createAgent<Tools>({
    model: async () => turns.shift() ?? answer("done"),
    tools: {
      ...tools,
      interpret: {
        ...tools.interpret,
        search: async (cmd, ctx, dispatch) => {
          if (cmd.callId === "call_0" && cmd.args.q !== `${runCount - 1}:0`)
            await slow;
          const outcome = await tools.interpret.search(cmd, ctx, dispatch);
          finished.push(cmd.args.q);
          return outcome;
        },
      },
    },
    toolConcurrency: 3,
  });
  const wired = agent.toMachine();
  const rt = await runMachine(wired.machine, {
    ctx: {},
    interpret: wired.interpret,
    subscribe: wired.subscribe,
  }).ready;
  rt.observe((msg) => {
    if (msg._tag === "search_ok") settled.push(msg.value);
  });
  try {
    for (let i = 0; i < runCount; i++) {
      await rt.dispatch(
        { _tag: "agent_start", runId: `run-${i}`, at: i },
        { settle: "once" },
      );
      await vi.waitFor(() => {
        expect(finished).toContain(`${i}:1`);
        expect(finished).toContain(`${i}:2`);
      });
    }
    expect(finished.filter((q) => q.endsWith(":0"))).toEqual([
      `${runCount - 1}:0`,
    ]);
    await vi.waitFor(() => expect(status(rt.getState()).kind).toBe("done"));
    expect(settled).toEqual([0, 1, 2].map((i) => `found:${runCount - 1}:${i}`));
  } finally {
    release();
    await rt.idle();
    await rt.stop();
  }
  expect(finished).toHaveLength(3 * runCount);
  expect(status(rt.getState()).kind).toBe("done");
});

describe("a five-turn run whose every turn reuses the same call ids", () => {
  const TURNS = 5;
  const CALLS = 3;

  it("takes each tool result once, in the turn that asked for it", () => {
    // Two calls overlap, so the third launches when one of them settles.
    const run = drive({ toolConcurrency: 2 });
    let brain = brainCmdOf(start(run, "run-1", 0).cmds);

    /** Every answer the run has been sent, success or failure, to be sent again. */
    const sent: Msg[] = [];
    const failedTurns = new Set([1, 3]);
    let redelivered = 0;
    // A fixed shuffle: the same order of replays on every run of the test.
    const replay = (round: number) => {
      const order = [...sent].sort((a, b) => hash(a, round) - hash(b, round));
      for (const msg of order.slice(0, Math.ceil(order.length * 0.7))) {
        expectIgnored(run, msg);
        redelivered++;
      }
    };
    const hash = (msg: Msg, round: number): number => {
      const text = JSON.stringify(msg) + round;
      let h = 7;
      for (let i = 0; i < text.length; i++)
        h = (h * 31 + text.charCodeAt(i)) | 0;
      return h;
    };

    for (let turn = 0; turn < TURNS; turn++) {
      const launched = [
        ...toolCmdsOf(
          run.send(brainOk(brain, askAgain(turn, CALLS), run.tick())).cmds,
        ),
      ];
      expect(launched.map((c) => c.callId)).toEqual(["call_0", "call_1"]);
      replay(turn * 3);

      // Each call answers, one at a time, and every earlier answer is delivered
      // again between them. A call of a failing turn fails instead.
      let next: readonly unknown[] = [];
      for (let i = 0; i < CALLS; i++) {
        const cmd = launched[i];
        if (cmd === undefined) throw new Error(`call ${i} was never launched`);
        const msg: Msg =
          failedTurns.has(turn) && i === 1
            ? toolErr(cmd, `turn ${turn} call ${i} failed`, run.tick())
            : toolOk(cmd, resultOf(cmd), run.tick());
        const applied = run.send(msg);
        sent.push(msg);
        // The same answer delivered a second time changes nothing.
        expectIgnored(run, msg);
        redelivered++;
        launched.push(...toolCmdsOf(applied.cmds));
        next = applied.cmds;
        if (i < CALLS - 1) replay(turn * 3 + i + 1);
      }
      brain = brainCmdOf(next);
    }

    // The transcript the model reads next: every call of every turn, once, with
    // the answer its own turn gave.
    const expected = Array.from({ length: TURNS }, (_, turn) =>
      Array.from({ length: CALLS }, (_, i) => ({
        turn,
        callId: `call_${i}`,
        outcome:
          failedTurns.has(turn) && i === 1
            ? {
                kind: "error",
                reason: `thrown {"message":"turn ${turn} call ${i} failed"}`,
              }
            : { kind: "ok", result: `result ${turn}:${i}` },
      })),
    ).flat();
    expect(
      records(run).map((r) =>
        r.outcome.kind === "ok"
          ? r
          : {
              ...r,
              outcome: { kind: r.outcome.kind, reason: r.outcome.reason },
            },
      ),
    ).toEqual(expected);
    expect(redelivered).toBeGreaterThan(60);

    // The projector reported one settle or failure per call, in the order they
    // happened, and nothing for the copies.
    const reported = run.seen.flatMap((e) =>
      e._tag === "ToolSettled"
        ? [`${e.callId} ok ${e.result}`]
        : e._tag === "ToolFailed"
          ? [`${e.callId} failed`]
          : [],
    );
    expect(reported).toEqual(
      expected.map((r) =>
        r.outcome.kind === "ok"
          ? `${r.callId} ok ${r.outcome.result}`
          : `${r.callId} failed`,
      ),
    );

    run.send(brainOk(brain, answer("done"), run.tick()));
    expect(status(run.state).kind).toBe("done");
  });
});
