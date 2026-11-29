import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { fakeDoSqlStorage } from "../../__fixtures__/do-sql-storage";
import { doJournal } from "../../do/do-journal";
import { Cmd, defineMachine, deliveryIdOf, owed } from "../../index";
import { memoryJournal } from "../../mem";
import { fileJournal } from "../../node";
import { run } from "../../promise";
import type { Journal } from "../journal";
import { messageId } from "./durable-log/format";
import type {
  UpdateRow,
  UpdatesPage,
  UpdatesQuery,
} from "./durable-log/updates";
import { logReader } from "./log-reader";
import { createLogStore } from "./log-store";

const readBytes = vi.hoisted(() => ({ total: 0 }));
const bootProbe = vi.hoisted(() => ({ enabled: false, calls: [] as string[] }));
vi.mock("./log-store", async (original) => {
  const native = await original<typeof import("./log-store")>();
  const observe = (method: string) => {
    if (bootProbe.enabled) bootProbe.calls.push(method);
  };
  return {
    ...native,
    eventSourcedStore: (
      ...args: Parameters<typeof native.eventSourcedStore>
    ) => {
      observe("eventSourcedStore");
      return native.eventSourcedStore(...args);
    },
    createLogStore: (...args: Parameters<typeof native.createLogStore>) => {
      const made = native.createLogStore(...args);
      return {
        ...made,
        readFull() {
          observe("readFull");
          return made.readFull();
        },
        store: {
          ...made.store,
          load() {
            observe("load");
            return made.store.load();
          },
          readLog() {
            observe("readLog");
            return made.store.readLog();
          },
        },
      };
    },
  };
});
vi.mock("node:fs", async (original) => {
  const native = await original<typeof import("node:fs")>();
  return {
    ...native,
    readSync(...args: Parameters<typeof native.readSync>) {
      const count = native.readSync(...args);
      readBytes.total += count;
      return count;
    },
  };
});

const TRANSITIONS = 10_000;
const PAGE = 50;
/** Admission, applied record and one confirmation: the most records a transition writes. */
const RECORDS_PER_TRANSITION = 3;
/** What a page may read beyond `PAGE` transitions' records: the chunk it rounds up to, and a look back. */
const SLACK = 24;
const PAGE_ENTRIES = RECORDS_PER_TRANSITION * PAGE + SLACK;
const STATE_BYTES = 512;

const work = Cmd.define("work", {
  input: z.object({}),
  ok: z.string(),
  err: [],
});
const job = Cmd.define("job", {
  input: z.object({ key: z.string() }),
  ok: z.string(),
  err: [],
});
const workCmd = z.object({ _tag: z.literal(work.cmdType) });
const jobCmd = z.object({ _tag: z.literal(job.cmdType), key: z.string() });
const malformed = z.object({ _tag: z.literal("malformed_result") });
const state = z.object({
  count: z.number(),
  done: z.number(),
  pad: z.string(),
});
type State = z.infer<typeof state>;
const message = z.discriminatedUnion("_tag", [
  z.object({ _tag: z.literal("tick") }),
  z.object({
    _tag: z.literal(work.okType),
    cmd: workCmd,
    value: z.string(),
    at: z.number(),
  }),
  z.object({
    _tag: z.literal(work.errType),
    cmd: workCmd,
    error: malformed,
    at: z.number(),
  }),
  z.object({
    _tag: z.literal(job.okType),
    cmd: jobCmd,
    value: z.string(),
    at: z.number(),
  }),
  z.object({
    _tag: z.literal(job.errType),
    cmd: jobCmd,
    error: malformed,
    at: z.number(),
  }),
]);
const command = z.union([workCmd, jobCmd]);
type Msg = z.infer<typeof message>;
const options = { state, message, command };

const counter = { reduces: 0, inits: 0 };
const machine = () =>
  defineMachine({
    types: { model: {} as State, msg: {} as { readonly _tag: "tick" } },
    cmds: [work, job],
    init: (loaded) => {
      counter.inits += 1;
      return [
        loaded ?? { count: 0, done: 0, pad: "p".repeat(STATE_BYTES) },
        [],
      ];
    },
    update: {
      tick: (s) => {
        counter.reduces += 1;
        const count = s.count + 1;
        return [
          { ...s, count },
          count % 50 === 0 ? [work({}), job({ key: `j${count}` })] : [work({})],
        ];
      },
      work_ok: (s) => {
        counter.reduces += 1;
        return [{ ...s, done: s.done + 1 }, []];
      },
      work_err: (s) => [s, []],
      job_ok: (s) => {
        counter.reduces += 1;
        return [{ ...s, done: s.done + 1 }, []];
      },
      job_err: (s) => [s, []],
    },
  });

const logKey = JSON.stringify(["default", "log"]);

