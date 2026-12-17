/**
 * The user's job: ask a long log what it still owes without reading the log. `logOwed(store)` must
 * give what `logLedger(await store.readLog()).surviving()` gives, at every point of a run that
 * checkpoints, restarts and confirms some of what it owes.
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { Cmd, defineMachine, logLedger, logOwed, owed } from "../../index";
import { memoryJournal } from "../../mem";
import { eventSourcedStore } from "../../persistence/index";
import { run } from "../../promise";
import type { Journal } from "../journal";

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
  snapshotEvery: 7,
};

const machine = defineMachine({
  types: { model: {} as State, msg: {} as { readonly _tag: "tick" } },
  cmds: [work],
  init: (loaded) => [loaded ?? { count: 0, answered: 0 }, []],
  update: {
    tick: (s) => {
      const count = s.count + 1;
      return [{ ...s, count }, [work({ n: count })]];
    },
    work_ok: (s) => [{ ...s, answered: s.answered + 1 }, []],
    work_err: (s) => [s, []],
  },
});

/** Boots the machine over the journal; it answers the work numbered by a multiple of `every` and owes the rest. */
const boot = (journal: Journal, every: number) =>
  run(machine, {
    store: eventSourcedStore(journal, options),
    interpret: {
      work: async (cmd, { ok }) => (cmd.n % every === 0 ? ok("done") : owed()),
    },
    onError: (error) => {
      throw error;
    },
  }).ready;

describe("logOwed: what the log still owes", () => {
  it("gives what the whole log's ledger gives, across checkpoints, a restart and confirmations", async () => {
    const journal = memoryJournal();
    const read = async () => {
      const store = eventSourcedStore(journal, options);
      return {
        windowed: await logOwed(store),
        whole: logLedger(await store.readLog()).surviving(),
      };
    };
    expect(await logOwed(eventSourcedStore(journal, options))).toEqual([]);

    const first = await boot(journal, 3);
    for (let at = 0; at < 40; at++) await first.dispatch({ _tag: "tick" });
    const during = await read();
    expect(during.whole.length).toBeGreaterThan(10);
    expect(during.windowed).toEqual(during.whole);
    await first.stop();

    const stopped = await read();
    expect(stopped.windowed).toEqual(stopped.whole);

    // A second boot hands every owed delivery to its handler again; it confirms those numbered by
    // a multiple of five and owes the rest again.
    const second = await boot(journal, 5);
    for (let at = 40; at < 80; at++) await second.dispatch({ _tag: "tick" });
    const after = await read();
    expect(after.whole.length).toBeGreaterThan(0);
    expect(after.windowed).toEqual(after.whole);
    await second.stop();

    // A last boot confirms everything it is handed.
    const third = await boot(journal, 1);
    await third.dispatch({ _tag: "tick" });
    const settled = await read();
    expect(settled.whole).toEqual([]);
    expect(settled.windowed).toEqual([]);
    await third.stop();
  });

  it("reads a window of the journal, not the log", async () => {
    const journal = memoryJournal();
    const rt = await boot(journal, 3);
    for (let at = 0; at < 400; at++) await rt.dispatch({ _tag: "tick" });
    await rt.stop();

    let entries = 0;
    const metered = {
      ...(journal.ranged === undefined ? {} : { ranged: journal.ranged }),
      read: async (stream: string, after: number, limit?: number) => {
        const result = await journal.read(stream, after, limit);
        if (result._tag === "read") entries += result.entries.length;
        return result;
      },
      append: journal.append.bind(journal),
      close: journal.close.bind(journal),
    };
    const store = eventSourcedStore(metered, options);
    const owes = await logOwed(store);
    const all = await journal.read(JSON.stringify(["default", "log"]), 0);
    const length = all._tag === "read" ? all.entries.length : 0;
    expect(owes.length).toBeGreaterThan(100);
    expect(length).toBeGreaterThan(1000);
    expect(entries).toBeLessThan(length / 4);
  });
});
