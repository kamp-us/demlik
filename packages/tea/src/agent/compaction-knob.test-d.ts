// Type-level test for `DefineAgentCompaction`. Compiled by `pnpm typecheck`
// (tsc over `src/**` INCLUDES `*.test-d.ts`). Every `@ts-expect-error` MUST sit
// on a line that genuinely fails to type-check; every undirected line is a
// positive case that must compile.
//
// The contract: ONE predicate says when to fold, over five plain numbers.

import type { DefineAgentCompaction } from "./index";

export const byTurns: DefineAgentCompaction = {
  compactWhen: (f) => f.turns >= 20,
};
export const byTokens: DefineAgentCompaction = {
  compactWhen: (f) => f.contextTokens >= 800_000,
};
export const byAll: DefineAgentCompaction = {
  compactWhen: (f) =>
    f.turns >= 20 ||
    f.contextTokens >= 100 ||
    f.inputTokens > 80 ||
    f.imageBytes > 1000 ||
    f.imageCount >= 4,
  keepTurns: 2,
};

// @ts-expect-error — no predicate at all.
export const empty: DefineAgentCompaction = {};

// @ts-expect-error — `keepTurns` alone says what survives a fold, never when.
export const keepOnly: DefineAgentCompaction = { keepTurns: 2 };

// @ts-expect-error — the old per-trigger thresholds are gone; write a `compactWhen`.
export const oldTurns: DefineAgentCompaction = { afterTurns: 20 };

export const unknownFact: DefineAgentCompaction = {
  // @ts-expect-error — `elapsedMs` is not a fact the agent measures.
  compactWhen: (f) => f.elapsedMs > 1,
};

export const notBoolean: DefineAgentCompaction = {
  // @ts-expect-error — the predicate answers true or false, never a count.
  compactWhen: (f) => f.turns,
};

// Every fact is a plain number, so a comparison needs no null check.
export const plainNumbers: DefineAgentCompaction = {
  compactWhen: (f) => {
    const sizes: readonly number[] = [
      f.turns,
      f.contextTokens,
      f.inputTokens,
      f.imageBytes,
      f.imageCount,
    ];
    return sizes.some((n) => n > 1_000_000);
  },
};
