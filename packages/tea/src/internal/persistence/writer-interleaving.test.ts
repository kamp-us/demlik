/**
 * Two writers on one fenced log, and every place the first one can be cut short.
 *
 * The rule under test: one authoritative, fenced stream, the log. Only a log append carries the
 * fence, and a checkpoint is a field of the frame of the transition that takes it, so there is no
 * write of a checkpoint to fail on its own. A change to a fenced store's write path ships with this
 * matrix: writer A is interrupted at every point of its append, B takes the log over before,
 * during or after, and in every cell no transition of B is lost, A is refused whenever B advanced
 * the log, B is never poisoned by A, and the next wake equals the fold of the whole log.
 *
 * Akka Persistence, "Snapshot failures": "Snapshot failures are logged by default but do not cause
 * the actor to stop or restart." And, "Journal failures": "By default an EventSourcedBehavior will
 * stop if an exception is thrown from the journal. [...] it isn't valid to resume a behavior on a
 * journal failure as it is not known if the event was persisted." The journal decides; nothing
 * else may.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { fakeDoSqlStorage } from "../../__fixtures__/do-sql-storage";
import { doJournal } from "../../do/do-journal";
import { defineMachine } from "../../index";
import { memoryJournal } from "../../mem";
import { fileJournal } from "../../node";
import { eventSourcedStore } from "../../persistence";
import { run } from "../../promise";
import type { FencedJournal, Journal } from "../journal";
import { durableView, messageId } from "./durable-log/format";
import { projectLog } from "./durable-log/projection";
import { createLogStore } from "./log-store";
import { stateOf } from "./state-of.fixture";

const EVERY = 2;
const logKey = JSON.stringify(["default", "log"]);
const options = {
  state: z.object({ a: z.number(), b: z.number() }),
  message: z.object({
    _tag: z.literal("tick"),
    by: z.enum(["a", "b"]),
  }),
  command: z.never(),
  snapshotEvery: EVERY,
};
type Tick = { readonly _tag: "tick"; readonly by: "a" | "b" };
const machine = () =>
  defineMachine({
    types: { model: {} as { a: number; b: number }, msg: {} as Tick },
    init: (loaded) => [loaded ?? { a: 0, b: 0 }, []],
    update: {
      tick: (s, m) => [{ ...s, [m.by]: s[m.by] + 1 }, []],
    },
  });

type Kind = "memory" | "file" | "do";
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});
/** Two fenced handles over one storage, and a way to open a third with nothing cached. */
function storage(kind: Kind) {
  if (kind === "memory") {
    const shared = memoryJournal({ fenced: true });
    return {
      handle: (): FencedJournal => shared,
      cold: (): Journal => shared,
    };
  }
  if (kind === "do") {
    // Two handles of one Durable Object's SQLite storage, and a third a wake would open.
    const fake = fakeDoSqlStorage();
    return {
      handle: (): FencedJournal => doJournal(fake.storage),
      cold: (): Journal => doJournal(fake.reopen().storage),
    };
  }
  const dir = mkdtempSync(join(tmpdir(), "tea-interleave-"));
  dirs.push(dir);
  return {
    handle: (): FencedJournal =>
      fileJournal(dir, { fenced: true }) as FencedJournal,
    cold: (): Journal => fileJournal(dir),
  };
}

type Outcome = "ok" | "refused" | "lost_ack";
type Takeover = "before" | "during" | "after";
/** The interruption point: A's admission append, its commit append, or a commit that is a checkpoint. */
type Point = "admission" | "plain commit" | "checkpoint commit";
const points: Record<Point, { warm: number; skip: number }> = {
  admission: { warm: 1, skip: 0 },
  "plain commit": { warm: EVERY, skip: 1 },
  "checkpoint commit": { warm: EVERY - 1, skip: 1 },
};
/** What of A's message survives: A applied it, or B recovered it from its admission. */
function surviving(point: Point, outcome: Outcome, takeover: Takeover): number {
  if (takeover === "before") return 0;
  if (point !== "admission") return 1;
  if (takeover === "during") return 0;
  return outcome === "refused" ? 0 : 1;
}

