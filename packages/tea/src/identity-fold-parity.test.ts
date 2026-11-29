/**
 * A machine with `identity` behaves the same offline as it does under `run`.
 *
 * The engine drops a Msg addressed to a different instance before `update`
 * runs (`identityFilter`). Every offline fold used to skip that drop, so a test
 * that folded a late reply offline saw the stale answer win, and the same
 * Msgs under `run` did not. This file is the user's job: one search machine
 * whose replies carry the request they answer, one realistic script of 24 Msgs
 * with six late replies interleaved, and every surface that steps a machine
 * must reach the same final State and the same Cmds as `run`.
 *
 * The expected values below are written out by hand, not read from any
 * surface, so the `run` row is checked against the script too.
 */
import { describe, expect, it } from "vitest";
import { fakeDoStorage } from "./__fixtures__/do-storage";
import { doEventSourcedStore } from "./do";
import {
  applyCell,
  type Cmd,
  defineMachine,
  foldMsgs,
  foldUpdates,
  IdentityDropNotice,
  NoCellError,
  replay,
  tryApplyCell,
  tryFoldMsgs,
} from "./index";
import { foldEvents } from "./pbt";
import { resolveGuided } from "./pbt/arbitraries/guided-fold";
import { recorder, replayTrace, type Trace } from "./persistence";
import { run } from "./promise";
import { step } from "./testing";
import { drive } from "./testing/promise";

interface State {
  readonly request: number;
  readonly query: string;
  readonly results: readonly string[];
  readonly answered: readonly number[];
  readonly logged: number;
  readonly ticks: number;
}
type Msg =
  | { readonly _tag: "search"; readonly query: string }
  | {
      readonly _tag: "answer";
      readonly request: number;
      readonly results: readonly string[];
    }
  | { readonly _tag: "logged"; readonly request: number }
  | { readonly _tag: "tick" };
type Find = Cmd<"find"> & { readonly query: string; readonly request: number };
type Log = Cmd<"log"> & { readonly request: number };
type AnyCmd = Find | Log;

const INITIAL: State = {
  request: 0,
  query: "",
  results: [],
  answered: [],
  logged: 0,
  ticks: 0,
};

/** Each search starts a new request. A reply says which request it answers. */
const searchMachine = defineMachine({
  types: {
    model: {} as State,
    msg: {} as Msg,
    cmd: {} as AnyCmd,
    ctx: undefined,
  },
  init: (loaded) => [loaded ?? INITIAL, []],
  update: {
    search: (s, m) => {
      const request = s.request + 1;
      return [
        { ...s, query: m.query, request, results: [] },
        [{ _tag: "find", query: m.query, request }],
      ];
    },
    answer: (s, m) => [
      {
        ...s,
        results: m.results,
        answered: [...s.answered, m.request],
      },
      [{ _tag: "log", request: m.request }],
    ],
    logged: (s) => [{ ...s, logged: s.logged + 1 }, []],
    tick: (s) => [{ ...s, ticks: s.ticks + 1 }, []],
  },
  identity: {
    ofState: (s) => s.request,
    ofMsg: (m) =>
      m._tag === "answer" || m._tag === "logged" ? m.request : undefined,
  },
});

const search = (query: string): Msg => ({ _tag: "search", query });
const answer = (request: number, text: string): Msg => ({
  _tag: "answer",
  request,
  results: [text],
});
const tick: Msg = { _tag: "tick" };

/** 24 Msgs. The six marked LATE answer a request that is no longer the latest. */
const SCRIPT: readonly Msg[] = [
  search("t"), // request 1
  search("te"), // request 2
  answer(1, "t-1"), // LATE
  tick,
  search("tea"), // request 3
  answer(2, "te-2"), // LATE
  answer(3, "tea-3"),
  search("team"), // request 4
  tick,
  answer(3, "tea-3 again"), // LATE
  answer(4, "team-4"),
  search("teams"), // request 5
  search("teamsx"), // request 6
  answer(5, "teams-5"), // LATE
  answer(6, "teamsx-6"),
  tick,
  answer(1, "t-1 much later"), // LATE
  search("teamsxy"), // request 7
  answer(7, "teamsxy-7"),
  tick,
  answer(2, "te-2 much later"), // LATE
  search("teamsxyz"), // request 8
  answer(8, "teamsxyz-8"),
  tick,
];
/** Where in `SCRIPT` the six late replies sit. */
const LATE_AT = [2, 5, 9, 13, 16, 20];
const LATE = LATE_AT.length;
const APPLIED = SCRIPT.filter((_, at) => !LATE_AT.includes(at));

