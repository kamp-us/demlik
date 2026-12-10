import { describe, expect, it } from "vitest";
import { IdentityDropNotice } from "../index";
import { run } from "../promise";
import { createAgent } from "./create-agent";
import {
  advance,
  answer,
  ask,
  brainCmdOf,
  brainErr,
  brainOk,
  compactCmdOf,
  compactErr,
  compactOk,
  drive,
  retry,
  retryTimer,
  settledView,
  start,
  type Tools,
  tools,
} from "./fixtures/by-hand";
import { type AgentLlmRunCmd, status } from "./index";

// ---------------------------------------------------------------------------
// A settle answers the one call it was issued for.
//
// The engine folds a handler's returned Msg behind whatever was queued while
// the handler ran. So a model answer can land after the run it belongs to was
// restarted, after the turn it belongs to moved on, or after the attempt it
// belongs to was given up on. Each fixture drives a realistic run (four turns,
// two tools a turn, a compaction every few turns, five retry attempts) and
// then delivers an answer the run has moved past. It must change nothing and
// project nothing.
// ---------------------------------------------------------------------------

describe("an answer from an earlier turn is dropped, not applied to the turn in flight", () => {
  it("each of four turns survives a duplicate of every earlier turn's answer", () => {
    const run = drive();
    let cmd = brainCmdOf(start(run, "run-1", 0).cmds);
    const earlier: AgentLlmRunCmd[] = [];
    for (let turn = 0; turn < 4; turn++) {
      // Every earlier turn's model call answers again, with different words.
      // The turn in flight must not take any of them.
      const before = run.state;
      for (const old of earlier) {
        const late = run.send(
          brainOk(old, answer(`stale ${old.id}`), run.tick()),
        );
        expect(late.cmds).toEqual([]);
        expect(late.events).toEqual([]);
        expect(settledView(run.state)).toEqual(settledView(before));
      }
      earlier.push(cmd);
      if (turn === 3) {
        run.send(brainOk(cmd, answer("the real answer"), run.tick()));
        break;
      }
      run.send(brainOk(cmd, ask(turn), run.tick()));
      run.send(run.settledTool(`t${turn}a`, run.tick()));
      cmd = brainCmdOf(run.send(run.settledTool(`t${turn}b`, run.tick())).cmds);
    }

    const final = status(run.state);
    expect(final.kind === "done" && final.output?.content).toBe(
      "the real answer",
    );
    expect(
      run.seen.flatMap((e) =>
        e._tag === "TurnSettled" ? [e.turn.content] : [],
      ),
    ).toEqual(["turn 0", "turn 1", "turn 2", "the real answer"]);
  });

  it("a restarted run is not answered by the runs it replaced", () => {
    const run = drive();
    const asked: Array<{
      readonly runId: string;
      readonly cmd: AgentLlmRunCmd;
    }> = [];
    for (const runId of ["run-a", "run-b", "run-c", "run-d"]) {
      const cmd = brainCmdOf(start(run, runId).cmds);
      // Every earlier run's call answers into the run that replaced it. All of
      // them were issued for turn 0, the turn this run is on.
      const before = run.state;
      for (const old of asked) {
        const late = run.send(
          brainOk(old.cmd, answer(`from ${old.runId}`), run.tick()),
        );
        expect(late.events).toEqual([]);
        expect(settledView(run.state)).toEqual(settledView(before));
      }
      asked.push({ runId, cmd });
    }
    const last = asked.at(-1);
    if (last === undefined) throw new Error("no run started");

    run.send(brainOk(last.cmd, answer("run-d answers"), run.tick()));

    const final = status(run.state);
    expect(final.kind === "done" && final.output?.content).toBe(
      "run-d answers",
    );
    expect(run.state.run.phase === "done" && run.state.run.runId).toBe("run-d");
  });

  it("a failed attempt's duplicate does not count against the next attempt", () => {
    const run = drive({ retry: { ...retry, maxAttempts: 6 } });
    let cmd = brainCmdOf(start(run, "run-1", 0).cmds);
    const failed: AgentLlmRunCmd[] = [];
    for (let attempt = 1; attempt <= 3; attempt++) {
      failed.push(cmd);
      run.send(brainErr(cmd, `rate limited ${attempt}`, 10 * attempt));
      const waiting = run.state.resilience.calls.act;
      if (waiting?.phase !== "waiting_retry") throw new Error("no retry armed");
      cmd = brainCmdOf(run.send(retryTimer("act", waiting.retryAtMs)).cmds);
      // Each earlier attempt's failure arrives again while this one is out.
      const before = run.state;
      for (const old of failed) {
        run.send(brainErr(old, "duplicate", 10 * attempt + 1));
        expect(settledView(run.state)).toEqual(settledView(before));
      }
      expect(run.state.resilience.retry.act?.attempt).toBe(attempt);
      expect(run.state.resilience.calls.act?.phase).toBe("running");
    }

    run.send(brainOk(cmd, answer("finally"), 100));

    expect(status(run.state).kind).toBe("done");
  });
});

