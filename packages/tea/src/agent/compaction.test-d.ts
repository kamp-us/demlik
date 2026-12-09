// Type-level test: the agent wires its own `compact_run` cell, with or without
// a compaction policy, and `toMachine` takes no interpret table a consumer
// could name it in. Compiled by `pnpm typecheck` (tsc over `src/**` includes
// `*.test-d.ts`). Every `@ts-expect-error` must sit on a line that fails.

import { z } from "zod";
import type { LlmCall } from "../internal/llm-call";
import { createAgent } from "./create-agent";
import { type AgentTurn, tool, toolRouter } from "./index";

declare const model: (call: LlmCall<string>) => Promise<AgentTurn>;

const lookup = tool(
  "lookup",
  {
    description: "Look a thing up.",
    input: z.object({ q: z.string() }),
    ok: z.string(),
    err: [],
  },
  async ({ q }, _ctx, { ok }) => ok(q),
);
const tools = toolRouter([lookup]);

const compacting = createAgent<typeof lookup>({
  model,
  tools,
  compaction: { planCompaction: () => 0 },
});
const plain = createAgent<typeof lookup>({ model, tools });

// `toMachine` takes a clock and nothing else.
compacting.toMachine({ clock: () => 0 });
// @ts-expect-error — the agent wires compact_run itself; there is no table to name it in.
compacting.toMachine({ interpret: {} });

// The wired table carries the cell either way.
const wired: { readonly compact_run: unknown } = plain.toMachine().interpret;
void wired;
