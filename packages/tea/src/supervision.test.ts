import { describe, expect, it } from "vitest";
import {
  applyCell,
  type Cmd,
  defineMachine,
  foldMsgs,
  NoCellError,
  type Reducer,
  type RuntimeErrorContext,
  type Store,
  type Supervision,
  type Transitions,
} from "./index";
import { run } from "./promise";

// ───────────────────────────────────────────────────────────────────────────
// Supervision — declared policy for a reducer (`update`) throw (ADR 0003 #4).
//
// The resilience kit covers *effect* failures; before this primitive a throw
// inside the pure reducer had NO declared policy — it merely rejected the
// dispatch promise. Now the throw is caught in the dispatch loop, surfaced via
// the #51 `onError` sink with `phase: "reduce"` (invariant 6 — errors are
// data), and routed to the configured strategy:
//   - `stop`     (default) — surface + halt; subsequent dispatches reject.
//   - `escalate`           — surface + propagate; runtime stays live.
//
// #71's reentrancy brand is what makes this catchable: the reducer is provably
// synchronous, so its throw is a synchronous throw with state at its
// pre-transition value.
// ───────────────────────────────────────────────────────────────────────────

type State = { readonly n: number };
type Msg = { readonly _tag: "inc" } | { readonly _tag: "boom" };

const REDUCE_BOOM = new Error("reducer invariant violated");

// A counter whose `boom` cell deliberately throws. `inc` is a normal pure
// transition — the same machine proves a non-throwing reducer is unaffected.
function throwingMachine() {
  const update: Reducer<State, Msg, Cmd> = {
    inc: (s) => [{ n: s.n + 1 }, []],
    boom: () => {
      throw REDUCE_BOOM;
    },
  };
  return defineMachine({
    types: {
      model: {} as State,
      msg: {} as Msg,
      cmd: {} as Cmd,
      ctx: undefined,
    },
    init: (loaded) => [(loaded as State | null) ?? { n: 0 }, []],
    update,
  });
}

function collectErrors() {
  const seen: { error: unknown; context: RuntimeErrorContext }[] = [];
  return {
    seen,
    onError: (error: unknown, context: RuntimeErrorContext) =>
      seen.push({ error, context }),
  };
}

describe("supervision: stop (the safe default)", () => {
  it("default (no supervision) surfaces the reduce throw and halts the runtime", async () => {
    const { seen, onError } = collectErrors();
    const runtime = await run(throwingMachine(), { ctx: undefined, onError })
      .ready;

    // The throwing dispatch rejects with the reducer error — the halt is
    // observable, never a silent resume.
    await expect(runtime.dispatch({ _tag: "boom" })).rejects.toBe(REDUCE_BOOM);

    // Surfaced as data via onError with phase "reduce".
    expect(seen).toHaveLength(1);
    expect(seen[0]?.error).toBe(REDUCE_BOOM);
    expect(seen[0]?.context.phase).toBe("reduce");

    // State did NOT advance (the reducer never produced a result).
    expect(runtime.getState()).toEqual({ n: 0 });

    // The runtime is halted: every subsequent dispatch rejects.
    await expect(runtime.dispatch({ _tag: "inc" })).rejects.toThrow(
      "runtime stopped",
    );

    await runtime.stop();
  });

  it("explicit { strategy: 'stop' } behaves identically to the default", async () => {
    const { seen, onError } = collectErrors();
    const supervision: Supervision = { strategy: "stop" };
    const runtime = await run(throwingMachine(), {
      ctx: undefined,
      onError,
      supervision,
    }).ready;

    await expect(runtime.dispatch({ _tag: "boom" })).rejects.toBe(REDUCE_BOOM);
    expect(seen[0]?.context.phase).toBe("reduce");
    await expect(runtime.dispatch({ _tag: "inc" })).rejects.toThrow(
      "runtime stopped",
    );
    await runtime.stop();
  });
});

describe("supervision: escalate (surface + propagate, runtime stays live)", () => {
  it("surfaces via onError, rejects the dispatch, but does NOT halt the runtime", async () => {
    const { seen, onError } = collectErrors();
    const runtime = await run(throwingMachine(), {
      ctx: undefined,
      onError,
      supervision: "escalate",
    }).ready;

    // First advance state so we can prove the runtime keeps folding afterward.
    await runtime.dispatch({ _tag: "inc" });
    expect(runtime.getState()).toEqual({ n: 1 });

    // The throwing dispatch surfaces + propagates.
    await expect(runtime.dispatch({ _tag: "boom" })).rejects.toBe(REDUCE_BOOM);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.context.phase).toBe("reduce");

    // Runtime is NOT halted — a subsequent dispatch still folds.
    await runtime.dispatch({ _tag: "inc" });
    expect(runtime.getState()).toEqual({ n: 2 });

    await runtime.stop();
  });
});

