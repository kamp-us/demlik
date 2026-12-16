/**
 * A def's `loggedCmd` (ADR 0050): what a durable log keeps of a Cmd while it is owed, and the
 * Cmd a run hands its handler from it.
 *
 * The machine here asks questions. Its State holds each question's prompt, because a later turn
 * needs it, so the Cmd that asks it keeps only the question's id in the log and gets its prompt
 * back from the State when the run hands it out.
 *
 * What the engine owes:
 *   - the log keeps the Cmd in the form `keep` gives, so the prompt is on the log once;
 *   - the handler, and an observer, is handed the whole Cmd, right after the step and on a wake;
 *   - a Cmd the State no longer asks for is confirmed and never run;
 *   - a Cmd an older log wrote whole is handed out as it was written;
 *   - a later answer built from the whole Cmd is accepted against the kept one.
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  Cmd,
  defineMachine,
  deliveryIdOf,
  logLedger,
  logUpdates,
  owed,
  type Schema,
  type Settled,
} from "./index";
import { memoryJournal } from "./mem";
import { eventSourcedStore } from "./persistence";
import { run } from "./promise";
import { cmdContractOver } from "./pure/core";

const anything = <T>(): Schema<T> => ({
  safeParse: (raw: unknown) => ({ success: true, data: raw as T }),
});

const PROMPT = `the question: ${"why ".repeat(500)}`;

type State = {
  readonly prompts: Readonly<Record<string, string>>;
  readonly asking: readonly string[];
  readonly answered: readonly string[];
};
type Msg =
  | { readonly _tag: "begin"; readonly id: string; readonly prompt: string }
  | { readonly _tag: "drop"; readonly id: string };

const ask = Cmd.define("ask", {
  input: z.object({ id: z.string(), prompt: z.string().nullable() }),
  ok: z.string(),
  err: [],
  loggedCmd: {
    keep: (cmd) => ({ ...cmd, prompt: null }),
    restore: (kept, state) => {
      if (kept.prompt !== null) return kept;
      const { asking, prompts } = state as State;
      const prompt = prompts[kept.id];
      return asking.includes(kept.id) && prompt !== undefined
        ? { ...kept, prompt }
        : null;
    },
  },
});
type AskCmd = ReturnType<typeof ask>;

const options = {
  state: anything<State>(),
  message: anything<Msg | Settled<typeof ask>>(),
  // The kept form, with `prompt: null`, is the form this schema has to accept.
  command: z.object({
    _tag: z.literal("ask"),
    id: z.string(),
    prompt: z.string().nullable(),
  }),
};

const machine = () =>
  defineMachine({
    types: { model: {} as State, msg: {} as Msg },
    cmds: [ask],
    init: (loaded) => [loaded ?? { prompts: {}, asking: [], answered: [] }, []],
    update: {
      begin: (s, m) => [
        {
          ...s,
          prompts: { ...s.prompts, [m.id]: m.prompt },
          asking: [...s.asking, m.id],
        },
        [ask({ id: m.id, prompt: m.prompt })],
      ],
      drop: (s, m) => [
        { ...s, asking: s.asking.filter((id) => id !== m.id) },
        [],
      ],
      ask_ok: (s, m) => [
        {
          ...s,
          asking: s.asking.filter((id) => id !== m.cmd.id),
          answered: [...s.answered, m.cmd.id],
        },
        [],
      ],
      ask_err: (s) => [s, []],
    },
  });

const storeOver = (journal: ReturnType<typeof memoryJournal>) =>
  eventSourcedStore(journal, options);

/** A run over `journal` whose handler is handed `handed` and leaves every Cmd owed. */
async function open(journal: ReturnType<typeof memoryJournal>) {
  const handed: { id: number; cmd: AskCmd }[] = [];
  const seen: AskCmd[] = [];
  const live = await run(machine(), {
    store: storeOver(journal),
    interpret: {
      ask: async (cmd, ctx) => {
        handed.push({ id: deliveryIdOf(ctx) as number, cmd });
        return owed();
      },
    },
    onError: (error) => {
      throw error;
    },
  }).ready;
  live.observe((_msg, _state, cmds) => {
    for (const cmd of cmds ?? [])
      if (cmd._tag === "ask") seen.push(cmd as AskCmd);
  });
  return { live, handed, seen };
}

const text = async (journal: ReturnType<typeof memoryJournal>) => {
  const read = await journal.read(JSON.stringify(["default", "log"]), 0);
  if (read._tag !== "read") throw new Error("the log is unreadable");
  return read.entries.map((entry) => entry.record).join("\n");
};

