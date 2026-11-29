/**
 * A log written by `@demlik/tea` 0.39.0 (`fixtures/written-by-0.39/`, produced by that code, never by
 * this one) reads with today's code, and its next wake is bounded. The files are read-only: each
 * test copies them first and the last assertion proves they were not touched.
 */
import {
  cpSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { fileJournal } from "../../../node";
import { eventSourcedStore } from "../../../persistence";
import { run } from "../../../promise";
import type { Journal } from "../../journal";
import {
  legacyHandlers,
  legacyMachine,
  legacyOptions,
} from "../legacy-log.fixture";

const source = join(import.meta.dirname, "fixtures", "written-by-0.39");
const expected = JSON.parse(
  readFileSync(join(source, "expected.json"), "utf8"),
);
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});
const copied = () => {
  const dir = mkdtempSync(join(tmpdir(), "tea-legacy-"));
  dirs.push(dir);
  cpSync(source, dir, { recursive: true });
  return dir;
};
const entriesRead = (inner: Journal) => {
  const tally = { entries: 0 };
  const journal: Journal = {
    ...inner,
    async read(stream, after, limit) {
      const result = await inner.read(stream, after, limit);
      if (result._tag === "read") tally.entries += result.entries.length;
      return result;
    },
  };
  return { journal, tally };
};
const snapshotOf = () =>
  Object.fromEntries(
    readdirSync(source).map((name) => [
      name,
      readFileSync(join(source, name), "utf8"),
    ]),
  );

describe("a log written by 0.39.0", { timeout: 60_000 }, () => {
  it("reads unchanged: History, State and owed work", async () => {
    const before = snapshotOf();
    const dir = copied();
    const store = eventSourcedStore(fileJournal(dir), legacyOptions);
    const log = await store.readLog();
    expect(log.version).toBe(expected.version);
    expect(log.records).toHaveLength(expected.records);
    expect(log.snapshot).toEqual(expected.snapshot);
    const handed: number[] = [];
    const live = await run(legacyMachine(), {
      store,
      interpret: legacyHandlers(handed) as never,
      onError: () => {},
    }).ready;
    expect(live.getState()).toEqual(expected.state);
    expect(handed).toEqual(expected.owed);
    await live.stop();
    expect(snapshotOf()).toEqual(before);
  });

  it("is read whole once because its checkpoints carry no anchor, then its next wake is bounded", async () => {
    const dir = copied();
    const first = entriesRead(fileJournal(dir));
    const live = await run(legacyMachine(), {
      store: eventSourcedStore(first.journal, legacyOptions),
      interpret: legacyHandlers() as never,
      onError: () => {},
    }).ready;
    // The newest record (no pointer to a checkpoint), every record, and the one checkpoint on the
    // sibling stream: no anchor, no shortcut.
    expect(first.tally.entries).toBe(expected.records + 2);
    // The log keeps running past two more checkpoints; each now carries an anchor.
    for (let i = 0; i < 45; i++) await live.dispatch({ _tag: "tick" });
    const state = live.getState();
    expect(state.count).toBe(expected.state.count + 45);
    await live.stop();
    const second = entriesRead(fileJournal(dir));
    const woken = await run(legacyMachine(), {
      store: eventSourcedStore(second.journal, legacyOptions),
      interpret: legacyHandlers() as never,
      onError: () => {},
    }).ready;
    expect(woken.getState()).toEqual(state);
    // The newest record, then the checkpoint and the records after it: three records at most per
    // transition, `snapshotEvery` of them.
    expect(second.tally.entries).toBeLessThanOrEqual(
      2 + 3 * legacyOptions.snapshotEvery + 10,
    );
    await woken.stop();
  });
});