/** The log, written by a real run: `TRANSITIONS` transitions, jobs answered once three newer ones are owed. */
async function writeLog(journal: Journal): Promise<void> {
  const parked: { id: number; cmd: z.infer<typeof jobCmd> }[] = [];
  const live = await run(machine(), {
    store: createLogStore(journal, options).store,
    interpret: {
      work: async (_cmd, { ok }) => ok("ok"),
      job: async (cmd, ctx) => {
        parked.push({ id: deliveryIdOf(ctx) as number, cmd });
        return owed();
      },
    },
    onError: () => {},
  }).ready;
  counter.reduces = 0;
  while (counter.reduces < TRANSITIONS) {
    await live.dispatch({ _tag: "tick" });
    while (parked.length > 3) {
      const next = parked.shift() as (typeof parked)[number];
      await live.dispatch(job.ok(next.cmd, "v", 1), { answerTo: next.id });
    }
  }
  await live.stop();
}

/** What a host that reads the log whole would know: every transition, from the stored JSON, by hand. */
type Truth<S = State, M = Msg> = {
  seq: number;
  at: number;
  event: M;
  state: S;
  owed: number[];
};
function truthOf<S = State, M = Msg>(
  entries: readonly { seq: number; record: string }[],
): Truth<S, M>[] {
  const admitted = new Map<string, { at: number; msg: M }>();
  const out: Truth<S, M>[] = [];
  for (const { seq, record } of entries) {
    const frame = JSON.parse(record) as { record: Record<string, unknown> };
    const r = frame.record;
    if (r._tag === "message")
      admitted.set(r.id as string, { at: r.at as number, msg: r.msg as M });
    if (r._tag === "applied")
      out.push({
        seq,
        at: (admitted.get(r.sourceId as string) as { at: number }).at,
        event: (admitted.get(r.sourceId as string) as { msg: M }).msg,
        state: r.state as S,
        owed: (r.owed as { id: number }[]).map(({ id }) => id),
      });
  }
  return out;
}

/** A journal that counts what it hands back, and writes nothing. Carries `ranged` as the journal it wraps does. */
function spied(inner: Journal) {
  const tally = { reads: 0, entries: 0, appends: 0 };
  const journal: Journal = {
    ...(inner.ranged === true ? { ranged: true as const } : {}),
    async read(stream, after, limit) {
      const result = await inner.read(stream, after, limit);
      tally.reads += 1;
      if (result._tag === "read") tally.entries += result.entries.length;
      return result;
    },
    async append(stream, records) {
      tally.appends += 1;
      return inner.append(stream, records);
    },
    close: () => inner.close(),
  };
  return {
    journal,
    tally,
    mark: () => ({ ...tally }),
    since: (before: typeof tally) => ({
      reads: tally.reads - before.reads,
      entries: tally.entries - before.entries,
      appends: tally.appends - before.appends,
    }),
  };
}

/** `work()` is what the substrate itself did: SQL rows read, or bytes read from the file. */
type Storage = {
  open(): Journal;
  close(): void;
  work(): number;
  size(): number;
};
const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});
const storages: Record<"memory" | "file" | "do", () => Storage> = {
  memory: () => {
    const journal = memoryJournal();
    return { open: () => journal, close() {}, work: () => 0, size: () => 0 };
  },
  do: () => {
    const fake = fakeDoSqlStorage();
    let current = fake;
    return {
      open: () => {
        current = fake.reopen();
        return doJournal(current.storage);
      },
      close: () => fake.dispose(),
      work: () => current.tally.rowsRead,
      size: () => 0,
    };
  },
  file: () => {
    const dir = mkdtempSync(join(tmpdir(), "tea-log-reader-"));
    dirs.push(dir);
    return {
      open: () => fileJournal(dir),
      close() {},
      work: () => readBytes.total,
      size: () =>
        readdirSync(dir)
          .filter((name) => name.endsWith(".jsonl"))
          .reduce((sum, name) => sum + statSync(join(dir, name)).size, 0),
    };
  },
};

/** Walk the log from `first` to its last page, counting what each page read. */
async function walk(
  reader: ReturnType<typeof logReader<State, Msg, z.infer<typeof command>>>,
  spy: ReturnType<typeof spied>,
  first: UpdatesQuery,
  work: () => number,
) {
  const pages: {
    page: UpdatesPage<State, Msg, z.infer<typeof command>>;
    entries: number;
    reads: number;
    substrate: number;
  }[] = [];
  for (let query: UpdatesQuery | null = first; query !== null; ) {
    const before = spy.mark();
    const worked = work();
    const page: UpdatesPage<
      State,
      Msg,
      z.infer<typeof command>
    > = await reader.updates(query);
    const cost = spy.since(before);
    // Fail on the first page that reads more than its window, so a reader that reads the log
    // behind the page is caught at its first deep page and not after it has walked the whole log.
    expect(
      cost.entries,
      `page ${pages.length} at ${JSON.stringify(query)}`,
    ).toBeLessThanOrEqual(PAGE_ENTRIES);
    pages.push({
      page,
      entries: cost.entries,
      reads: cost.reads,
      substrate: work() - worked,
    });
    query = page.next;
  }
  return pages;
}

