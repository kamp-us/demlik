/**
 * Canonical machine template: where a new machine starts. Copy this file and
 * fill in the blanks. It has a `_tag` State, the transitions form of `update`
 * (keyed by `state._tag`, then by Msg `_tag`) and `Cmd.define`.
 *
 * Read before writing:
 * - .patterns/tea/tea-invariants.md   (the eight properties every machine keeps)
 * - .patterns/tea/tea-discipline.md   (the rules, each anchored to an exemplar commit)
 * - .patterns/tea/naming-style.md     (what to call the State / Msg / Cmd / Sub variants)
 * - packages/tea/docs/explanation/pick-an-update-form.md
 *   (why `update` is keyed by state, and what a missing cell means)
 *
 * Enforcement active:
 * - TypeScript: a State with no row, a Cmd with no handler and a Sub with no
 *   runner are compile errors
 * - Runtime (dev builds): the State handed to a cell is frozen, so mutation
 *   throws; a cell that returns a Promise, or a Cmd that carries a function,
 *   throws
 */

import type { CmdOf, Interpret, Sub, Subscribe } from "@demlik/tea";
import { Cmd, defineMachine } from "@demlik/tea";
import { z } from "zod";

// ---------------------------------------------------------------------------
// 1. State — discriminated union on `_tag`. Each variant carries only its own
//    data, so a State that is not `ready` has no `data` to read.
// ---------------------------------------------------------------------------
type State =
  | { _tag: "idle" }
  | { _tag: "loading" }
  | { _tag: "ready"; data: string }
  | { _tag: "error"; reason: string };

// ---------------------------------------------------------------------------
// 2. Msg — one closed union of what happens TO the machine: input from a user
//    or a Sub. Write the Msgs your machine's own events need; the two Msgs a
//    Cmd settles with (`fetch_data_ok`, `fetch_data_err`) are not written here.
//    Section 3's `Cmd.define` mints them.
// ---------------------------------------------------------------------------
type Msg =
  | { _tag: "fetch_requested" }
  | { _tag: "fetch_timed_out" }
  | { _tag: "tick"; time: number }
  | { _tag: "visibility_changed"; visible: boolean };

// ---------------------------------------------------------------------------
// 3. Cmd — one-shot effects, declared once with `Cmd.define`: its name, the
//    shape of its input, the shape of what it gives back (`ok`) and the tags it
//    can fail with (`err`). "Do this once, report back."
//    Listing it in `defineMachine({ cmds })` below folds two Msgs into `Msg`:
//    `fetch_data_ok` (its `m.value` is the `ok` shape) and `fetch_data_err`
//    (its `m.error._tag` is one of the `err` tags).
// ---------------------------------------------------------------------------
const fetchData = Cmd.define("fetch_data", {
  input: z.object({ url: z.string() }),
  ok: z.object({ text: z.string() }),
  err: ["http_error"],
});

type Commands = CmdOf<typeof fetchData>;

// ---------------------------------------------------------------------------
// 4. Sub — ongoing subscriptions. Continuous sources of Msgs.
//    "Keep watching this, send me Msgs when something happens."
//    `Sub<type, deps>`: `deps` is the plain data its runner reads. The runtime
//    derives each running Sub's id from `{ _tag, deps }` — never hand-written.
//    The built-in `timer` needs no entry here.
// ---------------------------------------------------------------------------
type Subs =
  | Sub<"heartbeat", { readonly everyMs: number }>
  | Sub<"visibility", { readonly watch: "document" }>;

// ---------------------------------------------------------------------------
// 5. Ctx — injected dependencies (sibling runtime refs, config, etc.)
// ---------------------------------------------------------------------------
type Ctx = Record<string, never>;

const DATA_URL = "https://example.com/data";

