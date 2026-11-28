import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  Cmd,
  defineMachine,
  NoCellError,
  type Refusal,
  refuse,
  StoreConflictError,
} from "../index";
import { type RowPort, type RowStoreOptions, rowStore } from "../persistence";
import { driveOne, run } from "./index";

// `driveOne` is one stateless request against a stored machine: boot from the
// store, apply ONE Msg and the work it starts, stop, and answer the State it
// left — or reject with what failed, so no failure lives only in `onError`.

type Job =
  | { readonly _tag: "queued" }
  | { readonly _tag: "running"; readonly worker: string }
  | { readonly _tag: "cancelling"; readonly worker: string }
  | { readonly _tag: "ended"; readonly outcome: "done" | "cancelled" };

type JobMsg =
  | { readonly _tag: "start"; readonly worker: string }
  | { readonly _tag: "cancel" }
  | { readonly _tag: "finished" };

const stopWorker = Cmd.define("stop_worker", {
  input: z.object({ worker: z.string() }),
  ok: z.object({}),
  err: ["worker_gone"],
});

const job = defineMachine({
  types: { model: {} as Job, msg: {} as JobMsg },
  cmds: [stopWorker],
  init: (loaded) => [loaded ?? { _tag: "queued" }, []],
  update: {
    queued: {
      start: (_s, m) => [{ _tag: "running", worker: m.worker }, []],
    },
    running: {
      cancel: (s) => [
        { _tag: "cancelling", worker: s.worker },
        [stopWorker({ worker: s.worker })],
      ],
      finished: (_s) => [{ _tag: "ended", outcome: "done" }, []],
    },
    cancelling: {
      finished: (_s) => [{ _tag: "ended", outcome: "cancelled" }, []],
      stop_worker_ok: (_s) => [{ _tag: "ended", outcome: "cancelled" }, []],
      stop_worker_err: (_s) => [{ _tag: "ended", outcome: "cancelled" }, []],
    },
    ended: {},
  },
});

const columns: RowStoreOptions<Job> = {
  parse: (row): Job | Refusal =>
    typeof row === "object" && row !== null && "_tag" in row
      ? (row as Job)
      : refuse("not a job row"),
  encode: (state) => ({ ...state }),
  fenced: true,
};

type Cell = { row: Record<string, unknown>; revision: number };

/** One table of rows; `slowRead` holds each read so two requests read the same revision. */
function table() {
  const rows = new Map<string, Cell>();
  let saves = 0;
  const port = (id: string, slowReadMs = 0): RowPort => ({
    read: async () => {
      const cell = rows.get(id) ?? null;
      if (slowReadMs > 0)
        await new Promise((resolve) => setTimeout(resolve, slowReadMs));
      return cell;
    },
    insert: async (cols) => {
      if (rows.has(id)) return false;
      rows.set(id, { row: { ...cols }, revision: 1 });
      saves += 1;
      return true;
    },
    update: async (cols, expected) => {
      if (rows.get(id)?.revision !== expected) return false;
      rows.set(id, { row: { ...cols }, revision: expected + 1 });
      saves += 1;
      return true;
    },
    remove: async () => {
      rows.delete(id);
    },
  });
  return { rows, port, saves: () => saves };
}

function request(
  port: RowPort,
  heard: unknown[],
  stop: (worker: string) => Promise<"ok" | "gone"> = async () => "ok",
) {
  return run(job, {
    store: rowStore(port, columns),
    boot: "restored",
    interpret: {
      stop_worker: async (cmd, { ok, err }) =>
        (await stop(cmd.worker)) === "ok"
          ? ok({})
          : err({ _tag: "worker_gone" }),
    },
    onError: (error) => {
      heard.push(error);
    },
  });
}