const EXPECTED_STATE: State = {
  request: 8,
  query: "teamsxyz",
  results: ["teamsxyz-8"],
  answered: [3, 4, 6, 7, 8],
  logged: 0,
  ticks: 5,
};
/** Eight searches start a `find`, and each of the five answers that landed starts a `log`. */
const EXPECTED_CMDS: readonly AnyCmd[] = [
  { _tag: "find", query: "t", request: 1 },
  { _tag: "find", query: "te", request: 2 },
  { _tag: "find", query: "tea", request: 3 },
  { _tag: "log", request: 3 },
  { _tag: "find", query: "team", request: 4 },
  { _tag: "log", request: 4 },
  { _tag: "find", query: "teams", request: 5 },
  { _tag: "find", query: "teamsx", request: 6 },
  { _tag: "log", request: 6 },
  { _tag: "find", query: "teamsxy", request: 7 },
  { _tag: "log", request: 7 },
  { _tag: "find", query: "teamsxyz", request: 8 },
  { _tag: "log", request: 8 },
];

const quiet = { find: async () => {}, log: async () => {} };

describe("the script is what the test says it is", () => {
  it("has 24 Msgs, and six replies that answer a request that is no longer the latest", () => {
    expect(SCRIPT).toHaveLength(24);
    const latest = (upTo: number) =>
      SCRIPT.slice(0, upTo).filter((m) => m._tag === "search").length;
    const late = SCRIPT.flatMap((m, at) =>
      m._tag === "answer" && m.request !== latest(at) ? [at] : [],
    );
    expect(late).toEqual(LATE_AT);
  });
});

describe("run is the reference: it drops the late replies", () => {
  it("reaches the expected State and Cmds, and reports six drops", async () => {
    const reports: unknown[] = [];
    const seen: { msg: Msg; cmds: readonly Cmd[] }[] = [];
    const rt = await run(searchMachine, {
      ctx: undefined,
      interpret: quiet,
      onError: (error) => reports.push(error),
    }).ready;
    rt.observe((msg, _state, cmds) => seen.push({ msg, cmds: cmds ?? [] }));
    try {
      for (const msg of SCRIPT) await rt.dispatch(msg);
      expect(rt.getState()).toEqual(EXPECTED_STATE);
      expect(seen).toHaveLength(SCRIPT.length - LATE);
      expect(seen.flatMap((s) => s.cmds)).toEqual(EXPECTED_CMDS);
      expect(reports).toHaveLength(LATE);
      for (const report of reports)
        expect(report).toBeInstanceOf(IdentityDropNotice);
    } finally {
      await rt.stop();
    }
  });
});

