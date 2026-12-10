import { describe, expect, it } from "vitest";
import { run as runMachine } from "../promise";
import { COMPACTION_PURPOSE } from "./compaction";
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
  type Driven,
  drive,
  type Msg,
  retry,
  retryTimer,
  settledView,
  start,
  type Tools,
  tools,
} from "./fixtures/by-hand";
import { type AgentLlmErrMsg, type AgentLlmRunCmd, status } from "./index";

// ---------------------------------------------------------------------------
// A run that is over, and a call that is not the one in flight, change nothing.
//
// What a user sees today: a model failure that arrives twice ends a run that
// still had retries, a failure after `done` turns it `failed`, a cancelled run
// calls the model once more when its retry timer fires, and a tool that
// finishes after the run ended still reports `ToolSettled`. Each fixture drives
// a realistic run (three turns, two tools a turn) before it delivers the Msg.
// ---------------------------------------------------------------------------

/** A failure Msg as a log written before calls had ids holds it: no call id. */
const unaddressed = (msg: AgentLlmErrMsg): AgentLlmErrMsg => {
  const { id: _id, ...cmd } = msg.cmd;
  return { ...msg, cmd };
};

describe("a model failure that is not the call in flight changes nothing", () => {
  it("a second failure while a retry is armed neither ends the run nor spends an attempt", () => {
    const run = drive({ retry });
    const cmd = brainCmdOf(start(run, "run-1", 0).cmds);
    run.send(brainErr(cmd, "rate limited", 10));
    const armed = run.state;
    expect(armed.resilience.calls.act?.phase).toBe("waiting_retry");

    for (let i = 0; i < 5; i++) {
      run.send(unaddressed(brainErr(cmd, "rate limited", 11 + i)));
    }

    expect(settledView(run.state)).toEqual(settledView(armed));
    expect(status(run.state)).toEqual({ kind: "running" });
    expect(run.state.failure).toBeNull();
  });

  it("a failure after the run is done leaves it done", () => {
    const run = drive({ retry });
    const { issued } = advance(run, 3);
    const last = issued.at(-1);
    if (last === undefined) throw new Error("no brain call in flight");
    run.send(brainOk(last, answer("all done"), run.tick()));
    expect(status(run.state).kind).toBe("done");
    const ended = run.state;

    const late = run.send(unaddressed(brainErr(last, "too late", 99)));

    expect(late.events).toEqual([]);
    expect(settledView(run.state)).toEqual(settledView(ended));
    expect(status(run.state).kind).toBe("done");
  });

  it("a failure while the turn's tools are running changes nothing", () => {
    const run = drive({ retry });
    const cmd = brainCmdOf(start(run, "run-1", 0).cmds);
    run.send(brainOk(cmd, ask(0), 1));
    const midTools = run.state;
    expect(status(midTools).kind).toBe("suspended");

    run.send(unaddressed(brainErr(cmd, "stray", 2)));

    expect(settledView(run.state)).toEqual(settledView(midTools));
  });

  it("a second failure of the summary call does not wedge the compaction", () => {
    const compaction = {
      planCompaction: (c: { readonly turns: readonly unknown[] }) =>
        c.turns.length >= 3 ? c.turns.length - 1 : 0,
    };
    const run = drive({ compaction, retry });
    const { last } = advance(run, 3);
    expect(run.state.conversation?.awaiting.kind).toBe("compacting");
    const asking = compactCmdOf(last);
    const { id: _id, ...unaddressedAsk } = asking;

    run.send(compactErr(asking, "overloaded", 70));
    const waiting = run.state.compaction.calls[COMPACTION_PURPOSE];
    expect(waiting?.phase).toBe("waiting_retry");
    // The same failure arrives a second time while the retry waits.
    const before = run.state;
    run.send({
      ...compactErr(unaddressedAsk as typeof asking, "overloaded", 71),
    });
    expect(settledView(run.state)).toEqual(settledView(before));
    expect(run.state.compaction.calls[COMPACTION_PURPOSE]?.phase).toBe(
      "waiting_retry",
    );

    // The retry timer still re-issues the summary call: the run is not wedged.
    if (waiting?.phase !== "waiting_retry") throw new Error("retry not armed");
    const fired = run.send(retryTimer(COMPACTION_PURPOSE, waiting.retryAtMs));
    expect(compactCmdOf(fired.cmds)._tag).toBe("compact_run");
  });
});

interface Ending {
  readonly name: string;
  /** A run that has done real work and then ended this way. */
  readonly build: () => {
    readonly run: Driven;
    /** Every brain call the run issued: the answers that can still arrive. */
    readonly issued: readonly AgentLlmRunCmd[];
    /** A tool settle the run already took, or one still out when it ended. */
    readonly lateTool: Msg;
  };
}