type Cmds = z.infer<typeof command>;
type Reader = ReturnType<typeof logReader<State, Msg, Cmds>>;

/** Every transition of the log, as the reader gives it, from rows that must all be transitions. */
const transitions = <S, M>(
  rows: readonly UpdateRow<S, M, unknown>[],
): Truth<S, M>[] =>
  rows.map((row) => {
    const r = row;
    if (r._tag !== "update")
      throw new Error(`unreadable row at ${r.seq}: ${r.reason}`);
    return {
      seq: r.seq,
      at: r.at,
      event: r.event,
      state: r.state,
      owed: r.owed.map(({ id }) => id),
    };
  });

describe.each(["memory", "file", "do"] as const)(
  "%s journal: 10,000 transitions read 50 at a time",
  { timeout: 900_000 },
  (kind) => {
    const storage = storages[kind]();
    let built:
      | Promise<{
          entries: readonly { seq: number; record: string }[];
          truth: Truth[];
        }>
      | undefined;
    const build = async () => {
      await writeLog(storage.open());
      const stored = await storage.open().read(logKey, 0);
      if (stored._tag !== "read") throw new Error("read refused");
      return { entries: stored.entries, truth: truthOf(stored.entries) };
    };
    const log = () => {
      built ??= build();
      return built;
    };
    /** A cold handle over the stored log, and a reader that has no machine, no store and no Cmd schema. */
    const cold = (
      wrap: (journal: Journal) => Journal = (journal) => journal,
    ) => {
      const spy = spied(wrap(storage.open()));
      readBytes.total = 0;
      return {
        spy,
        reader: logReader<State, Msg>(spy.journal, {
          state,
          message,
        }) as Reader,
      };
    };

    it.each([
      "newest_first",
      "oldest_first",
    ] as const)("%s: every page costs its window, the pages are exactly the whole log, and no machine wakes", async (order) => {
      const { entries, truth } = await log();
      expect(truth).toHaveLength(TRANSITIONS);
      expect(entries).toHaveLength(24_953);
      const { spy, reader } = cold();
      const [reduces, inits] = [counter.reduces, counter.inits];
      const pages = await walk(
        reader,
        spy,
        { limit: PAGE, order },
        storage.work,
      );

      // The pages are the whole log's transitions in the order asked: no gap, no repeat.
      const seen = transitions(pages.flatMap(({ page }) => page.rows));
      expect(seen).toEqual(
        order === "oldest_first" ? truth : [...truth].reverse(),
      );
      expect(pages).toHaveLength(Math.ceil(truth.length / PAGE));
      for (const { page } of pages.slice(0, -1))
        expect(page.rows).toHaveLength(PAGE);
      expect(pages.at(-1)?.page.next).toBeNull();

      // A page, first or deepest, reads its window and not the log behind it.
      const costs = pages.map(({ entries }) => entries);
      const total = costs.reduce((a, b) => a + b, 0);
      console.info(
        JSON.stringify({
          journal: kind,
          order,
          records: entries.length,
          transitions: truth.length,
          pages: pages.length,
          maxEntries: Math.max(...costs),
          minEntries: Math.min(...costs),
          totalEntries: total,
          maxReads: Math.max(...pages.map(({ reads }) => reads)),
          substrateFirst: pages[0]?.substrate,
          substrateMaxAfterFirst: Math.max(
            ...pages.slice(1).map(({ substrate }) => substrate),
          ),
          fileBytes: storage.size(),
        }),
      );
      for (const [i, cost] of costs.entries())
        expect(cost, `page ${i}`).toBeLessThanOrEqual(PAGE_ENTRIES);
      for (const { reads } of pages) expect(reads).toBeLessThanOrEqual(3);
      // So the whole walk reads the log about once, not once per page.
      expect(total).toBeLessThanOrEqual(entries.length * 1.1);
      // The substrate agrees: SQL rows read follow the entries; a file's first read scans it once to
      // learn its head (its driver's cost per handle, not per page), and no page after reads over 1/20 of it.
      if (kind === "do")
        for (const { substrate, entries: n } of pages)
          expect(substrate).toBeLessThanOrEqual(n + 4);
      if (kind === "file") {
        expect(pages[0]?.substrate).toBeLessThanOrEqual(storage.size() * 1.05);
        for (const { substrate } of pages.slice(1))
          expect(substrate).toBeLessThanOrEqual(storage.size() / 20);
      }

      // The walk's page edges include checkpoint-bearing rows, so a boundary crossed one.
      const checkpoints = new Set(
        entries
          .filter(
            ({ record }) =>
              (JSON.parse(record) as { snapshot: unknown }).snapshot !== null,
          )
          .map(({ seq }) => seq),
      );
      const edges = pages.map(
        ({ page }) =>
          (order === "oldest_first" ? page.rows.at(-1) : page.rows.at(0))
            ?.seq as number,
      );
      expect(edges.some((seq) => checkpoints.has(seq))).toBe(true);

      // No machine woke: no reducer, no init, nothing appended.
      expect([counter.reduces, counter.inits]).toEqual([reduces, inits]);
      expect(spy.tally.appends).toBe(0);
    });

    it("never boots a store while constructing or paging the reader", async () => {
      await log();
      bootProbe.calls = [];
      bootProbe.enabled = true;
      try {
        const { reader } = cold();
        const first = await reader.updates({ limit: PAGE });
        await reader.head();
        if (first.next === null) throw new Error("history has more pages");
        await reader.updates(first.next);
        expect(
          bootProbe.calls,
          "history reads must never boot a store",
        ).toEqual([]);
      } finally {
        bootProbe.enabled = false;
      }
    });

    it("a page that starts, ends or crosses a checkpoint frame is the rows around it, and repeat reads are equal", async () => {
      const { entries, truth } = await log();
      const checkpoints = entries
        .filter(
          ({ record }) =>
            (JSON.parse(record) as { snapshot: unknown }).snapshot !== null,
        )
        .map(({ seq }) => seq);
      expect(checkpoints.length).toBeGreaterThan(90);
      const { reader } = cold();
      const around = (from: number, to: number) =>
        truth.filter(({ seq }) => seq >= from && seq <= to);
      for (const c of [
        checkpoints[0],
        checkpoints[1],
        checkpoints[Math.floor(checkpoints.length / 2)],
        checkpoints.at(-2),
      ] as number[]) {
        expect(
          truth.some(({ seq }) => seq === c),
          "a checkpoint frame is an applied record",
        ).toBe(true);
        for (const order of ["oldest_first", "newest_first"] as const) {
          const asked = {
            fromPosition: c - 4,
            toPosition: c + 4,
            limit: PAGE,
            order,
          };
          const page = await reader.updates(asked);
          const want = around(c - 4, c + 4);
          expect(transitions(page.rows), `${order} across ${c}`).toEqual(
            order === "oldest_first" ? want : [...want].reverse(),
          );
          expect(await reader.updates(asked)).toEqual(page);
        }
        // A page ending on the checkpoint's own row continues with the row after it.
        const upTo = await reader.updates({
          toPosition: c,
          limit: 2,
          order: "newest_first",
        });
        expect(transitions(upTo.rows)[0]?.seq).toBe(c);
        const at = await reader.updates({ fromPosition: c, limit: 1 });
        expect(transitions(at.rows)).toEqual(around(c, c));
        if (at.next === null)
          throw new Error("the log goes on after a checkpoint");
        const after = await reader.updates(at.next);
        expect(transitions(after.rows)[0]?.seq).toBe(
          truth[truth.findIndex(({ seq }) => seq === c) + 1]?.seq,
        );
      }
    });

    it.skipIf(kind !== "memory")(
      "a journal that does not set `ranged` gives the same pages and costs the tail after each",
      async () => {
        const { entries, truth } = await log();
        const plain = (inner: Journal): Journal => ({
          read: (stream, after) => inner.read(stream, after),
          append: (stream, records) => inner.append(stream, records),
          close: () => inner.close(),
        });
        const { spy, reader } = cold(plain);
        const first = await reader.updates({ limit: PAGE });
        expect(transitions(first.rows)).toEqual(truth.slice(0, PAGE));
        // The oldest page reads the whole log; a page deep in the log reads everything after it: what `ranged` exists to avoid.
        expect(spy.tally.entries).toBeGreaterThan(entries.length);
        const before = spy.mark();
        const deep = await reader.updates({
          toPosition: 12_000,
          limit: PAGE,
          order: "newest_first",
        });
        expect(transitions(deep.rows)).toEqual(
          truth
            .filter(({ seq }) => seq <= 12_000)
            .slice(-PAGE)
            .reverse(),
        );
        expect(spy.since(before).entries).toBeGreaterThan(
          entries.length - 12_100,
        );
      },
    );
  },
);

