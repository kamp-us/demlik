/**
 * Many workers share one queue: every job is claimed exactly once, and no
 * enqueue or status change is lost (ADR 0017, `workQueue`'s TSDoc).
 *
 * The first two describes are the user's job as an outcome, with N well above 2:
 * 50 jobs, three workers, run 20 times. The rest are the mechanism rows that
 * keep that outcome true — the one-at-a-time chain, the fenced retry and its
 * bound, a refused store left unwritten.
 */

import { describe, expect, it } from "vitest";
import { memoryStore } from "../../mem";
import {
  type FencedStore,
  type Migrated,
  refuse,
  type Store,
  StoreConflictError,
  StoreRefusedError,
} from "../../runtime-types";
import { workQueue } from "./index";

type Item = workQueue.Item<string>;

const JOBS = 50;
const WORKERS = 3;
const RUNS = 20;

/**
 * Drain the queue the way a worker does: claim, then mark done, until nothing
 * is pending. Every id it claimed lands in `claims`.
 */
async function work(
  q: workQueue.Queue<string>,
  claims: Map<string, number>,
): Promise<void> {
  for (;;) {
    const item = await q.claimNext();
    if (item === null) return;
    claims.set(item.id, (claims.get(item.id) ?? 0) + 1);
    await q.markDone(item.id);
  }
}

/** Fire `JOBS` enqueues, then `WORKERS` workers, all in the same tick. */
function fire(
  q: workQueue.Queue<string>,
  tag: string,
  claims: Map<string, number>,
  enqueued: string[],
): Promise<unknown>[] {
  // The enqueues go first, so each worker's first claim is called after every
  // enqueue was called. They are all in flight together, none awaited before
  // the next starts: that overlap is what the queue must survive.
  return [
    ...Array.from({ length: JOBS }, async (_, n) => {
      const item = await q.enqueue(`${tag}-${n}`);
      enqueued.push(item.id);
    }),
    ...Array.from({ length: WORKERS }, () => work(q, claims)),
  ];
}

/** A fenced memory store that counts the conflicts its `saveFenced` refused. */
function countingFencedStore(): {
  store: FencedStore<Item[]>;
  conflicts: () => number;
} {
  const inner = memoryStore<Item[]>(undefined, undefined, { fenced: true });
  let conflicts = 0;
  const store: FencedStore<Item[]> = {
    ...inner,
    async saveFenced(state, expectedVersion, msg) {
      try {
        return await inner.saveFenced(state, expectedVersion, msg);
      } catch (error) {
        if (error instanceof StoreConflictError) conflicts += 1;
        throw error;
      }
    },
  };
  return { store, conflicts: () => conflicts };
}

describe("outcome — three workers drain 50 jobs from one queue (unfenced memoryStore)", () => {
  it(`claims each job exactly once and loses none, ${RUNS} runs`, async () => {
    for (let run = 0; run < RUNS; run++) {
      const q = workQueue<string>(memoryStore<Item[]>());
      const claims = new Map<string, number>();
      const enqueued: string[] = [];

      await Promise.all(fire(q, `run${run}`, claims, enqueued));

      expect(new Set(enqueued).size).toBe(JOBS);
      expect(claims.size).toBe(JOBS);
      expect([...claims.values()].every((n) => n === 1)).toBe(true);
      expect([...claims.keys()].sort()).toEqual([...enqueued].sort());
      expect(await q.list()).toEqual([]);
    }
  });
});

describe("outcome — two processes share one fenced store", () => {
  it(`claims each of ${2 * JOBS} jobs exactly once and loses none, ${RUNS} runs`, async () => {
    let conflicts = 0;
    for (let run = 0; run < RUNS; run++) {
      const { store, conflicts: seen } = countingFencedStore();
      // Two queues over one store: they share storage but not the in-process
      // chain, as two processes would.
      const a = workQueue<string>(store);
      const b = workQueue<string>(store);
      const claims = new Map<string, number>();
      const enqueued: string[] = [];

      await Promise.all([
        ...fire(a, `a${run}`, claims, enqueued),
        ...fire(b, `b${run}`, claims, enqueued),
      ]);
      conflicts += seen();

      expect(new Set(enqueued).size).toBe(2 * JOBS);
      expect(claims.size).toBe(2 * JOBS);
      expect([...claims.values()].every((n) => n === 1)).toBe(true);
      expect([...claims.keys()].sort()).toEqual([...enqueued].sort());
      expect(await a.list()).toEqual([]);
    }
    // The conflict path really ran: a second queue's save lost the swap and
    // retried on the fresh list. Without it this test proves nothing about
    // fencing.
    expect(conflicts).toBeGreaterThan(0);
  });
});

