import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { agentIsResumable } from "../do/host";
import { deadlineSub } from "../internal/resilience/deadline";
import { run } from "../promise";
import { bindMachine } from "../testing";
import { callIdOf, toolBatchIdOf } from "./call";
import { createAgent } from "./create-agent";
import {
  type AgentLlmErrMsg,
  type AgentLlmOkMsg,
  type AgentTurn,
  agentEvents,
  tool as declareTool,
  type LlmErr,
  type LlmRunCmd,
  status,
  type ToolCall,
  toolRouter,
} from "./index";

// ---------------------------------------------------------------------------
// Fixtures — an agent whose brain call returns an AgentTurn. A fake model
// mirrors the seed's brain-only path; the tool
// effect is a `navigate` tool the router folds back into the conversation.
// ---------------------------------------------------------------------------

type Purpose = "act";

// A fake model that resolves to a per-test turn (or throws). Used only by the
// detached-handler tests.
function fakeModel(invoke: () => Promise<unknown>) {
  return () => invoke();
}

// The one tool every call here names. It answers `done:<id>`; `args` carries
// the id because a handler is handed its args, not the call's id. `onRun` lets
// a test count what ran.
const navigateWith = (onRun: (id: string) => void = () => {}) =>
  declareTool(
    "navigate",
    {
      description: "Go to a page.",
      input: z.object({ id: z.string() }),
      ok: z.string(),
      err: [],
    },
    async ({ id }, _ctx, { ok }) => {
      onRun(id);
      return ok(`done:${id}`);
    },
  );
const navigate = navigateWith();
const tools = toolRouter([navigate]);

// The Msg the router's own edge mints when `navigate` settles `ok` / `err`, for a
// call the agent issued in run `r`'s `turn`th turn: its Cmd names that turn.
const settledOk = (callId: string, value: string, at: number, turn = 0) => ({
  _tag: "navigate_ok" as const,
  cmd: tools.toolOf(tool(callId), toolBatchIdOf("r", turn)) as ReturnType<
    typeof navigate
  >,
  value,
  at,
});

const retry = {
  baseMs: 100,
  factor: 2,
  capMs: 10_000,
  maxAttempts: 3,
  jitter: "full" as const,
};

// The standard agent the unit tests reuse. No deadline / turn guard
// unless a test builds its own with those bricks.
function makeAgent(
  over?: Partial<Parameters<typeof createAgent<typeof navigate>>[0]>,
) {
  return createAgent<typeof navigate>({
    model: fakeModel(async () => ({ content: "", toolCalls: [] })),
    retry,
    tools,
    ...over,
  });
}

// A turn with N tool calls.
const turnWith = (...calls: ToolCall[]): AgentTurn => ({
  content: "thinking",
  toolCalls: calls,
});
const tool = (callId: string, name = "navigate"): ToolCall => ({
  callId,
  name,
  args: { id: callId },
});

// The brain-call run Cmd the agent emits for a given purpose. payloadOf is omitted
// so payload is null. Typed `LlmRunCmd<Purpose>` (the precise brain Cmd) so the
// literal flows into the closed `AgentCmd<...>` expectations with no
// widened `_tag: string`.
const brainRunCmd = (purpose: Purpose, id?: string): LlmRunCmd<Purpose> => ({
  _tag: "resilient_run",
  key: purpose,
  ...(id === undefined ? {} : { id }),
  input: { purpose, payload: null },
});

// The brain call the agent issues for `runId`'s `turn`th turn, on its `attempt`th
// try: the Cmd a settle Msg carries back, so the settle names the call it answers.
const issued = (runId: string, turn: number, attempt = 0) =>
  brainRunCmd("act", callIdOf(runId, turn, "act", attempt));

// The tool Cmd the agent issues for `call` in `runId`'s `turn`th turn: the Cmd a
// settle Msg carries back, so the settle names the turn it answers.
const launched = (call: ToolCall, runId = "r", turn = 0) =>
  tools.toolOf(call, toolBatchIdOf(runId, turn));

// The engine-minted brain-call failure Msg: the handler returned
// `err({ _tag: "port_rejected", cause })` for the purpose's run Cmd.
const brainErr = (
  purpose: Purpose,
  cause: unknown,
  at: number,
): AgentLlmErrMsg => ({
  _tag: "resilient_run_err",
  cmd: brainRunCmd(purpose),
  error: { _tag: "port_rejected", cause },
  at,
});

// ---------------------------------------------------------------------------
// init + start
// ---------------------------------------------------------------------------

describe("createAgent — init + start", () => {
  it("init produces every brick's starting slice and no conversation", () => {
    const agent = makeAgent();
    const s = agent.init();
    // The run starts in its never-started `idle` phase (no host-minted
    // runId until `start`).
    expect(s.run.phase).toBe("idle");
    expect("runId" in s.run).toBe(false);
    expect(s.resilience).toEqual({ retry: {}, calls: {} });
    expect(s.tools).toEqual({
      pending: [],
      running: [],
      done: [],
      failed: [],
    });
    expect(s.conversation).toBeNull();
    expect(s.failure).toBeNull();
  });

  it("start seeds a fresh conversation and fires the first brain call", () => {
    const agent = makeAgent();
    const [s, cmds] = agent.start(agent.init(), "run-1", 0);
    expect(s.run.runId).toBe("run-1");
    // A fresh conversation awaiting the first brain call.
    expect(s.conversation).toEqual({
      turns: [],
      toolRecords: [],
      nudges: [],
      turnCount: 0,
      awaiting: { kind: "llm" },
      contextTokens: null,
    });
    // The run's usage total starts from zero, on the run (#354).
    expect(s.usage).toEqual({ inputTokens: 0, outputTokens: 0 });
    // The brain call.
    expect(cmds).toEqual([issued("run-1", 0)]);
    // The resilient slice tracks it running.
    expect(s.resilience.calls.act?.phase).toBe("running");
  });
});

// ---------------------------------------------------------------------------
// start — the stored `runId` is the run's identity: a repeated start for it is
// a no-op, a start for any other run replaces it.
// ---------------------------------------------------------------------------

