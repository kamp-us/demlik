import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  type AgentMessage,
  type AgentTurn,
  type ContentPart,
  type DefineAgentCompaction,
  defineAgent,
  IMAGE_OMITTED,
  tool,
} from "./index";

const INSTRUCTIONS = "Inspect the images.";
const image = (
  source: Extract<ContentPart, { type: "image" }>["source"],
): ContentPart => ({
  type: "image",
  mediaType: "image/png",
  source,
});
const pixel = image({ type: "base64", data: "YQ==" });
const url = image({ type: "url", url: "https://example.com/image.png" });
const call = (id: number) => ({ callId: `c${id}`, name: "capture", args: {} });
const turn = (id: number, input = 10, output = 1): AgentTurn => ({
  content: `turn ${id}`,
  toolCalls: [call(id)],
  usage: { inputTokens: input, outputTokens: output, cachedInputTokens: input },
});

type Facts = Parameters<DefineAgentCompaction["compactWhen"]>[0];
type When = DefineAgentCompaction["compactWhen"];

async function scenario(
  compactWhen: When,
  turns: readonly AgentTurn[] = [turn(1), turn(2)],
  batches: readonly (readonly ContentPart[])[] = [[pixel], [pixel]],
  { imageBudget = Number.POSITIVE_INFINITY, atEnd = false, keepTurns = 0 } = {},
) {
  let batch = 0;
  const capture = tool(
    "capture",
    {
      description: "Capture content",
      input: z.object({}),
      ok: z.object({
        batch: z.number(),
        hiddenImage: z.object({
          type: z.literal("image"),
          mediaType: z.string(),
          source: z.object({ type: z.literal("base64"), data: z.string() }),
        }),
      }),
      err: [],
      content: (result) => batches[result.batch] ?? [],
    },
    async (_args, _ctx: { readonly task: string }, { ok }) =>
      ok({
        batch: batch++,
        hiddenImage: {
          type: "image",
          mediaType: "image/png",
          source: { type: "base64", data: "YQ==" },
        },
      }),
  );
  const brain: (readonly AgentMessage[])[] = [];
  const asked: Facts[] = [];
  const summaries: (readonly AgentMessage[])[] = [];
  const model = async (
    messages: readonly AgentMessage[],
  ): Promise<AgentTurn> => {
    const head = messages[0];
    if (head?.role === "system" && head.content !== INSTRUCTIONS) {
      summaries.push(messages);
      return { content: "SUMMARY", toolCalls: [] };
    }
    const images = messages
      .flatMap((m) => (m.role === "tool" ? (m.parts ?? []) : []))
      .filter((part) => part.type === "image");
    if (images.length > imageBudget)
      throw new Error("image budget exceeded before brain call");
    const next = turns[brain.length];
    brain.push(messages);
    return next ?? { content: "done", toolCalls: [] };
  };
  const agent = defineAgent({
    model,
    tools: [capture],
    instructions: INSTRUCTIONS,
    compaction: {
      keepTurns,
      compactWhen: (facts) => {
        asked.push(facts);
        // Arm only at the final transcript, so earlier turns cannot fold.
        return (!atEnd || brain.length >= turns.length) && compactWhen(facts);
      },
    },
  });
  const result = await agent.run("inspect", { ctx: { task: "inspect" } });
  expect(result.output?.content).toBe("done");
  return { brain, summaries, asked };
}

const NEVER: When = () => false;

