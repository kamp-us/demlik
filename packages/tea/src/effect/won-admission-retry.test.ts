/**
 * A fenced admission the journal keeps but answers with a conflict ("won"),
 * retried once by the store's owner, still runs its cell exactly once (#1069).
 * The retry answers `appended: false` with the pending entry; the engine folds
 * it, and still skips a message the log already applied.
 */

import { Effect, Exit, Schema } from "effect";
import { describe, expect, it } from "vitest";
import { type LoggedStore, StoreConflictError } from "../index";
import { memoryJournal } from "../mem";
import { eventSourcedStore, type FencedJournal } from "../persistence";
import { Cmd, Machine, run } from "./index";

const Go = Schema.TaggedStruct("go", { n: Schema.Int });
const Work = Cmd.make("work", {
  input: Schema.Struct({ n: Schema.Int }),
  ok: Schema.Struct({}),
  err: [],
});
const machine = Machine.make({
  model: Schema.Array(Schema.Int),
  msg: Go,
  cmds: [Work],
  init: () => [[], []],
  update: {
    go: (model, m) => [model, [Work({ n: m.n })]],
    work_ok: (model) => [[...model, model.length + 1], []],
    work_err: (model) => [model, []],
  },
});

type Model = readonly number[];
const reader = <A>(schema: Schema.Codec<A>) => ({
  safeParse: (raw: unknown) =>
    Schema.is(schema)(raw)
      ? { success: true as const, data: raw as A }
      : { success: false as const, error: new Error("invalid") },
});
const Tagged = Schema.Struct({ _tag: Schema.String });

/** Answers the `wonAt`-th fenced append with a conflict after it lands. */
function wonJournal(inner: FencedJournal, wonAt: number): FencedJournal {
  let appends = 0;
  return {
    ...inner,
    read: (stream, after) => inner.read(stream, after),
    append: (stream, records) => inner.append(stream, records),
    appendFenced: async (stream, records, expected) => {
      appends += 1;
      const answer = await inner.appendFenced(stream, records, expected);
      return appends === wonAt && answer._tag === "appended"
        ? { _tag: "journal_conflict", expected, head: answer.head }
        : answer;
    },
    close: () => inner.close(),
  };
}

/** Retry once on `StoreConflictError`, as a fenced store's owner does. */
const retryOnce =
  <A extends unknown[], R>(f: (...args: A) => Promise<R>) =>
  async (...args: A): Promise<R> => {
    try {
      return await f(...args);
    } catch (error) {
      if (!(error instanceof StoreConflictError)) throw error;
      return await f(...args);
    }
  };

function storeOver(
  journal: FencedJournal,
): LoggedStore<Model, unknown, unknown> {
  const base = eventSourcedStore(journal, {
    state: reader(Schema.Array(Schema.Int)),
    message: reader(Tagged),
    command: reader(Tagged),
    key: "won",
    fenced: true,
  }) as LoggedStore<Model, unknown, unknown>;
  return {
    ...base,
    appendMessage: retryOnce(base.appendMessage.bind(base)),
    commitStep: retryOnce(base.commitStep.bind(base)),
    confirmEffect: retryOnce(base.confirmEffect.bind(base)),
  };
}

/** Boot a run over `store`, dispatch each `go`, and report what happened. */
async function drive(
  store: LoggedStore<Model, unknown, unknown>,
  dispatches: readonly { readonly n: number; readonly id?: string }[],
) {
  let cellRuns = 0;
  const errors: unknown[] = [];
  return Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const booted = yield* run(machine, {
          store,
          interpret: {
            work: () =>
              Effect.sync(() => {
                cellRuns += 1;
                return {};
              }),
          },
          onError: (error) => errors.push(error),
        });
        const ready = yield* booted.ready;
        const woke = ready.getState();
        const ranAtWake = cellRuns;
        const exits: string[] = [];
        for (const { n, id } of dispatches) {
          const exit = yield* Effect.exit(
            ready.dispatch(
              Go.make({ n }),
              id === undefined ? undefined : { id },
            ),
          );
          exits.push(Exit.isSuccess(exit) ? "ok" : String(exit.cause));
        }
        return {
          woke,
          ranAtWake,
          exits,
          cellRuns,
          state: ready.getState(),
          errors,
        };
      }),
    ),
  );
}

const three = [{ n: 1 }, { n: 2 }, { n: 3 }];

describe("a won admission retried once still runs its cell (#1069)", () => {
  for (const wonAt of [1, 2, 3]) {
    it(`won at append ${wonAt}: three dispatches, three cell runs, [1,2,3]`, async () => {
      const inner = memoryJournal({ fenced: true });
      const first = await drive(storeOver(wonJournal(inner, wonAt)), three);
      expect(first.exits).toEqual(["ok", "ok", "ok"]);
      expect(first.cellRuns).toBe(3);
      expect(first.state).toEqual([1, 2, 3]);
      expect(first.errors).toEqual([]);
    });

    it(`won at append ${wonAt}: a fresh run over the journal wakes at [1,2,3] and takes a fourth`, async () => {
      const inner = memoryJournal({ fenced: true });
      await drive(storeOver(wonJournal(inner, wonAt)), three);
      const rerun = await drive(storeOver(inner), [{ n: 4 }]);
      expect(rerun.woke).toEqual([1, 2, 3]);
      expect(rerun.ranAtWake).toBe(0);
      expect(rerun.exits).toEqual(["ok"]);
      expect(rerun.cellRuns).toBe(1);
      expect(rerun.state).toEqual([1, 2, 3, 4]);
    });
  }

  it("a repeat of an applied message answers appended: false and runs no cell", async () => {
    const inner = memoryJournal({ fenced: true });
    const first = await drive(storeOver(inner), [
      { n: 1, id: "a" },
      { n: 2, id: "b" },
    ]);
    expect(first.state).toEqual([1, 2]);
    expect(first.cellRuns).toBe(2);
    const repeat = await drive(storeOver(inner), [{ n: 1, id: "a" }]);
    expect(repeat.exits).toEqual(["ok"]);
    expect(repeat.cellRuns).toBe(0);
    expect(repeat.state).toEqual([1, 2]);
  });
});
