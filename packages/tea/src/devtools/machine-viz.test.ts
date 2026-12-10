import { describe, expect, it } from "vitest";
import {
  Cmd,
  defineMachine,
  detectUpdateForm,
  formOf,
  type Machine,
  type Sub,
  type Transitions,
} from "../index";
import { toMermaid } from "./machine-viz";

// ---------------------------------------------------------------------------
// Transitions-form fixture: a traffic light. State is a discriminated union
// over the active phase; one cell per (state._tag × msg._tag).
// ---------------------------------------------------------------------------
type LightState = { _tag: "red" } | { _tag: "green" } | { _tag: "yellow" };
type LightMsg = { _tag: "go" } | { _tag: "caution" } | { _tag: "stop" };
type LightCmd = Cmd<never>;
type LightCtx = Record<string, never>;

const trafficLight = defineMachine({
  types: {
    model: {} as LightState,
    msg: {} as LightMsg,
    cmd: {} as LightCmd,
    ctx: {} as LightCtx,
  },
  init: (loaded) => [loaded ?? { _tag: "red" }, Cmd.none],
  update: {
    red: {
      go: (_s) => [{ _tag: "green" }, Cmd.none],
      caution: (s) => [s, Cmd.none],
      stop: (s) => [s, Cmd.none],
    },
    green: {
      go: (s) => [s, Cmd.none],
      caution: (_s) => [{ _tag: "yellow" }, Cmd.none],
      stop: (_s) => [{ _tag: "red" }, Cmd.none],
    },
    yellow: {
      go: (s) => [s, Cmd.none],
      caution: (s) => [s, Cmd.none],
      stop: (_s) => [{ _tag: "red" }, Cmd.none],
    },
  },
});

// ---------------------------------------------------------------------------
// Reducer-form fixture: a counter. State is a plain record (no phase union);
// update is a flat dispatch table keyed by msg._tag.
// ---------------------------------------------------------------------------
type CounterState = { count: number };
type CounterMsg =
  | { _tag: "increment" }
  | { _tag: "decrement" }
  | { _tag: "reset" };

const counter = defineMachine({
  types: {
    model: {} as CounterState,
    msg: {} as CounterMsg,
    ctx: {} as Record<string, never>,
  },
  init: (loaded) => [loaded ?? { count: 0 }, Cmd.none],
  update: {
    increment: (s) => [{ count: s.count + 1 }, Cmd.none],
    decrement: (s) => [{ count: s.count - 1 }, Cmd.none],
    reset: (_s) => [{ count: 0 }, Cmd.none],
  },
});

describe("toMermaid — Transitions form", () => {
  it("emits stateDiagram-v2 with every state._tag as a node", () => {
    const out = toMermaid(trafficLight);
    expect(out).toContain("stateDiagram-v2");
    expect(out).toContain("  red");
    expect(out).toContain("  green");
    expect(out).toContain("  yellow");
  });

  it("draws RESOLVED edges by executing cells with samples", () => {
    const out = toMermaid(trafficLight, {
      samples: {
        states: {
          red: { _tag: "red" },
          green: { _tag: "green" },
          yellow: { _tag: "yellow" },
        },
        msgs: {
          go: { _tag: "go" },
          caution: { _tag: "caution" },
          stop: { _tag: "stop" },
        },
      },
    });
    // The load-bearing assertion: real target states, derived by execution.
    expect(out).toContain("red --> green : go");
    expect(out).toContain("green --> yellow : caution");
    expect(out).toContain("green --> red : stop");
    expect(out).toContain("yellow --> red : stop");
    // A self-transition (cell returns its own state) resolves to a self-edge,
    // NOT a structural `?` edge — it was executed.
    expect(out).toContain("red --> red : caution");
    expect(out).not.toContain("caution?");
  });

  it("draws STRUCTURAL self-loops with a ? suffix when samples are absent", () => {
    const out = toMermaid(trafficLight); // no samples
    expect(out).toContain("red --> red : go?");
    expect(out).toContain("green --> green : caution?");
    // Structural edges never resolve to a different target.
    expect(out).not.toContain("red --> green");
    // Legend documents the structural marker.
    expect(out).toContain("STRUCTURAL");
  });

  it("draws the [*] init edge only when samples.ctx is provided", () => {
    const withCtx = toMermaid(trafficLight, { samples: { ctx: {} } });
    expect(withCtx).toContain("[*] --> red");

    const withoutCtx = toMermaid(trafficLight);
    expect(withoutCtx).not.toContain("[*] -->");
    expect(withoutCtx).toContain("init edge omitted");
  });
});

describe("toMermaid — Reducer form", () => {
  it("lists the handled msg types with an honest no-phase-graph note", () => {
    const out = toMermaid(counter);
    expect(out).toContain("stateDiagram-v2");
    expect(out).toContain("Reducer-form machine");
    expect(out).toContain("No phase graph");
    expect(out).toContain("increment");
    expect(out).toContain("decrement");
    expect(out).toContain("reset");
    // No invented phase edges.
    expect(out).not.toContain(" --> ");
  });
});