/** The small log: a birth, six admitted messages, an ignored one among them, and a Cmd owed by the odd ones. */
const small = {
  state: z.object({ n: z.number() }),
  message: z.object({ _tag: z.literal("go"), n: z.number() }),
  command: z.object({ _tag: z.literal("work"), n: z.number() }),
};
async function smallLog(journal: Journal, count = 6) {
  const { store } = createLogStore(journal, small);
  await store.commitStep({
    _tag: "birth",
    at: 0,
    state: { n: 0 },
    cmds: [],
    timers: [],
  });
  for (let i = 1; i <= count; i++) {
    const id = messageId("caller", `m${i}`);
    await store.appendMessage({
      _tag: "message",
      id,
      at: 10 * i,
      msg: { _tag: "go", n: i },
    });
    await store.commitStep(
      i === 4
        ? { _tag: "receipt", sourceId: id, disposition: "ignored" }
        : {
            _tag: "applied",
            sourceId: id,
            state: { n: i },
            cmds: i % 2 ? [{ _tag: "work", n: i }] : [],
            timers: [],
          },
    );
  }
  return store;
}
// Positions: 1 birth; 2 and 3 are m1 and its commit; 4 and 5 m2; ... 8 and 9 m4 (a receipt); 12 and 13 m6.
const update = (seq: number, n: number) => ({
  _tag: "update",
  seq,
  at: 10 * n,
  event: { _tag: "go", n },
  state: { n },
  owed: n % 2 ? [{ id: (n + 1) / 2, effect: { _tag: "work", n } }] : [],
});

