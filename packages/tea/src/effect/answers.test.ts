/**
 * An Effect cell's in-cell answers (#1060): in a logged run a cell saves each
 * step's answer before it goes on, and a rerun after a stop reads the kept
 * answers back and skips their outside work. It lives under `src/effect/`
 * because it imports `effect`, which only this entry may do.
 */

import { Cause, Effect, Exit, Scope } from "effect";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { defineMachine, type Transitions } from "../index";
import { keptAnswer } from "../internal/engine/store-session";
import { memoryJournal, memoryStore } from "../mem";
import { eventSourcedStore, type Journal } from "../persistence";
import { deliveryId } from "../pure/core";
import { withAnswers } from "./answers";
import { Cmd, run } from "./index";

type Model =
  | { readonly _tag: "idle" }
  | { readonly _tag: "working"; readonly notes: readonly number[] }
  | { readonly _tag: "done"; readonly notes: readonly number[] };
type Msg =
  | { readonly _tag: "start" }
  | { readonly _tag: "stepped"; readonly part: number; readonly value: number }
  | { readonly _tag: "finished" };
type Work = { readonly _tag: "work" };

const update: Transitions<Model, Msg, Work> = {
  idle: { start: () => [{ _tag: "working", notes: [] }, [{ _tag: "work" }]] },
  working: {
    stepped: (s, m) => [{ _tag: "working", notes: [...s.notes, m.part] }, []],
    finished: (s) => [{ _tag: "done", notes: s.notes }, []],
  },
  done: {},
};

const machine = defineMachine({
  types: { model: {} as Model, msg: {} as Msg, cmd: {} as Work },
  init: (loaded) => [loaded ?? { _tag: "idle" }, []],
  update,
});

const schemas = {
  state: z.discriminatedUnion("_tag", [
    z.object({ _tag: z.literal("idle") }),
    z.object({ _tag: z.literal("working"), notes: z.array(z.number()) }),
    z.object({ _tag: z.literal("done"), notes: z.array(z.number()) }),
  ]),
  message: z.discriminatedUnion("_tag", [
    z.object({ _tag: z.literal("start") }),
    z.object({
      _tag: z.literal("stepped"),
      part: z.number(),
      value: z.number(),
    }),
    z.object({ _tag: z.literal("finished") }),
  ]),
  command: z.object({ _tag: z.literal("work") }),
};

async function settle<A, E>(effect: Effect.Effect<A, E>): Promise<A> {
  const exit = await Effect.runPromiseExit(effect);
  if (Exit.isSuccess(exit)) return exit.value;
  throw Cause.squash(exit.cause);
}

type Cell = (cmd: Work, ctx?: unknown) => Effect.Effect<Msg | undefined>;

/** Boot the machine on the Effect engine over `journal`, with one `work` cell. */
async function boot(journal: Journal, work: Cell) {
  const scope = Scope.makeUnsafe();
  const booting = await settle(
    run(machine, {
      store: eventSourcedStore(journal, schemas),
      onError: () => {},
      interpret: { work },
    }).pipe(Scope.provide(scope)),
  );
  const live = await settle(booting.ready);
  return {
    live,
    stop: async () => {
      await settle(live.stop());
      await settle(Scope.close(scope, Exit.void));
    },
  };
}

/** The ids of the part answers the log holds, in log order. */
async function partIds(journal: Journal): Promise<string[]> {
  const store = eventSourcedStore(journal, schemas);
  const log = await store.readLog();
  return log.records.flatMap(({ record }) =>
    record._tag === "message" && JSON.parse(record.id)[2] === "part"
      ? [record.id]
      : [],
  );
}

/**
 * The multi-step cell: for each part in `order`, skip it when the log already
 * keeps its answer, else do the outside work and save the answer under that
 * part. With `haltAfter`, it parks after that part is kept, for the test to
 * stop the run there.
 */