describe("createAgent — a repeated start for the stored run", () => {
  // One State per way a run can stand, each holding the run "r". The agent
  // folds with maxTurns 1 so one more turn fails it, and a deadline so the
  // watchdog can fire; a second agent asks for a compaction once two turns exist.
  function everyStanding() {
    const agent = makeAgent({ maxTurns: 1, deadlineMs: 1000 });
    const [running] = agent.start(agent.init(), "r", 0);
    const [suspended] = agent.turn(running, turnWith(tool("c1")), 10);
    const plain = makeAgent();
    const folds = makeAgent({
      compaction: { planCompaction: (c) => (c.turns.length >= 2 ? 2 : 0) },
    });
    let [compacting] = folds.start(folds.init(), "r", 0);
    [compacting] = folds.turn(compacting, turnWith(tool("a")), 1);
    [compacting] = folds.toolOk(compacting, "a", "ra", 2);
    [compacting] = folds.turn(compacting, turnWith(tool("b")), 3);
    [compacting] = folds.toolOk(compacting, "b", "rb", 4);
    let [done] = plain.start(plain.init(), "r", 0);
    [done] = plain.turn(done, turnWith(), 10);
    [done] = plain.turn(done, turnWith(), 20);
    // `turn_limit` leaves `run.phase` running and sets the agent's own failure.
    let [annotated] = agent.start(agent.init(), "r", 0);
    [annotated] = agent.turn(annotated, turnWith(tool("c9")), 10);
    [annotated] = agent.toolOk(annotated, "c9", "x", 20);
    const safety = agent
      .subs(running)
      .find((sub) => sub.id.startsWith("monitored:safety:"));
    const [deadlined] = agent.onTimer(running, {
      _tag: "deadline_exceeded",
      id: safety?.id ?? "",
      atMs: 2000,
    });
    const [cancelled] = agent
      .toMachine<object>()
      .machine.update.agent_cancel(running, { _tag: "agent_cancel", at: 9 });
    return {
      agent,
      matrix: [
        ["running a brain call", running],
        ["suspended on a tool", suspended],
        ["compacting", compacting],
        ["done", done],
        ["failure annotation on a running phase", annotated],
        ["failed by its deadline", deadlined],
        ["cancelled", cancelled],
      ] as const,
    };
  }

  it("returns the very State it was given and no Cmd, from every standing of the run", () => {
    const { agent, matrix } = everyStanding();
    const { machine } = agent.toMachine<object>();

    for (const [name, state] of matrix) {
      const [again, cmds] = agent.start(state, "r", 99);
      expect(again, name).toBe(state);
      expect(cmds, name).toEqual([]);

      const [viaMsg, msgCmds] = machine.update.agent_start(state, {
        _tag: "agent_start",
        runId: "r",
        at: 99,
      });
      expect(viaMsg, name).toBe(state);
      expect(msgCmds, name).toEqual([]);
    }
  });

  it("keeps what the run has done: the conversation, usage, counters, failure, output, deadlines and tool ids", () => {
    const { agent, matrix } = everyStanding();
    const kept = Object.fromEntries(matrix);
    const [suspendedAgain] = agent.start(kept["suspended on a tool"], "r", 99);
    expect(suspendedAgain.conversation?.turns).toHaveLength(1);
    expect(suspendedAgain.tools.running.map((c) => c.callId)).toEqual(["c1"]);
    expect(suspendedAgain.run.startedAt).toBe(0);

    const [doneAgain] = agent.start(kept.done, "r", 99);
    expect(doneAgain.output).toEqual({ content: "thinking", toolCalls: [] });
    expect(status(doneAgain).kind).toBe("done");

    const [failedAgain] = agent.start(
      kept["failure annotation on a running phase"],
      "r",
      99,
    );
    expect(failedAgain.failure).not.toBeNull();
    expect(status(failedAgain).kind).toBe("failed");

    const [cancelledAgain] = agent.start(kept.cancelled, "r", 99);
    expect(status(cancelledAgain)).toEqual({ kind: "cancelled", at: 9 });
  });

  it("keeps a State's lifecycle notes and projects no event twice, not even RunDone", () => {
    const agent = makeAgent();
    const project = agentEvents<string>();
    const [s] = agent.start(agent.init(), "r", 0);
    const [done] = agent.turn(s, turnWith(), 20);
    const first = project({ _tag: "agent_start", runId: "r", at: 0 }, done);
    expect(first.map((event) => event._tag)).toEqual(["RunDone"]);
    expect(done.lifecycle?.map((note) => note.kind)).toEqual(["run_ended"]);

    const [again] = agent.start(done, "r", 99);
    expect(again.lifecycle).toBe(done.lifecycle);
    expect(project({ _tag: "agent_start", runId: "r", at: 99 }, again)).toEqual(
      [],
    );
  });

  it("through the wired machine, two concurrent starts and a retry call the model once", async () => {
    const calls: number[] = [];
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let entered!: () => void;
    const modelCalled = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const agent = makeAgent({
      model: fakeModel(async () => {
        calls.push(calls.length + 1);
        entered();
        await held;
        return { content: "thinking", toolCalls: [] };
      }),
    });
    const wired = agent.toMachine<object>();
    const runtime = await run(wired.machine, {
      ctx: {},
      interpret: wired.interpret,
      subscribe: wired.subscribe,
      disposeTimeoutMs: 0,
      onError: () => {},
    }).ready;
    const begin = () =>
      runtime.dispatch({ _tag: "agent_start", runId: "r", at: 0 });

    const first = [begin(), begin()];
    await modelCalled;
    const retry = begin();
    release();
    await Promise.all([...first, retry]);

    expect(calls).toEqual([1]);
    expect(status(runtime.getState()).kind).toBe("done");
    await runtime.stop();
  });

  it("starts a run on a State with none, and starts a different run over each standing", () => {
    const { agent, matrix } = everyStanding();
    const fresh = agent.init();
    const [begun, begunCmds] = agent.start(fresh, "r", 0);
    expect(begun.run.phase).toBe("running");
    expect(begunCmds).toEqual([issued("r", 0)]);

    for (const [name, state] of matrix) {
      const [next, cmds] = agent.start(state, "other", 100);
      expect(next, name).not.toBe(state);
      expect(next.run.phase, name).toBe("running");
      expect(next.run.runId, name).toBe("other");
      expect(next.run.startedAt, name).toBe(100);
      expect(next.usage, name).toEqual({ inputTokens: 0, outputTokens: 0 });
      expect(next.failure, name).toBeNull();
      expect(next.output, name).toBeNull();
      expect(next.conversation?.turns, name).toEqual([]);
      expect(next.tools.running, name).toEqual([]);
      expect(cmds, name).toEqual([issued("other", 0)]);
    }
  });

  it("treats a run cancelled before it ever started as holding no identity, so any runId starts one", () => {
    const agent = makeAgent();
    const { machine } = agent.toMachine<object>();
    const [cancelled] = machine.update.agent_cancel(agent.init(), {
      _tag: "agent_cancel",
      at: 5,
    });
    expect(cancelled.run).toMatchObject({ phase: "cancelled", runId: null });

    const [next, cmds] = agent.start(cancelled, "r", 6);
    expect(next.run).toMatchObject({ phase: "running", runId: "r" });
    expect(cmds).toEqual([issued("r", 0)]);
  });
});

// ---------------------------------------------------------------------------
// turn — the core of the loop (the seed's applyAiTurn, generalized)
// ---------------------------------------------------------------------------

describe("createAgent — turn (empty tool calls → finish)", () => {
  it("an empty-tool turn finishes the run to done, no brain call", () => {
    const agent = makeAgent();
    const [s] = agent.start(agent.init(), "r", 0);
    const [done, cmds] = agent.turn(s, turnWith(), 20);
    expect(done.run.phase).toBe("done");
    expect(done.conversation).toBeNull();
    expect(cmds).toEqual([]); // no further brain call
    // #46: the terminating turn is stamped on `output`, surviving the
    // conversation clear — the first-class result a consumer reads.
    expect(done.output).toEqual({ content: "thinking", toolCalls: [] });
  });

  it("output is null before the run finishes and is the final turn on done (#46)", () => {
    const agent = makeAgent();
    const fresh = agent.init();
    expect(fresh.output).toBeNull(); // never-run agent → no result
    let [s] = agent.start(fresh, "r", 0);
    expect(s.output).toBeNull(); // mid-run → still no result
    [s] = agent.turn(s, turnWith(tool("c1")), 10);
    [s] = agent.toolOk(s, "c1", "ok", 15);
    expect(s.run.phase).toBe("running");
    expect(s.output).toBeNull();
    [s] = agent.turn(s, turnWith(), 20); // → done
    expect(s.run.phase).toBe("done");
    expect(s.output).toEqual({ content: "thinking", toolCalls: [] });
  });
});