describe.each(["memory", "file", "do"] as const)(
  "%s journal: the reader's contract on a small log",
  { timeout: 120_000 },
  (kind) => {
    const open = async (count?: number) => {
      const storage = storages[kind]();
      await smallLog(storage.open(), count);
      return { storage, reader: logReader(storage.open(), small) };
    };

    it("gives every applied transition, not the birth, the ignored message or the admissions", async () => {
      const { reader } = await open();
      const page = await reader.updates({ limit: 100 });
      expect(page).toEqual({
        head: 13,
        rows: [
          update(3, 1),
          update(5, 2),
          update(7, 3),
          update(11, 5),
          update(13, 6),
        ],
        next: null,
      });
      expect(
        (await reader.updates({ limit: 100, order: "newest_first" })).rows,
      ).toEqual([...page.rows].reverse());
    });

    it("ranges are inclusive, rounded inward, and clamped to the log; a limit of 0, NaN or a reversed range reads nothing", async () => {
      const { reader } = await open();
      const seqs = async (q: UpdatesQuery) =>
        (await reader.updates(q)).rows.map((row) => row.seq);
      expect(await seqs({ fromPosition: 5, toPosition: 11, limit: 9 })).toEqual(
        [5, 7, 11],
      );
      expect(
        await seqs({ fromPosition: 4.2, toPosition: 11.9, limit: 9 }),
      ).toEqual([5, 7, 11]);
      expect(await seqs({ fromPosition: -3, toPosition: 4, limit: 9 })).toEqual(
        [3],
      );
      expect(
        await seqs({ fromPosition: 12, toPosition: 99, limit: 9 }),
      ).toEqual([13]);
      expect(await seqs({ fromPosition: 14, limit: 9 })).toEqual([]);
      expect(await seqs({ fromPosition: 9, toPosition: 4, limit: 9 })).toEqual(
        [],
      );
      expect(await seqs({ limit: 0 })).toEqual([]);
      expect(await seqs({ limit: Number.NaN })).toEqual([]);
      expect(await seqs({ limit: Number.POSITIVE_INFINITY })).toEqual([
        3, 5, 7, 11, 13,
      ]);
    });

    it("a limit cuts the range, and `next` continues it with no gap and no repeat, either way", async () => {
      const { reader } = await open();
      for (const order of ["oldest_first", "newest_first"] as const) {
        const seen: number[] = [];
        for (let q: UpdatesQuery | null = { limit: 2, order }; q !== null; ) {
          const page = await reader.updates(q);
          expect(page.rows.length).toBeLessThanOrEqual(2);
          seen.push(...page.rows.map((row) => row.seq));
          q = page.next;
        }
        expect(seen).toEqual(
          order === "oldest_first" ? [3, 5, 7, 11, 13] : [13, 11, 7, 5, 3],
        );
      }
    });

    it("an empty log has head 0 and no rows", async () => {
      const storage = storages[kind]();
      const reader = logReader(storage.open(), small);
      expect(await reader.head()).toBe(0);
      expect(await reader.updates({ limit: 5 })).toEqual({
        head: 0,
        rows: [],
        next: null,
      });
    });

    it("without a Cmd schema a transition's Cmds come back as stored; with one, as decoded", async () => {
      const { storage } = await open();
      const plain = logReader(storage.open(), {
        state: small.state,
        message: small.message,
      });
      expect(
        (await plain.updates({ fromPosition: 3, toPosition: 3, limit: 1 }))
          .rows,
      ).toEqual([update(3, 1)]);
    });

    it("reports schema issues as unreadable and propagates exceptions from user schemas", async () => {
      const { storage } = await open();
      const rejects = logReader(storage.open(), {
        ...small,
        state: small.state.refine(() => false),
      });
      expect(
        (await rejects.updates({ fromPosition: 3, toPosition: 3, limit: 1 }))
          .rows,
      ).toEqual([{ _tag: "unreadable", seq: 3, reason: "payload_rejected" }]);
      for (const error of [
        new Error("schema bug"),
        new SyntaxError("schema syntax bug"),
      ]) {
        const throws = logReader(storage.open(), {
          ...small,
          state: {
            safeParse() {
              throw error;
            },
          },
        });
        await expect(
          throws.updates({ fromPosition: 3, toPosition: 3, limit: 1 }),
        ).rejects.toBe(error);
      }
    });

    it("reports a record it cannot read as a row, and the transition that needed it as admission_not_found", async () => {
      const storage = storages[kind]();
      const journal = storage.open();
      await smallLog(journal, 2);
      const frame = (seq: number, record: unknown) =>
        JSON.stringify({ protocol: 2, seq, record, snapshot: null });
      const id = messageId("caller", "retired");
      await journal.append(logKey, [
        // 6: an admission whose Msg variant this reader's schema no longer has, and its commit.
        frame(6, {
          _tag: "message",
          id,
          at: 60,
          msg: { _tag: "retired", n: 1 },
        }),
        frame(7, {
          _tag: "applied",
          sourceId: id,
          state: { n: 6 },
          owed: [],
          timers: [],
        }),
        // 8: text that is not JSON; 9: a record the position disagrees with.
        "not json",
        frame(1, { _tag: "receipt", sourceId: "x", disposition: "ignored" }),
      ]);
      const reader = logReader(journal, small);
      const page = await reader.updates({ fromPosition: 6, limit: 10 });
      expect(page.rows).toEqual([
        { _tag: "unreadable", seq: 6, reason: "payload_rejected" },
        { _tag: "unreadable", seq: 7, reason: "admission_not_found" },
        { _tag: "unreadable", seq: 8, reason: "invalid_object" },
        { _tag: "unreadable", seq: 9, reason: "invalid_ordering" },
      ]);
      // The rows before it are unaffected.
      expect(
        (await reader.updates({ toPosition: 5, limit: 10 })).rows.map(
          (row) => row.seq,
        ),
      ).toEqual([3, 5]);
      storage.close();
    });

    it("a fan-out of concurrent dispatches, 120 admissions before their 120 commits, is read whole by default and refused as data past a short lookback", async () => {
      const storage = storages[kind]();
      const journal = storage.open();
      const { store } = createLogStore(journal, small);
      await store.commitStep({
        _tag: "birth",
        at: 0,
        state: { n: 0 },
        cmds: [],
        timers: [],
      });
      const ids = Array.from({ length: 120 }, (_, i) =>
        messageId("caller", `burst${i}`),
      );
      for (const [i, id] of ids.entries())
        await store.appendMessage({
          _tag: "message",
          id,
          at: i,
          msg: { _tag: "go", n: i },
        });
      for (const [i, id] of ids.entries())
        await store.commitStep({
          _tag: "applied",
          sourceId: id,
          state: { n: i },
          cmds: [],
          timers: [],
        });
      // Positions: birth 1, admissions 2..121, commits 122..241.
      const walk = async (
        reader: ReturnType<
          typeof logReader<
            { n: number },
            { _tag: "go"; n: number },
            { _tag: "work"; n: number }
          >
        >,
        order: "oldest_first" | "newest_first",
      ) => {
        const rows: { _tag: string; seq: number; event?: { n: number } }[] = [];
        for (let q: UpdatesQuery | null = { limit: 25, order }; q !== null; ) {
          const page = await reader.updates(q);
          rows.push(...page.rows);
          q = page.next;
        }
        return rows;
      };
      const whole = logReader(storage.open(), small);
      for (const order of ["oldest_first", "newest_first"] as const) {
        const rows = await walk(whole, order);
        const asked = order === "oldest_first" ? rows : [...rows].reverse();
        expect(
          asked.map((row) => [
            row._tag,
            row.seq,
            (row as { event?: { n: number } }).event?.n,
          ]),
        ).toEqual(ids.map((_, i) => ["update", 122 + i, i]));
      }
      // A budget shorter than the fan-out cannot reach the admissions, and says so, for the rows that start past them.
      const short = logReader(storage.open(), { ...small, lookback: 50 });
      const rows = await walk(short, "newest_first");
      expect(rows.map((row) => row._tag)).toEqual(
        Array.from({ length: 120 }, () => "unreadable"),
      );
      storage.close();
    });

    it("reads the head fresh and sees only what a writer acknowledged, and writes nothing", async () => {
      const storage = storages[kind]();
      const store = await smallLog(storage.open(), 2);
      const spy = spied(storage.open());
      const reader = logReader(spy.journal, small);
      expect(await reader.head()).toBe(5);
      const id = messageId("caller", "m3");
      await store.appendMessage({
        _tag: "message",
        id,
        at: 30,
        msg: { _tag: "go", n: 3 },
      });
      // The admission is a record and not yet a transition.
      expect(await reader.head()).toBe(6);
      expect(
        (await reader.updates({ limit: 1, order: "newest_first" })).rows,
      ).toEqual([update(5, 2)]);
      await store.commitStep({
        _tag: "applied",
        sourceId: id,
        state: { n: 3 },
        cmds: [],
        timers: [],
      });
      expect(
        (await reader.updates({ limit: 1, order: "newest_first" })).rows.map(
          (row) => row.seq,
        ),
      ).toEqual([7]);
      expect(spy.tally.appends).toBe(0);
    });
  },
);