describe("every offline surface reaches what run reaches", () => {
  it("replay", () => {
    const { state, cmds } = replay(searchMachine, {
      msgs: [...SCRIPT],
      ctx: undefined,
    });
    expect(state).toEqual(EXPECTED_STATE);
    expect(cmds).toEqual(EXPECTED_CMDS);
  });

  it("foldMsgs and foldUpdates", () => {
    expect(foldMsgs(searchMachine, INITIAL, SCRIPT)).toEqual(EXPECTED_STATE);
    const folded = foldUpdates<State, Msg, AnyCmd>(
      searchMachine,
      INITIAL,
      SCRIPT,
    );
    expect(folded.state).toEqual(EXPECTED_STATE);
    expect(folded.cmds).toEqual(EXPECTED_CMDS);
  });

  it("tryFoldMsgs", () => {
    expect(tryFoldMsgs(searchMachine, INITIAL, SCRIPT)).toEqual({
      _tag: "Ok",
      value: EXPECTED_STATE,
    });
  });

  it("drive, one Msg at a time from the State the last one left", async () => {
    let state = INITIAL;
    const cmds: Cmd[] = [];
    const folded: Msg[] = [];
    for (const msg of SCRIPT) {
      const driven = await drive(searchMachine, state, msg, quiet);
      state = driven.state;
      for (const entry of driven.trace) {
        if (entry.kind === "cmd") cmds.push(entry.cmd);
        else folded.push(entry.msg);
      }
    }
    expect(state).toEqual(EXPECTED_STATE);
    expect(cmds).toEqual(EXPECTED_CMDS);
    // The trace keeps the late replies it folded, and replaying those Msgs gives the same State.
    expect(folded).toEqual(SCRIPT);
    expect(
      replay(searchMachine, { msgs: folded, ctx: undefined }).state,
    ).toEqual(EXPECTED_STATE);
  });

  it("the testing step", () => {
    let state = INITIAL;
    const cmds: Cmd[] = [];
    for (const msg of SCRIPT) {
      const [next, emitted] = step(searchMachine, state, msg, undefined);
      state = next;
      cmds.push(...emitted);
    }
    expect(state).toEqual(EXPECTED_STATE);
    expect(cmds).toEqual(EXPECTED_CMDS);
  });

  it("the property-test fold, step by step", () => {
    const fold = foldEvents(searchMachine, undefined, null, SCRIPT);
    expect(fold.finalState).toEqual(EXPECTED_STATE);
    expect(fold.steps.flatMap((s) => s.cmds)).toEqual(EXPECTED_CMDS);
    const unchanged = fold.steps.filter(
      (s) =>
        s.next === s.prev && s.cmds.length === 0 && s.msg._tag === "answer",
    );
    expect(unchanged).toHaveLength(LATE);
  });

  it("a host that steps with applyCell alone", () => {
    let state = INITIAL;
    const cmds: Cmd[] = [];
    for (const msg of SCRIPT) {
      const [next, emitted] = applyCell<State, Msg, AnyCmd>(
        searchMachine,
        state,
        msg,
      );
      state = next;
      cmds.push(...emitted);
    }
    expect(state).toEqual(EXPECTED_STATE);
    expect(cmds).toEqual(EXPECTED_CMDS);
  });

  it("a host that steps with tryApplyCell alone", () => {
    let state = INITIAL;
    const cmds: Cmd[] = [];
    for (const msg of SCRIPT) {
      const stepped = tryApplyCell<State, Msg, AnyCmd>(
        searchMachine,
        state,
        msg,
      );
      if (stepped._tag === "Err") throw stepped.error;
      state = stepped.value[0];
      cmds.push(...stepped.value[1]);
    }
    expect(state).toEqual(EXPECTED_STATE);
    expect(cmds).toEqual(EXPECTED_CMDS);
  });

  it("a dropped Msg answers the State it arrived in and no Cmds", () => {
    const afterTwo = foldMsgs(searchMachine, INITIAL, [
      search("t"),
      search("te"),
    ]);
    const stepped = applyCell<State, Msg, AnyCmd>(
      searchMachine,
      afterTwo,
      answer(1, "t-1"),
    );
    expect(stepped[0]).toBe(afterTwo);
    expect(stepped[1]).toEqual([]);
  });
});

describe("a recorded trace replays to the run it came from, every time", () => {
  it("the recorder keeps only the Msgs the engine applied", async () => {
    const rt = run(searchMachine, {
      ctx: undefined,
      interpret: quiet,
      onError: () => {},
    });
    const capture = recorder(rt, { captureSteps: true });
    await rt.ready;
    try {
      for (const msg of SCRIPT) await rt.dispatch(msg);
      const trace = capture.dump();
      expect(trace.msgs).toHaveLength(SCRIPT.length - LATE);
      for (let pass = 0; pass < 2; pass += 1) {
        const replayed = replayTrace(searchMachine, trace);
        expect(replayed.matches).toBe(true);
        expect(replayed.actual).toEqual(EXPECTED_STATE);
      }
    } finally {
      await rt.stop();
    }
  });

  it("a trace of every Msg sent, late ones included, replays to the same State", () => {
    const sent: Trace<State, Msg> = {
      loaded: INITIAL,
      msgs: SCRIPT,
      finalState: EXPECTED_STATE,
    };
    for (let pass = 0; pass < 2; pass += 1) {
      const replayed = replayTrace(searchMachine, sent);
      expect(replayed.divergence).toBeUndefined();
      expect(replayed.matches).toBe(true);
      expect(replayed.actual).toEqual(EXPECTED_STATE);
      expect(replayed.cmds.flat()).toEqual(EXPECTED_CMDS);
      expect(replayed.cmds).toHaveLength(SCRIPT.length);
    }
  });
});

