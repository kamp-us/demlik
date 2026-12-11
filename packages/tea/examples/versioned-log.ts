import { defineMachine, type Schema } from "@demlik/tea";
import { eventSourcedStore, type Journal } from "@demlik/tea/persistence";
import { z } from "zod";

// Version 2 of a tally. Version 1 sent `{ _tag: "add", n }` and kept
// `{ count }`; its runs are still in the log, in that shape.
const tallyState = z.object({ version: z.literal(2), total: z.number() });
const tallyMsg = z.object({ _tag: z.literal("add"), amount: z.number() });
export type TallyState = z.infer<typeof tallyState>;
export type TallyMsg = z.infer<typeof tallyMsg>;

export const tally = defineMachine({
  types: { model: {} as TallyState, msg: {} as TallyMsg },
  init: (loaded) => [loaded ?? { version: 2, total: 0 }, []],
  update: {
    add: (s, m) => [{ version: 2, total: s.total + m.amount }, []],
  },
});

type Fields = Record<string, unknown>;
const isObject = (raw: unknown): raw is Fields =>
  typeof raw === "object" && raw !== null;

/** `schema`, reading an old record as the current one first. */
function upcasting<T>(
  schema: Schema<T>,
  up: (raw: Fields) => Fields,
): Schema<T> {
  return {
    safeParse: (raw) => schema.safeParse(isObject(raw) ? up(raw) : raw),
  };
}

/** Open the tally's log. Every old record reads as version 2. */
export function openTally(journal: Journal) {
  return eventSourcedStore(journal, {
    // A State with no `version` is version 1: `count` became `total`.
    state: upcasting(tallyState, (raw) =>
      raw.version === undefined ? { version: 2, total: raw.count } : raw,
    ),
    // A version 1 `add` carries `n`: it became `amount`.
    message: upcasting(tallyMsg, (raw) =>
      "n" in raw ? { _tag: raw._tag, amount: raw.n } : raw,
    ),
    command: z.never(),
  });
}