type Stretch = {
  readonly kind: "ignored" | "burst" | "dense";
  readonly count: number;
};
const heterogeneous = [
  {
    name: "stripe 3160 at a page start",
    stretches: [
      { kind: "dense", count: 5000 },
      { kind: "ignored", count: 1580 },
      { kind: "dense", count: 5000 },
    ],
  },
  {
    name: "stripe 3064 at a page start",
    stretches: [
      { kind: "dense", count: 5000 },
      { kind: "ignored", count: 1532 },
      { kind: "dense", count: 5000 },
    ],
  },
  {
    name: "stripes at read boundaries 104 308 715 1532 3164",
    stretches: [
      { kind: "dense", count: 2000 },
      { kind: "ignored", count: 104 },
      { kind: "dense", count: 2000 },
      { kind: "ignored", count: 308 },
      { kind: "dense", count: 2000 },
      { kind: "ignored", count: 715 },
      { kind: "dense", count: 2000 },
      { kind: "ignored", count: 1532 },
      { kind: "dense", count: 2000 },
      { kind: "ignored", count: 3164 },
      { kind: "dense", count: 2000 },
    ],
  },
  {
    name: "sparse tail 6428",
    stretches: [
      { kind: "dense", count: 10_000 },
      { kind: "ignored", count: 6428 },
    ],
  },
  {
    name: "sparse head 6428",
    stretches: [
      { kind: "ignored", count: 6428 },
      { kind: "dense", count: 10_000 },
    ],
  },
  {
    name: "sparse tail 50",
    stretches: [
      { kind: "dense", count: 10_000 },
      { kind: "ignored", count: 50 },
    ],
  },
  {
    name: "sparse tail 200",
    stretches: [
      { kind: "dense", count: 10_000 },
      { kind: "ignored", count: 200 },
    ],
  },
  {
    name: "sparse tail 1000",
    stretches: [
      { kind: "dense", count: 10_000 },
      { kind: "ignored", count: 1000 },
    ],
  },
  {
    name: "sparse head 200",
    stretches: [
      { kind: "ignored", count: 200 },
      { kind: "dense", count: 10_000 },
    ],
  },
  {
    name: "sparse head 1500",
    stretches: [
      { kind: "ignored", count: 1500 },
      { kind: "dense", count: 10_000 },
    ],
  },
  {
    name: "fan-out head 600",
    stretches: [
      { kind: "burst", count: 600 },
      { kind: "dense", count: 10_000 },
    ],
  },
  {
    name: "fan-out head 1018",
    stretches: [
      { kind: "burst", count: 1018 },
      { kind: "dense", count: 10_000 },
    ],
  },
  {
    name: "mixed",
    stretches: [
      { kind: "ignored", count: 200 },
      { kind: "dense", count: 2500 },
      { kind: "burst", count: 1018 },
      { kind: "ignored", count: 50 },
      { kind: "dense", count: 2500 },
      { kind: "burst", count: 120 },
      { kind: "ignored", count: 1000 },
      { kind: "dense", count: 5000 },
      { kind: "ignored", count: 200 },
    ],
  },
] satisfies readonly {
  readonly name: string;
  readonly stretches: readonly Stretch[];
}[];