describe("one queue runs its operations one after another", () => {
  it("lets every operation see the one before it, in call order", async () => {
    const q = workQueue<string>(memoryStore<Item[]>());
    const [a, b, listed, claimed] = await Promise.all([
      q.enqueue("a"),
      q.enqueue("b"),
      q.list(),
      q.claimNext(),
    ]);
    expect(listed.map((i) => i.id)).toEqual([a.id, b.id]);
    expect(claimed?.id).toBe(a.id);
    expect((await q.list()).map((i) => [i.id, i.status])).toEqual([
      [a.id, "running"],
      [b.id, "pending"],
    ]);
  });

  it("a rejected operation rejects its own caller and does not block the next", async () => {
    const inner = memoryStore<Item[]>();
    let saves = 0;
    const store: Store<Item[]> = {
      ...inner,
      async save(state, msg) {
        saves += 1;
        if (saves === 1) throw new Error("disk full");
        return inner.save(state, msg);
      },
    };
    const q = workQueue<string>(store);

    const [first, second, third] = await Promise.allSettled([
      q.enqueue("a"),
      q.enqueue("b"),
      q.list(),
    ]);

    expect(first.status).toBe("rejected");
    expect(second.status).toBe("fulfilled");
    expect(third.status).toBe("fulfilled");
    if (third.status === "fulfilled") {
      expect(third.value.map((i) => i.input)).toEqual(["b"]);
    }
  });

  it("an operation that changes nothing does not save, fenced or not", async () => {
    const plain = memoryStore<Item[]>();
    const fenced = memoryStore<Item[]>(undefined, undefined, { fenced: true });
    const saves = { plain: 0, fenced: 0 };
    const q = workQueue<string>({
      ...plain,
      async save(state, msg) {
        saves.plain += 1;
        return plain.save(state, msg);
      },
    });
    const fencedCounting: FencedStore<Item[]> = {
      ...fenced,
      async saveFenced(state, version, msg) {
        saves.fenced += 1;
        return fenced.saveFenced(state, version, msg);
      },
    };
    const f = workQueue<string>(fencedCounting);

    for (const queue of [q, f]) {
      await queue.markDone("missing");
      await queue.markFailed("missing", "x");
      await queue.markCancelled("missing");
      await queue.retryItem("missing");
      await queue.bindOutput("missing", "x");
      await queue.removeItem("missing");
      await queue.resetRunningToPending();
      expect(await queue.claimNext()).toBeNull();
    }

    expect(saves).toEqual({ plain: 0, fenced: 0 });
  });
});

describe("a fenced store retries a lost swap", () => {
  it("gives up after 8 conflicts and throws the last one", async () => {
    const inner = memoryStore<Item[]>(undefined, undefined, { fenced: true });
    let attempts = 0;
    const store: FencedStore<Item[]> = {
      ...inner,
      async saveFenced(_state, expectedVersion) {
        attempts += 1;
        throw new StoreConflictError(expectedVersion, attempts);
      },
    };

    const error: unknown = await workQueue<string>(store)
      .enqueue("a")
      .catch((e: unknown) => e);

    expect(attempts).toBe(8);
    expect(error).toBeInstanceOf(StoreConflictError);
    expect((error as StoreConflictError).actualVersion).toBe(8);
  });

  it("re-runs the change on the fresh list, so a retried claim takes the next job", async () => {
    const inner = memoryStore<Item[]>(undefined, undefined, { fenced: true });
    const rival = workQueue<string>(inner);
    const first = await rival.enqueue("a");
    const second = await rival.enqueue("b");

    // The queue under test loses its first swap to a rival that claims "a"
    // between its read and its write.
    let lost = false;
    const store: FencedStore<Item[]> = {
      ...inner,
      async saveFenced(state, expectedVersion, msg) {
        if (!lost) {
          lost = true;
          await rival.claimNext();
        }
        return inner.saveFenced(state, expectedVersion, msg);
      },
    };
    const q = workQueue<string>(store);

    const claimed = await q.claimNext();

    expect(lost).toBe(true);
    expect(claimed?.id).toBe(second.id);
    expect((await q.list()).map((i) => [i.id, i.status])).toEqual([
      [first.id, "running"],
      [second.id, "running"],
    ]);
  });

  it("does not retry a failure that is not a conflict", async () => {
    const inner = memoryStore<Item[]>(undefined, undefined, { fenced: true });
    let attempts = 0;
    const store: FencedStore<Item[]> = {
      ...inner,
      async saveFenced() {
        attempts += 1;
        throw new Error("disk full");
      },
    };

    await expect(workQueue<string>(store).enqueue("a")).rejects.toThrow(
      "disk full",
    );
    expect(attempts).toBe(1);
  });
});

describe("a store the queue cannot read is never saved over", () => {
  const unreadable = (raw: unknown): Migrated<Item[]> =>
    raw === null ? null : refuse("the saved queue is not a list");

  it("refuses on the unfenced path", async () => {
    const inner = memoryStore<Item[]>(
      { not: "a list" } as unknown as Item[],
      unreadable,
    );
    let saves = 0;
    const q = workQueue<string>({
      ...inner,
      async save() {
        saves += 1;
      },
    });

    await expect(q.enqueue("a")).rejects.toBeInstanceOf(StoreRefusedError);
    expect(saves).toBe(0);
  });

  it("refuses on the fenced path", async () => {
    const inner = memoryStore<Item[]>(
      { not: "a list" } as unknown as Item[],
      unreadable,
      { fenced: true },
    );
    let saves = 0;
    const store: FencedStore<Item[]> = {
      ...inner,
      async save() {
        saves += 1;
      },
      async saveFenced() {
        saves += 1;
        return 1;
      },
    };
    const q = workQueue<string>(store);

    await expect(q.enqueue("a")).rejects.toBeInstanceOf(StoreRefusedError);
    await expect(q.claimNext()).rejects.toBeInstanceOf(StoreRefusedError);
    await expect(q.list()).rejects.toBeInstanceOf(StoreRefusedError);
    expect(saves).toBe(0);
  });
});