describe("driveOne: one request against a stored machine", () => {
  it("moves 6 jobs through start and cancel, one request per Msg, and answers each State", async () => {
    const db = table();
    const heard: unknown[] = [];
    for (let i = 0; i < 6; i += 1) {
      const id = `job-${i}`;
      expect(
        await driveOne(request(db.port(id), heard), {
          _tag: "start",
          worker: `w${i}`,
        }),
      ).toEqual({ _tag: "running", worker: `w${i}` });
      // The Cmd the cancel starts settles inside the same request.
      expect(
        await driveOne(request(db.port(id), heard), { _tag: "cancel" }),
      ).toEqual({ _tag: "ended", outcome: "cancelled" });
      expect(db.rows.get(id)?.row).toEqual({
        _tag: "ended",
        outcome: "cancelled",
      });
    }
    expect(heard).toEqual([]);
  });

  it("stops the run once it answers, so nothing writes the row afterwards", async () => {
    const db = table();
    const handle = request(db.port("j"), []);
    await driveOne(handle, { _tag: "start", worker: "w" });
    const savesAfter = db.saves();
    const runtime = await handle.ready;
    await expect(runtime.dispatch({ _tag: "cancel" })).rejects.toThrow();
    expect(db.saves()).toBe(savesAfter);
    expect(db.rows.get("j")?.row).toEqual({ _tag: "running", worker: "w" });
  });

  it("rejects with a handler's throw instead of leaving it only in onError", async () => {
    const db = table();
    db.rows.set("j", { row: { _tag: "running", worker: "w" }, revision: 1 });
    const heard: unknown[] = [];
    const boom = new Error("network down");
    await expect(
      driveOne(
        request(db.port("j"), heard, async () => {
          throw boom;
        }),
        { _tag: "cancel" },
      ),
    ).rejects.toBe(boom);
    // The cell already moved and saved; the request says it did not finish.
    expect(db.rows.get("j")?.row).toEqual({ _tag: "cancelling", worker: "w" });
    // Heard once: by the caller, not again by the sink.
    expect(heard).not.toContain(boom);
  });

  it("answers a declared failure as a State, not a rejection", async () => {
    const db = table();
    db.rows.set("j", { row: { _tag: "running", worker: "w" }, revision: 1 });
    expect(
      await driveOne(
        request(db.port("j"), [], async () => "gone"),
        { _tag: "cancel" },
      ),
    ).toEqual({ _tag: "ended", outcome: "cancelled" });
  });

  it("rejects a Msg the stored State refuses and leaves the row as it was", async () => {
    const db = table();
    db.rows.set("j", {
      row: { _tag: "ended", outcome: "done" },
      revision: 3,
    });
    await expect(
      driveOne(request(db.port("j"), []), { _tag: "cancel" }),
    ).rejects.toBeInstanceOf(NoCellError);
    expect(db.rows.get("j")).toEqual({
      row: { _tag: "ended", outcome: "done" },
      revision: 3,
    });
  });

  it("lets one of two racing requests land and rejects the other with StoreConflictError", async () => {
    const db = table();
    db.rows.set("j", { row: { _tag: "running", worker: "w" }, revision: 1 });
    const [first, second] = await Promise.allSettled([
      driveOne(request(db.port("j", 20), []), { _tag: "finished" }),
      driveOne(request(db.port("j", 20), []), { _tag: "cancel" }),
    ]);
    expect(first).toEqual({
      status: "fulfilled",
      value: { _tag: "ended", outcome: "done" },
    });
    expect(second.status).toBe("rejected");
    expect((second as PromiseRejectedResult).reason).toBeInstanceOf(
      StoreConflictError,
    );
    expect(db.rows.get("j")?.row).toEqual({ _tag: "ended", outcome: "done" });
  });

  it("builds the Msg from the booted State when handed a function, with no return annotation", async () => {
    const db = table();
    db.rows.set("j", { row: { _tag: "queued" }, revision: 1 });
    const seen: Job[] = [];
    expect(
      await driveOne(request(db.port("j"), []), (booted) => {
        seen.push(booted);
        return { _tag: "start", worker: "from-boot" };
      }),
    ).toEqual({ _tag: "running", worker: "from-boot" });
    expect(seen).toEqual([{ _tag: "queued" }]);
  });
});
