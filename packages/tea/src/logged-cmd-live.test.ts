/**
 * A def whose `restore` gives no Cmd for a Cmd the step that issued it asked for (ADR 0050).
 *
 * On a wake that is a Cmd the State no longer waits on, and the run confirms it without
 * running it. Right after the step that issued it, it cannot be that: the State was made by
 * that step. A `restore` that is not the inverse of `keep` loses the work, and confirming it
 * would lose it with nothing said while the run waits for an answer no one was asked for. So
 * the run reports it as a failed delivery, the way a handler's failure is, and the delivery
 * stays owed.
 *
 * Development refuses such a step before it is logged (`logged-cmd.test.ts`). This file runs
 * as production does, with the development checks off, which is where it matters.
 */
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  Cmd,
  defineMachine,
  logLedger,
  owed,
  type Schema,
  type Settled,
} from "./index";
import { memoryJournal } from "./mem";
import { eventSourcedStore } from "./persistence";
import { run } from "./promise";

vi.mock("./pure/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./pure/core")>()),
  __DEV__: false,
}));

const anything = <T>(): Schema<T> => ({
  safeParse: (raw: unknown) => ({ success: true, data: raw as T }),
});

const lost = Cmd.define("lost", {
  input: z.object({ prompt: z.string().nullable() }),
  ok: z.string(),
  err: [],
  loggedCmd: {
    keep: (cmd) => ({ ...cmd, prompt: null }),
    // Not the inverse of `keep`: the State holds nothing to build the prompt from.
    restore: () => null,
  },
});
type LostCmd = ReturnType<typeof lost>;
type Msg = { readonly _tag: "go" };

const machine = defineMachine({
  types: { model: {} as { readonly n: number }, msg: {} as Msg },
  cmds: [lost],
  init: (loaded) => [loaded ?? { n: 0 }, []],
  update: {
    go: (s) => [{ n: s.n + 1 }, [lost({ prompt: "p" })]],
    lost_ok: (s) => [s, []],
    lost_err: (s) => [s, []],
  },
});

describe("a Cmd that restore gives no Cmd for, right after the step that issued it", () => {
  it("is reported as a failed delivery, is not run, and stays owed", async () => {
    const journal = memoryJournal();
    const options = {
      state: anything<{ n: number }>(),
      message: anything<Msg | Settled<typeof lost>>(),
      command: anything<LostCmd>(),
    };
    const handled = { calls: 0 };
    const rt = await run(machine, {
      store: eventSourcedStore(journal, options),
      interpret: {
        lost: async () => {
          handled.calls += 1;
          return owed();
        },
      },
      onError: () => {},
    }).ready;

    await expect(rt.dispatch({ _tag: "go" })).rejects.toThrow(
      "loggedCmd.restore gave no Cmd",
    );
    expect(handled.calls).toBe(0);
    // Not confirmed: it is still on the log, for a host that fixes the def.
    expect(
      logLedger(await eventSourcedStore(journal, options).readLog())
        .surviving()
        .map(({ effect }) => effect),
    ).toEqual([{ _tag: "lost", prompt: null }]);
  });
});
