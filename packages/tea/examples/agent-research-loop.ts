/**
 * A pipeline of agents: plan → research → synthesize. Each step is its own
 * `defineAgent`, and each one's answer is the next one's input. There is no
 * stage list, no graph DSL and no edges: a pipeline is agents run in order.
 *
 *   - plan       one tool call (search the landscape), then a plan.
 *   - research   fans out TWO searches at once (toolConcurrency 2), then
 *                reports what it found.
 *   - synthesize writes the report with no tools.
 *
 * Each agent is a pure reducer over plain data, so each run is durable and
 * replayable on its own. Running them one after another here keeps the example
 * short. When the whole pipeline must survive a crash between steps, put the
 * steps under a parent machine that records which step it is on (see
 * `docs/how-to/run-many-machines.md`).
 *
 * Everything is FAKE and in-process: scripted models (no API keys) and a canned
 * search tool, so it prints the same story every time.
 *
 * Run it:  node packages/tea/examples/agent-research-loop.ts   (Node 23 strips types)
 */

import {
  type AgentMessage,
  type AgentTurn,
  defineAgent,
  tool,
} from "@demlik/tea/agent";
import { z } from "zod";

// ===========================================================================
// The tool — a canned search, shared by the steps that need it.
// ===========================================================================

/** Canned answers, keyed by the model's query. Deterministic and offline. */
const KNOWLEDGE: Record<string, string> = {
  "durable agent runtimes":
    "Durable agents persist loop state so an eviction mid-run resumes the exact turn.",
  "TEA agent loop as a reducer":
    "TEA folds llm→tools→fold→llm in one pure reducer; the Model is serializable JSON.",
  "LangGraph runtime graph DSL":
    "LangGraph encodes the loop as a node/edge graph and ships a runtime to execute it.",
};

const search = tool(
  "search",
  {
    description: "Search a small offline knowledge base",
    input: z.object({ q: z.string() }),
    ok: z.object({ snippet: z.string() }),
    err: ["no_result"],
  },
  async ({ q }, _ctx, { ok, fail }) => {
    const snippet = KNOWLEDGE[q];
    return snippet === undefined
      ? fail({ _tag: "no_result", q })
      : ok({ snippet });
  },
);

// ===========================================================================
// The FAKE models — one script per step. Each prints the tool results it is
// handed, so stdout shows what the next model call actually reads.
// ===========================================================================

function scripted(name: string, script: readonly AgentTurn[]) {
  let turn = 0;
  const seen = new Set<string>();
  return async (messages: readonly AgentMessage[]): Promise<AgentTurn> => {
    for (const m of messages) {
      if (m.role === "user" && turn === 0)
        console.log(`  input: "${m.content}"`);
      if (m.role === "tool" && !seen.has(m.callId)) {
        seen.add(m.callId);
        console.log(`  • tool [${m.callId}] → ${JSON.stringify(m.outcome)}`);
      }
    }
    const next = script[turn] ?? { content: "", toolCalls: [] };
    turn += 1;
    const calls = next.toolCalls.map(
      (c) => `${c.name}(${JSON.stringify(c.args)})`,
    );
    console.log(
      `  • ${name}: "${next.content}"${calls.length > 0 ? ` → ${calls.join(", ")}` : ""}`,
    );
    return next;
  };
}

const plan = defineAgent({
  instructions: "Plan the research.",
  tools: [search],
  model: scripted("plan", [
    {
      content: "Step 1 — survey the runtime landscape.",
      toolCalls: [
        { callId: "c1", name: "search", args: { q: "durable agent runtimes" } },
      ],
    },
    {
      content: "Compare how TEA and LangGraph model the agent loop.",
      toolCalls: [],
    },
  ]),
});

const research = defineAgent({
  instructions: "Research the plan you are given.",
  tools: [search],
  toolConcurrency: 2, // both searches in flight at once
  model: scripted("research", [
    {
      content: "Two open questions; look both up at once.",
      toolCalls: [
        {
          callId: "c2",
          name: "search",
          args: { q: "TEA agent loop as a reducer" },
        },
        {
          callId: "c3",
          name: "search",
          args: { q: "LangGraph runtime graph DSL" },
        },
      ],
    },
    {
      content:
        "TEA folds the loop in one reducer over JSON; LangGraph walks a node/edge graph.",
      toolCalls: [],
    },
  ]),
});

const synthesize = defineAgent({
  instructions: "Write a short report from the findings.",
  tools: [],
  model: scripted("synthesize", [
    {
      content:
        "Report: a TEA agent is a pure reducer — the loop IS data, durable and replayable. " +
        "LangGraph wraps the same loop in a graph DSL plus a runtime to walk it.",
      toolCalls: [],
    },
  ]),
});

// ===========================================================================
// The pipeline: run each step, hand its answer to the next.
// ===========================================================================

const steps = [
  ["plan", plan],
  ["research", research],
  ["synthesize", synthesize],
] as const;

let input = "Brief me on durable AI agents.";
for (const [name, agent] of steps) {
  console.log(`\n▸ ${name}`);
  const final = await agent.run(input);
  input = final.output?.content ?? "";
}

console.log(`\n━━ the report\n${input}`);