describe("toMermaid — subscriptions annotation", () => {
  type SubState = { _tag: "idle" } | { _tag: "running" };
  const withSubs = defineMachine({
    types: {
      model: {} as SubState,
      msg: {} as { _tag: "start" } | { _tag: "stop" },
      sub: {} as Sub<"tick", { readonly phase: "running" }>,
      ctx: {} as Record<string, never>,
    },
    init: (loaded) => [loaded ?? { _tag: "idle" }, Cmd.none],
    update: {
      idle: {
        start: (_s) => [{ _tag: "running" }, Cmd.none],
        stop: (s) => [s, Cmd.none],
      },
      running: {
        start: (s) => [s, Cmd.none],
        stop: (_s) => [{ _tag: "idle" }, Cmd.none],
      },
    },
    subs: [
      {
        _tag: "tick",
        deps: (state) =>
          state._tag === "running" ? { phase: "running" } : null,
      },
    ],
  });

  it("annotates active subs per sampled state, reading each entry's `deps` (never a runner)", () => {
    const out = toMermaid(withSubs, {
      samples: {
        states: { idle: { _tag: "idle" }, running: { _tag: "running" } },
      },
    });
    expect(out).toContain("subs: tick");
    expect(out).toContain("(no active subs)");
  });

  it("skips sub annotation entirely when no state samples are provided", () => {
    const out = toMermaid(withSubs);
    expect(out).not.toContain("subs:");
    expect(out).not.toContain("no active subs");
  });
});

describe("toMermaid — options", () => {
  it("honors the direction option", () => {
    expect(toMermaid(counter, { direction: "LR" })).toContain("direction LR");
    expect(toMermaid(counter)).toContain("direction TB");
  });

  it("emits a title front-matter block when title is provided", () => {
    const out = toMermaid(trafficLight, { title: "Traffic Light" });
    expect(out.startsWith("---\ntitle: Traffic Light\n---")).toBe(true);
  });

  it("is deterministic for the same input", () => {
    const a = toMermaid(trafficLight, { title: "x", direction: "LR" });
    const b = toMermaid(trafficLight, { title: "x", direction: "LR" });
    expect(a).toBe(b);
  });
});

// ---------------------------------------------------------------------------
// #275: the form comes from the tag `defineMachine` stamped, not from the shape.
// A Transitions table whose first inner record is a callable carrying the msg
// cells as own keys is read as a Reducer by the structural heuristic (the first
// value is a function). `toMermaid` once re-derived the form that way and drew
// such a machine as a Reducer; it must read the tag, as `run` and `replay` do.
// ---------------------------------------------------------------------------
describe("toMermaid — a machine whose __form tag contradicts its shape (#275)", () => {
  type LState = { readonly _tag: "red" } | { readonly _tag: "green" };
  type LMsg = { readonly _tag: "go" } | { readonly _tag: "stop" };
  type LCmd = Cmd<never>;

  const disambiguated = (): Machine<LState, LMsg, LCmd, never, undefined> => {
    const red = Object.assign(
      () => {
        throw new Error("the callable carrier is never invoked as a cell");
      },
      {
        go: (_s: LState, _m: LMsg) =>
          [{ _tag: "green" }, []] as readonly [LState, readonly LCmd[]],
        stop: (s: LState, _m: LMsg) =>
          [s, []] as readonly [LState, readonly LCmd[]],
      },
    );
    const update = {
      red,
      green: {
        go: (s: LState, _m: LMsg) =>
          [s, []] as readonly [LState, readonly LCmd[]],
        stop: (_s: LState, _m: LMsg) =>
          [{ _tag: "red" }, []] as readonly [LState, readonly LCmd[]],
      },
    } as unknown as Transitions<LState, LMsg, LCmd>;
    const def: Machine<LState, LMsg, LCmd, never, undefined> = {
      init: () => [{ _tag: "red" }, []],
      update,
    };
    // Stamped by hand: `defineMachine` falls back to the structural heuristic
    // this machine defeats, and keeps a tag that is already there.
    Object.defineProperty(def, "__form", {
      value: "transitions",
      enumerable: false,
    });
    return defineMachine(def);
  };

  it("is the shape the tag exists for: the tag says transitions, the shape says reducer", () => {
    const m = disambiguated();
    expect(formOf(m)).toBe("transitions");
    expect(detectUpdateForm(m.update as object)).toBe("reducer");
  });

  it("draws it as a Transitions machine, with both phases as nodes", () => {
    const out = toMermaid(disambiguated());
    expect(out).toContain("Transitions-form machine.");
    expect(out).not.toContain("Reducer-form machine");
    expect(out).toContain("  red");
    expect(out).toContain("  green");
  });

  it("resolves its edges from the samples, as the tagged form says", () => {
    const out = toMermaid(disambiguated(), {
      samples: {
        states: { red: { _tag: "red" }, green: { _tag: "green" } },
        msgs: { go: { _tag: "go" }, stop: { _tag: "stop" } },
      },
    });
    expect(out).toContain("red --> green : go");
    expect(out).toContain("green --> red : stop");
  });
});