// A watchdog that never fires on its own in these fixtures: a run that is over
// must not leave it armed.
const deadlineMs = 60_000;

const endings: readonly Ending[] = [
  {
    name: "done",
    build: () => {
      const run = drive({ retry, deadlineMs });
      const { issued } = advance(run, 3);
      const last = issued.at(-1);
      if (last === undefined) throw new Error("no brain call in flight");
      run.send(brainOk(last, answer("all done"), 90));
      return { run, issued, lateTool: run.settledTool("t2b", 91) };
    },
  },
  {
    name: "maxTurns",
    build: () => {
      const run = drive({ retry, deadlineMs, maxTurns: 3 });
      const { issued } = advance(run, 3);
      return { run, issued, lateTool: run.settledTool("t2b", 91) };
    },
  },
  {
    name: "maxElapsedMs",
    build: () => {
      const run = drive({ retry, deadlineMs, maxElapsedMs: 50 });
      const first = brainCmdOf(start(run, "run-1", 0).cmds);
      run.send(brainOk(first, ask(0), 10));
      run.send(run.settledTool("t0a", 20));
      run.send(run.settledTool("t0b", 60));
      return { run, issued: [first], lateTool: run.settledTool("t0b", 61) };
    },
  },
  {
    name: "an exhausted retry",
    build: () => {
      const run = drive({ retry: { ...retry, maxAttempts: 2 }, deadlineMs });
      const issued = [...advance(run, 2).issued];
      for (let i = 0; i < 2; i++) {
        const cmd = issued.at(-1);
        if (cmd === undefined) throw new Error("no brain call in flight");
        run.send(brainErr(cmd, `down ${i}`, 50 + i));
        const waiting = run.state.resilience.calls.act;
        if (waiting?.phase !== "waiting_retry") break;
        issued.push(
          brainCmdOf(run.send(retryTimer("act", waiting.retryAtMs)).cmds),
        );
      }
      expect(status(run.state).kind).toBe("failed");
      return { run, issued, lateTool: run.settledTool("t1b", 91) };
    },
  },
  {
    name: "the watchdog",
    build: () => {
      const run = drive({ retry, deadlineMs: 1_000 });
      const first = brainCmdOf(start(run, "run-1", 0).cmds);
      run.send(brainOk(first, ask(0), 10));
      run.send(run.settledTool("t0a", 20));
      // The second tool is still out when the no-progress deadline fires.
      const [sub] = run.agent.subs(run.state);
      if (sub === undefined) throw new Error("no deadline armed");
      run.send({ _tag: "deadline_exceeded", id: sub.id, atMs: sub.atMs });
      expect(status(run.state).kind).toBe("failed");
      return { run, issued: [first], lateTool: run.settledTool("t0b", 2_000) };
    },
  },
  {
    name: "a cancel",
    build: () => {
      const run = drive({ retry, deadlineMs });
      const first = brainCmdOf(start(run, "run-1", 0).cmds);
      run.send(brainOk(first, ask(0), 10));
      run.send(run.settledTool("t0a", 20));
      run.send({ _tag: "agent_cancel", at: 30 });
      expect(status(run.state).kind).toBe("cancelled");
      return { run, issued: [first], lateTool: run.settledTool("t0b", 40) };
    },
  },
];

describe.each(endings)("a run that ended by $name", ({ build }) => {
  it("ignores a late tool settle: the Model is unchanged and no event is projected", () => {
    const { run, lateTool } = build();
    const ended = run.state;
    const shown = run.seen.length;

    const out = run.send(lateTool);

    expect(out.cmds).toEqual([]);
    expect(out.events).toEqual([]);
    expect(run.seen).toHaveLength(shown);
    expect(settledView(run.state)).toEqual(settledView(ended));
  });

  it("ignores a late model answer from any call it issued", () => {
    const { run, issued } = build();
    const ended = run.state;

    for (const [i, cmd] of issued.entries()) {
      const out = run.send(brainOk(cmd, answer(`late ${i}`), 5_000 + i));
      expect(out.cmds).toEqual([]);
      expect(out.events).toEqual([]);
      expect(settledView(run.state)).toEqual(settledView(ended));
    }
  });

  it("ignores a late model failure from any call it issued", () => {
    const { run, issued } = build();
    const ended = run.state;

    for (const [i, cmd] of issued.entries()) {
      const out = run.send(unaddressed(brainErr(cmd, `late ${i}`, 6_000 + i)));
      expect(out.cmds).toEqual([]);
      expect(settledView(run.state)).toEqual(settledView(ended));
    }
    expect(status(run.state)).toEqual(status(ended));
  });

  it("arms no timer, and ignores one that fires anyway", () => {
    const { run } = build();
    const ended = run.state;

    expect(run.agent.subs(run.state)).toEqual([]);

    // A watchdog or retry timer that was already due when the run ended.
    for (const id of [
      `monitored:safety:run-1:${ended.run.phase === "idle" ? 0 : ended.run.progressSeq}`,
      "resilient:retry:act",
      `resilient:retry:${COMPACTION_PURPOSE}`,
    ]) {
      const out = run.send({ _tag: "deadline_exceeded", id, atMs: 9_999 });
      expect(out.cmds).toEqual([]);
      expect(settledView(run.state)).toEqual(settledView(ended));
    }
  });
});

