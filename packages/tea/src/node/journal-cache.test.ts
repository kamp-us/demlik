import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fileJournal } from "./index";

const dirs: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

describe("file journal cache work", { timeout: 180_000 }, () => {
  it.each([
    [800_000, 20],
    [200_000, 200],
  ] as const)("cold-opens %i records of %i chars with linear cache work", async (count, length) => {
    const dir = mkdtempSync(join(tmpdir(), "tea-cache-work-"));
    dirs.push(dir);
    const path = join(dir, "s.jsonl");
    const record = (seq: number) =>
      `${String(seq).padStart(8, "0")}${"x".repeat(length - 8)}`;
    for (let start = 0; start < count; start += 1000)
      appendFileSync(
        path,
        `${JSON.stringify(Array.from({ length: Math.min(1000, count - start) }, (_, i) => record(start + i + 1)))}\n`,
      );

    // Count entries moved by front deletion or compaction, independently of the cache's layout.
    let moved = 0;
    const isRows = (values: unknown[]): boolean => {
      const last = values.at(-1);
      return (
        typeof last === "object" &&
        last !== null &&
        "seq" in last &&
        "record" in last
      );
    };
    const shift = Array.prototype.shift;
    const slice = Array.prototype.slice;
    Array.prototype.shift = function (this: unknown[]) {
      if (isRows(this)) moved += this.length;
      return shift.call(this);
    };
    Array.prototype.slice = function (
      this: unknown[],
      start?: number,
      end?: number,
    ) {
      const result = slice.call(this, start, end);
      if (isRows(this)) moved += result.length;
      return result;
    };
    const cold = fileJournal(dir);
    const start = performance.now();
    let head: Awaited<ReturnType<typeof cold.read>>;
    try {
      head = await cold.read("s", Number.MAX_SAFE_INTEGER);
    } finally {
      Array.prototype.shift = shift;
      Array.prototype.slice = slice;
    }
    const milliseconds = performance.now() - start;
    console.info(JSON.stringify({ count, length, milliseconds, moved }));
    expect(head).toEqual({ _tag: "read", head: count, entries: [] });
    expect(moved).toBeLessThanOrEqual(count * 3);
    expect(milliseconds).toBeLessThan(3000);
    for (const after of [
      0,
      1,
      255,
      256,
      257,
      Math.floor(count / 2),
      count - 1,
      count,
    ]) {
      const read = await cold.read("s", after);
      if (read._tag !== "read") throw new Error("Read refused");
      expect(read.head).toBe(count);
      expect(read.entries.length).toBe(count - after);
      for (const offset of [
        0,
        1,
        Math.floor(read.entries.length / 2),
        read.entries.length - 1,
      ]) {
        if (offset < 0 || offset >= read.entries.length) continue;
        expect(read.entries[offset]).toEqual({
          seq: after + offset + 1,
          record: record(after + offset + 1),
        });
      }
    }
    await cold.close();
  });
});