async function writeStretches(journal: Journal, stretches: readonly Stretch[]) {
  const { store } = createLogStore(journal, small);
  await store.commitStep({
    _tag: "birth",
    at: 0,
    state: { n: 0 },
    cmds: [],
    timers: [],
  });
  let admitted = 0;
  let applied = 0;
  const admit = async () => {
    const n = ++admitted;
    const id = messageId("caller", `heterogeneous-${n}`);
    await store.appendMessage({
      _tag: "message",
      id,
      at: n,
      msg: { _tag: "go", n },
    });
    return id;
  };
  const commit = async (id: string) => {
    await store.commitStep({
      _tag: "applied",
      sourceId: id,
      state: { n: ++applied },
      cmds: [],
      timers: [],
    });
  };
  const writers = {
    ignored: async (count: number) => {
      for (let i = 0; i < count; i++)
        await store.commitStep({
          _tag: "receipt",
          sourceId: await admit(),
          disposition: "ignored",
        });
    },
    dense: async (count: number) => {
      for (let i = 0; i < count; i++) await commit(await admit());
    },
    burst: async (count: number) => {
      const ids: string[] = [];
      for (let i = 0; i < count; i++) ids.push(await admit());
      for (const id of ids) await commit(id);
    },
  } satisfies Record<Stretch["kind"], (count: number) => Promise<void>>;
  for (const stretch of stretches) await writers[stretch.kind](stretch.count);
}

