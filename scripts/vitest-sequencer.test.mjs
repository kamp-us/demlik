// The root run's order (vitest.sequencer.ts): longest file first across every project, so the slow
// files of the projects vitest would queue last start with the first ones instead of after them.

import { describe, expect, it } from "vitest";
import LongestFirstSequencer from "../vitest.sequencer.ts";

const ROOT = "/repo";

/** A spec in `project` for `file`, as the sequencer reads one. */
const spec = (project, file) => ({
  project: { name: project, config: { sequence: { groupOrder: 0 } } },
  moduleId: `${ROOT}/${file}`,
});

/** The sequencer over a results cache holding `results` (by `project:file`) and file `sizes`. */
function sequencer({ results = {}, sizes = {} }) {
  return new LongestFirstSequencer({
    config: { root: ROOT },
    cache: {
      getFileTestResults: (key) => results[key],
      getFileStats: (key) => (key in sizes ? { size: sizes[key] } : undefined),
    },
  });
}

const order = async (run, specs) =>
  (await run.sort(specs)).map(
    (s) => `${s.project.name}:${s.moduleId.slice(ROOT.length + 1)}`,
  );

describe("the root run's file order", () => {
  it("starts the slowest file of a later project before the quick files of an earlier one", async () => {
    const specs = [
      spec("alpha", "quick-1.test.ts"),
      spec("alpha", "quick-2.test.ts"),
      spec("beta", "slow.test.ts"),
      spec("alpha", "middling.test.ts"),
      spec("gamma", "slower.test.ts"),
    ];
    const results = {
      "alpha:quick-1.test.ts": { duration: 100, failed: false },
      "alpha:quick-2.test.ts": { duration: 200, failed: false },
      "alpha:middling.test.ts": { duration: 5_000, failed: false },
      "beta:slow.test.ts": { duration: 60_000, failed: false },
      "gamma:slower.test.ts": { duration: 90_000, failed: false },
    };

    expect(await order(sequencer({ results }), specs)).toEqual([
      "gamma:slower.test.ts",
      "beta:slow.test.ts",
      "alpha:middling.test.ts",
      "alpha:quick-2.test.ts",
      "alpha:quick-1.test.ts",
    ]);
  });

  it("runs a file that failed last time first, then files it has not seen, largest first, then the rest", async () => {
    const specs = [
      spec("alpha", "seen.test.ts"),
      spec("beta", "small-new.test.ts"),
      spec("alpha", "failed.test.ts"),
      spec("gamma", "big-new.test.ts"),
    ];
    const results = {
      "alpha:seen.test.ts": { duration: 90_000, failed: false },
      "alpha:failed.test.ts": { duration: 10, failed: true },
    };
    const sizes = {
      "beta:small-new.test.ts": 10,
      "gamma:big-new.test.ts": 9_000,
    };

    expect(await order(sequencer({ results, sizes }), specs)).toEqual([
      "alpha:failed.test.ts",
      "gamma:big-new.test.ts",
      "beta:small-new.test.ts",
      "alpha:seen.test.ts",
    ]);
  });

  it("orders a cold run, which has no results at all, by file size across projects", async () => {
    const specs = [
      spec("alpha", "a.test.ts"),
      spec("beta", "b.test.ts"),
      spec("alpha", "c.test.ts"),
    ];
    const sizes = {
      "alpha:a.test.ts": 1,
      "beta:b.test.ts": 30,
      "alpha:c.test.ts": 5,
    };

    expect(await order(sequencer({ sizes }), specs)).toEqual([
      "beta:b.test.ts",
      "alpha:c.test.ts",
      "alpha:a.test.ts",
    ]);
  });
});
