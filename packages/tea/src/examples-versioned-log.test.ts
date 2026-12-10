/**
 * `examples/versioned-log.ts` reads a logged run written in an older shape: the
 * schemas it hands `eventSourcedStore` upgrade each old record before they
 * parse it, so nothing stored is rewritten. It backs section 5 of the
 * migrate-a-saved-state how-to.
 */

import { describe, expect, it } from "vitest";
import { z } from "zod";
import { openTally, tally } from "../examples/versioned-log";
import { defineMachine, logUpdates } from "./index";
import { memoryJournal } from "./internal/journal";
import { eventSourcedStore, type Journal } from "./persistence/index";
import { run } from "./promise/index";

// Version 1, as it shipped: `add` carried `n`, and the State was `{ count }`.
const v1 = defineMachine({
  types: {
    model: {} as { count: number },
    msg: {} as { _tag: "add"; n: number },
  },
  init: (loaded) => [loaded ?? { count: 0 }, []],
  update: { add: (s, m) => [{ count: s.count + m.n }, []] },
});

/** A version 1 run of `ns`, written to `journal` by version 1's own store. */
async function writeV1(journal: Journal, ns: readonly number[]) {
  const rt = await run(v1, {
    store: eventSourcedStore(journal, {
      state: z.object({ count: z.number() }),
      message: z.object({ _tag: z.literal("add"), n: z.number() }),
      command: z.never(),
      snapshotEvery: 3,
    }),
  }).ready;
  for (const n of ns) await rt.dispatch({ _tag: "add", n });
  await rt.stop();
}

describe("examples/versioned-log.ts", () => {
  it("boots a version 1 run as version 2 and keeps going", async () => {
    const journal = memoryJournal();
    await writeV1(journal, [1, 2, 3, 4, 5, 6, 7]);

    const rt = await run(tally, { store: openTally(journal) }).ready;
    expect(rt.getState()).toEqual({ version: 2, total: 28 });
    await rt.dispatch({ _tag: "add", amount: 10 });
    await rt.stop();

    const again = await run(tally, { store: openTally(journal) }).ready;
    expect(again.getState()).toEqual({ version: 2, total: 38 });
    await again.stop();
  });

  it("reads the whole history in version 2's shape, old records and new", async () => {
    const journal = memoryJournal();
    await writeV1(journal, [1, 2, 3, 4, 5]);
    const rt = await run(tally, { store: openTally(journal) }).ready;
    await rt.dispatch({ _tag: "add", amount: 10 });
    await rt.stop();

    const updates = logUpdates(tally, await openTally(journal).readLog());
    expect(updates.map((u) => u.event)).toEqual(
      [1, 2, 3, 4, 5, 10].map((amount) => ({ _tag: "add", amount })),
    );
    expect(updates.map((u) => u.state)).toEqual(
      [1, 3, 6, 10, 15, 25].map((total) => ({ version: 2, total })),
    );
  });

  it("refuses a record that is neither version, instead of guessing", async () => {
    // A writer that logged an `add` whose `n` is text, and ignored it.
    const loose = defineMachine({
      types: {
        model: {} as { count: number },
        msg: {} as { _tag: "add"; n: unknown },
      },
      init: (loaded) => [loaded ?? { count: 0 }, []],
      update: { add: (s) => [s, []] },
    });
    const journal = memoryJournal();
    const rt = await run(loose, {
      store: eventSourcedStore(journal, {
        state: z.object({ count: z.number() }),
        message: z.object({ _tag: z.literal("add"), n: z.unknown() }),
        command: z.never(),
      }),
    }).ready;
    await rt.dispatch({ _tag: "add", n: "three" });
    await rt.stop();

    await expect(
      run(tally, { store: openTally(journal) }).ready,
    ).rejects.toThrow();
  });
});
