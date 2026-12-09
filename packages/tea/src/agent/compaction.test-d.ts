// Type-level test: the agent wires its own `compact_run` cell, so a consumer's
// `toolInterpret` names only its tool Cmds, with or without a compaction
// policy. Compiled by `pnpm typecheck` (tsc over `src/**` includes
// `*.test-d.ts`). Every `@ts-expect-error` must sit on a line that fails.

import type { Interpret } from "../index";
import { createAgent } from "./create-agent";
import type {
  AgentCompactOkMsg,
  AgentMachineMsg,
  AgentTurn,
  ToolCall,
} from "./index";

type ToolCmd = { readonly _tag: "run_tool" } & ToolCall;
type M = AgentMachineMsg<string>;

declare const model: (messages: readonly string[]) => Promise<AgentTurn>;
declare const runTool: Interpret<M, ToolCmd, object>["run_tool"];
declare const compactOk: AgentCompactOkMsg;

const toolOf = (call: ToolCall): ToolCmd => ({ _tag: "run_tool", ...call });

const compacting = createAgent<string, ToolCmd, string>({
  model,
  toolOf,
  compaction: { planCompaction: () => 0 },
});
const plain = createAgent<string, ToolCmd, string>({ model, toolOf });

// Both agents wire the same way: the tool cell and nothing else.
compacting.toMachine<object>({ toolInterpret: { run_tool: runTool } });
plain.toMachine<object>({ toolInterpret: { run_tool: runTool } });

compacting.toMachine<object>({
  toolInterpret: {
    run_tool: runTool,
    // @ts-expect-error — the agent wires compact_run itself.
    compact_run: async () => compactOk,
  },
});

// The wired table carries the cell either way.
const wired: Interpret<M, never, object> & {
  readonly compact_run: unknown;
} = plain.toMachine<object>().interpret;
void wired;
