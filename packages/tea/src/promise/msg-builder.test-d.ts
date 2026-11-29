// Type-level test: `driveToDone` takes the Msg to start with, or a
// function that builds it from the booted State, and the built Msg keeps its
// literal `_tag` without a return annotation. Compiled by `pnpm typecheck`;
// every `@ts-expect-error` must sit on a line that fails.

import { z } from "zod";
import { Cmd, defineMachine } from "../index";
import { driveToDone, run } from "./index";

type Job =
  | { readonly _tag: "queued" }
  | { readonly _tag: "running"; readonly worker: string };
type JobMsg =
  | { readonly _tag: "start"; readonly worker: string }
  | { readonly _tag: "cancel" };

const stop = Cmd.define("stop", {
  input: z.object({}),
  ok: z.object({}),
  err: ["failed"],
});

const job = defineMachine({
  types: { model: {} as Job, msg: {} as JobMsg },
  cmds: [stop],
  init: (loaded) => [loaded ?? { _tag: "queued" }, []],
  update: {
    queued: { start: (_s, m) => [{ _tag: "running", worker: m.worker }, []] },
    running: {},
  },
});

const handle = () =>
  run(job, { interpret: { stop: async (_c, { ok }) => ok({}) } });
const isRunning = (s: Job) => s._tag === "running";

// ── PASS ─────────────────────────────────────────────────────────────────────

// A builder that reads the booted State, with no return annotation.
export const doneBuilt: Promise<Job> = driveToDone(
  handle(),
  (booted) => ({ _tag: "start", worker: booted._tag }),
  isRunning,
);

// A builder that picks between two Msgs.
export const donePicked = driveToDone(
  handle(),
  (booted) =>
    booted._tag === "queued"
      ? { _tag: "start", worker: "w" }
      : { _tag: "cancel" },
  isRunning,
);

// The plain Msg form is unchanged.
export const donePlain: Promise<Job> = driveToDone(
  handle(),
  { _tag: "start", worker: "w" },
  isRunning,
);

// ── FAIL ─────────────────────────────────────────────────────────────────────

export const doneWrongBuilt = driveToDone(
  handle(),
  // @ts-expect-error — "nope" is not a Msg of this machine.
  (_b) => ({ _tag: "nope" }),
  isRunning,
);
export const doneMissingField = driveToDone(
  handle(),
  // @ts-expect-error — `start` needs its `worker`.
  (_b) => ({ _tag: "start" }),
  isRunning,
);
export const doneWrongPlain = driveToDone(
  handle(),
  // @ts-expect-error — "nope" is not a Msg of this machine.
  { _tag: "nope" },
  isRunning,
);

// ── A richer Msg: literal fields beside the tag, arrays, nesting ─────────────
// A literal-union field and a numeric literal beside the tag must keep their
// literal types too, and `items: []` must still fit a `string[]` field.

type Box =
  | { readonly _tag: "idle" }
  | { readonly _tag: "busy"; readonly items: string[] };
type BoxMsg =
  | {
      readonly _tag: "add";
      readonly items: string[];
      readonly mode: "fast" | "slow";
      readonly meta: { readonly by: string; readonly n: 1 | 2 };
    }
  | { readonly _tag: "clear" };
const box = defineMachine({
  types: { model: {} as Box, msg: {} as BoxMsg },
  init: (loaded) => [loaded ?? { _tag: "idle" }, []],
  update: {
    idle: { add: (_s, m) => [{ _tag: "busy", items: m.items }, []] },
    busy: { clear: (_s) => [{ _tag: "idle" }, []] },
  },
});
const boxRun = () => run(box, {});
const names: string[] = ["a"];
const isBusy = (s: Box) => s._tag === "busy";

export const picked = driveToDone(
  boxRun(),
  (b) =>
    b._tag === "idle"
      ? { _tag: "add", items: names, mode: "slow", meta: { by: "x", n: 2 } }
      : { _tag: "clear" },
  isBusy,
);
export const literalFieldsDone = driveToDone(
  boxRun(),
  (_b) => ({ _tag: "add", items: [], mode: "fast", meta: { by: "x", n: 1 } }),
  isBusy,
);
export const wrongMode = driveToDone(
  boxRun(),
  // @ts-expect-error — "warp" is not a mode
  (_b) => ({ _tag: "add", items: [], mode: "warp", meta: { by: "x", n: 1 } }),
  isBusy,
);
export const wrongItems = driveToDone(
  boxRun(),
  // @ts-expect-error — items holds strings
  (_b) => ({ _tag: "add", items: [1], mode: "fast", meta: { by: "x", n: 1 } }),
  isBusy,
);

// ── A class Msg keeps its private members ───────────────────────────────────

class Start {
  readonly _tag = "start" as const;
  #worker = "w";
  worker(): string {
    return this.#worker;
  }
}
const classy = defineMachine({
  types: { model: {} as Box, msg: {} as Start | { readonly _tag: "stop" } },
  init: (loaded) => [loaded ?? { _tag: "idle" }, []],
  update: { idle: {}, busy: {} },
});
const always = () => true;
export const classBuilt = driveToDone(
  run(classy, {}),
  () => new Start(),
  always,
);
export const classForged = driveToDone(
  run(classy, {}),
  // @ts-expect-error — an object without `#worker` is not a `Start`
  () => ({ _tag: "start", worker: Start.prototype.worker }),
  always,
);