/** Each frame's record tag and protocol number, in order. */
const frames = async (journal: ReturnType<typeof memoryJournal>) => {
  const read = await journal.read(JSON.stringify(["default", "log"]), 0);
  if (read._tag !== "read") throw new Error("the log is unreadable");
  return read.entries.map((entry) => {
    const frame = JSON.parse(entry.record) as {
      protocol: number;
      record: { _tag: string };
    };
    return `${frame.record._tag}:${frame.protocol}`;
  });
};

describe("a def's `loggedCmd`", () => {
  it("keeps the owed Cmd without its prompt, so the prompt is on the log once", async () => {
    const journal = memoryJournal();
    const { live, handed, seen } = await open(journal);
    await live.dispatch({ _tag: "begin", id: "a", prompt: PROMPT });
    expect(handed.map(({ cmd }) => cmd)).toEqual([
      { _tag: "ask", id: "a", prompt: PROMPT },
    ]);
    expect(seen).toEqual([{ _tag: "ask", id: "a", prompt: PROMPT }]);
    // The `begin` message is the one copy.
    expect((await text(journal)).split(PROMPT)).toHaveLength(2);
    const log = await storeOver(journal).readLog();
    const effects = log.records.flatMap(({ record }) =>
      record._tag === "applied" ? record.owed.map(({ effect }) => effect) : [],
    );
    expect(effects).toEqual([{ _tag: "ask", id: "a", prompt: null }]);
    await live.stop();
  });

  it("marks the log it keeps a Cmd in with protocol 4, so an older build refuses it", async () => {
    const journal = memoryJournal();
    const { live } = await open(journal);
    await live.dispatch({ _tag: "begin", id: "a", prompt: PROMPT });
    await live.dispatch({ _tag: "drop", id: "a" });
    await live.stop();
    // The frames that can hold a Cmd, the step that wrote it and the ones after, say 4.
    expect(await frames(journal)).toEqual([
      "birth:2",
      "message:2",
      "applied:4",
      "message:2",
      "applied:4",
    ]);
  });

  it("leaves a log whose Cmds are written whole at protocol 2, which an older build reads", async () => {
    const plain = Cmd.define("plain", {
      input: z.object({ n: z.number() }),
      ok: z.string(),
      err: [],
    });
    const journal = memoryJournal();
    const live = await run(
      defineMachine({
        types: { model: {} as { n: number }, msg: {} as { _tag: "go" } },
        cmds: [plain],
        init: (loaded) => [loaded ?? { n: 0 }, []],
        update: {
          go: (s) => [{ n: s.n + 1 }, [plain({ n: s.n })]],
          plain_ok: (s) => [s, []],
          plain_err: (s) => [s, []],
        },
      }),
      {
        store: eventSourcedStore(journal, {
          state: anything<{ n: number }>(),
          message: anything<{ _tag: string }>(),
          command: anything<ReturnType<typeof plain>>(),
        }),
        interpret: { plain: async () => owed() },
        onError: () => {},
      },
    ).ready;
    await live.dispatch({ _tag: "go" });
    await live.stop();
    expect(await frames(journal)).toEqual([
      "birth:2",
      "message:2",
      "applied:2",
    ]);
  });

  it("hands a woken run the whole Cmd, built from the State it wakes with", async () => {
    const journal = memoryJournal();
    const first = await open(journal);
    await first.live.dispatch({ _tag: "begin", id: "a", prompt: PROMPT });
    await first.live.dispatch({ _tag: "begin", id: "b", prompt: "second" });
    await first.live.stop();

    const woken = await open(journal);
    expect(woken.handed.map(({ cmd }) => cmd)).toEqual([
      { _tag: "ask", id: "a", prompt: PROMPT },
      { _tag: "ask", id: "b", prompt: "second" },
    ]);
    await woken.live.stop();
  });

  it("makes the Cmd whole again in logUpdates, from the State after its step", async () => {
    const journal = memoryJournal();
    const { live } = await open(journal);
    await live.dispatch({ _tag: "begin", id: "a", prompt: PROMPT });
    await live.stop();
    const updates = logUpdates(machine(), await storeOver(journal).readLog());
    expect(updates.map(({ cmds }) => cmds)).toEqual([
      [{ _tag: "ask", id: "a", prompt: PROMPT }],
    ]);
  });

  it("confirms a Cmd the State no longer asks for, and never runs it", async () => {
    const journal = memoryJournal();
    const first = await open(journal);
    await first.live.dispatch({ _tag: "begin", id: "a", prompt: PROMPT });
    await first.live.dispatch({ _tag: "begin", id: "b", prompt: "second" });
    await first.live.dispatch({ _tag: "drop", id: "a" });
    await first.live.stop();
    expect(
      logLedger(await storeOver(journal).readLog())
        .surviving()
        .map(({ effect }) => effect.id),
    ).toEqual(["a", "b"]);

    const woken = await open(journal);
    expect(woken.handed.map(({ cmd }) => cmd.id)).toEqual(["b"]);
    expect(
      logLedger(await storeOver(journal).readLog())
        .surviving()
        .map(({ effect }) => effect.id),
    ).toEqual(["b"]);
    await woken.live.stop();
  });

  it("hands out a Cmd an older log wrote whole as it was written", async () => {
    const journal = memoryJournal();
    const store = storeOver(journal);
    const empty: State = { prompts: {}, asking: [], answered: [] };
    await store.commitStep({
      _tag: "birth",
      at: 0,
      state: empty,
      cmds: [],
      timers: [],
    });
    // What 0.42 wrote: the Cmd with its prompt, for a question the State has since dropped.
    const written = ask({ id: "a", prompt: PROMPT });
    for (const [id, msg, cmds] of [
      ["m1", { _tag: "begin", id: "a", prompt: PROMPT } as const, [written]],
      ["m2", { _tag: "drop", id: "a" } as const, []],
    ] as const) {
      await store.appendMessage({ _tag: "message", id, at: 1, msg });
      await store.commitStep({
        _tag: "applied",
        sourceId: id,
        state: empty,
        cmds,
        timers: [],
      });
    }

    const woken = await open(journal);
    expect(woken.handed.map(({ cmd }) => cmd)).toEqual([written]);
    await woken.live.stop();
  });

  it("takes an answer to a Cmd an older log wrote whole, built from the Cmd the handler was given", async () => {
    const journal = memoryJournal();
    const store = storeOver(journal);
    const empty: State = { prompts: {}, asking: [], answered: [] };
    await store.commitStep({
      _tag: "birth",
      at: 0,
      state: empty,
      cmds: [],
      timers: [],
    });
    const written = ask({ id: "a", prompt: PROMPT });
    await store.appendMessage({
      _tag: "message",
      id: "m1",
      at: 1,
      msg: { _tag: "begin", id: "a", prompt: PROMPT },
    });
    await store.commitStep({
      _tag: "applied",
      sourceId: "m1",
      state: empty,
      cmds: [written],
      timers: [],
    });
    const woken = await open(journal);
    const [handedOut] = woken.handed;
    if (handedOut === undefined) throw new Error("nothing was handed out");
    expect(handedOut.cmd).toEqual(written);
    // The log holds the whole Cmd and the answer is built from the whole Cmd.
    await woken.live.dispatch(ask.ok(handedOut.cmd, "because", 1), {
      answerTo: handedOut.id,
    });
    expect(woken.live.getState().answered).toEqual(["a"]);
    await woken.live.stop();
    expect(logLedger(await storeOver(journal).readLog()).surviving()).toEqual(
      [],
    );
  });

  it("takes a later answer built from the whole Cmd the handler was given", async () => {
    const journal = memoryJournal();
    const first = await open(journal);
    await first.live.dispatch({ _tag: "begin", id: "a", prompt: PROMPT });
    const [owedAsk] = first.handed;
    if (owedAsk === undefined) throw new Error("nothing was handed out");
    await first.live.dispatch(ask.ok(owedAsk.cmd, "because", 1), {
      answerTo: owedAsk.id,
    });
    expect(first.live.getState().answered).toEqual(["a"]);
    await first.live.stop();
    expect(logLedger(await storeOver(journal).readLog()).surviving()).toEqual(
      [],
    );
  });

  it("checks that answer against the kept Cmd, so another question's answer is refused", () => {
    const contract = cmdContractOver([ask], () => 0);
    const kept = ask({ id: "a", prompt: null });
    const answer = (cmd: AskCmd) => ({
      _tag: "ask_ok",
      cmd,
      value: "because",
      at: 4,
    });
    expect(
      contract.answer(kept, answer(ask({ id: "a", prompt: PROMPT }))),
    ).toEqual({
      _tag: "ask_ok",
      cmd: ask({ id: "a", prompt: PROMPT }),
      value: "because",
      at: 4,
    });
    expect(() =>
      contract.answer(kept, answer(ask({ id: "b", prompt: PROMPT }))),
    ).toThrow("Answer Cmd mismatch");
    // The log may hold the Cmd whole, as an older one wrote it. Whole or kept, an answer
    // for that Cmd matches it, and an answer for another does not.
    const whole = ask({ id: "a", prompt: PROMPT });
    for (const answered of [whole, kept])
      expect(contract.answer(whole, answer(answered))).toMatchObject({
        _tag: "ask_ok",
        value: "because",
      });
    expect(() =>
      contract.answer(whole, answer(ask({ id: "b", prompt: null }))),
    ).toThrow("Answer Cmd mismatch");
  });

  it("leaves a def without `loggedCmd` and a Cmd no def builds as they are", () => {
    const plain = Cmd.define("plain", {
      input: z.object({ n: z.number() }),
      ok: z.string(),
      err: [],
    });
    const { logged } = cmdContractOver([plain], () => 0);
    const whole = plain({ n: 1 });
    expect(logged.keep(whole)).toBe(whole);
    expect(logged.restore(whole, {})).toBe(whole);
    const loose = { _tag: "loose", n: 2 };
    expect(logged.keep(loose)).toBe(loose);
    expect(logged.restore(loose, {})).toBe(loose);
  });
});