/** A fenced journal that records every append, and fails or races the next log append on demand. */
function writer(inner: FencedJournal) {
  const appended: string[] = [];
  let armed:
    | { outcome: Outcome; first: () => Promise<void>; skip: number }
    | undefined;
  const journal: FencedJournal = {
    ...inner,
    fenced: true,
    async appendFenced(stream, records, expected) {
      appended.push(stream);
      const fault = stream === logKey ? armed : undefined;
      if (fault !== undefined && fault.skip > 0) {
        fault.skip -= 1;
        return inner.appendFenced(stream, records, expected);
      }
      if (fault === undefined)
        return inner.appendFenced(stream, records, expected);
      armed = undefined;
      await fault.first();
      if (fault.outcome === "refused")
        return {
          _tag: "journal_io",
          operation: "append",
          message: "refused",
          uncertain: false,
        };
      const real = await inner.appendFenced(stream, records, expected);
      return fault.outcome === "lost_ack"
        ? {
            _tag: "journal_io",
            operation: "append",
            message: "the acknowledgement was lost",
            uncertain: true,
          }
        : real;
    },
  };
  return {
    journal,
    appended,
    /** Fault the log append after `skip` others; `first` runs just before it (B's turn, in a race). */
    arm(
      outcome: Outcome,
      skip: number,
      first: () => Promise<void> = async () => {},
    ) {
      armed = { outcome, first, skip };
    },
  };
}

const rejects = async (use: () => Promise<unknown>): Promise<boolean> => {
  try {
    await use();
    return false;
  } catch {
    return true;
  }
};

const open = (w: { journal: FencedJournal }) =>
  run(machine(), {
    store: eventSourcedStore(w.journal, { ...options, fenced: true }),
    onError: () => {},
  }).ready;

/** The whole-log fold, and a cold wake that must equal it. */
async function settled(journal: Journal) {
  const whole = projectLog(
    await createLogStore(journal, options, "full").store.readLog(),
  );
  if ("_tag" in whole) throw new Error("the whole log must fold");
  const wake = createLogStore(journal, options);
  await wake.store[durableView].recover();
  const seen = wake.inspect().projection;
  expect(stateOf(machine(), seen), "wake State").toEqual(
    stateOf(machine(), whole),
  );
  for (const field of [
    "version",
    "pending",
    "owed",
    "high",
    "applied",
    "through",
  ] as const)
    expect(seen[field], `wake ${field}`).toEqual(whole[field]);
  return { ...whole, state: stateOf(machine(), whole) };
}

/** Every cadence frame carries its checkpoint, and no other frame does. */
async function checkpointsRideTheirFrames(journal: Journal) {
  const raw = await journal.read(logKey, 0);
  if (raw._tag !== "read") throw new Error("read failed");
  let applied = 0;
  for (const entry of raw.entries) {
    const frame = JSON.parse(entry.record);
    if (frame.record._tag !== "applied") continue;
    applied += 1;
    expect(
      frame.snapshot !== null && frame.anchor !== undefined,
      `applied #${applied}`,
    ).toBe(applied % EVERY === 0);
  }
}