describe.each(["memory", "file", "do"] as const)(
  "%s journal: heterogeneous history",
  { timeout: 900_000 },
  (kind) => {
    it.each(
      heterogeneous,
    )("$name: every page is bounded and the pages are exactly the history", async ({
      name,
      stretches,
    }) => {
      const storage = storages[kind]();
      try {
        await writeStretches(storage.open(), stretches);
        const stored = await storage.open().read(logKey, 0);
        if (stored._tag !== "read") throw new Error(stored.message);
        const truth = truthOf<{ n: number }, { _tag: "go"; n: number }>(
          stored.entries,
        );
        const admissions = new Map<string, number>();
        const dependencies = new Map<number, number>();
        for (const { seq, record } of stored.entries) {
          const r = (
            JSON.parse(record) as {
              record: { _tag: string; id: string; sourceId: string };
            }
          ).record;
          if (r._tag === "message") admissions.set(r.id, seq);
          if (r._tag === "applied")
            dependencies.set(seq, admissions.get(r.sourceId) as number);
        }
        for (const order of ["oldest_first", "newest_first"] as const) {
          const requests: { after: number; limit: number | undefined }[] = [];
          const spy = spied(storage.open());
          const journal: Journal = {
            ...spy.journal,
            async read(s, a, l) {
              requests.push({ after: a, limit: l });
              return spy.journal.read(s, a, l);
            },
          };
          const reader = logReader(journal, {
            state: small.state,
            message: small.message,
          });
          const seen: Truth<{ n: number }, { _tag: "go"; n: number }>[] = [];
          let pages = 0,
            maxEntries = 0,
            maxReads = 0,
            maxExtra = Number.NEGATIVE_INFINITY,
            maxCallExtra = 0;
          for (
            let query: UpdatesQuery | null = { limit: PAGE, order };
            query !== null;
          ) {
            requests.length = 0;
            const mark = spy.mark();
            const page = await reader.updates(query);
            const cost = spy.since(mark);
            const lo = Math.max(1, Math.ceil(query.fromPosition ?? 1)),
              hi = Math.min(
                stored.head,
                Math.floor(query.toPosition ?? stored.head),
              );
            const inRange = truth.filter(
              (row) => row.seq >= lo && row.seq <= hi,
            );
            const want = (
              order === "oldest_first" ? inRange : inRange.reverse()
            ).slice(0, PAGE);
            const full = want.length === PAGE;
            const admission = Math.min(
              Infinity,
              ...want.map((row) => dependencies.get(row.seq) as number),
            );
            const oldest = Math.min(...want.map((row) => row.seq));
            const newest = Math.max(...want.map((row) => row.seq));
            // A contiguous journal read must cross these positions to find the rows and their admissions.
            // A short page must also reach the range end to prove there are no further rows.
            const start =
              order === "oldest_first"
                ? Math.min(lo, admission)
                : Math.min(full ? oldest : lo, admission);
            const end = order === "oldest_first" && full ? newest : hi;
            const needed = lo > hi ? 0 : end - start + 1;
            expect(transitions(page.rows)).toEqual(want);
            expect(
              cost.entries,
              `${name} ${order} page ${pages}`,
            ).toBeLessThanOrEqual(2 * needed + 3 * PAGE);
            const logarithmic = Math.ceil(
              Math.log2(Math.max(1, needed / PAGE)),
            );
            expect(
              cost.reads,
              `${name} ${order} page ${pages}`,
            ).toBeLessThanOrEqual(logarithmic + 7);
            const chunks = requests.filter(
              (r) => r.after !== Number.MAX_SAFE_INTEGER,
            );
            expect(chunks[0]?.limit ?? 0).toBeLessThanOrEqual(3 * PAGE);
            for (let i = 1; i < chunks.length; i++)
              expect(chunks[i]?.limit).toBeLessThanOrEqual(
                2 * (chunks[i - 1]?.limit as number),
              );
            maxEntries = Math.max(maxEntries, cost.entries);
            maxReads = Math.max(maxReads, cost.reads);
            maxExtra = Math.max(maxExtra, cost.entries - 2 * needed);
            maxCallExtra = Math.max(maxCallExtra, cost.reads - logarithmic);
            seen.push(...transitions(page.rows));
            query = page.next;
            expect(++pages).toBeLessThanOrEqual(truth.length + 2);
          }
          expect(seen).toEqual(
            order === "oldest_first" ? truth : [...truth].reverse(),
          );
          expect(spy.tally.appends).toBe(0);
          console.info(
            JSON.stringify({
              journal: kind,
              shape: name,
              order,
              pages,
              maxEntries,
              maxReads,
              maxExtra,
              maxCallExtra,
            }),
          );
        }
      } finally {
        storage.close();
      }
    });
  },
);