describe("supervision: a non-throwing reducer is unaffected", () => {
  it("normal transitions behave identically under every strategy", async () => {
    for (const supervision of [
      undefined,
      "stop",
      "escalate",
    ] as const) {
      const runtime = await run(throwingMachine(), {
        ctx: undefined,
        onError: () => {},
        supervision,
      }).ready;
      await runtime.dispatch({ _tag: "inc" });
      await runtime.dispatch({ _tag: "inc" });
      expect(runtime.getState()).toEqual({ n: 2 });
      await runtime.stop();
    }
  });
});

// ───────────────────────────────────────────────────────────────────────────
// #310 — a Msg with no cell is the caller's bad dispatch, not a reducer throw.
// No machine code ran, so no strategy applies: the dispatch rejects with
// `NoCellError`, nothing is reported under `"reduce"`, and the run stays live.
// ───────────────────────────────────────────────────────────────────────────

type Latch = { readonly _tag: "closed" } | { readonly _tag: "open" };
type LatchMsg = { readonly _tag: "open" } | { readonly _tag: "close" };

// Each phase has a cell for one Msg only, so the other one is refused there.
const latchUpdate: Transitions<Latch, LatchMsg, never> = {
  closed: { open: () => [{ _tag: "open" }, []] },
  open: { close: () => [{ _tag: "closed" }, []] },
};

function latchMachine() {
  return defineMachine({
    types: { model: {} as Latch, msg: {} as LatchMsg, ctx: undefined },
    init: (loaded) => [loaded ?? { _tag: "closed" }, []],
    update: latchUpdate,
  });
}

describe("supervision: a Msg with no cell is refused, not supervised (#310)", () => {
  it.each([
    ["default", undefined],
    ["stop", "stop"],
    ["escalate", "escalate"],
  ] as const)("under %s: rejects that dispatch only, reports nothing under reduce, and a later valid Msg applies", async (_label, supervision) => {
    const { seen, onError } = collectErrors();
    const runtime = await run(latchMachine(), {
      ctx: undefined,
      onError,
      supervision,
    }).ready;

    await expect(runtime.dispatch({ _tag: "close" })).rejects.toBeInstanceOf(
      NoCellError,
    );
    expect(seen).toEqual([]);
    expect(runtime.getState()).toEqual({ _tag: "closed" });

    await runtime.dispatch({ _tag: "open" });
    expect(runtime.getState()).toEqual({ _tag: "open" });

    await runtime.stop();
  });

  it("leaves no persisted or observed trace, so replaying the run never meets it", async () => {
    const saved: Latch[] = [];
    const store: Store<Latch> = {
      async load() {
        return null;
      },
      migrate: (raw) => (raw as Latch | null) ?? null,
      async save(s) {
        saved.push(s);
      },
    };
    const runtime = run(latchMachine(), { ctx: undefined, store });
    const observed: LatchMsg[] = [];
    runtime.observe((msg) => observed.push(msg));
    const booted = await runtime.ready;
    saved.length = 0; // drop the boot save

    await expect(booted.dispatch({ _tag: "close" })).rejects.toBeInstanceOf(
      NoCellError,
    );
    expect(saved).toEqual([]);
    expect(observed).toEqual([]);

    await booted.dispatch({ _tag: "open" });
    expect(saved).toEqual([{ _tag: "open" }]);
    expect(observed).toEqual([{ _tag: "open" }]);

    // The observed log is what a host journals; folding it does not throw.
    expect(foldMsgs(latchMachine(), { _tag: "closed" }, observed)).toEqual({
      _tag: "open",
    });

    await booted.stop();
  });

  it("a NoCellError thrown INSIDE a cell that exists is a reducer throw, and stays supervised", async () => {
    const child = latchMachine();
    const update: Reducer<State, Msg, Cmd> = {
      inc: (s) => [{ n: s.n + 1 }, []],
      // A reducer stepping a child machine by hand, into a Msg it refuses.
      boom: (s) => {
        applyCell(child, { _tag: "closed" }, { _tag: "close" });
        return [s, []];
      },
    };
    const parent = defineMachine({
      types: {
        model: {} as State,
        msg: {} as Msg,
        cmd: {} as Cmd,
        ctx: undefined,
      },
      init: (loaded) => [(loaded as State | null) ?? { n: 0 }, []],
      update,
    });
    const { seen, onError } = collectErrors();
    const runtime = await run(parent, { ctx: undefined, onError }).ready;

    await expect(runtime.dispatch({ _tag: "boom" })).rejects.toBeInstanceOf(
      NoCellError,
    );
    expect(seen).toHaveLength(1);
    expect(seen[0]?.context.phase).toBe("reduce");
    await expect(runtime.dispatch({ _tag: "inc" })).rejects.toThrow(
      /runtime stopped/,
    );

    await runtime.stop();
  });
});