describe.each(["memory", "file", "do"] as const)(
  "%s journal, fenced: writer-interleaving matrix",
  { timeout: 120_000 },
  (kind) => {
    describe.each(
      Object.keys(points) as Point[],
    )("A is cut short at its %s", (point) => {
      describe.each([
        "ok",
        "refused",
        "lost_ack",
      ] as const)("that append: %s", (outcome) => {
        it.each([
          "before",
          "during",
          "after",
        ] as const)("B takes the log over %s it", async (takeover) => {
          const disk = storage(kind);
          const a = writer(disk.handle());
          const b = writer(disk.handle());
          const live = await open(a);
          for (let i = 0; i < points[point].warm; i++)
            await live.dispatch({ _tag: "tick", by: "a" });
          const warmed = live.getState().a;
          let rival: Awaited<ReturnType<typeof open>> | undefined;
          const takeOver = async () => {
            rival = await open(b);
            for (let i = 0; i < 3; i++)
              await rival.dispatch({ _tag: "tick", by: "b" });
          };
          if (takeover === "before") await takeOver();
          a.arm(
            outcome,
            points[point].skip,
            takeover === "during" ? takeOver : undefined,
          );
          const failed = await rejects(() =>
            live.dispatch({ _tag: "tick", by: "a" }),
          );
          if (takeover === "after") await takeOver();
          if (rival === undefined) throw new Error("B never took over");

          // A is refused: at the failing call, unless B had not advanced and the append held ...
          expect(failed).toBe(!(outcome === "ok" && takeover === "after"));
          // ... and at its next call, always: B advanced the log.
          expect(
            await rejects(() => live.dispatch({ _tag: "tick", by: "a" })),
          ).toBe(true);
          // B is never poisoned by A, and no transition of B is lost.
          await rival.dispatch({ _tag: "tick", by: "b" });
          const whole = await settled(disk.cold());
          expect(whole.state).toEqual({
            a: warmed + surviving(point, outcome, takeover),
            b: 4,
          });
          // The log is the only stream either writer appended to.
          expect(new Set([...a.appended, ...b.appended])).toEqual(
            new Set([logKey]),
          );
          await checkpointsRideTheirFrames(disk.cold());
        });
      });
    });
  },
);