describe("the event log holds only applied Msgs, so restoring it is unchanged", () => {
  it("writes 18 events for 24 Msgs and restores the same State", async () => {
    const backing = new Map<string, string>();
    const open = () => {
      const { storage } = fakeDoStorage(backing);
      return doEventSourcedStore<State, Msg, undefined, AnyCmd>(
        storage,
        searchMachine,
        undefined,
        { snapshotEvery: 1_000 },
      );
    };
    const first = open();
    const rt = await run(searchMachine, {
      ctx: undefined,
      interpret: quiet,
      store: first.store,
      onError: () => {},
    }).ready;
    for (const msg of SCRIPT) await rt.dispatch(msg);
    await rt.stop();

    const events: Msg[] = [];
    for await (const row of open().readEvents()) events.push(row.event);
    expect(events).toHaveLength(SCRIPT.length - LATE);
    expect(events).toEqual(APPLIED);

    const restored = await run(searchMachine, {
      ctx: undefined,
      interpret: quiet,
      store: open().store,
      onError: () => {},
    }).ready;
    try {
      expect(restored.getState()).toEqual(EXPECTED_STATE);
    } finally {
      await restored.stop();
    }
  });
});

describe("a guided fold takes a late answer as the engine does", () => {
  it("a stale answer starts no `log` Cmd, so nothing waits to be answered for it", () => {
    const answerers = [
      {
        cmdType: "find",
        make: (cmd: AnyCmd): Msg =>
          cmd._tag === "find"
            ? answer(cmd.request, `${cmd.query}-${cmd.request}`)
            : tick,
      },
      {
        cmdType: "log",
        make: (cmd: AnyCmd): Msg => ({
          _tag: "logged",
          request: (cmd as Log).request,
        }),
      },
    ];
    const msgs = resolveGuided(searchMachine, undefined, null, answerers, [
      { kind: "outside", msg: search("t") },
      { kind: "outside", msg: search("te") },
      // Picks the oldest waiting Cmd: request 1's find, now stale.
      { kind: "answer", pick: 0, values: [undefined, undefined] },
      // With the stale answer dropped, only request 2's find waits.
      { kind: "answer", pick: 1, values: [undefined, undefined] },
    ]);
    expect(msgs).toEqual([
      search("t"),
      search("te"),
      answer(1, "t-1"),
      answer(2, "te-2"),
    ]);
  });
});

describe("the drop keeps the engine's order, its throws, and costs nothing unused", () => {
  type Own = { readonly run: string; readonly n: number };
  type OwnMsg = { readonly _tag: "bump"; readonly run?: string };
  const owned = (ofMsg: (m: OwnMsg) => unknown) =>
    defineMachine({
      types: { model: {} as Own, msg: {} as OwnMsg, ctx: undefined },
      init: () => [{ run: "a", n: 0 }, []],
      update: { bump: (s) => [{ ...s, n: s.n + 1 }, []] },
      identity: { ofState: (s) => s.run, ofMsg },
    });
  const own: Own = { run: "a", n: 0 };
  /** A Msg no cell takes, addressed to `run`. */
  const wire = (run: string) => ({ _tag: "wire", run }) as unknown as OwnMsg;
  const addressed = owned((m) => m.run);

  it("drops a Msg for another run before it looks for a cell, as run does", async () => {
    expect(applyCell<Own, OwnMsg, never>(addressed, own, wire("b"))).toEqual([
      own,
      [],
    ]);
    const rt = await run(addressed, { ctx: undefined, onError: () => {} })
      .ready;
    try {
      await expect(rt.dispatch(wire("b"))).resolves.toBeUndefined();
    } finally {
      await rt.stop();
    }
  });

  it("still refuses a Msg for this run that no cell takes, as run does", async () => {
    expect(() =>
      applyCell<Own, OwnMsg, never>(addressed, own, wire("a")),
    ).toThrow(NoCellError);
    const rt = await run(addressed, { ctx: undefined, onError: () => {} })
      .ready;
    try {
      await expect(rt.dispatch(wire("a"))).rejects.toBeInstanceOf(NoCellError);
    } finally {
      await rt.stop();
    }
  });

  it("throws what a throwing projection throws, as run rejects with it", async () => {
    const blowing = owned(() => {
      throw new Error("projection blew up");
    });
    expect(() =>
      applyCell<Own, OwnMsg, never>(blowing, own, { _tag: "bump" }),
    ).toThrow(/projection blew up/);
    const rt = await run(blowing, { ctx: undefined, onError: () => {} }).ready;
    try {
      await expect(rt.dispatch({ _tag: "bump" })).rejects.toThrow(
        /projection blew up/,
      );
    } finally {
      await rt.stop();
    }
  });

  it("a table that declares no identity folds every Msg, late ones included", () => {
    const { state, cmds } = foldUpdates<State, Msg, AnyCmd>(
      { update: searchMachine.update },
      INITIAL,
      SCRIPT,
    );
    expect(state.answered).toEqual([1, 2, 3, 3, 4, 5, 6, 1, 7, 2, 8]);
    expect(cmds).toHaveLength(8 + 11);
  });
});