function steps(opts: {
  readonly order: readonly number[];
  readonly ran: Map<number, number>;
  readonly skipKept?: boolean;
  readonly haltAfter?: number;
  readonly halted?: () => void;
}): Cell {
  return (_cmd, ctx) =>
    Effect.gen(function* () {
      const answers = Cmd.answers<Msg>(ctx);
      if (answers === undefined)
        return yield* Effect.die(new Error("no log to answer on"));
      for (const part of opts.order) {
        if (
          (opts.skipKept ?? true) &&
          (yield* answers.kept(part)) !== undefined
        )
          continue;
        opts.ran.set(part, (opts.ran.get(part) ?? 0) + 1);
        yield* answers.save({ _tag: "stepped", part, value: part * 10 }, part);
        if (part === opts.haltAfter) {
          opts.halted?.();
          return yield* Effect.never;
        }
      }
      return { _tag: "finished" } as const;
    });
}

/** Run the five steps, stop after step 3 is kept, and restart on the same journal. */
async function stopAfterThree(journal: Journal, ran: Map<number, number>) {
  let halted!: () => void;
  const reached = new Promise<void>((resolve) => {
    halted = resolve;
  });
  const first = await boot(
    journal,
    steps({ order: [1, 2, 3, 4, 5], ran, haltAfter: 3, halted }),
  );
  // The dispatch waits for quiescence, which the parked cell never reaches:
  // the stop ends it.
  const started = settle(first.live.dispatch({ _tag: "start" })).catch(
    () => {},
  );
  await reached;
  await first.stop();
  await started;
}

describe("an Effect cell saves each step's answer before it goes on (#1060)", () => {
  it("a rerun after a stop reads the kept answers back and skips their outside work", async () => {
    const journal = memoryJournal();
    const ran = new Map<number, number>();
    await stopAfterThree(journal, ran);
    expect(await partIds(journal)).toHaveLength(3);

    const second = await boot(journal, steps({ order: [1, 2, 3, 4, 5], ran }));
    await vi.waitFor(() => expect(second.live.getState()._tag).toBe("done"));
    expect(second.live.getState()).toEqual({
      _tag: "done",
      notes: [1, 2, 3, 4, 5],
    });
    await second.stop();

    expect(Object.fromEntries(ran)).toEqual({ 1: 1, 2: 1, 3: 1, 4: 1, 5: 1 });
    const ids = await partIds(journal);
    expect(ids).toHaveLength(5);
    expect(new Set(ids).size).toBe(5);
  });

  it("answers sent in a different order on the rerun keep the same five ids", async () => {
    const inOrder = memoryJournal();
    const inOrderRan = new Map<number, number>();
    await stopAfterThree(inOrder, inOrderRan);
    const straight = await boot(
      inOrder,
      steps({ order: [1, 2, 3, 4, 5], ran: inOrderRan }),
    );
    await vi.waitFor(() => expect(straight.live.getState()._tag).toBe("done"));
    await straight.stop();

    // Rerun in reverse, and once more saving every part again without
    // checking what is kept: a kept part writes nothing either way.
    for (const skipKept of [true, false]) {
      const journal = memoryJournal();
      const ran = new Map<number, number>();
      await stopAfterThree(journal, ran);
      const reversed = await boot(
        journal,
        steps({ order: [5, 4, 3, 2, 1], ran, skipKept }),
      );
      await vi.waitFor(() =>
        expect(reversed.live.getState()._tag).toBe("done"),
      );
      expect(reversed.live.getState()).toEqual({
        _tag: "done",
        notes: [1, 2, 3, 5, 4],
      });
      await reversed.stop();
      if (skipKept)
        expect(Object.fromEntries(ran)).toEqual({
          1: 1,
          2: 1,
          3: 1,
          4: 1,
          5: 1,
        });
      const ids = await partIds(journal);
      expect(ids).toHaveLength(5);
      expect([...ids].sort()).toEqual([...(await partIds(inOrder))].sort());
    }
  });
});

