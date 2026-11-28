// Type-level test: a cell or `init` written with NO parameters compiles when
// it returns a literal-tagged State over a DISCRIMINATED Model. Compiled by
// `pnpm typecheck` (tsc over `src/**` includes `*.test-d.ts`). No runtime
// assertions: every `@ts-expect-error` MUST sit on a line that genuinely fails
// to type-check, so a regression that widens `{ _tag: "ended" }` to
// `{ _tag: string }` turns the PASS cases red, and one that stops checking the
// tag turns the FAIL cases red on the now-unused directive.
//
// A function with no parameter is not context-sensitive, so the compiler
// checks it before it has read `types.model`; `UnresolvedModel` in
// `runtime-types.ts` is what keeps the tag literal until it has.

import { z } from "zod";
import { Cmd, defineMachine } from "../index";

type Job = { readonly _tag: "queued" } | { readonly _tag: "ended" };
type JobMsg = { readonly _tag: "cancel" } | { readonly _tag: "start" };

const stop = Cmd.define("stop", {
  input: z.object({}),
  ok: z.object({}),
  err: ["failed"],
});

// ── PASS ─────────────────────────────────────────────────────────────────────

// Zero-parameter `init` and cell, transitions form.
export const table = defineMachine({
  types: { model: {} as Job, msg: {} as JobMsg },
  init: () => [{ _tag: "queued" }, []],
  update: { queued: { cancel: () => [{ _tag: "ended" }, []] }, ended: {} },
});

// With `cmds`: the derived `stop_ok` cell takes no parameter either.
export const withCmds = defineMachine({
  types: { model: {} as Job, msg: {} as JobMsg },
  cmds: [stop],
  init: () => [{ _tag: "queued" }, []],
  update: {
    queued: {
      cancel: () => [{ _tag: "queued" }, [stop({})]],
      stop_ok: () => [{ _tag: "ended" }, []],
    },
    ended: {},
  },
});

// A zero-parameter cell beside a settled cell that reads its Msg: the derived
// `stop_ok` is still keyed and narrowed by `cmds`.
export const settledNarrowed = defineMachine({
  types: { model: {} as Job, msg: {} as JobMsg },
  cmds: [stop],
  init: () => [{ _tag: "queued" }, []],
  update: {
    queued: {
      cancel: () => [{ _tag: "queued" }, [stop({})]],
      stop_ok: (_s, m) => {
        const tag: "stop_ok" = m._tag;
        void tag;
        return [{ _tag: "ended" }, []];
      },
    },
    ended: {},
  },
});

// Reducer form, mixing a zero-parameter cell with one that reads `s`.
export const reducer = defineMachine({
  types: { model: {} as Job, msg: {} as JobMsg },
  init: () => [{ _tag: "queued" }, []],
  update: { cancel: () => [{ _tag: "ended" }, []], start: (s) => [s, []] },
});

// The parameters of the other cells stay narrowed — not widened to `any`.
export const narrowed = defineMachine({
  types: { model: {} as Job, msg: {} as JobMsg },
  init: (loaded) => [loaded ?? { _tag: "queued" }, []],
  update: {
    queued: {
      cancel: (s, m) => {
        const state: "queued" = s._tag;
        const msg: "cancel" = m._tag;
        void state;
        void msg;
        return [{ _tag: "ended" }, []];
      },
      start: () => [{ _tag: "ended" }, []],
    },
    ended: {},
  },
});

// ── FAIL ─────────────────────────────────────────────────────────────────────
// A failed overload set reports on the cell AND on the table, so each FAIL
// table is one line: one directive covers both.

export const wrongTag = defineMachine({
  types: { model: {} as Job, msg: {} as JobMsg },
  init: () => [{ _tag: "queued" }, []],
  // @ts-expect-error — "nope" is not a Job tag.
  update: { queued: { cancel: () => [{ _tag: "nope" }, []] }, ended: {} },
});

// The overload set reports a wrong `init` tag on the table, not on `init`.
export const wrongInitTag = defineMachine({
  types: { model: {} as Job, msg: {} as JobMsg },
  init: () => [{ _tag: "nope" }, []],
  // @ts-expect-error — "nope" is not a Job tag.
  update: { queued: { cancel: () => [{ _tag: "ended" }, []] }, ended: {} },
});

export const missingRow = defineMachine({
  types: { model: {} as Job, msg: {} as JobMsg },
  init: () => [{ _tag: "queued" }, []],
  // @ts-expect-error — the `ended` row is missing.
  update: { queued: { cancel: () => [{ _tag: "ended" }, []] } },
});

export const missingCell = defineMachine({
  types: { model: {} as Job, msg: {} as JobMsg },
  init: () => [{ _tag: "queued" }, []],
  // @ts-expect-error — the reducer has no `start` cell.
  update: { cancel: () => [{ _tag: "ended" }, []] },
});

export const misspelled = defineMachine({
  types: { model: {} as Job, msg: {} as JobMsg },
  init: () => [{ _tag: "queued" }, []],
  // @ts-expect-error — `cancle` is not a Msg tag.
  update: { queued: { cancle: () => [{ _tag: "ended" }, []] }, ended: {} },
});

// `cmds` keys the table: a cell for a Cmd that is not listed is refused.
export const unknownSettled = defineMachine({
  types: { model: {} as Job, msg: {} as JobMsg },
  init: () => [{ _tag: "queued" }, []],
  // @ts-expect-error — `stop_ok` exists only when `cmds` lists `stop`.
  update: { queued: { stop_ok: () => [{ _tag: "ended" }, []] }, ended: {} },
});

// Naming `S` but not `M` would leave `M` at the first-pass default and let every
// cell accept any key, so `types.msg` refuses it and names the fix.
export const partialTypeArguments = defineMachine<Job>({
  // @ts-expect-error — name every type argument of defineMachine, or none.
  types: { model: {} as Job, msg: {} as JobMsg },
  init: () => [{ _tag: "queued" }, []],
  update: { queued: { cancel: () => [{ _tag: "ended" }, []] }, ended: {} },
});