// ---------------------------------------------------------------------------
// Machine
// ---------------------------------------------------------------------------
export const machine = defineMachine({
  // 0. Types — the slots no value in this object implies, named once. Model and
  //    Msg always; `sub` / `ctx` only when nothing else says them. The Cmd's
  //    type comes from `cmds`.
  types: {
    model: {} as State,
    msg: {} as Msg,
    sub: {} as Subs,
    ctx: {} as Ctx,
  },

  // 6. Cmds — the Cmds this machine emits, each declared with `Cmd.define`.
  cmds: [fetchData],

  // 7. Init — returns [state, cmds].
  init: (loaded) => [loaded ?? { _tag: "idle" }, Cmd.none],

  // 8. Update — the transitions form: a row for every State, and inside a row a
  //    cell for each Msg that State accepts. A Msg a State leaves out is
  //    refused, and the refusal names what the State does accept. So there is no
  //    `if (state._tag !== "loading") return [state, []]` at the top of a cell.
  //    Each cell is pure: no fetch, no await, no mutation. Return
  //    [nextState, cmds] — the pair is the architecture. Name the state
  //    parameter, `(_s) =>`, even when the cell does not read it: a cell with no
  //    parameter is typed before `types` is read, and its literals widen.
  update: {
    idle: {
      fetch_requested: (_s) => [
        { _tag: "loading" },
        [fetchData({ url: DATA_URL })],
      ],
      // `visibility` is always on, so its Msg reaches every State, and every row
      // accepts it. A Sub gated by State (`heartbeat`) reaches only the rows its
      // `deps` turn it on in.
      visibility_changed: (s) => [s, Cmd.none],
    },

    // Only `loading` is waiting for the fetch, so only `loading` takes its two
    // settled Msgs. A late `fetch_data_ok` that lands in another State is
    // refused there.
    loading: {
      fetch_data_ok: (_s, m) => [
        { _tag: "ready", data: m.value.text },
        Cmd.none,
      ],
      fetch_data_err: (_s, m) => [
        { _tag: "error", reason: m.error._tag },
        Cmd.none,
      ],
      // The `timer` Sub below sends this after ten seconds in `loading`.
      fetch_timed_out: (_s) => [{ _tag: "error", reason: "timeout" }, Cmd.none],
      visibility_changed: (s) => [s, Cmd.none],
    },

    ready: {
      fetch_requested: (_s) => [
        { _tag: "loading" },
        [fetchData({ url: DATA_URL })],
      ],
      // The `heartbeat` Sub is on only while `ready`, so only `ready` takes it.
      tick: (_s) => [{ _tag: "loading" }, [fetchData({ url: DATA_URL })]],
      visibility_changed: (s, m) =>
        m.visible
          ? [{ _tag: "loading" }, [fetchData({ url: DATA_URL })]]
          : [s, Cmd.none],
    },

    error: {
      fetch_requested: (_s) => [
        { _tag: "loading" },
        [fetchData({ url: DATA_URL })],
      ],
      visibility_changed: (s) => [s, Cmd.none],
    },
  },

  // 10. Subs — declared as data: one `{ _tag, deps(state) }` entry per Sub.
  //    `deps` returns the slice of state the Sub depends on, or null for
  //    "off in this state". The runtime keys each running Sub on `{ _tag, deps }`:
  //      Same deps across transitions → keep running (no restart)
  //      Deps changed → stop the old one, start the new one
  //      Deps null → stop
  //
  //    Always-on: input streams that must not miss events (constant deps).
  //    State-gated: things that cost resources or are situational.
  subs: [
    // Always-on: visibility matters in any State. Name the parameter even though
    // `deps` ignores it, for the reason a cell does.
    { _tag: "visibility", deps: (_state) => ({ watch: "document" }) },
    // State-gated: only tick when ready (costs a timer)
    {
      _tag: "heartbeat",
      deps: (state) => (state._tag === "ready" ? { everyMs: 30_000 } : null),
    },
    // Built-in `timer`: dispatch `msg` once, `ms` after it starts. Every
    // engine ships its runner, so there is none to write below.
    {
      _tag: "timer",
      deps: (state) =>
        state._tag === "loading"
          ? { ms: 10_000, msg: { _tag: "fetch_timed_out" } }
          : null,
    },
  ],
});

// ---------------------------------------------------------------------------
// Handlers — code, so they sit beside the machine, never on it. `run` takes
// them: `run(machine, { ctx, interpret, subscribe })`.
// ---------------------------------------------------------------------------
// 9. Interpret — one handler per Cmd type. This is where I/O lives. A handler
//    for a `Cmd.define`d Cmd gets `ok` and `err` and returns what they build;
//    the engine turns `ok(...)` into `fetch_data_ok` and `err(...)` into
//    `fetch_data_err`. Return a failure, never throw it: `err` takes only a tag
//    the Cmd declares. A throw goes to `onError` and dispatches no Msg.
export const interpret: Interpret<Msg, Commands, Ctx> = {
  fetch_data: async (cmd, { ok, err }) => {
    try {
      const res = await fetch(cmd.url);
      return res.ok
        ? ok({ text: await res.text() })
        : err({ _tag: "http_error" });
    } catch {
      return err({ _tag: "http_error" });
    }
  },
};

// 11. Subscribe — one runner per Sub type the machine declares (the built-in
//     `timer` excepted; an entry named `timer` here would replace it). A
//     runner reads its data off `sub.deps` and returns the cleanup the
//     runtime calls when the Sub stops.
export const subscribe: Subscribe<Msg, Subs, Ctx> = {
  heartbeat: (sub, _ctx, dispatch) => {
    const id = setInterval(
      () => dispatch({ _tag: "tick", time: Date.now() }),
      sub.deps.everyMs,
    );
    return () => clearInterval(id);
  },

  visibility: (_sub, _ctx, dispatch) => {
    const handler = () =>
      dispatch({
        _tag: "visibility_changed",
        visible: document.visibilityState === "visible",
      });
    document.addEventListener("visibilitychange", handler);
    return () => document.removeEventListener("visibilitychange", handler);
  },
};