/** The three cases the reviews reproduced, by what they did, kept as named cases. */
describe("the failures the reviews reproduced", { timeout: 120_000 }, () => {
  const every1 = { ...options, snapshotEvery: 1, fenced: true as const };
  const openWith = (w: { journal: FencedJournal }) =>
    run(machine(), {
      store: eventSourcedStore(w.journal, every1),
      onError: () => {},
    }).ready;

  for (const kind of ["file", "do"] as const) {
    for (const failure of ["none", "refused", "lost_ack"] as const)
      it(`${kind}: swallow-rebase: A's append fails (${failure}); B takes over and writes; A's next dispatch is refused and the log is B's`, async () => {
        const disk = storage(kind);
        const a = writer(disk.handle());
        const live = await openWith(a);
        await live.dispatch({ _tag: "tick", by: "a" });
        // Its commit append, the frame that carries the checkpoint, is the one that fails.
        if (failure !== "none") a.arm(failure, 1);
        expect(
          await rejects(() => live.dispatch({ _tag: "tick", by: "a" })),
        ).toBe(failure !== "none");
        const b = writer(disk.handle());
        const rival = await openWith(b);
        for (let i = 0; i < 5; i++)
          await rival.dispatch({ _tag: "tick", by: "b" });
        expect(
          await rejects(() => live.dispatch({ _tag: "tick", by: "a" })),
        ).toBe(true);
        const whole = await settled(disk.cold());
        expect(whole.state).toEqual({ a: 2, b: 5 });
      });

    it(`${kind}: fence: B takes over during A's append: A's next write is refused and B's transitions survive; after A's whole transition, the same`, async () => {
      for (const where of ["during", "after"] as const) {
        const disk = storage(kind);
        const a = writer(disk.handle());
        const b = writer(disk.handle());
        const live = await openWith(a);
        const takeOver = async () => {
          const rival = await openWith(b);
          for (let i = 0; i < 5; i++)
            await rival.dispatch({ _tag: "tick", by: "b" });
        };
        await live.dispatch({ _tag: "tick", by: "a" });
        if (where === "during") a.arm("ok", 1, takeOver);
        expect(
          await rejects(() => live.dispatch({ _tag: "tick", by: "a" })),
        ).toBe(where === "during");
        if (where === "after") await takeOver();
        expect(
          await rejects(() => live.dispatch({ _tag: "tick", by: "a" })),
        ).toBe(true);
        expect((await settled(disk.cold())).state?.b).toBe(5);
      }
    });
  }

  for (const kind of ["file", "do"] as const)
    it(`${kind}: a manual checkpoint through a second fenced store, while the first activation is live, refuses nobody and writes nothing`, async () => {
      const disk = storage(kind);
      const a = writer(disk.handle());
      const second = writer(disk.handle());
      const live = await run(machine(), {
        store: eventSourcedStore(a.journal, {
          ...options,
          snapshotEvery: 100,
          fenced: true,
        }),
        onError: () => {},
      }).ready;
      await live.dispatch({ _tag: "tick", by: "a" });
      const before = (await disk.cold().read(logKey, 0)) as { head: number };
      const other = eventSourcedStore(second.journal, {
        ...options,
        snapshotEvery: 100,
        fenced: true,
      });
      expect(await other.checkpoint()).toBe(true);
      expect(second.appended).toEqual([]);
      expect(
        ((await disk.cold().read(logKey, 0)) as { head: number }).head,
      ).toBe(before.head);
      await live.dispatch({ _tag: "tick", by: "a" });
      expect((await settled(disk.cold())).state).toEqual({ a: 2, b: 0 });
    });

  describe.each([
    "memory",
    "file",
    "fileFenced",
    "doFenced",
  ] as const)("%s", (kind) => {
    const fenced = kind === "fileFenced" || kind === "doFenced";
    for (const failure of ["refused", "lost_ack"] as const)
      it(`failed-checkpoint: a ${failure} append of the frame that carries a checkpoint fails that call and nothing else; the next wake is right`, async () => {
        const disk =
          kind === "memory"
            ? (() => {
                const j = memoryJournal();
                return { open: (): Journal => j };
              })()
            : kind === "doFenced"
              ? (() => {
                  const fake = fakeDoSqlStorage();
                  return { open: (): Journal => doJournal(fake.storage) };
                })()
              : (() => {
                  const dir = mkdtempSync(join(tmpdir(), "tea-fc-"));
                  dirs.push(dir);
                  return {
                    open: (): Journal =>
                      kind === "fileFenced"
                        ? fileJournal(dir, { fenced: true })
                        : fileJournal(dir),
                  };
                })();
        let fault: Outcome = "ok";
        const base = disk.open();
        const flaky = (records: readonly string[]) =>
          fault !== "ok" && (records[0] ?? "").includes('"anchor"');
        const failing = (result: Promise<unknown>) =>
          fault === "refused"
            ? {
                _tag: "journal_io" as const,
                operation: "append" as const,
                message: "refused",
                uncertain: false,
              }
            : result.then(() => ({
                _tag: "journal_io" as const,
                operation: "append" as const,
                message: "the acknowledgement was lost",
                uncertain: true,
              }));
        const journal = {
          ...base,
          append: (s: string, r: [string, ...string[]]) =>
            flaky(r)
              ? failing(
                  fault === "lost_ack" ? base.append(s, r) : Promise.resolve(),
                )
              : base.append(s, r),
          ...(fenced
            ? {
                fenced: true,
                appendFenced: (
                  s: string,
                  r: [string, ...string[]],
                  e: number,
                ) =>
                  flaky(r)
                    ? failing(
                        fault === "lost_ack"
                          ? (base as FencedJournal).appendFenced(s, r, e)
                          : Promise.resolve(),
                      )
                    : (base as FencedJournal).appendFenced(s, r, e),
              }
            : {}),
        } as unknown as Journal;
        const live = createLogStore(journal, {
          ...options,
          ...(fenced ? { fenced: true } : {}),
        }).store;
        await live.commitStep({
          _tag: "birth",
          at: 0,
          state: { a: 0, b: 0 },
          cmds: [],
          timers: [],
        });
        const step = async (i: number) => {
          const id = messageId("caller", `m${i}`);
          await live.appendMessage({
            _tag: "message",
            id,
            at: 1,
            msg: { _tag: "tick", by: "a" },
          });
          return live.commitStep({
            _tag: "applied",
            sourceId: id,
            state: { a: i, b: 0 },
            cmds: [],
            timers: [],
          });
        };
        for (let i = 1; i <= 4; i++) await step(i);
        fault = failure;
        // m5 is not a checkpoint, m6 is: its append fails, and only that call does.
        await step(5);
        expect(await rejects(() => step(6))).toBe(true);
        fault = "ok";
        // The call is simply retried: a refusal wrote nothing, a lost acknowledgement wrote it.
        expect((await step(6)).state).toEqual({ a: 6, b: 0 });
        for (let i = 7; i <= 10; i++) await step(i);
        const whole = await settled(disk.open());
        expect(whole.state).toEqual({ a: 10, b: 0 });
      });
  });
});
