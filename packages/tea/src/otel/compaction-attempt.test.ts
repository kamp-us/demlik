// Place at packages/tea/src/otel/compaction-attempt.test.ts
import { expect, it } from "vitest";
import { z } from "zod";
import {
  type AgentMessage,
  type AgentTurn,
  defineAgent,
  tool,
} from "../agent/index";

const INSTRUCTIONS = "Inspect the pages.";
const capture = tool(
  "capture",
  {
    description: "c",
    input: z.object({ page: z.number() }),
    ok: z.string(),
    err: [],
  },
  async ({ page }, _ctx, { ok }) => ok(`page ${page}`),
);

it("every summarize call's first attempt is attempt 1, even after an earlier one gave up", async () => {
  let acts = 0;
  const model = async (
    messages: readonly AgentMessage[],
  ): Promise<AgentTurn> => {
    const head = messages[0];
    if (head?.role === "system" && head.content !== INSTRUCTIONS)
      throw new Error("summary down");
    acts += 1;
    return acts <= 5
      ? {
          content: "c",
          toolCalls: [
            { callId: `c${acts}`, name: "capture", args: { page: acts } },
          ],
        }
      : { content: "done", toolCalls: [] };
  };
  const agent = defineAgent({
    model,
    tools: [capture],
    instructions: INSTRUCTIONS,
    retry: { baseMs: 1, factor: 1, capMs: 1, maxAttempts: 3, jitter: "none" },
    compaction: {
      compactWhen: (f) => f.turns >= 2,
      // Allow four folds to exhaust three attempts each so the retry counters
      // can be compared across folds.
      maxConsecutiveFailures: 12,
    },
  });
  const started: { attempt: number; turn: number }[] = [];
  await agent.run("go", {
    ctx: {},
    onEvent: (e) => {
      if (e._tag === "BrainStarted" && e.purpose === "$compact")
        started.push({ attempt: e.attempt, turn: e.turn });
    },
  });
  // Each compaction (turns 2, 3, 4, 5) is a fresh call: its first start is attempt 1.
  const firsts = started.filter(
    (s, i) => i === 0 || s.turn !== started[i - 1]?.turn,
  );
  expect(firsts.map((s) => s.attempt)).toEqual([1, 1, 1, 1]);
});