describe("a def whose `restore` is not the inverse of its `keep`", () => {
  // The step is refused in development, before anything is logged: a wake hands out what
  // `restore` gives from the State, so the run would ask for something else, or for nothing.
  type Shape = { readonly _tag: string; readonly prompt: string };
  type Hooks = {
    keep: (cmd: Shape) => Shape;
    restore: (kept: Shape, state: unknown) => Shape | null;
  };
  let hooks: Hooks;
  const broken = Cmd.define("broken", {
    input: z.object({ prompt: z.string() }),
    ok: z.string(),
    err: [],
    loggedCmd: {
      keep: (cmd) => hooks.keep(cmd) as never,
      restore: (kept, state) => hooks.restore(kept, state) as never,
    },
  });
  const machine = defineMachine({
    types: { model: {} as { n: number }, msg: {} as { _tag: "go" } },
    cmds: [broken],
    init: (loaded) => [loaded ?? { n: 0 }, []],
    update: {
      go: (s) => [{ n: s.n + 1 }, [broken({ prompt: "p" })]],
      broken_ok: (s) => [s, []],
      broken_err: (s) => [s, []],
    },
  });
  const attempt = async (using: Hooks) => {
    hooks = using;
    const journal = memoryJournal();
    const handled = { calls: 0 };
    const rt = await run(machine, {
      store: eventSourcedStore(journal, {
        state: anything<{ n: number }>(),
        message: anything<{ _tag: string }>(),
        command: anything<Shape & Cmd>(),
      }),
      interpret: {
        broken: async () => {
          handled.calls += 1;
          return owed();
        },
      },
      onError: () => {},
    }).ready;
    const refused = rt.dispatch({ _tag: "go" });
    return { refused, handled, journal, rt };
  };
  const inverse = (kept: Shape) => ({ ...kept, prompt: "p" });
  const dropPrompt = (cmd: Shape) => ({ ...cmd, prompt: "" });

  it("is refused when restore gives another Cmd", async () => {
    const { refused, handled } = await attempt({
      keep: dropPrompt,
      restore: (kept) => ({ ...kept, prompt: "another prompt" }),
    });
    await expect(refused).rejects.toThrow("loggedCmd is not the inverse");
    expect(handled.calls).toBe(0);
  });

  it("is refused when restore gives none", async () => {
    const { refused, handled } = await attempt({
      keep: dropPrompt,
      restore: () => null,
    });
    await expect(refused).rejects.toThrow("loggedCmd is not the inverse");
    expect(handled.calls).toBe(0);
  });

  it("is refused when keep changes what it kept", async () => {
    // Each `keep` adds a mark, and `restore` takes one off: the pair round-trips one Cmd,
    // and a Cmd the log read back and kept again would no longer be the Cmd it held.
    const { refused, handled } = await attempt({
      keep: (cmd) => ({ ...cmd, prompt: `${cmd.prompt}.` }),
      restore: (kept) => ({ ...kept, prompt: kept.prompt.slice(0, -1) }),
    });
    await expect(refused).rejects.toThrow("loggedCmd is not the inverse");
    expect(handled.calls).toBe(0);
  });

  it("is refused at boot when init issues such a Cmd", async () => {
    hooks = { keep: dropPrompt, restore: () => null };
    const asked = defineMachine({
      types: { model: {} as { n: number }, msg: {} as { _tag: "go" } },
      cmds: [broken],
      init: (loaded) => [loaded ?? { n: 0 }, [broken({ prompt: "p" })]],
      update: {
        go: (s) => [s, []],
        broken_ok: (s) => [s, []],
        broken_err: (s) => [s, []],
      },
    });
    const handled = { calls: 0 };
    await expect(
      run(asked, {
        store: eventSourcedStore(memoryJournal(), {
          state: anything<{ n: number }>(),
          message: anything<{ _tag: string }>(),
          command: anything<Shape & Cmd>(),
        }),
        interpret: {
          broken: async () => {
            handled.calls += 1;
            return owed();
          },
        },
        onError: () => {},
      }).ready,
    ).rejects.toThrow("loggedCmd is not the inverse");
    expect(handled.calls).toBe(0);
  });

  it("is let through when restore is the inverse", async () => {
    const { refused, handled, rt } = await attempt({
      keep: dropPrompt,
      restore: inverse,
    });
    await refused;
    expect(handled.calls).toBe(1);
    await rt.stop();
  });
});
