/**
 * An agent's durable log holds the conversation once (ADR 0050).
 *
 * The model-call Cmd an agent owes carries the whole prompt, and the prompt is the whole
 * conversation, so a log that wrote the Cmd on every turn wrote the conversation on every turn:
 * a hundred-turn run held about 6.4 MB of which almost all was prompts. The log keeps the Cmd
 * without its prompt, and the run builds the prompt again from the State when it hands the Cmd to
 * the model.
 *
 * What this file holds the agent to:
 *   - for every step of every kind of run, the Cmd the log keeps is the Cmd the step issued once
 *     the State after the step is applied to it, so the model is asked what it was asked;
 *   - the log's size grows with the turns, not with their square;
 *   - a log written before this change, with its prompts in it, still wakes and runs its call;
 *   - a call the State no longer waits on is not made again.
 */
import { cpSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { Cmd, Schema } from "../index";
import { logLedger, logUpdates } from "../index";
import { memoryJournal } from "../mem";
import { fileJournal } from "../node";
import { eventSourcedStore } from "../persistence";
import { run } from "../promise";
import { type AnyCmdDef, cmdContractOver } from "../pure/core";
import {
  type AgentMessage,
  type AgentTurn,
  agentCancelMsg,
  defineAgent,
  tool,
} from "./index";

const utf8 = new TextEncoder();
const anything = <T>(): Schema<T> => ({
  safeParse: (raw: unknown) => ({ success: true, data: raw as T }),
});
const storeOver = (
  journal: ReturnType<typeof memoryJournal>,
  snapshotEvery?: number,
) =>
  eventSourcedStore(journal, {
    state: anything<unknown>(),
    message: anything<{ _tag: string }>(),
    command: anything<Cmd>(),
    ...(snapshotEvery === undefined ? {} : { snapshotEvery }),
  });
const logKey = JSON.stringify(["default", "log"]);

/** What these tests use of a running agent, without its generics. */
type Running = {
  observe(
    callback: (
      msg: unknown,
      state: unknown,
      cmds?: readonly { readonly _tag: string }[],
    ) => void,
  ): unknown;
  dispatch(msg: unknown): Promise<unknown>;
  idle(): Promise<unknown>;
  stop(): Promise<unknown>;
};
type Wiring = { readonly machine: { readonly cmds?: readonly AnyCmdDef[] } };

/** Run a wired agent, over `store` when it has one. */
async function start(
  wired: Wiring,
  store?: ReturnType<typeof storeOver>,
  onError: (error: unknown) => void = (error) => {
    throw error;
  },
): Promise<Running> {
  return (await run(
    wired.machine as never,
    {
      ...wired,
      ...(store === undefined ? {} : { store, onError }),
      ctx: {},
    } as never,
  ).ready) as unknown as Running;
}

const begin = { _tag: "agent_start", runId: "run-1", at: 1 } as const;

const pad = "r".repeat(1_000);
const read = tool(
  "read",
  {
    description: "Read one document.",
    input: z.object({ n: z.number() }),
    ok: z.string(),
    err: [],
  },
  async ({ n }, _ctx, { ok }) => ok(`document ${n} ${pad}`),
);
const readCall = (n: number) => ({
  callId: `c${n}`,
  name: "read",
  args: { n },
});

/** A model that reads one document per call until `turns` calls have been made. */
const reader = (turns: number) => {
  let calls = 0;
  return async (_messages: readonly AgentMessage[]): Promise<AgentTurn> => {
    calls += 1;
    return calls < turns
      ? { content: `reading ${calls}`, toolCalls: [readCall(calls)] }
      : { content: "done", toolCalls: [] };
  };
};

const INSTRUCTIONS = "Read documents until told to stop.";
const SUMMARY = "SUMMARY";

describe("the Cmd the log keeps, and the Cmd it rebuilds from the State", () => {
  const retry = {
    baseMs: 1,
    factor: 2,
    capMs: 4,
    maxAttempts: 4,
    jitter: "none",
  } as const;
  const scenarios = {
    "a run of tool turns": () =>
      defineAgent({
        model: reader(4),
        tools: [read],
        instructions: INSTRUCTIONS,
      }).machine("Read them all"),
    "a model that throws twice before it answers": () => {
      let attempts = 0;
      return defineAgent({
        model: async () => {
          attempts += 1;
          if (attempts <= 2) throw new Error("429 from the provider");
          return { content: "answered", toolCalls: [] };
        },
        tools: [read],
        instructions: INSTRUCTIONS,
        retry,
      }).machine("Read them all");
    },
    "a finish the caller refuses with a nudge": () =>
      defineAgent({
        model: reader(3),
        tools: [read],
        instructions: INSTRUCTIONS,
        continueWhen: (state) =>
          (state.conversation?.turns.length ?? 0) < 2
            ? "Keep going, you have not read enough."
            : null,
      }).machine("Read them all"),
    "a transcript folded into a summary": () => {
      let call = 0;
      return defineAgent({
        model: async (messages) => {
          const head = messages[0];
          if (head?.role === "system" && head.content !== INSTRUCTIONS)
            return { content: SUMMARY, toolCalls: [] };
          call += 1;
          return call < 4
            ? { content: `reading ${call}`, toolCalls: [readCall(call)] }
            : { content: "done", toolCalls: [] };
        },
        tools: [read],
        instructions: INSTRUCTIONS,
        compaction: { keepTurns: 1, compactWhen: ({ turns }) => turns >= 2 },
      }).machine("Read them all");
    },
  } satisfies Record<string, () => Wiring>;

  it.each(
    Object.entries(scenarios),
  )("%s: every owed Cmd is rebuilt whole from the State after its step", async (_name, scenario) => {
    const wired = scenario();
    const rt = await start(wired);
    const { logged } = cmdContractOver(wired.machine.cmds ?? [], () => 0);
    const steps: {
      cmds: readonly { readonly _tag: string }[];
      state: unknown;
    }[] = [];
    rt.observe((_msg, state, cmds) => steps.push({ cmds: cmds ?? [], state }));
    await rt.dispatch(begin);
    await rt.idle();
    await rt.stop();

    const brain = steps.flatMap(({ cmds, state }) =>
      cmds
        .filter((cmd) => cmd._tag === "resilient_run")
        .map((cmd) => ({ cmd, state })),
    );
    expect(brain.length).toBeGreaterThan(0);
    for (const { cmd, state } of brain) {
      const kept = logged.keep(cmd);
      expect(kept).toMatchObject({ input: { payload: null } });
      expect(logged.restore(kept, state)).toEqual(cmd);
    }
    // Whatever else the agent owes is written whole.
    for (const { cmds, state } of steps)
      for (const cmd of cmds.filter((c) => c._tag !== "resilient_run")) {
        expect(logged.keep(cmd)).toBe(cmd);
        expect(logged.restore(cmd, state)).toBe(cmd);
      }
  });

  it("logUpdates shows each step's brain Cmd with the prompt it was given", async () => {
    const journal = memoryJournal();
    const store = storeOver(journal);
    const wired = scenarios["a run of tool turns"]();
    const rt = await start(wired, store);
    const handed: unknown[] = [];
    rt.observe((_msg, _state, cmds) => {
      for (const cmd of cmds ?? [])
        if (cmd._tag === "resilient_run") handed.push(cmd);
    });
    await rt.dispatch(begin);
    await rt.idle();
    await rt.stop();
    const log = await store.readLog();
    const traced = logUpdates(wired.machine as never, log as never).flatMap(
      ({ cmds }) =>
        (cmds as readonly { readonly _tag: string }[]).filter(
          (cmd) => cmd._tag === "resilient_run",
        ),
    );
    expect(traced.length).toBeGreaterThan(0);
    expect(traced).toEqual(handed);
    expect(logLedger(log).surviving()).toEqual([]);
  });
});

/** Run a `turns`-call reader on an event log and measure what it wrote. */
async function written(turns: number, snapshotEvery?: number) {
  const journal = memoryJournal();
  const wired = defineAgent({
    model: reader(turns),
    tools: [read],
    instructions: INSTRUCTIONS,
  }).machine("Read them all");
  const rt = await start(wired, storeOver(journal, snapshotEvery));
  await rt.dispatch(begin);
  await rt.stop();
  const log = await journal.read(logKey, 0);
  if (log._tag !== "read") throw new Error("the log is unreadable");
  const text = log.entries.map((entry) => entry.record).join("\n");
  return { text, bytes: utf8.encode(text).byteLength };
}

const count = (text: string, part: string) => text.split(part).length - 1;
const NEVER = Number.MAX_SAFE_INTEGER;

describe("the size of an agent's log", () => {
  it("holds each document the agent read once, however long the run", async () => {
    const { text } = await written(100, NEVER);
    for (const n of [1, 40, 99]) expect(count(text, `document ${n} `)).toBe(1);
  });

  it("grows with the turns, not with their square", async () => {
    const [fifty, hundred] = [
      await written(50, NEVER),
      await written(100, NEVER),
    ];
    // Twice the turns, about twice the bytes. The whole-Cmd log was 3.9 times as large.
    expect(hundred.bytes / fifty.bytes).toBeLessThan(2.3);
    expect(hundred.bytes).toBeLessThan(2_000 * 100 * 3);
  });

  it("holds a hundred turns of 1 KB documents in under half a megabyte, checkpoints included", async () => {
    // The whole-Cmd log held 6.4 MB for this run. A checkpoint every 100 steps writes the
    // conversation, 117 KB at the end, six times.
    const { bytes } = await written(100);
    expect(bytes).toBeLessThan(500_000);
  });
});

describe("a log written before the prompt was left out of it", () => {
  const fixture = new URL("./fixtures/written-by-0.42/", import.meta.url);
  const expected = JSON.parse(
    readFileSync(new URL("expected.json", fixture), "utf8"),
  ) as {
    readonly instructions: string;
    readonly input: string;
    readonly deliveryId: number;
  };

  it("wakes, runs the call it owed with the prompt it was written with, and finishes", async () => {
    const asked: (readonly AgentMessage[])[] = [];
    // The run appends to the log it wakes, so it wakes a copy.
    const dir = mkdtempSync(join(tmpdir(), "tea-written-by-0.42-"));
    cpSync(fixture.pathname, dir, { recursive: true });
    const store = eventSourcedStore(fileJournal(dir), {
      state: anything<unknown>(),
      message: anything<{ _tag: string }>(),
      command: anything<Cmd>(),
    });
    const before = logLedger(await store.readLog()).surviving();
    expect(before.map(({ id }) => id)).toEqual([expected.deliveryId]);
    expect(before[0]?.effect).toMatchObject({
      _tag: "resilient_run",
      input: { payload: { conversation: { turnCount: 2 } } },
    });

    const wired = defineAgent({
      model: async (messages): Promise<AgentTurn> => {
        asked.push(messages);
        return { content: "all read", toolCalls: [] };
      },
      tools: [read],
      instructions: expected.instructions,
    }).machine(expected.input);
    const rt = await start(wired, store);
    await rt.idle();
    await rt.stop();

    expect(asked).toHaveLength(1);
    const prompt = JSON.stringify(asked[0]);
    expect(prompt).toContain("document 1: ");
    expect(prompt).toContain("document 2: ");
    expect(logLedger(await store.readLog()).surviving()).toEqual([]);
  });
});

describe("a call the State no longer waits on", () => {
  it("is confirmed on a wake without asking the model", async () => {
    const journal = memoryJournal();
    const hung = defineAgent({
      model: () => new Promise<AgentTurn>(() => {}),
      tools: [read],
      instructions: INSTRUCTIONS,
    }).machine("Read them all");
    // A run lost inside its model call. The stop was admitted behind the call, which holds
    // the run's steps, so it is on the log and not applied: the call is owed and the run is over.
    const first = await start(hung, storeOver(journal), () => {});
    void first.dispatch(begin);
    void first.dispatch(agentCancelMsg(2));
    for (let i = 0; i < 400; i++) {
      const { records } = await storeOver(journal).readLog();
      if (
        records.some(
          ({ record }) =>
            record._tag === "message" && record.msg._tag === "agent_cancel",
        )
      )
        break;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(
      logLedger(await storeOver(journal).readLog()).surviving(),
    ).toHaveLength(1);

    let asked = 0;
    const wired = defineAgent({
      model: async () => {
        asked += 1;
        return { content: "should not be asked", toolCalls: [] };
      },
      tools: [read],
      instructions: INSTRUCTIONS,
    }).machine("Read them all");
    const store = storeOver(journal);
    const woken = await start(wired, store);
    await woken.idle();
    await woken.stop();
    expect(asked).toBe(0);
    expect(logLedger(await store.readLog()).surviving()).toEqual([]);
  });
});