describe("a summary from an earlier compaction is dropped, not folded into the current one", () => {
  // Fold everything but the newest turn once there are three turns.
  const compaction = {
    planCompaction: (c: { readonly turns: readonly unknown[] }) =>
      c.turns.length >= 3 ? c.turns.length - 1 : 0,
  };

  it("three compactions, each followed by every summary before it", () => {
    const run = drive({ compaction, retry });
    let cmd = brainCmdOf(start(run, "run-1", 0).cmds);
    const summaries: ReturnType<typeof compactCmdOf>[] = [];
    for (let turn = 0; summaries.length < 3; turn++) {
      run.send(brainOk(cmd, ask(turn), run.tick()));
      run.send(run.settledTool(`t${turn}a`, run.tick()));
      const next = run.send(run.settledTool(`t${turn}b`, run.tick())).cmds;
      if (!next.some((c) => (c as { _tag?: string })._tag === "compact_run")) {
        cmd = brainCmdOf(next);
        continue;
      }
      // A compaction is in flight: every earlier summary arrives again.
      const asking = compactCmdOf(next);
      const before = run.state;
      for (const old of summaries) {
        run.send(compactOk(old, `stale from ${old.id}`, run.tick()));
        expect(settledView(run.state)).toEqual(settledView(before));
      }
      expect(run.state.conversation?.awaiting.kind).toBe("compacting");
      summaries.push(asking);
      cmd = brainCmdOf(
        run.send(compactOk(asking, `summary ${summaries.length}`, run.tick()))
          .cmds,
      );
    }

    const heads = run.state.conversation?.turns.map((t) => t.content) ?? [];
    expect(heads[0]).toBe("summary 3");
    expect(heads.some((content) => content.startsWith("stale"))).toBe(false);
  });

  it("drops summary success and failure without ids during compaction", () => {
    const run = drive({ compaction, retry });
    const { last } = advance(run, 3);
    const { id: _id, ...cmd } = compactCmdOf(last);
    const before = run.state;

    for (const msg of [
      compactOk(cmd, "stale summary", run.tick()),
      compactErr(cmd, "stale failure", run.tick()),
    ]) {
      expect(run.send(msg)).toEqual({ cmds: [], events: [] });
      expect(run.state).toBe(before);
    }
  });

  it("a summary that arrives during a brain call is dropped too", () => {
    const run = drive({ compaction, retry });
    const { issued, last } = advance(run, 3);
    const asking = compactCmdOf(last);
    const folded = run.send(compactOk(asking, "summary", run.tick()));
    const brain = brainCmdOf(folded.cmds);
    expect(issued).toHaveLength(3);
    const before = run.state;

    const again = run.send(compactOk(asking, "summary again", run.tick()));

    expect(again.cmds).toEqual([]);
    expect(settledView(run.state)).toEqual(settledView(before));
    expect(run.state.resilience.calls.act?.phase).toBe("running");
    expect(brain.id).not.toBe(asking.id);
  });
});

describe("a retry timer is for the wait that armed it", () => {
  /** Two waits in: the first one's timer has fired and the second one is armed. */
  function secondWait() {
    const run = drive({ retry: { ...retry, maxAttempts: 6 } });
    const first = brainCmdOf(start(run, "run-1", 0).cmds);
    run.send(brainErr(first, "down", 10));
    const wait1 = run.state.resilience.calls.act;
    if (wait1?.phase !== "waiting_retry") throw new Error("no first wait");
    const second = brainCmdOf(
      run.send(retryTimer("act", wait1.retryAtMs)).cmds,
    );
    run.send(brainErr(second, "down again", 20_000));
    const wait2 = run.state.resilience.calls.act;
    if (wait2?.phase !== "waiting_retry") throw new Error("no second wait");
    return { run, wait1, wait2 };
  }

  it("a second copy of the first wait's timer does not call the model early", () => {
    const { run, wait1, wait2 } = secondWait();
    expect(wait2.retryAtMs).toBeGreaterThan(wait1.retryAtMs);
    const before = run.state;

    const dup = run.send(retryTimer("act", wait1.retryAtMs));

    expect(dup.cmds).toEqual([]);
    expect(dup.events).toEqual([]);
    expect(settledView(run.state)).toEqual(settledView(before));
    expect(run.state.resilience.calls.act).toEqual(wait2);
    expect(run.state.resilience.retry.act?.attempt).toBe(2);
  });

  it("the second wait's own timer still calls the model, on the attempt it was armed for", () => {
    const { run, wait1, wait2 } = secondWait();
    run.send(retryTimer("act", wait1.retryAtMs));

    const fired = run.send(retryTimer("act", wait2.retryAtMs));

    expect(brainCmdOf(fired.cmds).id).toMatch(/:act:2$/);
    expect(run.state.resilience.calls.act?.phase).toBe("running");
  });
});