describe("compactWhen through defineAgent.run", () => {
  it("is asked once before each brain call that follows a turn, with the facts the transcript holds", async () => {
    const { asked } = await scenario(NEVER);
    expect(asked).toEqual([
      {
        turns: 1,
        contextTokens: 11,
        inputTokens: 10,
        imageBytes: 1,
        imageCount: 1,
      },
      {
        turns: 2,
        contextTokens: 11,
        inputTokens: 10,
        imageBytes: 2,
        imageCount: 2,
      },
    ]);
  });

  it.each([
    ["turns", (f: Facts) => f.turns >= 2],
    ["context", (f: Facts) => f.contextTokens >= 11],
    ["input including cached input", (f: Facts) => f.inputTokens > 9],
    ["image bytes", (f: Facts) => f.imageBytes > 1],
    ["image count equality", (f: Facts) => f.imageCount >= 2],
  ])("%s fires alone", async (_name, compactWhen) => {
    const { brain, summaries } = await scenario(compactWhen);
    expect(summaries).toHaveLength(1);
    expect(
      brain[2]?.filter((m) => m.role === "assistant").map((m) => m.content),
    ).toEqual(["SUMMARY"]);
    expect(brain[2]?.filter((m) => m.role === "tool")).toEqual([]);
  });

  it.each([
    ["false", NEVER, [turn(1), turn(2)]],
    [
      "strict input equality and output-only growth",
      (f: Facts) => f.inputTokens > 10,
      [turn(1, 10, 5_000), turn(2, 10, 9_000)],
    ],
    [
      "strict byte equality",
      (f: Facts) => f.imageBytes > 2,
      [turn(1), turn(2)],
    ],
  ])("%s leaves the transcript intact", async (_name, compactWhen, turns) => {
    const { brain, summaries } = await scenario(compactWhen, turns);
    expect(summaries).toHaveLength(0);
    expect(brain[2]?.filter((m) => m.role === "tool")).toHaveLength(2);
  });

  it("a predicate true on two facts requests exactly one summary", async () => {
    const { summaries } = await scenario(
      (f) => f.turns >= 2 && f.imageCount >= 2,
    );
    expect(summaries).toHaveLength(1);
  });

  it("counts decoded padding, byte views and repeats, excluding files, text and opaque data", async () => {
    const bytes = new Uint8Array(100).subarray(10, 12);
    const parts: readonly ContentPart[] = [
      { type: "text", text: "image" },
      {
        type: "file",
        mediaType: "application/pdf",
        source: { type: "bytes", data: new Uint8Array(100) },
      },
      pixel,
      pixel,
      image({ type: "base64", data: "YWI=" }),
      image({ type: "bytes", data: bytes }),
      url,
    ];
    // Each result holds five image occurrences and six decoded bytes.
    const equal = await scenario((f) => f.imageBytes > 12, undefined, [
      parts,
      parts,
    ]);
    expect(equal.summaries).toHaveLength(0);
    const crossed = await scenario((f) => f.imageBytes > 11, undefined, [
      parts,
      parts,
    ]);
    expect(crossed.summaries).toHaveLength(1);
    const counted = await scenario((f) => f.imageCount >= 10, undefined, [
      parts,
      parts,
    ]);
    expect(counted.summaries).toHaveLength(1);
    expect(
      counted.summaries[0]
        ?.flatMap((m) => (m.role === "tool" ? (m.parts ?? []) : []))
        .filter((p) => p.type === "text" && p.text === IMAGE_OMITTED),
    ).toHaveLength(10);
  });

  it.each([
    {
      name: "bytes strictly above 2",
      when: (f: Facts) => f.imageBytes > 2,
      summaries: 0,
    },
    {
      name: "bytes strictly above 1",
      when: (f: Facts) => f.imageBytes > 1,
      summaries: 1,
    },
    { name: "count at 2", when: (f: Facts) => f.imageCount >= 2, summaries: 1 },
  ])("counts reference images without resolving their bytes: $name", async ({
    when,
    summaries,
  }) => {
    const reference = image({ type: "reference", key: "pixel", byteLength: 1 });
    const inline = await scenario(when);
    const external = await scenario(when, undefined, [
      [reference],
      [reference],
    ]);
    expect(inline.summaries).toHaveLength(summaries);
    expect(external.summaries).toHaveLength(summaries);
  });

  it("URL images have count but zero held bytes, without usage", async () => {
    const noUsage = [1, 2].map((id) => ({
      content: "look",
      toolCalls: [call(id)],
      provider: { image: pixel },
    }));
    const bytes = await scenario(
      (f) => f.imageBytes > 0 || f.inputTokens > 0,
      noUsage,
      [[url], [url]],
    );
    expect(bytes.summaries).toHaveLength(0);
    const count = await scenario(
      (f) => f.imageCount >= 2 || f.inputTokens > 0,
      noUsage,
      [[url], [url]],
    );
    expect(count.summaries).toHaveLength(1);
  });

  it("recounts retained images and folds a crossing batch before a budgeted brain request", async () => {
    const { brain, summaries } = await scenario(
      (f) => f.imageCount >= 3,
      [turn(1), turn(2), turn(3), turn(4), turn(5)],
      [[pixel], [pixel], [pixel], [pixel], [pixel]],
      { imageBudget: 2, keepTurns: 1 },
    );
    expect(summaries).toHaveLength(2);
    expect(brain[3]?.filter((m) => m.role === "tool")).toHaveLength(1);
    expect(brain[4]?.filter((m) => m.role === "tool")).toHaveLength(2);
    expect(brain[5]?.filter((m) => m.role === "tool")).toHaveLength(1);
  });

  it("missing usage clears an earlier input reading", async () => {
    const { summaries } = await scenario(
      (f) => f.inputTokens > 10,
      [turn(1, 20), { content: "no usage", toolCalls: [call(2)] }],
    );
    expect(summaries).toHaveLength(0);
  });

  it("retained pre-fold input usage waits for a fresh brain reading", async () => {
    const { brain, summaries } = await scenario(
      (f) => f.inputTokens > 10,
      [turn(1, 1), turn(2, 1), turn(3, 1), turn(4, 20), turn(5, 1)],
      [],
      { keepTurns: 2 },
    );
    expect(summaries).toHaveLength(1);
    expect(brain[4]?.filter((m) => m.role === "assistant")).toHaveLength(3);
    expect(brain[5]?.filter((m) => m.role === "assistant")).toHaveLength(4);
  });
});

