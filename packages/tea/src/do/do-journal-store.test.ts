/**
 * A run logged in a Durable Object through the public door: `doJournal` from
 * `@demlik/tea/do` under `eventSourcedStore` from `@demlik/tea/persistence`,
 * and the run's `provenance` written once, on its birth record.
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { fakeDoSqlStorage } from "../__fixtures__/do-sql-storage";
import { defineMachine } from "../index";
import { eventSourcedStore } from "../persistence/index";
import { run } from "../promise/index";
import { doJournal } from "./index";

const tallyState = z.object({ total: z.number() });
const tallyMsg = z.object({ _tag: z.literal("add"), amount: z.number() });
const tally = defineMachine({
  types: {
    model: {} as z.infer<typeof tallyState>,
    msg: {} as z.infer<typeof tallyMsg>,
  },
  init: (loaded) => [loaded ?? { total: 0 }, []],
  update: { add: (s, m) => [{ total: s.total + m.amount }, []] },
});

/** A lost fence is reported here; these tests have one writer, so none is. */
const onError = (error: unknown) => {
  throw error;
};

type Storage = ReturnType<typeof fakeDoSqlStorage>["storage"];
const open = (storage: Storage, provenance?: unknown) =>
  eventSourcedStore(doJournal(storage), {
    state: tallyState,
    message: tallyMsg,
    command: z.never(),
    fenced: true,
    snapshotEvery: 2,
    ...(provenance === undefined ? {} : { provenance }),
  });

const birthOf = async (storage: Storage) => {
  const first = (await open(storage).readLog()).records[0]?.record;
  return first?._tag === "birth" ? first : undefined;
};

describe("doJournal from @demlik/tea/do", () => {
  it("keeps a run across activations in the object's own storage", async () => {
    const { storage } = fakeDoSqlStorage();
    const first = await run(tally, { store: open(storage), onError }).ready;
    for (const amount of [1, 2, 3, 4, 5]) {
      await first.dispatch({ _tag: "add", amount });
    }
    await first.stop();

    const second = await run(tally, { store: open(storage), onError }).ready;
    expect(second.getState()).toEqual({ total: 15 });
    await second.stop();
  });
});

describe("provenance", () => {
  const identity = { runId: "r-7", kind: "audit", revision: "abc123" };

  it("is written once, on the birth record, and read back with the log", async () => {
    const { storage } = fakeDoSqlStorage();
    const rt = await run(tally, { store: open(storage, identity), onError })
      .ready;
    await rt.dispatch({ _tag: "add", amount: 1 });
    await rt.stop();

    expect(await birthOf(storage)).toMatchObject({
      _tag: "birth",
      state: { total: 0 },
      provenance: identity,
    });
  });

  it("is not rewritten when the log is opened again with another value", async () => {
    const { storage } = fakeDoSqlStorage();
    await (
      await run(tally, { store: open(storage, identity), onError }).ready
    ).stop();
    const again = await run(tally, {
      store: open(storage, { ...identity, revision: "def456" }),
      onError,
    }).ready;
    await again.dispatch({ _tag: "add", amount: 1 });
    await again.stop();

    expect((await birthOf(storage))?.provenance).toEqual(identity);
  });

  it("is absent when none was given", async () => {
    const { storage } = fakeDoSqlStorage();
    await (await run(tally, { store: open(storage), onError }).ready).stop();
    expect(await birthOf(storage)).not.toHaveProperty("provenance");
  });
});