describe("createAgent — turn (tool calls → scatter across fan-out)", () => {
  it("scatters tool calls, records the turn, flips awaiting → tools", () => {
    const agent = makeAgent();
    let [s] = agent.start(agent.init(), "r", 0);
    const [next, cmds] = agent.turn(s, turnWith(tool("c1"), tool("c2")), 10);
    s = next;
    // The model turn was recorded.
    expect(s.conversation?.turns).toHaveLength(1);
    expect(s.conversation?.awaiting).toEqual({ kind: "tools", batchTurn: 0 });
    // Serial dispatch (concurrency default 1): exactly ONE tool launched.
    expect(cmds).toEqual([launched(tool("c1"))]);
    expect(s.tools.running.map((c) => c.callId)).toEqual(["c1"]);
    expect(s.tools.pending.map((c) => c.callId)).toEqual(["c2"]);
  });

  it("toolConcurrency launches up to N tools at once", () => {
    const agent = makeAgent({ toolConcurrency: 3 });
    let [s] = agent.start(agent.init(), "r", 0);
    const [next, cmds] = agent.turn(
      s,
      turnWith(tool("c1"), tool("c2"), tool("c3")),
      10,
    );
    s = next;
    expect(cmds).toEqual([
      launched(tool("c1")),
      launched(tool("c2")),
      launched(tool("c3")),
    ]);
    expect(s.tools.running).toHaveLength(3);
    expect(s.tools.pending).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// toolOk / toolErr — fold each tool, launch the next, fold → llm on drain
// ---------------------------------------------------------------------------

describe("createAgent — tool settle (serial drain → fold → next brain call)", () => {
  it("settling the in-flight tool launches the next queued tool (serial)", () => {
    const agent = makeAgent();
    let [s] = agent.start(agent.init(), "r", 0);
    [s] = agent.turn(s, turnWith(tool("c1"), tool("c2")), 10);
    const [next, cmds] = agent.toolOk(s, "c1", "ok-1", 20);
    s = next;
    // c1 recorded (turn 0 — the producing turn's index); c2 launched.
    expect(s.conversation?.toolRecords).toEqual([
      { call: tool("c1"), outcome: { kind: "ok", result: "ok-1" }, turn: 0 },
    ]);
    expect(cmds).toEqual([launched(tool("c2"))]);
    expect(s.conversation?.awaiting).toEqual({ kind: "tools", batchTurn: 0 });
  });

  it("settling the LAST tool folds the turn, bumps turnCount, fires the next brain call", () => {
    const agent = makeAgent();
    let [s] = agent.start(agent.init(), "r", 0);
    [s] = agent.turn(s, turnWith(tool("c1"), tool("c2")), 10);
    [s] = agent.toolOk(s, "c1", "ok-1", 20);
    const [next, cmds] = agent.toolOk(s, "c2", "ok-2", 30);
    s = next;
    // Both tool outcomes folded onto the conversation (turn 0 — both from the
    // single producing turn before the drain bumped turnCount).
    expect(s.conversation?.toolRecords).toEqual([
      { call: tool("c1"), outcome: { kind: "ok", result: "ok-1" }, turn: 0 },
      { call: tool("c2"), outcome: { kind: "ok", result: "ok-2" }, turn: 0 },
    ]);
    // The turn count bumped and awaiting flipped back to llm.
    expect(s.conversation?.turnCount).toBe(1);
    expect(s.conversation?.awaiting).toEqual({ kind: "llm" });
    // The brain call re-fired (the loop continues).
    expect(cmds).toEqual([issued("r", 1)]);
    // The tool ledger reset for the next turn's batch.
    expect(s.tools.running).toEqual([]);
  });

  it("a failed tool still counts toward completion (errors are data)", () => {
    const agent = makeAgent();
    let [s] = agent.start(agent.init(), "r", 0);
    [s] = agent.turn(s, turnWith(tool("c1")), 10);
    const [next, cmds] = agent.toolErr(
      s,
      "c1",
      { kind: "error", reason: "boom" },
      20,
    );
    s = next;
    expect(s.conversation?.toolRecords).toEqual([
      { call: tool("c1"), outcome: { kind: "error", reason: "boom" }, turn: 0 },
    ]);
    // Single tool batch drained → next brain call fires.
    expect(cmds).toEqual([issued("r", 1)]);
    expect(s.conversation?.turnCount).toBe(1);
  });

  it("a settle for an unknown callId is a no-op", () => {
    const agent = makeAgent();
    let [s] = agent.start(agent.init(), "r", 0);
    [s] = agent.turn(s, turnWith(tool("c1")), 10);
    const [next, cmds] = agent.toolOk(s, "nope", "x", 20);
    // Nothing moves but the outbox: a transition that did nothing noted
    // nothing, so the turn's notes do not ride along into it (#331).
    expect(next).toEqual({ ...s, lifecycle: [] });
    expect(cmds).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// The full loop, end to end (replay through a runnable machine)
// ---------------------------------------------------------------------------

describe("createAgent — full loop through the wired machine (replay)", () => {
  const agent = makeAgent();
  // The FIXED machine — no `ports`. The brain handler returns an outcome and
  // the engine mints it into the `resilient_run_ok` / `resilient_run_err` arms.
  // These replay tests hand-feed the minted settle Msg directly to exercise the
  // reducer arms; the true end-to-end path is the WIRED test below, which runs
  // the real runtime so the handler's outcome drives the loop.
  const { machine } = agent.toMachine<object>();
  const bound = bindMachine(machine, {} as object);

  // The brain-call success settle Msg the engine mints from `brainHandlers`' outcome.
  const ok = (purpose: Purpose, output: AgentTurn): AgentLlmOkMsg => ({
    _tag: "resilient_run_ok",
    cmd: brainRunCmd(purpose),
    value: { key: purpose, purpose, output },
    at: 0,
  });

  it("start fires the brain call through the reducer", () => {
    bound.expectCmdSequence(
      { msgs: [{ _tag: "agent_start", runId: "r", at: 0 }] },
      [issued("r", 0)],
    );
  });

  it("a turn with a tool → tool settle → fold → next brain call", () => {
    const { state, cmds } = bound.replay({
      msgs: [
        { _tag: "agent_start", runId: "r", at: 0 },
        // The minted brain-call success — `succeed` resets retry AND folds the
        // parsed turn (one tool) in ONE Msg.
        ok("act", turnWith(tool("c1"))),
        // The tool resolves.
        settledOk("c1", "r1", 20),
      ],
    });
    // After the batch drained the loop re-fired the brain call.
    expect(state.conversation?.turnCount).toBe(1);
    // The retry slice reset on the success — clean across the run.
    expect(state.resilience.retry).toEqual({});
    // Cmds across the run: brain call, tool launch, next brain call.
    expect(cmds).toEqual([
      issued("r", 0),
      launched(tool("c1")),
      issued("r", 1),
    ]);
  });

  it("an empty-tool turn finishes the run to done", () => {
    const { state } = bound.replay({
      msgs: [
        { _tag: "agent_start", runId: "r", at: 0 },
        ok("act", turnWith()), // the minted settle → done
      ],
    });
    expect(state.run.phase).toBe("done");
    expect(state.conversation).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// THE WIRED MACHINE — a real `run(...)` runtime driving the full multi-turn
// loop end to end (the missing test class). The brain handler returns an
// outcome and the engine mints the settle Msg into the reducer; the router's
// tool cell settles `navigate_ok` the same way. No intermediate Msg is hand-fed past the
// initial `agent_start` — the runtime drives llm -> tool -> fold -> llm -> done
// itself. We assert the END STATE, not the intermediate Msgs.
//
// This fails against the pre-fix code: the old detached handler dispatched
// `agent_turn` (never settling the brain call), so `succeed` never ran — the
// resilient slice stayed stuck `running`, the retry counter never reset, and a
// duplicate `callId` double-executed the tool.
// ---------------------------------------------------------------------------

describe("createAgent — WIRED machine drives the full loop to terminal done", () => {
  it("llm -> tool -> fold -> llm -> done: terminal, clean retry slice, each callId once", async () => {
    // Per-callId execution counter — proves no double-execution.
    const execCount = new Map<string, number>();
    // Script the brain calls in order: the model is invoked once per brain call.
    // 1) a turn with a tool — and a DUPLICATE callId, proving dedup.
    // 2) an empty turn → finish to done.
    const turns: AgentTurn[] = [
      turnWith(tool("c1"), tool("c1")), // duplicate callId in one turn
      turnWith(), // loop done → done
    ];
    let invokeIdx = 0;
    const model = fakeModel(async () => {
      const t = turns[invokeIdx] ?? turnWith();
      invokeIdx += 1;
      return t;
    });

    // The tool counts each execution by the id its args carry.
    const counted = toolRouter([
      navigateWith((id) => execCount.set(id, (execCount.get(id) ?? 0) + 1)),
    ]);
    const agent = createAgent<typeof navigate>({
      model,
      retry,
      tools: counted,
    });

    // A latch that resolves the moment the run reaches a terminal state, so the
    // test waits on the END STATE rather than a fixed Msg count.
    let resolveDone: () => void = () => {};
    const reachedDone = new Promise<void>((res) => {
      resolveDone = res;
    });

    const { machine, interpret, subscribe } = agent.toMachine();
    const runtime = await run(machine, {
      ctx: {} as object,
      interpret,
      subscribe,
    }).ready;

    // Stop driving once the run is terminal.
    const off = runtime.observe((_msg, state) => {
      if (state.run.phase === "done" || state.run.phase === "failed") {
        resolveDone();
      }
    });

    await runtime.dispatch({ _tag: "agent_start", runId: "run-1", at: 0 });
    await reachedDone;
    // Drain the tail so the final transition's effects all settle.
    await runtime.stop();
    off();

    const final = runtime.getState();
    // END STATE — the loop reached terminal done (not stuck `running`).
    expect(final.run.phase).toBe("done");
    expect(final.conversation).toBeNull();
    expect(final.failure).toBeNull();
    // Clean retry slice — `succeed` ran on every brain call and dropped the key.
    expect(final.resilience.retry).toEqual({});
    // The brain calls all settled; none is left stuck `running`.
    for (const phase of Object.values(final.resilience.calls)) {
      expect(phase.phase).toBe("succeeded");
    }
    // Each tool callId executed EXACTLY once — the duplicate `c1` did NOT
    // double-run (dedup by callId).
    expect(execCount.get("c1")).toBe(1);
    expect([...execCount.keys()]).toEqual(["c1"]);
  });
});

// ---------------------------------------------------------------------------
// The model port: `model: async (call) => turn`. The wired machine drives it
// end to end; a turn that fails `agentTurnSchema` lands as the run's `llm`
// failure — data, not a throw.
// ---------------------------------------------------------------------------

describe("createAgent — the model drives the wired machine", () => {
  async function drive(model: (call: LlmCall<string>) => Promise<unknown>) {
    const agent = createAgent<typeof navigate>({
      model,
      tools,
    });
    let resolveDone: () => void = () => {};
    const reachedDone = new Promise<void>((res) => {
      resolveDone = res;
    });
    const { machine, interpret, subscribe } = agent.toMachine();
    const runtime = await run(machine, {
      ctx: {} as object,
      interpret,
      subscribe,
    }).ready;
    const off = runtime.observe((_msg, state) => {
      if (agent.isSettled(state)) resolveDone();
    });
    await runtime.dispatch({ _tag: "agent_start", runId: "run-1", at: 0 });
    await reachedDone;
    await runtime.stop();
    off();
    return runtime.getState();
  }

  it("llm -> tool -> fold -> llm -> done, the request reaching the function", async () => {
    const seen: LlmCall<string>[] = [];
    const turns: AgentTurn[] = [turnWith(tool("c1")), turnWith()];
    let i = 0;
    const final = await drive(async (call) => {
      seen.push(call);
      const t = turns[i] ?? turnWith();
      i += 1;
      return t;
    });
    expect(final.run.phase).toBe("done");
    expect(final.failure).toBeNull();
    expect(final.output).toEqual(turnWith());
    expect(seen).toEqual([
      { purpose: "act", payload: null },
      { purpose: "act", payload: null },
    ]);
  });

  it("a model that returns a promise without being declared `async` runs", async () => {
    const final = await drive((_call) => Promise.resolve(turnWith()));
    expect(final.run.phase).toBe("done");
    expect(final.output).toEqual(turnWith());
  });

  it("a returned object that fails agentTurnSchema is the run's `llm` failure, not a throw", async () => {
    const final = await drive(
      async () => ({ content: 42, toolCalls: "none" }) as unknown as AgentTurn,
    );
    const st = status(final);
    expect(st.kind).toBe("failed");
    if (st.kind !== "failed") throw new Error("unreachable");
    expect(st.failure.reason).toBe("llm");
    if (st.failure.reason !== "llm") throw new Error("unreachable");
    expect((st.failure.error as LlmErr<Purpose>).reason).toBe(
      "structured-output parse failed: not an AgentTurn",
    );
  });
});

// ---------------------------------------------------------------------------
// Livelock guard (turn limit) + deadline watchdog
// ---------------------------------------------------------------------------

describe("createAgent — guards", () => {
  it("the turn limit fails the run when turnCount crosses maxTurns", () => {
    const agent = makeAgent({ maxTurns: 1 });
    let [s] = agent.start(agent.init(), "r", 0);
    [s] = agent.turn(s, turnWith(tool("c1")), 10);
    // Draining the single-tool batch bumps turnCount to 1 == maxTurns → fail.
    const [failed, cmds] = agent.toolOk(s, "c1", "x", 20);
    expect(failed.failure).toEqual({ reason: "turn_limit", at: 20 });
    expect(agent.isSettled(failed)).toBe(true);
    expect(cmds).toEqual([]); // no further brain call
  });

  it("the safety deadline arms while running and fails the run when it fires", () => {
    const agent = makeAgent({ deadlineMs: 1000 });
    const [s] = agent.start(agent.init(), "r", 100);
    // The run's safety deadline is desired at lastProgressAt + deadlineMs.
    const safety = agent
      .subs(s)
      .find((sub) => sub.id.startsWith("monitored:safety:"));
    expect(safety).toBeDefined();
    // Firing the matching timer fails the run.
    const [failed] = agent.onTimer(s, {
      _tag: "deadline_exceeded",
      id: safety?.id ?? "",
      atMs: 2000,
    });
    expect(failed.run.phase).toBe("failed");
    expect(failed.run.failure).toEqual({ reason: "deadline", at: 2000 });
  });

  // #153 — the two stop conditions that are neither a turn count nor a stall.
  // Both are read at the SAME turn boundary `maxTurns` is, off numbers already
  // on the durable Model, so nothing here reads a clock.

  it("maxElapsedMs fails a run that is progressing the whole time", () => {
    // A 1000ms watchdog beside a 100ms wall-clock budget: every drain bumps the
    // watchdog, so the deadline is never due and only the elapsed cap can end
    // this run — the case `deadlineMs` provably does not cover.
    const agent = makeAgent({ maxElapsedMs: 100, deadlineMs: 1000 });
    let [s] = agent.start(agent.init(), "r", 0);
    [s] = agent.turn(s, turnWith(tool("c1")), 10);
    const [progressed, fired] = agent.toolOk(s, "c1", "x", 20);
    // 20ms in: under budget, so the loop fires the next brain call as ever.
    expect(progressed.failure).toBeNull();
    expect(fired).toEqual([issued("r", 1)]);
    expect(progressed.run.lastProgressAt).toBe(20);

    s = progressed;
    [s] = agent.turn(s, turnWith(tool("c2")), 30);
    const [failed, cmds] = agent.toolOk(s, "c2", "x", 150);
    expect(failed.failure).toEqual({ reason: "elapsed_limit", at: 150 });
    expect(agent.isSettled(failed)).toBe(true);
    expect(cmds).toEqual([]); // no further brain call
  });

  it("a killed and resumed run continues the ORIGINAL elapsed budget", () => {
    const agent = makeAgent({ maxElapsedMs: 100 });
    let [s] = agent.start(agent.init(), "r", 0);
    [s] = agent.turn(s, turnWith(tool("c1")), 10);
    // The process dies here; the Model comes back off a store, bytes for bytes.
    const rehydrated = JSON.parse(JSON.stringify(s)) as typeof s;
    // `boot` re-seeds the WATCHDOG clock (a cold wake is not a wedge) but not
    // `startedAt`, so the wall-clock budget still counts from the first start.
    const [booted] = agent.boot(rehydrated, 400);
    expect(booted.run.lastProgressAt).toBe(400);
    expect(booted.run.startedAt).toBe(0);
    const [failed] = agent.toolOk(booted, "c1", "x", 410);
    expect(failed.failure).toEqual({ reason: "elapsed_limit", at: 410 });
  });

  it("stopWhen ends the run cancelled at the turn boundary, with no further model call", () => {
    const seen: number[] = [];
    const agent = makeAgent({
      stopWhen: (state) => {
        seen.push(state.conversation?.turnCount ?? 0);
        return (state.conversation?.toolRecords.length ?? 0) >= 1;
      },
    });
    let [s] = agent.start(agent.init(), "r", 0);
    [s] = agent.turn(s, turnWith(tool("c1")), 10);
    const [stopped, cmds] = agent.toolOk(s, "c1", "x", 20);

    expect(cmds).toEqual([]);
    expect(status(stopped)).toEqual({ kind: "cancelled", at: 20 });
    expect(agent.isSettled(stopped)).toBe(true);
    // A stop is not a failure — `failure` stays null, so a consumer branching
    // on it never has to except this one.
    expect(stopped.failure).toBeNull();
    // The transcript stands: the predicate was handed the state with the turn
    // already folded, which is what "at the turn boundary" means.
    expect(stopped.conversation?.toolRecords).toHaveLength(1);
    expect(seen).toEqual([1]);
  });

  it("stopWhen answering false leaves the loop exactly as it was", () => {
    const agent = makeAgent({ stopWhen: () => false });
    let [s] = agent.start(agent.init(), "r", 0);
    [s] = agent.turn(s, turnWith(tool("c1")), 10);
    const [next, cmds] = agent.toolOk(s, "c1", "x", 20);
    expect(next.run.phase).toBe("running");
    expect(cmds).toEqual([issued("r", 1)]);
  });

  it("maxTurns is read before maxElapsedMs, which is read before stopWhen", () => {
    // All three would trip on this drain; the failure names the first.
    const agent = makeAgent({
      maxTurns: 1,
      maxElapsedMs: 1,
      stopWhen: () => true,
    });
    let [s] = agent.start(agent.init(), "r", 0);
    [s] = agent.turn(s, turnWith(tool("c1")), 10);
    const [failed] = agent.toolOk(s, "c1", "x", 20);
    expect(failed.failure).toEqual({ reason: "turn_limit", at: 20 });

    const elapsed = makeAgent({ maxElapsedMs: 1, stopWhen: () => true });
    let [e] = elapsed.start(elapsed.init(), "r", 0);
    [e] = elapsed.turn(e, turnWith(tool("c1")), 10);
    const [elapsedFail] = elapsed.toolOk(e, "c1", "x", 20);
    expect(elapsedFail.failure).toEqual({ reason: "elapsed_limit", at: 20 });
  });

  it("a stale safety timer (old progressSeq) is a no-op", () => {
    const agent = makeAgent({ deadlineMs: 1000 });
    let [s] = agent.start(agent.init(), "r", 100);
    // Bump progress so the live alarm id changes.
    [s] = agent.turn(s, turnWith(tool("c1")), 200);
    const [same] = agent.onTimer(s, {
      _tag: "deadline_exceeded",
      id: "monitored:safety:r:0", // the pre-bump seq
      atMs: 3000,
    });
    expect(same.run.phase).toBe("running");
  });
});

// ---------------------------------------------------------------------------
// Subs — the merged set across both bricks
// ---------------------------------------------------------------------------

describe("createAgent — subs (merged across the brain call, the summarize call and the run watchdog)", () => {
  it("running with a deadline brick arms ONLY the safety deadline", () => {
    const agent = makeAgent({ deadlineMs: 1000 });
    const [s] = agent.start(agent.init(), "r", 100);
    expect(agent.subs(s)).toEqual([deadlineSub("monitored:safety:r:0", 1100)]);
  });

  it("a brain-call retry adds a retry timer alongside the safety deadline", () => {
    const agent = makeAgent({ deadlineMs: 1000 });
    let [s] = agent.start(agent.init(), "r", 100);
    // Fail the brain call → resilient slice backs off into waiting_retry.
    const err: LlmErr<Purpose> = {
      key: "act",
      purpose: "act",
      reason: "e",
      error: "e",
    };
    [s] = agent.fail(s, brainErr("act", err.error, 100), 100);
    const ids = agent.subs(s).map((sub) => sub.id);
    expect(ids).toContain("resilient:retry-wait:1:act");
    expect(ids).toContain("monitored:safety:r:0");
  });

  it("no deadline brick → only retry timers ever appear", () => {
    const agent = makeAgent(); // no deadlineMs
    const [s] = agent.start(agent.init(), "r", 0);
    expect(agent.subs(s)).toEqual([]); // running, no retry pending, no watchdog
  });
});

// ---------------------------------------------------------------------------
// Boot reconcile (crash recovery — the seed's outstandingEffect)
// ---------------------------------------------------------------------------

describe("createAgent — boot reconcile", () => {
  it("awaiting llm → boot re-fires the brain call", () => {
    const agent = makeAgent({ deadlineMs: 1000 });
    const [s] = agent.start(agent.init(), "r", 100);
    expect(s.conversation?.awaiting.kind).toBe("llm");
    // Cold wake at a later time.
    const [rebooted, cmds] = agent.boot(s, 5000);
    expect(cmds).toEqual([issued("r", 0)]);
    // The watchdog clock re-seeded to NOW (boot is not a no-progress wedge).
    expect(rebooted.run.lastProgressAt).toBe(5000);
  });

  it("awaiting tools → boot re-fires every in-flight tool effect", () => {
    const agent = makeAgent({ toolConcurrency: 2 });
    let [s] = agent.start(agent.init(), "r", 0);
    [s] = agent.turn(s, turnWith(tool("c1"), tool("c2"), tool("c3")), 10);
    // c1, c2 running; c3 queued.
    const [, cmds] = agent.boot(s, 100);
    expect(cmds).toEqual([launched(tool("c1")), launched(tool("c2"))]);
  });

  it("no conversation (never started) → boot emits no effect", () => {
    const agent = makeAgent();
    const [rebooted, cmds] = agent.boot(agent.init(), 100);
    expect(cmds).toEqual([]);
    expect(rebooted.conversation).toBeNull();
  });

  it("a settled run → boot is a no-op", () => {
    const agent = makeAgent();
    let [s] = agent.start(agent.init(), "r", 0);
    [s] = agent.turn(s, turnWith(), 20); // → done
    expect(s.run.phase).toBe("done");
    const [rebooted, cmds] = agent.boot(s, 100);
    expect(cmds).toEqual([]);
    expect(rebooted.run.phase).toBe("done");
  });
});

// ---------------------------------------------------------------------------
// The brain-call handler, the `resilient_run` cell of the wired interpret
// table — the Cmd is `Cmd.define`d, so the handler RETURNS an outcome and the
// engine mints the settle Msg (ADR 0021).
// ---------------------------------------------------------------------------

describe("createAgent — the brain call's outcome", () => {
  it("returns the parsed AgentTurn as an Ok outcome on a model success", async () => {
    const agent = makeAgent({
      model: fakeModel(async () => ({
        content: "go",
        toolCalls: [tool("c1")],
      })),
    });
    const handler = agent.toMachine().interpret.resilient_run;
    const outcome = await handler(brainRunCmd("act"), {} as never);
    expect(outcome).toEqual({
      _tag: "Ok",
      value: {
        key: "act",
        purpose: "act",
        output: { content: "go", toolCalls: [tool("c1")] },
      },
    });
  });

  it("returns a port_rejected Err outcome on a model throw", async () => {
    const boom = new Error("provider 503");
    const agent = makeAgent({
      model: fakeModel(async () => {
        throw boom;
      }),
    });
    const handler = agent.toMachine().interpret.resilient_run;
    const outcome = await handler(brainRunCmd("act"), {} as never);
    expect(outcome).toEqual({
      _tag: "Err",
      // The reason is the text the log keeps; the cause is `{}` once logged.
      // A bare `Error` names no class, so its type is the fallback.
      error: {
        _tag: "port_rejected",
        cause: boom,
        reason: "provider 503",
        type: "_OTHER",
      },
    });
  });

  it("lists the brain Cmd def on the machine, whose cmdType is the brain run Cmd", () => {
    const brain = makeAgent()
      .toMachine()
      .machine.cmds?.find((def) => def.cmdType === "resilient_run");
    expect(brain?.okType).toBe("resilient_run_ok");
    expect(brain?.errType).toBe("resilient_run_err");
  });
});

// ---------------------------------------------------------------------------
// payloadOf — the consumer's prompt source threads through the brain call
// ---------------------------------------------------------------------------

describe("createAgent — payloadOf threads the conversation into the brain call", () => {
  it("the brain call carries the payload built from the durable state", () => {
    const agent = createAgent<typeof navigate>({
      model: fakeModel(async () => ({ content: "", toolCalls: [] })),
      retry,
      tools,
      input: "find it",
      payloadOf: (conv, instructions, input) => ({
        input,
        instructions,
        turnCount: conv.turnCount,
      }),
    });
    const [, cmds] = agent.start(agent.init(), "r", 0);
    expect(cmds).toEqual([
      {
        _tag: "resilient_run",
        key: "act",
        id: callIdOf("r", 0, "act", 0),
        input: {
          purpose: "act",
          payload: { input: "find it", instructions: null, turnCount: 0 },
        },
      },
    ]);
  });
});

// ---------------------------------------------------------------------------
// Properties — invariants over arbitrary loop drives
// ---------------------------------------------------------------------------

describe("createAgent — properties", () => {
  const agent = makeAgent({ toolConcurrency: 2, maxTurns: 50 });

  it("verbs never mutate their input slice (immutability)", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 100_000 }), (at) => {
        const s0 = Object.freeze(agent.init());
        const [s1] = agent.start(s0, "r", at);
        expect(s1).not.toBe(s0);
        const [s2] = agent.turn(s1, turnWith(tool("c1")), at);
        expect(s2).not.toBe(s1);
        const [s3] = agent.toolOk(s2, "c1", "x", at);
        expect(s3).not.toBe(s2);
        return true;
      }),
    );
  });

  it("running tools never exceed the concurrency budget", () => {
    fc.assert(
      fc.property(
        fc.array(fc.string({ minLength: 1, maxLength: 6 }), {
          minLength: 1,
          maxLength: 10,
        }),
        (rawIds) => {
          // De-dup ids so each is a distinct fan-out item.
          const ids = [...new Set(rawIds)];
          let [s] = agent.start(agent.init(), "r", 0);
          [s] = agent.turn(s, turnWith(...ids.map((id) => tool(id))), 1);
          // concurrency is 2 → at most 2 in flight at the scatter.
          expect(s.tools.running.length).toBeLessThanOrEqual(2);
          // Settle them one at a time; the in-flight count never exceeds the budget.
          let at = 2;
          for (const id of ids) {
            const running = s.tools.running.find((c) => c.callId === id);
            if (running === undefined) continue;
            [s] = agent.toolOk(s, id, "ok", at++);
            expect(s.tools.running.length).toBeLessThanOrEqual(2);
          }
          return true;
        },
      ),
    );
  });

  it("at most one brain-call run cmd is emitted per verb call (the gate is single-shot)", () => {
    type Action =
      | { kind: "empty_turn" }
      | { kind: "tool_turn" }
      | { kind: "settle" };
    const action = fc.constantFrom<Action>(
      { kind: "empty_turn" },
      { kind: "tool_turn" },
      { kind: "settle" },
    );
    fc.assert(
      fc.property(fc.array(action, { maxLength: 25 }), (actions) => {
        let [s] = agent.start(agent.init(), "r", 0);
        let at = 1;
        for (const a of actions) {
          let cmds: readonly { _tag: string }[] = [];
          if (a.kind === "empty_turn") {
            [s, cmds] = agent.turn(s, turnWith(), at++);
          } else if (a.kind === "tool_turn") {
            [s, cmds] = agent.turn(s, turnWith(tool(`c${at}`)), at++);
          } else {
            const running = s.tools.running[0];
            if (running === undefined) continue;
            [s, cmds] = agent.toolOk(s, running.callId, "x", at++);
          }
          // A brain-call run cmd is keyed `resilient_run`. At most one per verb.
          const brainCmds = cmds.filter((c) => c._tag === "resilient_run");
          if (brainCmds.length > 1) return false;
        }
        return true;
      }),
    );
  });

  // -------------------------------------------------------------------------
  // DURABILITY GUARD (package-wide invariant, the agent's share).
  //
  // Every reachable TERMINAL agent slice must round-trip through JSON
  // unchanged: `JSON.parse(JSON.stringify(slice))` deep-equals `slice`. A run
  // is terminal (`isSettled`) when:
  //   - `run.phase === "done"`              — an empty turn finished the run;
  //   - `run.phase === "failed"`            — the safety watchdog fired
  //                                           (`run.failure = { reason: "deadline" }`);
  //   - `failure = { reason: "turn_limit" }`— the livelock guard tripped;
  //   - `failure = { reason: "llm", error }`— a brain call exhausted retry.
  // The `llm` failure carries the brain error; the canon pins it as plain-data
  // (`{_tag}` sentinel, never a `new Error(...)`), so the terminal slice the
  // agent stamps stays JSON-stable across a DO eviction / reload. We drive
  // arbitrary verb sequences (no-retry agent so one `fail` settles terminal)
  // and assert the round-trip on the WHOLE slice at every settled state, so the
  // property fails if any composed brick or the agent's own annotation ever
  // lands a non-serializable value in a terminal slice.
  // -------------------------------------------------------------------------
  it("every reachable terminal slice round-trips through JSON unchanged (durable)", () => {
    // No `retry` → the first brain-call failure settles the resilient slice
    // `failed` (terminal) and stamps the agent `llm` failure. deadlineMs +
    // maxTurns make the watchdog and livelock terminals reachable too.
    const durable = createAgent<typeof navigate>({
      model: fakeModel(async () => ({ content: "", toolCalls: [] })),
      tools,
      deadlineMs: 1000,
      maxTurns: 4,
    });

    type Action =
      | { kind: "empty_turn" }
      | { kind: "tool_turn" }
      | { kind: "settle" }
      | { kind: "deadline" }
      | { kind: "llm_fail" };
    const action = fc.constantFrom<Action>(
      { kind: "empty_turn" },
      { kind: "tool_turn" },
      { kind: "settle" },
      { kind: "deadline" },
      { kind: "llm_fail" },
    );

    fc.assert(
      fc.property(fc.array(action, { maxLength: 40 }), (actions) => {
        let [s] = durable.start(durable.init(), "r", 0);
        let at = 1;
        for (const a of actions) {
          const now = at++;
          if (a.kind === "empty_turn") {
            [s] = durable.turn(s, turnWith(), now);
          } else if (a.kind === "tool_turn") {
            [s] = durable.turn(s, turnWith(tool(`c${now}`)), now);
          } else if (a.kind === "settle") {
            const running = s.tools.running[0];
            if (running !== undefined) {
              [s] = durable.toolOk(s, running.callId, `ok-${now}`, now);
            }
          } else if (a.kind === "deadline") {
            // Fire the live safety timer (if armed) → settles `run` failed.
            const safety = durable
              .subs(s)
              .find((sub) => sub.id.startsWith("monitored:safety:"));
            if (safety !== undefined) {
              [s] = durable.onTimer(s, {
                _tag: "deadline_exceeded",
                id: safety.id,
                atMs: now,
              });
            }
          } else {
            // Drive a brain-call failure with a PLAIN-DATA error sentinel (the
            // canon: errors as `{_tag}` data, never a `new Error(...)`), so the
            // `llm`-failed terminal slice stays JSON-stable.
            const err: LlmErr<Purpose> = {
              key: "act",
              purpose: "act",
              reason: "provider 503",
              error: { _tag: "provider_error", status: 503 },
            };
            [s] = durable.fail(s, brainErr("act", err.error, now), now);
          }

          // Whenever the run has reached a terminal state, the WHOLE slice must
          // round-trip equal under JSON — no Error object, no undefined, no
          // function/closure ever lands in a terminal agent slice.
          if (durable.isSettled(s)) {
            expect(JSON.parse(JSON.stringify(s))).toEqual(s);
          }
        }
        return true;
      }),
    );
  });

  // The random walk above robustly reaches the `done`, `deadline`, and `llm`
  // terminals; the `turn_limit` terminal needs maxTurns drained tool batches in
  // a row without the watchdog / a brain failure preempting, which the random
  // walk almost never threads. Pin each of the FOUR reachable terminals with a
  // deterministic walk so the durability invariant is asserted on every terminal
  // KIND, not just the ones a random walk happens to hit.
  it("each of the four terminal kinds round-trips through JSON unchanged (durable)", () => {
    const llmErr: LlmErr<Purpose> = {
      key: "act",
      purpose: "act",
      reason: "provider 503",
      error: "provider 503",
      // A failure that names no class reads as OpenTelemetry's fallback.
      type: "_OTHER",
    };
    const roundTrips = (s: unknown) =>
      expect(JSON.parse(JSON.stringify(s))).toEqual(s);

    // 1) done — an empty turn finishes the run.
    {
      const a = makeAgent(); // retry present, but the brain never fails here
      let [s] = a.start(a.init(), "r", 0);
      [s] = a.turn(s, turnWith(), 2); // → done
      expect(s.run.phase).toBe("done");
      roundTrips(s);
    }

    // 2) deadline — arm the watchdog, fire its live safety timer.
    {
      const a = makeAgent({ deadlineMs: 1000 });
      const [s0] = a.start(a.init(), "r", 100);
      const safety = a
        .subs(s0)
        .find((sub) => sub.id.startsWith("monitored:safety:"));
      expect(safety).toBeDefined();
      const [s] = a.onTimer(s0, {
        _tag: "deadline_exceeded",
        id: safety?.id ?? "",
        atMs: 2000,
      });
      expect(s.run.phase).toBe("failed");
      expect(s.run.failure?.reason).toBe("deadline");
      roundTrips(s);
    }

    // 3) turn_limit — drain a single-tool batch maxTurns times in a row.
    {
      const a = makeAgent({ maxTurns: 3 });
      let [s] = a.start(a.init(), "r", 0);
      let at = 1;
      while (!a.isSettled(s)) {
        [s] = a.turn(s, turnWith(tool(`c${at}`)), at);
        const running = s.tools.running[0];
        if (running !== undefined) {
          [s] = a.toolOk(s, running.callId, "ok", at);
        }
        at += 1;
      }
      expect(s.failure).toEqual({
        reason: "turn_limit",
        at: expect.any(Number),
      });
      roundTrips(s);
    }

    // 4) llm — a no-retry agent settles `failed` on the first brain failure and
    // stamps the agent `llm` failure carrying the plain-data error sentinel.
    {
      const a = createAgent<typeof navigate>({
        model: fakeModel(async () => ({ content: "", toolCalls: [] })),
        tools,
      });
      let [s] = a.start(a.init(), "r", 0);
      [s] = a.fail(s, brainErr("act", llmErr.error, 10), 10);
      // `fail` stamps the agent `llm` failure carrying the resilient Msg's
      // `error` (the typed `LlmErr`) when the resilient slice settled terminal.
      expect(s.failure).toEqual({ reason: "llm", error: llmErr, at: 10 });
      roundTrips(s);
    }
  });
});

// ---------------------------------------------------------------------------
// status — THE single typed lifecycle channel (issue #49). One discriminated
// union replacing the private-shape re-derivation every caller reached into.
// ---------------------------------------------------------------------------

describe("createAgent — status (the typed lifecycle channel, #49)", () => {
  const llmErr: LlmErr<Purpose> = {
    key: "act",
    purpose: "act",
    reason: "boom",
    error: "boom",
    type: "_OTHER",
  };

  it("running, not awaiting tools → { kind: 'running' }", () => {
    const agent = makeAgent();
    // Just started: a fresh conversation awaiting the first brain call (llm).
    const [s] = agent.start(agent.init(), "r", 0);
    expect(s.conversation?.awaiting.kind).toBe("llm");
    expect(status(s)).toEqual({ kind: "running" });
  });

  it("never-run init slice (run.phase === 'idle') → { kind: 'idle' }, never running (#92)", () => {
    const agent = makeAgent();
    const s = agent.init();
    expect(s.run.phase).toBe("idle");
    expect(status(s)).toEqual({ kind: "idle" });
  });

  it("running + awaiting tools → { kind: 'suspended', pending } with the outstanding calls", () => {
    const agent = makeAgent();
    let [s] = agent.start(agent.init(), "r", 0);
    // A turn with two tools: serial dispatch leaves c1 running, c2 pending —
    // `pending` reports the in-flight fan-out batch (`tools.running`).
    [s] = agent.turn(s, turnWith(tool("c1"), tool("c2")), 10);
    expect(s.conversation?.awaiting.kind).toBe("tools");
    const st = status(s);
    expect(st.kind).toBe("suspended");
    if (st.kind !== "suspended") throw new Error("expected suspended");
    expect(st.pending.map((c) => c.callId)).toEqual(["c1"]);
    expect(st.pending).toBe(s.tools.running);
  });

  it("done → { kind: 'done', output } reading state.run.output (#46)", () => {
    const agent = makeAgent();
    let [s] = agent.start(agent.init(), "r", 0);
    [s] = agent.turn(s, turnWith(), 20); // → done
    expect(s.run.phase).toBe("done");
    expect(status(s)).toEqual({
      kind: "done",
      output: { content: "thinking", toolCalls: [] },
      usage: { inputTokens: 0, outputTokens: 0 },
    });
    // The output matches state.output exactly.
    const st = status(s);
    if (st.kind !== "done") throw new Error("expected done");
    expect(st.output).toBe(s.output);
  });

  it("failed via the AGENT channel (turn_limit) → { kind: 'failed', failure }", () => {
    const agent = makeAgent({ maxTurns: 1 });
    let [s] = agent.start(agent.init(), "r", 0);
    [s] = agent.turn(s, turnWith(tool("c1")), 10);
    [s] = agent.toolOk(s, "c1", "x", 20); // turnCount 1 == maxTurns → fail
    // turn_limit leaves run.phase === "running" but failure non-null; status
    // must NOT misreport this as running.
    expect(s.run.phase).toBe("running");
    expect(s.failure).toEqual({ reason: "turn_limit", at: 20 });
    expect(status(s)).toEqual({
      kind: "failed",
      failure: { reason: "turn_limit", at: 20 },
    });
  });

  it("failed via the AGENT channel (llm) → { kind: 'failed', failure } carrying the error", () => {
    const agent = makeAgent({ retry: undefined }); // no retry → first failure is terminal
    let [s] = agent.start(agent.init(), "r", 0);
    [s] = agent.fail(s, brainErr("act", llmErr.error, 10), 10);
    expect(s.failure).toEqual({ reason: "llm", error: llmErr, at: 10 });
    expect(status(s)).toEqual({
      kind: "failed",
      failure: { reason: "llm", error: llmErr, at: 10 },
    });
  });

  it("failed via the MONITORED-RUN channel (deadline) → unified failure from run.failure", () => {
    const agent = makeAgent({ deadlineMs: 1000 });
    const [s0] = agent.start(agent.init(), "r", 100);
    const safety = agent
      .subs(s0)
      .find((sub) => sub.id.startsWith("monitored:safety:"));
    const [s] = agent.onTimer(s0, {
      _tag: "deadline_exceeded",
      id: safety?.id ?? "",
      atMs: 2000,
    });
    expect(s.run.phase).toBe("failed");
    expect(s.failure).toBeNull(); // the AGENT channel is empty here
    // The unified failure absorbs the run.failure channel — callers no longer
    // union state.failure vs state.run.failure by hand.
    expect(status(s)).toEqual({
      kind: "failed",
      failure: { reason: "deadline", at: 2000 },
    });
  });

  it("agentIsResumable is true exactly for running and suspended, across every status kind", () => {
    const agent = makeAgent({ maxTurns: 1, deadlineMs: 1000 });
    const [running] = agent.start(agent.init(), "r", 0);
    const [suspended] = agent.turn(
      running,
      turnWith(tool("c1"), tool("c2")),
      10,
    );
    let [done] = agent.start(makeAgent().init(), "r", 0);
    [done] = makeAgent().turn(done, turnWith(), 20);
    // A failure annotation on a RAW running phase: turn_limit leaves
    // `run.phase === "running"` and sets `state.failure`.
    let [annotated] = agent.start(agent.init(), "r", 0);
    [annotated] = agent.turn(annotated, turnWith(tool("c9")), 10);
    [annotated] = agent.toolOk(annotated, "c9", "x", 20);
    expect(annotated.run.phase).toBe("running");
    const safety = agent
      .subs(running)
      .find((sub) => sub.id.startsWith("monitored:safety:"));
    const [deadlined] = agent.onTimer(running, {
      _tag: "deadline_exceeded",
      id: safety?.id ?? "",
      atMs: 2000,
    });
    const { machine } = agent.toMachine<object>();
    const [cancelled] = machine.update.agent_cancel(running, {
      _tag: "agent_cancel",
      at: 9,
    });

    const matrix = [
      ["idle", agent.init(), "idle", false],
      ["running", running, "running", true],
      ["suspended", suspended, "suspended", true],
      ["done", done, "done", false],
      ["failure annotation on a running phase", annotated, "failed", false],
      ["failed by its deadline", deadlined, "failed", false],
      ["cancelled", cancelled, "cancelled", false],
    ] as const;
    for (const [name, state, kind, resumable] of matrix) {
      expect(status(state).kind, name).toBe(kind);
      expect(agentIsResumable(state), name).toBe(resumable);
    }
  });
});

// ---------------------------------------------------------------------------
// A Model saved before stages were removed — its input sat on the running item
// of `run.stepStates`. It must resume mid-run with the input moved to
// `state.input` and the queue dropped.
// ---------------------------------------------------------------------------

describe("createAgent — a Model saved with a stage queue", () => {
  it("resumes mid-run, moves the running stage's input to state.input, and the next brain call carries it", () => {
    const agent = makeAgent({
      input: "find it",
      payloadOf: (_conversation, _instructions, input) => ({ input }),
    });
    let [s] = agent.start(agent.init(), "r", 0);
    [s] = agent.turn(s, turnWith(tool("c1"), tool("c2"), tool("c3")), 10);
    [s] = agent.toolOk(s, "c1", "ok-1", 20);
    const { input: _gone, ...rest } = s;
    const saved = JSON.parse(
      JSON.stringify({
        ...rest,
        run: {
          ...s.run,
          stepStates: [
            {
              id: "stage:0",
              status: "running",
              input: "old request",
              enqueuedAt: 0,
              startedAt: 0,
            },
          ],
        },
      }),
    ) as typeof s;

    let [resumed] = agent.toolOk(saved, "c2", "ok-2", 30);
    expect(resumed.input).toBe("old request");
    expect("stepStates" in resumed.run).toBe(false);
    const [next, cmds] = agent.toolOk(resumed, "c3", "ok-3", 40);
    resumed = next;
    expect(resumed.conversation?.turnCount).toBe(1);
    expect(cmds).toEqual([
      {
        _tag: "resilient_run",
        key: "act",
        id: callIdOf("r", 1, "act", 0),
        input: {
          purpose: "act",
          payload: { input: "old request" },
        },
      },
    ]);
  });

  it("a saved queue whose running item has no string input resumes with input null", () => {
    const agent = makeAgent();
    const [s] = agent.start(agent.init(), "r", 0);
    const { input: _gone, ...rest } = s;
    const saved = {
      ...rest,
      run: { ...s.run, stepStates: [] },
    } as unknown as typeof s;
    const [resumed] = agent.turn(saved, turnWith(tool("c1")), 10);
    expect(resumed.input).toBeNull();
    expect("stepStates" in resumed.run).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// A Model saved while tools carried a timeout / retry ladder — its tool calls
// had a `toolResilience` slice beside the fan-out ledger. It must resume, with
// the slice dropped, and any call it was still waiting on is re-fired by `boot`
// like every other call in flight.
// ---------------------------------------------------------------------------

describe("createAgent — a Model saved with a tool-resilience slice", () => {
  const withLadder = (s: object) =>
    JSON.parse(
      JSON.stringify({
        ...s,
        toolResilience: {
          navigate: {
            calls: {
              "$tool:navigate#c2": { phase: "waiting_retry", attempt: 1 },
            },
          },
        },
      }),
    ) as ReturnType<ReturnType<typeof makeAgent>["init"]>;

  it("resumes mid-batch, drops the slice, and finishes the batch", () => {
    const agent = makeAgent();
    let [s] = agent.start(agent.init(), "r", 0);
    [s] = agent.turn(s, turnWith(tool("c1"), tool("c2"), tool("c3")), 10);
    [s] = agent.toolOk(s, "c1", "ok-1", 20);
    const saved = withLadder(s);
    expect("toolResilience" in saved).toBe(true);

    let [resumed] = agent.toolOk(saved, "c2", "ok-2", 30);
    expect("toolResilience" in resumed).toBe(false);
    const [next, cmds] = agent.toolOk(resumed, "c3", "ok-3", 40);
    resumed = next;
    expect("toolResilience" in resumed).toBe(false);
    expect(resumed.conversation?.turnCount).toBe(1);
    expect(cmds.map((c) => c._tag)).toEqual(["resilient_run"]);
    expect(resumed.conversation?.toolRecords.map((r) => r.call.callId)).toEqual(
      ["c1", "c2", "c3"],
    );
  });

  it("boot re-fires the call that was waiting on a retry", () => {
    const agent = makeAgent();
    let [s] = agent.start(agent.init(), "r", 0);
    [s] = agent.turn(s, turnWith(tool("c1"), tool("c2")), 10);
    [s] = agent.toolOk(s, "c1", "ok-1", 20);
    const saved = withLadder(s);

    const [booted, cmds] = agent.boot(saved, 100);

    expect("toolResilience" in booted).toBe(false);
    expect(cmds).toEqual([launched(tool("c2"))]);
  });
});

// ---------------------------------------------------------------------------
// A Model saved while the state kept a `refusedCalls` list of failed `callId`s.
// It must resume, with the list dropped, and fold the rest of its batch.
// ---------------------------------------------------------------------------

describe("createAgent — a Model saved with a refusedCalls list", () => {
  it("resumes mid-batch, drops the list, and finishes the batch", () => {
    const agent = makeAgent();
    let [s] = agent.start(agent.init(), "r", 0);
    [s] = agent.turn(s, turnWith(tool("c1"), tool("c2")), 10);
    [s] = agent.toolErr(
      s,
      "c1",
      { _tag: "thrown", kind: "error", reason: "thrown" },
      20,
    );
    const saved = JSON.parse(
      JSON.stringify({ ...s, refusedCalls: ["c1"] }),
    ) as typeof s;
    expect("refusedCalls" in saved).toBe(true);

    const [resumed, cmds] = agent.toolOk(saved, "c2", "ok-2", 30);

    expect("refusedCalls" in resumed).toBe(false);
    expect(resumed.conversation?.toolRecords.map((r) => r.call.callId)).toEqual(
      ["c1", "c2"],
    );
    expect(cmds.map((c) => c._tag)).toEqual(["resilient_run"]);
  });
});

// ---------------------------------------------------------------------------
// A Model saved while every model call named a model id. The id was always
// `null`; it rode on each in-flight call's input and on the `brain_started`
// note. It must resume with the field dropped, and a call it re-fires must be
// the call a current Model would have built.
// ---------------------------------------------------------------------------

describe("createAgent — a Model saved with a model id on its calls", () => {
  const withModelId = (s: object) => {
    const saved = JSON.parse(JSON.stringify(s)) as {
      resilience: { calls: Record<string, { input?: object }> };
      compaction: { calls: Record<string, unknown> };
      lifecycle: { kind: string }[];
    };
    const running = saved.resilience.calls.act;
    if (running?.input === undefined) throw new Error("no call in flight");
    running.input = { ...running.input, model: null };
    saved.compaction.calls.$compact = {
      phase: "waiting_retry",
      input: { purpose: "$compact", model: null, payload: null },
      retryAtMs: 50,
      budget: { remainingMs: 0, chargingSinceMs: 0 },
    };
    saved.lifecycle = saved.lifecycle.map((note) =>
      note.kind === "brain_started" ? { ...note, model: null } : note,
    );
    return saved as unknown as ReturnType<ReturnType<typeof makeAgent>["init"]>;
  };

  it("holds the field on the saved Model, and drops it on the next step", () => {
    const agent = makeAgent();
    const [started] = agent.start(agent.init(), "r", 0);
    const saved = withModelId(started);
    expect(JSON.stringify(saved)).toContain('"model":null');

    const [resumed] = agent.turn(saved, turnWith(), 10);

    expect(JSON.stringify(resumed)).not.toContain('"model"');
    expect(resumed.run.phase).toBe("done");
    expect(resumed.output).toEqual(turnWith());
  });

  it("boot re-fires the in-flight call without the field", () => {
    const agent = makeAgent();
    const [started] = agent.start(agent.init(), "r", 0);

    const [booted, cmds] = agent.boot(withModelId(started), 100);

    expect(cmds).toEqual([issued("r", 0)]);
    expect(JSON.stringify(booted)).not.toContain('"model"');
  });
});

// ---------------------------------------------------------------------------
// A Model saved while the call slices were the resilient-call's and the tool
// ledger was the fan-out's: a breaker, a rate-limit bucket, a cache and a clock
// on each slice, a budget on each call, and the fan-out's work-queue records
// and wave bookkeeping on the tools. It must resume with all of it dropped, and
// carry on from where it was.
// ---------------------------------------------------------------------------

describe("createAgent — a Model saved with the old call slices and tool ledger", () => {
  const oldSlice = {
    circuit: { phase: "closed", failures: 0 },
    bucket: { tokens: 1, capacity: 1, refillPerSec: 1, lastRefillMs: 0 },
    cache: { entries: {} },
    clockMs: 40,
  };
  const olded = (s: object) => {
    const saved = JSON.parse(JSON.stringify(s)) as {
      resilience: { calls: Record<string, object> };
      compaction: object;
      tools: object;
    };
    saved.resilience = {
      ...saved.resilience,
      ...oldSlice,
      calls: {
        act: {
          phase: "running",
          input: { purpose: "act", payload: null },
          budget: { remainingMs: 0, chargingSinceMs: 0 },
        },
      },
    } as typeof saved.resilience;
    saved.compaction = { ...saved.compaction, ...oldSlice };
    saved.tools = {
      ...saved.tools,
      items: [],
      waveDoneFrom: 0,
      waveFailedFrom: 0,
      joined: false,
    };
    return saved as unknown as ReturnType<ReturnType<typeof makeAgent>["init"]>;
  };
  const RETIRED = [
    "circuit",
    "bucket",
    "cache",
    "clockMs",
    "budget",
    "items",
    "waveDoneFrom",
    "waveFailedFrom",
    "joined",
  ];
  const holdsRetired = (s: object) =>
    RETIRED.filter((key) => JSON.stringify(s).includes(`"${key}"`));

  it("holds the retired fields on the saved Model, and drops them on the next step", () => {
    const agent = makeAgent();
    let [s] = agent.start(agent.init(), "r", 0);
    [s] = agent.turn(s, turnWith(tool("c1"), tool("c2")), 10);
    const saved = olded(s);
    expect(holdsRetired(saved).sort()).toEqual([...RETIRED].sort());

    const [resumed] = agent.toolOk(saved, "c1", "ok-1", 20);

    expect(holdsRetired(resumed)).toEqual([]);
    expect(resumed.tools.running.map((c) => c.callId)).toEqual(["c2"]);
    expect(resumed.tools.done).toHaveLength(1);
  });

  it("finishes the batch and fires the next brain call as a current Model would", () => {
    const agent = makeAgent();
    let [s] = agent.start(agent.init(), "r", 0);
    [s] = agent.turn(s, turnWith(tool("c1")), 10);
    const [current, currentCmds] = agent.toolOk(s, "c1", "ok-1", 20);

    const [resumed, cmds] = agent.toolOk(olded(s), "c1", "ok-1", 20);

    expect(cmds).toEqual(currentCmds);
    expect(resumed).toEqual(current);
  });

  it("boot re-fires the in-flight brain call, with the slice carrying nothing retired", () => {
    const agent = makeAgent();
    const [started] = agent.start(agent.init(), "r", 0);

    const [booted, cmds] = agent.boot(olded(started), 100);

    expect(cmds).toEqual([issued("r", 0)]);
    expect(holdsRetired(booted)).toEqual([]);
    expect(booted.resilience.calls.act).toEqual({
      phase: "running",
      input: { purpose: "act", payload: null },
    });
  });
});
