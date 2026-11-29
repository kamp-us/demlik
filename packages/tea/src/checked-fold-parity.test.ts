/**
 * A machine that breaks a dev rule fails the same way offline as it does under `run`.
 *
 * `run` wraps every cell in the dev checks (`checkedStep`): the State is frozen
 * before the cell, so a cell that mutates it throws, and the result is checked
 * after it, so a Promise, a non-tuple or a Cmd that holds a function throws. Two
 * offline folds (`foldEvents` and the guided fold) used to step the bare cell,
 * so the same machine passed there and threw under `run`, and `tryFoldMsgs` kept
 * its own copy of the two checks. This file is the user's job: one ledger
 * machine, one script of 12 Msgs whose 8th (index 7) is an `audit` that breaks
 * the rule its Msg names, and every surface that steps a machine must fail at
 * that Msg and not before.
 *
 * The messages expected below are written out by hand, not read from any
 * surface, so the `run` row is checked against them too.
 */
import { describe, expect, it } from "vitest";
import {
  type Cmd,
  defineMachine,
  foldMsgs,
  NoCellError,
  replay,
  tryFoldMsgs,
} from "./index";
import { foldEvents } from "./pbt";
import { resolveGuided } from "./pbt/arbitraries/guided-fold";
import { run } from "./promise";
import { drive } from "./testing/promise";

interface Ledger {
  readonly balance: number;
  readonly entries: readonly number[];
  readonly audits: number;
}
/** What an `audit` cell does: nothing wrong, or break the dev rule it names. */
type Rule = "clean" | "mutate" | "promise" | "shape" | "closure";
type Msg =
  | { readonly _tag: "deposit"; readonly amount: number }
  | { readonly _tag: "withdraw"; readonly amount: number }
  | { readonly _tag: "audit"; readonly rule: Rule };
type Notify = Cmd<"notify"> & { readonly amount: number };
type Report = Cmd<"report"> & { readonly entries: number };
type AnyCmd = Notify | Report;
type Step = readonly [Ledger, readonly AnyCmd[]];

const INITIAL: Ledger = { balance: 0, entries: [], audits: 0 };

/** A cell that breaks a dev rule cannot type-check, so its result is cast. */
const broken = (step: unknown): Step => step as Step;

const ledger = defineMachine({
  types: {
    model: {} as Ledger,
    msg: {} as Msg,
    cmd: {} as AnyCmd,
    ctx: undefined,
  },
  init: (loaded) => [loaded ?? INITIAL, []],
  update: {
    deposit: (s, m) => [
      {
        ...s,
        balance: s.balance + m.amount,
        entries: [...s.entries, m.amount],
      },
      [],
    ],
    withdraw: (s, m) => [
      {
        ...s,
        balance: s.balance - m.amount,
        entries: [...s.entries, -m.amount],
      },
      m.amount >= 30 ? [{ _tag: "notify", amount: m.amount }] : [],
    ],
    audit: (s, m) => {
      const next = { ...s, audits: s.audits + 1 };
      const report: Report = { _tag: "report", entries: s.entries.length };
      switch (m.rule) {
        case "clean":
          return [next, [report]];
        case "mutate": // writes into the State it was handed
          (s as { audits: number }).audits += 1;
          return [s, [report]];
        case "promise": // an async cell
          return broken(Promise.resolve([next, [report]]));
        case "shape": // a bare State, not [State, Cmd[]]
          return broken(next);
        case "closure": // a Cmd that holds a function
          return [next, [{ ...report, format: () => "x" } as Report]];
      }
    },
  },
});

const deposit = (amount: number): Msg => ({ _tag: "deposit", amount });
const withdraw = (amount: number): Msg => ({ _tag: "withdraw", amount });
const audit = (rule: Rule): Msg => ({ _tag: "audit", rule });

/** Where in a script the `audit` sits: the 8th Msg, after seven that fold cleanly. */
const AT = 7;
/** 12 Msgs. The `audit` at index 7 breaks `rule`; the one at the end is always clean. */
const script = (rule: Rule): readonly Msg[] => [
  deposit(100),
  deposit(50),
  withdraw(30),
  deposit(5),
  withdraw(10),
  deposit(200),
  withdraw(75),
  audit(rule), // AT
  deposit(1),
  withdraw(1),
  deposit(2),
  audit("clean"),
];

const CLEAN = script("clean");
const EXPECTED_STATE: Ledger = {
  balance: 242,
  entries: [100, 50, -30, 5, -10, 200, -75, 1, -1, 2],
  audits: 2,
};
/** Two withdrawals of 30 or more notify; each clean audit reports how many entries stand. */
const EXPECTED_CMDS: readonly AnyCmd[] = [
  { _tag: "notify", amount: 30 },
  { _tag: "notify", amount: 75 },
  { _tag: "report", entries: 7 },
  { _tag: "report", entries: 10 },
];

/** The rule each broken `audit` breaks, and the error its dev check throws, written by hand. */
const BREAKS = [
  { rule: "mutate", error: /Cannot assign to read only property 'audits'/ },
  { rule: "promise", error: /update cell "audit" returned a Promise/ },
  { rule: "shape", error: /update cell "audit" returned a non-tuple/ },
  { rule: "closure", error: /Cmd "report" has function field "format"/ },
] as const;