describe("Cmd.answers", () => {
  it("is undefined outside a logged run, never a silent no-op", async () => {
    const seen: unknown[] = [];
    const record: Cell = (_cmd, ctx) =>
      Effect.sync(() => {
        seen.push(Cmd.answers<Msg>(ctx));
        return { _tag: "finished" } as const;
      });
    for (const store of [undefined, memoryStore<Model>()]) {
      const scope = Scope.makeUnsafe();
      const booting = await settle(
        run(machine, { store, interpret: { work: record } }).pipe(
          Scope.provide(scope),
        ),
      );
      const live = await settle(booting.ready);
      await settle(live.dispatch({ _tag: "start" }));
      await settle(live.stop());
      await settle(Scope.close(scope, Exit.void));
    }
    expect(seen).toEqual([undefined, undefined]);
    expect(Cmd.answers({})).toBeUndefined();
  });

  it("save succeeds only once the log keeps the answer, and a kept part writes nothing", async () => {
    const journal = memoryJournal();
    const kept: number[] = [];
    const once = await boot(journal, (_cmd, ctx) =>
      Effect.gen(function* () {
        const answers = Cmd.answers<Msg>(ctx);
        if (answers === undefined) return yield* Effect.die("no log");
        yield* answers.save({ _tag: "stepped", part: 1, value: 10 }, 1);
        kept.push((yield* Effect.promise(() => partIds(journal))).length);
        yield* answers.save({ _tag: "stepped", part: 1, value: 99 }, 1);
        const read = yield* answers.kept(1);
        kept.push(read?._tag === "stepped" ? read.value : -1);
        return { _tag: "finished" } as const;
      }),
    );
    await settle(once.live.dispatch({ _tag: "start" }));
    await vi.waitFor(() => expect(once.live.getState()._tag).toBe("done"));
    await once.stop();
    expect(kept).toEqual([1, 10]);
    expect(await partIds(journal)).toHaveLength(1);
  });

  it("a part that is not a whole number of 1 or more fails the cell as a defect", async () => {
    const exits: Exit.Exit<unknown>[] = [];
    const journal = memoryJournal();
    const live = await boot(journal, (_cmd, ctx) =>
      Effect.gen(function* () {
        const answers = Cmd.answers<Msg>(ctx);
        if (answers === undefined) return yield* Effect.die("no log");
        for (const part of [0, -1, 1.5, Number.NaN]) {
          exits.push(
            yield* Effect.exit(
              answers.save({ _tag: "stepped", part, value: 0 }, part),
            ),
          );
          exits.push(yield* Effect.exit(answers.kept(part)));
        }
        return { _tag: "finished" } as const;
      }),
    );
    await settle(live.live.dispatch({ _tag: "start" }));
    await vi.waitFor(() => expect(live.live.getState()._tag).toBe("done"));
    await live.stop();
    expect(exits).toHaveLength(8);
    for (const exit of exits) {
      expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true);
    }
    expect(await partIds(journal)).toEqual([]);
  });

  // The two admission failures, read at the edge the engine hands a cell: a
  // logged delivery's ctx and the loop's dispatch.
  const loggedCtx = {
    [deliveryId]: 1,
    [keptAnswer]: async () => undefined,
  };
  const step: Msg = { _tag: "stepped", part: 1, value: 10 };

  it("a refused admission fails the cell as a defect", async () => {
    const answers = Cmd.answers<Msg>(withAnswers(loggedCtx, () => undefined));
    const exit = await Effect.runPromiseExit(
      answers?.save(step, 1) ?? Effect.void,
    );
    expect(answers).toBeDefined();
    expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true);
  });

  it("a failed admission fails the cell as a defect", async () => {
    const answers = Cmd.answers<Msg>(
      withAnswers(loggedCtx, () => Promise.reject(new Error("disk full"))),
    );
    const exit = await Effect.runPromiseExit(
      answers?.save(step, 1) ?? Effect.void,
    );
    expect(answers).toBeDefined();
    expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true);
  });

  it("hands the part through to the loop's dispatch", async () => {
    const sent: unknown[] = [];
    const answers = Cmd.answers<Msg>(
      withAnswers(loggedCtx, (msg, part) => {
        sent.push([msg, part]);
        return Promise.resolve();
      }),
    );
    await Effect.runPromise(answers?.save(step, 4) ?? Effect.void);
    expect(sent).toEqual([[step, 4]]);
  });
});
