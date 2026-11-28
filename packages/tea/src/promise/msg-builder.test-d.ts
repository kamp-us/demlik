// Type-level test: `driveToDone` and `driveOne` take the Msg to start with, or a
// function that builds it from the booted State, and the built Msg keeps its
// literal `_tag` without a return annotation. Compiled by `pnpm typecheck`;
// every `@ts-expect-error` must sit on a line that fails.

import { z } from "zod";
import { Cmd, defineMachine } from "../index";
import { driveOne, driveToDone, run } from "./index";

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
export const oneBuilt: Promise<Job> = driveOne(handle(), (booted) => ({
  _tag: "start",
  worker: booted._tag,
}));
export const doneBuilt: Promise<Job> = driveToDone(
  handle(),
  (booted) => ({ _tag: "start", worker: booted._tag }),
  isRunning,
);

// A builder that picks between two Msgs.
export const onePicked = driveOne(handle(), (booted) =>
  booted._tag === "queued"
    ? { _tag: "start", worker: "w" }
    : { _tag: "cancel" },
);

// The plain Msg form is unchanged.
export const onePlain: Promise<Job> = driveOne(handle(), {
  _tag: "start",
  worker: "w",
});
export const donePlain: Promise<Job> = driveToDone(
  handle(),
  { _tag: "start", worker: "w" },
  isRunning,
);

// ── FAIL ─────────────────────────────────────────────────────────────────────

// @ts-expect-error — "nope" is not a Msg of this machine.
export const oneWrongBuilt = driveOne(handle(), (_b) => ({ _tag: "nope" }));
export const doneWrongBuilt = driveToDone(
  handle(),
  // @ts-expect-error — "nope" is not a Msg of this machine.
  (_b) => ({ _tag: "nope" }),
  isRunning,
);
// @ts-expect-error — `start` needs its `worker`.
export const oneMissingField = driveOne(handle(), (_b) => ({ _tag: "start" }));
// @ts-expect-error — "nope" is not a Msg of this machine.
export const oneWrongPlain = driveOne(handle(), { _tag: "nope" });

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

export const literalFields = driveOne(boxRun(), (_b) => ({
  _tag: "add",
  items: [],
  mode: "fast",
  meta: { by: "x", n: 1 },
}));
export const picked = driveOne(boxRun(), (b) =>
  b._tag === "idle"
    ? { _tag: "add", items: names, mode: "slow", meta: { by: "x", n: 2 } }
    : { _tag: "clear" },
);
export const literalFieldsDone = driveToDone(
  boxRun(),
  (_b) => ({ _tag: "add", items: [], mode: "fast", meta: { by: "x", n: 1 } }),
  (s) => s._tag === "busy",
);
export const wrongMode = driveOne(
  boxRun(),
  // @ts-expect-error — "warp" is not a mode
  (_b) => ({ _tag: "add", items: [], mode: "warp", meta: { by: "x", n: 1 } }),
);
export const wrongItems = driveOne(
  boxRun(),
  // @ts-expect-error — items holds strings
  (_b) => ({ _tag: "add", items: [1], mode: "fast", meta: { by: "x", n: 1 } }),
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
export const classBuilt = driveOne(run(classy, {}), () => new Start());
export const classForged = driveOne(
  run(classy, {}),
  // @ts-expect-error — an object without `#worker` is not a `Start`
  () => ({ _tag: "start", worker: Start.prototype.worker }),
);