const quiet = { notify: async () => {}, report: async () => {} };

/** Fold `msgs` through one surface. It resolves with the State, or rejects with what the fold threw. */
type Surface = (msgs: readonly Msg[]) => Promise<Ledger>;

const THROWING: Readonly<Record<string, Surface>> = {
  run: async (msgs) => {
    const rt = await run(ledger, {
      ctx: undefined,
      interpret: quiet,
      onError: () => {},
    }).ready;
    try {
      for (const msg of msgs) await rt.dispatch(msg);
      return rt.getState();
    } finally {
      await rt.stop();
    }
  },
  // One Msg at a time, from the State the last one left, as a test drives it.
  drive: async (msgs) => {
    let state = INITIAL;
    for (const msg of msgs) {
      state = (await drive(ledger, state, msg, quiet)).state;
    }
    return state;
  },
  replay: async (msgs) =>
    replay(ledger, { msgs: [...msgs], ctx: undefined }).state,
  foldMsgs: async (msgs) => foldMsgs(ledger, INITIAL, msgs),
  foldEvents: async (msgs) =>
    foldEvents(ledger, undefined, null, msgs).finalState,
  // A cell that throws is a bug in the machine, so it propagates as data does not.
  tryFoldMsgs: async (msgs) => {
    const folded = tryFoldMsgs<Ledger, Msg, AnyCmd>(ledger, INITIAL, msgs);
    if (folded._tag === "Err") throw folded.error.error;
    return folded.value;
  },
};

describe("the script is what the test says it is", () => {
  it("has 12 Msgs, and the broken audit is the 8th", () => {
    for (const { rule } of BREAKS) {
      const msgs = script(rule);
      expect(msgs).toHaveLength(12);
      expect(msgs[AT]).toEqual(audit(rule));
      expect(msgs.filter((m) => m._tag === "audit")).toHaveLength(2);
    }
  });
});

describe("a clean machine passes through every surface", () => {
  for (const [name, surface] of Object.entries(THROWING)) {
    it(`${name} reaches the expected State`, async () => {
      await expect(surface(CLEAN)).resolves.toEqual(EXPECTED_STATE);
    });
  }

  it("replay and foldEvents send the expected Cmds", () => {
    const replayed = replay(ledger, { msgs: [...CLEAN], ctx: undefined });
    expect(replayed.cmds).toEqual(EXPECTED_CMDS);
    const folded = foldEvents(ledger, undefined, null, CLEAN);
    expect(folded.steps.flatMap((s) => s.cmds)).toEqual(EXPECTED_CMDS);
  });

  it("the guided fold keeps all 12 Msgs", () => {
    const events = CLEAN.map((msg) => ({ kind: "outside", msg }) as const);
    expect(resolveGuided(ledger, undefined, null, [], events)).toEqual(CLEAN);
  });
});

describe.each(BREAKS)("a machine that breaks the $rule rule", ({
  rule,
  error,
}) => {
  const msgs = script(rule);

  for (const [name, surface] of Object.entries(THROWING)) {
    it(`${name} passes the 7 Msgs before the break and fails at the 8th`, async () => {
      await expect(surface(msgs.slice(0, AT))).resolves.toBeDefined();
      await expect(surface(msgs.slice(0, AT + 1))).rejects.toThrow(error);
      await expect(surface(msgs)).rejects.toThrow(error);
    });
  }

  it("the guided fold ends its list at the 8th Msg, and the fold that runs it meets the same throw", () => {
    const events = msgs.map((msg) => ({ kind: "outside", msg }) as const);
    expect(
      resolveGuided(ledger, undefined, null, [], events.slice(0, AT)),
    ).toEqual(msgs.slice(0, AT));
    // The Msg that throws is the last in the list, so the runner's fold fails on it.
    const resolved = resolveGuided(ledger, undefined, null, [], events);
    expect(resolved).toEqual(msgs.slice(0, AT + 1));
    expect(() => foldEvents(ledger, undefined, null, resolved)).toThrow(error);
  });
});

describe("a refusal is still data, and a broken rule is still a throw", () => {
  /** A Msg no cell takes. */
  const wire = { _tag: "close" } as unknown as Msg;

  it("tryFoldMsgs answers a Msg with no cell as data, at its index", () => {
    const msgs = [...CLEAN.slice(0, AT), wire, ...CLEAN.slice(AT)];
    const folded = tryFoldMsgs<Ledger, Msg, AnyCmd>(ledger, INITIAL, msgs);
    expect(folded._tag).toBe("Err");
    if (folded._tag !== "Err") return;
    expect(folded.error.index).toBe(AT);
    expect(folded.error.msg).toBe(wire);
    expect(folded.error.error).toBeInstanceOf(NoCellError);
    expect(() => foldMsgs(ledger, INITIAL, msgs)).toThrow(NoCellError);
  });

  it("tryFoldMsgs throws for a cell that breaks a rule, as foldMsgs does", () => {
    const msgs = script("shape");
    expect(() => tryFoldMsgs(ledger, INITIAL, msgs)).toThrow(/non-tuple/);
    expect(() => foldMsgs(ledger, INITIAL, msgs)).toThrow(/non-tuple/);
  });
});