describe("image compaction facts", () => {
  it.each(
    Array.from({ length: 21 }, (_, n) => n),
  )("agrees with rendered count and bytes at %i records", async (n) => {
    const turns = [
      turn(-2),
      turn(-1),
      ...Array.from({ length: n }, (_, i) => turn(i)),
    ];
    const batches = [
      [],
      [],
      ...Array.from({ length: n }, (_, i) => [
        image({ type: "bytes", data: new Uint8Array(i + 1) }),
        url,
      ]),
    ];
    const baseline = await scenario(NEVER, turns, batches);
    const parts =
      baseline.brain
        .at(-1)
        ?.flatMap((m) => (m.role === "tool" ? (m.parts ?? []) : [])) ?? [];
    const images = parts.filter((p) => p.type === "image");
    const bytes = images.reduce(
      (sum, p) =>
        sum + (p.source.type === "bytes" ? p.source.data.byteLength : 0),
      0,
    );
    for (const [when, expected] of [
      [(f: Facts) => f.imageCount >= images.length + 1, 0],
      [(f: Facts) => f.imageCount >= images.length, 1],
      [(f: Facts) => f.imageBytes > bytes, 0],
      ...(bytes > 0
        ? [[(f: Facts) => f.imageBytes > bytes - 1, 1] as const]
        : []),
    ] as const) {
      const result = await scenario(when, turns, batches, { atEnd: true });
      expect(result.summaries).toHaveLength(expected);
    }
  });

  it("strips the folded turns' images from the summary and keeps the retained tail's", async () => {
    const result = await scenario(
      (f) => f.turns >= 8,
      Array.from({ length: 8 }, (_, i) => turn(i)),
      Array.from({ length: 8 }, () => [pixel]),
      { keepTurns: 4 },
    );
    expect(result.summaries).toHaveLength(1);
    const foldedTools = result.summaries[0]?.filter((m) => m.role === "tool");
    expect(foldedTools).toHaveLength(4);
    expect(
      foldedTools
        ?.flatMap((m) => m.parts ?? [])
        .filter((p) => p.type === "text" && p.text === IMAGE_OMITTED),
    ).toHaveLength(4);
    expect(
      result.brain[8]
        ?.flatMap((m) => (m.role === "tool" ? (m.parts ?? []) : []))
        .filter((p) => p.type === "image"),
    ).toHaveLength(4);
  });
});
