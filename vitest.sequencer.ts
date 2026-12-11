import { relative } from "node:path";
import { BaseSequencer, type TestSpecification } from "vitest/node";

/**
 * Longest file first, across every project.
 *
 * vitest's own order keeps projects apart: every file of one project is queued before any file of
 * the next. The workspace runs as one pool of workers, so the slowest files of the last projects
 * (tea's journal conformance runs are a minute or two each) start only once the first projects'
 * files are dispatched, and the run ends waiting on them while the other workers sit idle. Here
 * the order is by cost alone, so the slow files of every project start together and the short ones
 * fill in behind them.
 *
 * Cost is what vitest's results cache holds from the last run (`duration`). A file that failed
 * last time runs first, as in vitest's own order, then a file the cache has not seen (largest
 * first, as the size is all there is to go on), then the rest by duration.
 */
export default class LongestFirstSequencer extends BaseSequencer {
  override async sort(
    files: TestSpecification[],
  ): Promise<TestSpecification[]> {
    const { cache, config } = this.ctx;
    const rank = (spec: TestSpecification): readonly [number, number] => {
      const key = `${spec.project.name}:${relative(config.root, spec.moduleId)}`;
      const seen = cache.getFileTestResults(key);
      if (seen?.failed) return [3, seen.duration];
      if (seen === undefined) return [2, cache.getFileStats(key)?.size ?? 0];
      return [1, seen.duration];
    };
    return [...files].sort((a, b) => {
      const order =
        a.project.config.sequence.groupOrder -
        b.project.config.sequence.groupOrder;
      if (order !== 0) return order;
      const [[tierA, costA], [tierB, costB]] = [rank(a), rank(b)];
      return tierB - tierA || costB - costA;
    });
  }
}
