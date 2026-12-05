/**
 * The Promise engine's in-cell answers (#1060): in a logged run a handler's
 * third argument puts a Msg on the log as this delivery's answer and returns
 * the admission, so a handler can `await dispatch(msg, part)` until it is
 * kept, under an id it picks. The `Cmd.define` contract's check passes the
 * part and the admission through, and a Msg it refuses returns nothing.
 */

import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { Cmd, defineMachine } from "../index";
import { memoryJournal } from "../mem";
import { eventSourcedStore, type Journal } from "../persistence";
import { run } from "./index";

type Model = { readonly notes: readonly number[]; readonly done: boolean };
type Msg =
  | { readonly _tag: "start" }
  | { readonly _tag: "stepped"; readonly part: number }
  | { readonly _tag: "finished" };
type Work = { readonly _tag: "work" };

const machine = defineMachine({
  types: { model: {} as Model, msg: {} as Msg, cmd: {} as Work },
  init: (loaded) => [loaded ?? { notes: [], done: false }, []],
  update: {
    start: (s) => [s, [{ _tag: "work" }]],
    stepped: (s, m) => [{ ...s, notes: [...s.notes, m.part] }, []],
    finished: (s) => [{ ...s, done: true }, []],
  },
});

const loose = z.looseObject({ _tag: z.string() });
const schemas = {
  state: z.object({ notes: z.array(z.number()), done: z.boolean() }),
  message: loose,
  command: loose,
} as never;

/** The ids of every answer the log holds, in log order. */
async function answerIds(
  journal: Journal,
  options: never = schemas,
): Promise<unknown[]> {
  const log = await eventSourcedStore(journal, options).readLog();
  return log.records.flatMap(({ record }) =>
    record._tag === "message" && JSON.parse(record.id)[0] === "answer"
      ? [JSON.parse(record.id).slice(2)]
      : [],
  );
}

describe("a Promise handler awaits its answer until the log keeps it (#1060)", () => {
  it("dispatch(msg, part) returns the admission, and a kept part writes nothing", async () => {
    const journal = memoryJournal();
    const seen: unknown[] = [];
    const errors: unknown[] = [];
    const rt = await run(machine, {
      store: eventSourcedStore(journal, schemas),
      onError: (error) => errors.push(error),
      interpret: {
        work: async (_cmd, _ctx, dispatch) => {
          const admitted = dispatch?.({ _tag: "stepped", part: 2 }, 2);
          seen.push(admitted instanceof Promise);
          await admitted;
          seen.push((await answerIds(journal)).length);
          await dispatch?.({ _tag: "stepped", part: 2 }, 2);
          // Ignoring the return value runs as before: send-ordered ids.
          dispatch?.({ _tag: "stepped", part: 7 });
          return { _tag: "finished" };
        },
      },
    }).ready;
    await rt.dispatch({ _tag: "start" });
    await vi.waitFor(() => expect(rt.getState().done).toBe(true));
    await rt.stop();
    expect(errors).toEqual([]);
    expect(seen).toEqual([true, 1]);
    expect(await answerIds(journal)).toEqual([["part", 2], [1], [0]]);
    expect(rt.getState().notes).toEqual([2, 7]);
  });

  it("a part that is not a whole number of 1 or more is refused and returns nothing", async () => {
    const journal = memoryJournal();
    const returned: unknown[] = [];
    const errors: unknown[] = [];
    const rt = await run(machine, {
      store: eventSourcedStore(journal, schemas),
      onError: (error) => errors.push(error),
      interpret: {
        work: async (_cmd, _ctx, dispatch) => {
          for (const part of [0, -2, 1.5])
            returned.push(dispatch?.({ _tag: "stepped", part }, part));
          return { _tag: "finished" };
        },
      },
    }).ready;
    await rt.dispatch({ _tag: "start" });
    await vi.waitFor(() => expect(rt.getState().done).toBe(true));
    await rt.stop();
    expect(returned).toEqual([undefined, undefined, undefined]);
    expect(errors).toHaveLength(3);
    expect(await answerIds(journal)).toEqual([[0]]);
  });
});

describe("the Cmd.define contract's check passes the part and the admission through", () => {
  const load = Cmd.define("load", {
    input: z.object({}),
    ok: z.number(),
    err: [],
  });
  type DefMsg =
    | { readonly _tag: "start" }
    | { readonly _tag: "stepped"; readonly part: number };
  const defined = defineMachine({
    types: {
      model: {} as { readonly notes: readonly number[]; readonly ok: boolean },
      msg: {} as DefMsg,
    },
    cmds: [load],
    init: (loaded) => [loaded ?? { notes: [], ok: false }, []],
    update: {
      start: (s) => [s, [load({})]],
      stepped: (s, m) => [{ ...s, notes: [...s.notes, m.part] }, []],
      load_ok: (s) => [{ ...s, ok: true }, []],
      load_err: (s) => [s, []],
    },
  });
  const definedSchemas = {
    state: z.object({ notes: z.array(z.number()), ok: z.boolean() }),
    message: z.any(),
    command: z.any(),
  } as never;

  it("returns the admission for an allowed Msg and nothing for one the contract refuses", async () => {
    const journal = memoryJournal();
    const returned: unknown[] = [];
    const errors: unknown[] = [];
    const rt = await run(defined, {
      store: eventSourcedStore(journal, definedSchemas),
      onError: (error) => errors.push(error),
      interpret: {
        load: async (_cmd, { ok }, dispatch) => {
          const admitted = dispatch?.({ _tag: "stepped", part: 3 }, 3);
          returned.push(admitted instanceof Promise);
          await admitted;
          // A defined Cmd may not dispatch its own `_ok` built by hand.
          returned.push(
            dispatch?.({ _tag: "load_ok", value: 1, at: 0 } as never, 4),
          );
          return ok(1);
        },
      },
    }).ready;
    await rt.dispatch({ _tag: "start" });
    await vi.waitFor(() => expect(rt.getState().ok).toBe(true));
    await rt.stop();
    expect(returned).toEqual([true, undefined]);
    expect(errors).toHaveLength(1);
    expect(rt.getState().notes).toEqual([3]);
    expect(await answerIds(journal, definedSchemas)).toEqual([
      ["part", 3],
      [0],
    ]);
  });
});