describe("a run stopped while a retry waits", () => {
  const compaction = {
    planCompaction: (c: { readonly turns: readonly unknown[] }) =>
      c.turns.length >= 3 ? c.turns.length - 1 : 0,
  };

  it("a cancelled brain retry arms no timer and calls the model no more", () => {
    const run = drive({ retry });
    const { issued } = advance(run, 3);
    const last = issued.at(-1);
    if (last === undefined) throw new Error("no brain call in flight");
    run.send(brainErr(last, "rate limited", 100));
    const waiting = run.state.resilience.calls.act;
    if (waiting?.phase !== "waiting_retry") throw new Error("no retry armed");
    expect(run.agent.subs(run.state).map((s) => s.id)).toEqual([
      "resilient:retry:act",
    ]);

    run.send({ _tag: "agent_cancel", at: 101 });
    expect(run.agent.subs(run.state)).toEqual([]);
    const fired = run.send(retryTimer("act", waiting.retryAtMs));

    expect(fired.cmds).toEqual([]);
    expect(status(run.state).kind).toBe("cancelled");
  });

  it("a cancelled summary retry arms no timer and calls the model no more", () => {
    const run = drive({ compaction, retry });
    const { last } = advance(run, 3);
    run.send(compactErr(compactCmdOf(last), "overloaded", 100));
    const waiting = run.state.compaction.calls[COMPACTION_PURPOSE];
    if (waiting?.phase !== "waiting_retry") throw new Error("no retry armed");

    run.send({ _tag: "agent_cancel", at: 101 });
    expect(run.agent.subs(run.state)).toEqual([]);
    const fired = run.send(retryTimer(COMPACTION_PURPOSE, waiting.retryAtMs));

    expect(fired.cmds).toEqual([]);
    expect(status(run.state).kind).toBe("cancelled");
  });

  it("a watchdog that fails the run while a retry waits leaves nothing armed", () => {
    // The backoff outlasts the no-progress deadline, so the watchdog wins.
    const slow = {
      ...retry,
      baseMs: 5_000,
      capMs: 5_000,
      jitter: "none" as const,
    };
    const run = drive({ retry: slow, deadlineMs: 1_000 });
    const first = brainCmdOf(start(run, "run-1", 0).cmds);
    run.send(brainErr(first, "down", 10));
    const waiting = run.state.resilience.calls.act;
    if (waiting?.phase !== "waiting_retry") throw new Error("no retry armed");
    const watchdog = run.agent
      .subs(run.state)
      .find((s) => s.id.startsWith("monitored:"));
    if (watchdog === undefined) throw new Error("no deadline armed");
    run.send({
      _tag: "deadline_exceeded",
      id: watchdog.id,
      atMs: watchdog.atMs,
    });
    expect(status(run.state).kind).toBe("failed");

    expect(run.agent.subs(run.state)).toEqual([]);
    const fired = run.send(retryTimer("act", waiting.retryAtMs));

    expect(fired.cmds).toEqual([]);
    expect(status(run.state).kind).toBe("failed");
  });
});

describe("through the engine, a cancelled run stays quiet", () => {
  it("does not call the model again when its retry timer would have fired", async () => {
    let calls = 0;
    const agent = createAgent<Tools>({
      model: async () => {
        calls += 1;
        throw new Error("rate limited");
      },
      tools,
      retry: {
        baseMs: 30,
        factor: 1,
        capMs: 30,
        maxAttempts: 5,
        jitter: "none",
      },
    });
    const wired = agent.toMachine();
    const rt = await runMachine(wired.machine, {
      ctx: {},
      interpret: wired.interpret,
      subscribe: wired.subscribe,
    }).ready;

    await rt.dispatch({ _tag: "agent_start", runId: "run-1", at: Date.now() });
    await until(
      () => rt.getState().resilience.calls.act?.phase === "waiting_retry",
    );
    expect(calls).toBe(1);

    await rt.dispatch({ _tag: "agent_cancel", at: Date.now() });
    // Long enough for the retry timer to have fired three times over.
    await new Promise((resolve) => setTimeout(resolve, 120));

    expect(calls).toBe(1);
    expect(status(rt.getState()).kind).toBe("cancelled");
    await rt.stop();
  });
});

async function until(ready: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !ready(); i++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  if (!ready()) throw new Error("timed out");
}
