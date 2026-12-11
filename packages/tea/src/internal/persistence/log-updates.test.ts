/**
 * The user's job: read a stored run's history and see, for every step, the Msg, the State after it
 * and the Cmds that step started, without waking the run and without matching Msgs by identity.
 * The run is 250 ticks and the answers to the work they asked for, over two boots and a checkpoint
 * every 100 steps; the same `tick` Msg, equal by content, starts a different Cmd each third time.
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { Cmd, defineMachine, logUpdates } from "../../index";
import { memoryJournal } from "../../mem";
import { eventSourcedStore } from "../../persistence/index";
import { run } from "../../promise";

const work = Cmd.define("work", {
  input: z.object({ n: z.number() }),
  ok: z.string(),
  err: [],
});
const workCmd = z.object({ _tag: z.literal(work.cmdType), n: z.number() });
const state = z.object({ count: z.number(), answered: z.number() });
type State = z.infer<typeof state>;
const options = {
  state,
  message: z.discriminatedUnion("_tag", [
    z.object({ _tag: z.literal("tick") }),
    z.object({
      _tag: z.literal(work.okType),
      cmd: workCmd,
      value: z.string(),
      at: z.number(),
    }),
    z.object({
      _tag: z.literal(work.errType),
      cmd: workCmd,
      error: z.object({
        _tag: z.literal("malformed_result"),
        issues: z.array(z.object({ path: z.string(), message: z.string() })),
      }),
      at: z.number(),
    }),
  ]),
  command: workCmd,
};

/** Every third `tick` asks for work numbered by its count; an answer asks for nothing. */
const machine = (asks: boolean) =>
  defineMachine({
    types: { model: {} as State, msg: {} as { readonly _tag: "tick" } },
    cmds: [work],
    init: (loaded) => [loaded ?? { count: 0, answered: 0 }, []],
    update: {
      tick: (s) => {
        const count = s.count + 1;
        return [
          { ...s, count },
          asks && count % 3 === 0 ? [work({ n: count })] : [],
        ];
      },
      work_ok: (s) => [{ ...s, answered: s.answered + 1 }, []],
      work_err: (s) => [s, []],
    },
  });

describe("logUpdates: each step's Cmds", () => {
  it("gives every step the Cmds the log recorded for it, across a restart and checkpoints", async () => {
    const journal = memoryJournal();
    const handed: number[] = [];
    const boot = () =>
      run(machine(true), {
        store: eventSourcedStore(journal, options),
        interpret: {
          work: async (cmd, { ok }) => {
            handed.push(cmd.n);
            return ok("done");
          },
        },
        onError: (error) => {
          throw error;
        },
      }).ready;

    const first = await boot();
    for (let at = 0; at < 120; at++) await first.dispatch({ _tag: "tick" });
    await first.stop();
    const second = await boot();
    for (let at = 120; at < 250; at++) await second.dispatch({ _tag: "tick" });
    await second.stop();

    const log = await eventSourcedStore(journal, options).readLog();
    // 250 ticks, and an answer to each of the 83 works they asked for.
    expect(log.snapshot).not.toBeNull();
    const rows = logUpdates(machine(true), log);
    expect(rows).toHaveLength(250 + 83);
    expect(rows.map(({ seq }) => seq)).toEqual(
      Array.from({ length: rows.length }, (_, i) => i + 1),
    );

    // A tick whose count is a multiple of three started exactly one work, numbered by it; every
    // other step, answers included, started nothing.
    for (const { event, state: after, cmds } of rows)
      expect(cmds).toEqual(
        event._tag === "tick" && after.count % 3 === 0
          ? [work({ n: after.count })]
          : [],
      );
    const started = rows.flatMap(({ cmds }) => cmds.map(({ n }) => n));
    expect(started).toHaveLength(83);
    expect(new Set(started).size).toBe(83);
    // They are the Cmds the run handed to its handler, in order, across the restart.
    expect(started).toEqual(handed);

    // A range keeps the Cmds of the rows it keeps.
    const middle = logUpdates(machine(true), log, { fromSeq: 100, toSeq: 140 });
    expect(middle).toEqual(rows.slice(99, 140));
    expect(middle.some(({ cmds }) => cmds.length > 0)).toBe(true);
  });

  it("shows what the run asked for, not what today's update asks for", async () => {
    const journal = memoryJournal();
    const rt = await run(machine(true), {
      store: eventSourcedStore(journal, options),
      interpret: { work: async (_cmd, { ok }) => ok("done") },
      onError: (error) => {
        throw error;
      },
    }).ready;
    for (let at = 0; at < 30; at++) await rt.dispatch({ _tag: "tick" });
    await rt.stop();

    // The machine deployed since no longer asks for work at all.
    const log = await eventSourcedStore(journal, options).readLog();
    const then = logUpdates(machine(true), log);
    const now = logUpdates(machine(false), log);
    expect(then.flatMap(({ cmds }) => cmds)).toHaveLength(10);
    expect(now.map(({ cmds }) => cmds)).toEqual(then.map(({ cmds }) => cmds));
    expect(now.map(({ state }) => state)).toEqual(
      then.map(({ state }) => state),
    );
  });
});
