/**
 * ADR 0025 on a run with a log: once `stop()` has given up, tea starts no store call, Sub or
 * handler. What already landed is still told. A committed State reaches the observers, `onBoot`
 * handlers and `subscribe` listeners, as it does on a snapshot store (#311, #695, and the
 * snapshot twin `src/effect/stop-store-calls.test.ts`).
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { Cmd, DrainTimeoutNotice, defineMachine, owed } from "../../index";
import { memoryJournal } from "../../mem";
import { eventSourcedStore } from "../../persistence";
import { run } from "../../promise";
import { readInstalledState } from "../engine/installed-state";
import type { Journal } from "../journal";

const work = Cmd.define("work", {
  input: z.object({}),
  ok: z.string(),
  err: [],
});
const state = z.object({ asked: z.number() });
const command = z.object({ _tag: z.literal(work.cmdType) });
const message = z.discriminatedUnion("_tag", [
  z.object({ _tag: z.literal("ask") }),
  z.object({
    _tag: z.literal(work.okType),
    cmd: command,
    value: z.string(),
    at: z.number(),
  }),
  z.object({
    _tag: z.literal(work.errType),
    cmd: command,
    error: z.object({ _tag: z.literal("malformed_result") }),
    at: z.number(),
  }),
]);
const options = { state, message, command };
type State = z.infer<typeof state>;

const machine = () =>
  defineMachine({
    types: { model: {} as State, msg: {} as { readonly _tag: "ask" } },
    cmds: [work],
    init: (loaded) => [loaded ?? { asked: 0 }, []],
    update: {
      ask: (s) => [{ asked: s.asked + 1 }, [work({})]],
      work_ok: (s) => [s, []],
      work_err: (s) => [s, []],
    },
  });

const LIMIT_MS = 20;
const hold = () => {
  let release!: () => void;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { released, release };
};
const until = async (holds: () => boolean) => {
  while (!holds()) await new Promise((resolve) => setTimeout(resolve, 1));
};
const settleLateWork = () => new Promise((resolve) => setTimeout(resolve, 30));

/** `journal`, with the `n`th call of `verb` held until released. Counts every call. */
function holding(journal: Journal, verb: "read" | "append", n: number) {
  const held = hold();
  const calls = { read: 0, append: 0 };
  const wrapped: Journal = {
    ...journal,
    async read(stream, after, limit) {
      calls.read += 1;
      if (verb === "read" && calls.read === n) await held.released;
      return journal.read(stream, after, limit);
    },
    async append(stream, records) {
      calls.append += 1;
      if (verb === "append" && calls.append === n) await held.released;
      return journal.append(stream, records);
    },
  };
  return { journal: wrapped, calls, release: held.release };
}

/** A log with one step committed; its `work` is still owed or already done. */
async function born(journal: Journal, outcome: "owed" | "done") {
  const first = await run(machine(), {
    store: eventSourcedStore(journal, options),
    interpret: { work: async () => (outcome === "owed" ? owed() : undefined) },
    onError: () => {},
  }).ready;
  await first.dispatch({ _tag: "ask" });
  await first.stop();
}

describe("a run on a log store that stop() gave up on", () => {
  it("boots to the recovered State, tells it, and starts and writes nothing", async () => {
    const journal = memoryJournal();
    // A live boot would hand the owed `work` out; this one must not.
    await born(journal, "owed");
    const slow = holding(journal, "read", 1);
    const reports: unknown[] = [];
    const handled: string[] = [];
    const booting = run(machine(), {
      store: eventSourcedStore(slow.journal, options),
      disposeTimeoutMs: LIMIT_MS,
      onError: (error) => reports.push(error),
      interpret: {
        work: async () => {
          handled.push("work");
        },
      },
    });
    await until(() => slow.calls.read === 1);
    await booting.stop();
    const writes = slow.calls.append;
    slow.release();
    const live = await booting.ready;
    await settleLateWork();

    // The State the log held is installed and told, as a snapshot store's late boot does.
    expect(live.getState()).toEqual({ asked: 1 });
    expect(readInstalledState(live)).toEqual({ asked: 1 });
    const booted: State[] = [];
    live.onBoot((s) => booted.push(s));
    expect(booted).toEqual([{ asked: 1 }]);
    // Nothing started, nothing written.
    expect(handled).toEqual([]);
    expect(slow.calls.append).toBe(writes);
    expect(reports.some((e) => e instanceof DrainTimeoutNotice)).toBe(true);
  });

  it("tells the State a step committed after stop() gave up, and starts nothing", async () => {
    const journal = memoryJournal();
    await born(journal, "done");
    // The step's admission is the first append of the run, its commit the second.
    const slow = holding(journal, "append", 2);
    const handled: string[] = [];
    const live = await run(machine(), {
      store: eventSourcedStore(slow.journal, options),
      disposeTimeoutMs: LIMIT_MS,
      onError: () => {},
      interpret: {
        work: async () => {
          handled.push("work");
        },
      },
    }).ready;
    const heard: State[] = [];
    live.observe((_msg, s) => heard.push(s));
    const asked = live.dispatch({ _tag: "ask" }).then(
      () => undefined,
      (error: unknown) => error,
    );
    await until(() => slow.calls.append === 2);
    await live.stop();
    const writes = slow.calls.append;
    slow.release();
    await asked;
    await settleLateWork();

    // The commit landed; the observers hear it, and nothing else began.
    expect(live.getState()).toEqual({ asked: 2 });
    expect(heard).toEqual([{ asked: 2 }]);
    expect(handled).toEqual([]);
    expect(slow.calls.append).toBe(writes);
  });
});