describe("a restarted run starts its retry count from nothing", () => {
  it("a run that spent its retries does not leave the next run none", () => {
    const run = drive({ retry: { ...retry, maxAttempts: 2 } });
    let cmd = brainCmdOf(start(run, "run-1", 0).cmds);
    for (let i = 0; i < 2; i++) {
      run.send(brainErr(cmd, `down ${i}`, 10 + i));
      const waiting = run.state.resilience.calls.act;
      if (waiting?.phase !== "waiting_retry") break;
      cmd = brainCmdOf(run.send(retryTimer("act", waiting.retryAtMs)).cmds);
    }
    expect(status(run.state).kind).toBe("failed");

    // The next run's first failure is its first: a retry is armed.
    const second = brainCmdOf(start(run, "run-2").cmds);
    expect(run.state.resilience.retry).toEqual({});
    run.send(brainErr(second, "down again", 100));

    expect(run.state.resilience.calls.act?.phase).toBe("waiting_retry");
    expect(status(run.state)).toEqual({ kind: "running" });
  });
});

// ---------------------------------------------------------------------------
// Through the engine: the Msg a handler returns folds behind what was queued.
// ---------------------------------------------------------------------------

describe("a model answer that lands after its run was restarted", () => {
  it("drops an answer with no id after the run restarts", () => {
    const run = drive();
    const old = brainCmdOf(start(run, "run-a", 0).cmds);
    start(run, "run-b", 1);
    const before = run.state;
    const late = brainOk(old, answer("run A's answer"), run.tick());
    const { id: _id, ...cmd } = late.cmd;

    expect(run.send({ ...late, cmd })).toEqual({ cmds: [], events: [] });
    expect(run.state).toBe(before);
  });

  it("is dropped by the engine, and the new run finishes on its own answer", async () => {
    const answers: Array<(turn: unknown) => void> = [];
    const agent = createAgent<Tools>({
      model: () =>
        new Promise((resolve) => {
          answers.push(resolve);
        }),
      tools,
    });
    const wired = agent.toMachine();
    const drops: unknown[] = [];
    const rt = await run(wired.machine, {
      ctx: {},
      interpret: wired.interpret,
      subscribe: wired.subscribe,
      terminal: (s) => agent.isSettled(s),
      onError: (error, { phase }) => {
        if (phase === "identity-drop") drops.push(error);
      },
    }).ready;

    // Run A's model call is out. Run B is requested while it is, so B's start
    // folds before A's answer does.
    void rt.dispatch({ _tag: "agent_start", runId: "run-a", at: 1 });
    await until(() => answers.length === 1);
    void rt.dispatch({ _tag: "agent_start", runId: "run-b", at: 2 });
    const old = brainCmdOf(start(drive(), "run-a", 1).cmds);
    const late = brainOk(old, answer("unaddressed answer"), 3);
    const { id: _id, ...cmd } = late.cmd;
    const lateDispatch = rt.dispatch({ ...late, cmd });
    answers[0]?.(answer("run A's answer"));
    await until(() => answers.length === 2);
    await settle();

    // B is still waiting for its own answer.
    expect(status(rt.getState())).toEqual({ kind: "running" });

    answers[1]?.(answer("run B's answer"));
    await lateDispatch;
    expect(drops).toEqual([
      expect.any(IdentityDropNotice),
      expect.any(IdentityDropNotice),
    ]);
    const final = await rt.done();
    await rt.stop();

    const ended = status(final);
    expect(ended.kind === "done" && ended.output?.content).toBe(
      "run B's answer",
    );
    expect(final.run.phase === "done" && final.run.runId).toBe("run-b");
  });
});

/** Wait for `ready` without a fixed sleep. */
async function until(ready: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !ready(); i++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  if (!ready()) throw new Error("timed out");
}

async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 20));
}
