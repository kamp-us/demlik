import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { fakeDoSqlStorage } from "../__fixtures__/do-sql-storage";
import { createAgentHost, doJournal } from "../do";
import { logUpdates, type Schema } from "../index";
import { eventSourcedStore } from "../persistence";
import { run } from "../promise";
import {
  type AgentMessage,
  type AgentTurn,
  type ContentPart,
  defineAgent,
  resolveMediaParts,
  tool,
} from "./index";

const PIXELS = Array.from({ length: 25 }, (_, i) =>
  Buffer.alloc(96_000, i + 17).toString("base64"),
);

function expectNoPersistedPixels(serialized: Readonly<Record<string, string>>) {
  for (const [location, value] of Object.entries(serialized))
    for (const [index, pixels] of PIXELS.entries())
      expect(
        value.includes(pixels),
        `${location} contains capture ${index + 1}`,
      ).toBe(false);
}

/** Accepts any value: the test reads what is stored, not its shape. */
const anything = <T>(): Schema<T> => ({
  safeParse: (raw: unknown) => ({ success: true, data: raw as T }),
});

async function recordedRun(reference: boolean, leakCapture?: number) {
  let capture = 0;
  const photo = tool(
    "photograph",
    {
      description: "Photograph the current scene",
      input: z.object({}),
      ok: z.object({
        key: z.string(),
        byteLength: z.number(),
        leakedPixels: z.string().optional(),
      }),
      err: [],
      content: (r) => [
        {
          type: "image",
          mediaType: "image/jpeg",
          source: reference
            ? { type: "reference", key: r.key, byteLength: r.byteLength }
            : { type: "base64", data: PIXELS[Number(r.key)] ?? "" },
        },
      ],
    },
    async (_args, _ctx: { readonly task: string }, { ok }) => {
      const key = capture++;
      return ok({
        key: String(key),
        byteLength: 96_000,
        ...(key === leakCapture ? { leakedPixels: PIXELS[key] } : {}),
      });
    },
  );
  const modelInputs: string[] = [];
  const resolve = vi.fn(async (source: { readonly key: string }) => ({
    type: "base64" as const,
    data: PIXELS[Number(source.key)] ?? "",
  }));
  const model = async (
    messages: readonly AgentMessage[],
  ): Promise<AgentTurn> => {
    const body = await Promise.all(
      messages.map(async (message) => {
        if (message.role !== "tool") return message;
        return {
          role: "tool",
          callId: message.callId,
          parts: await resolveMediaParts(message.parts ?? [], resolve),
        };
      }),
    );
    modelInputs.push(JSON.stringify(body));
    return {
      content: `Observation ${capture}`,
      provider: {
        thinking: `Preserved thought ${capture}`,
        signature: `signature-${capture}`,
      },
      toolCalls:
        capture === 25
          ? []
          : [{ callId: `photo-${capture}`, name: "photograph", args: {} }],
    };
  };
  const ctx = { task: "photos" };
  const wired = defineAgent({
    instructions: "Inspect scenes",
    tools: [photo],
    model,
  }).machine("inspect");
  type StateOf = NonNullable<Parameters<typeof wired.machine.init>[0]>;
  const sql = fakeDoSqlStorage();
  const store = eventSourcedStore(
    doJournal(sql.storage as unknown as DurableObjectStorage),
    {
      state: anything<StateOf>(),
      message: anything<{ _tag: string }>(),
      command: anything<{ _tag: string }>(),
      snapshotEvery: 10,
      fenced: true,
    },
  );
  const host = createAgentHost({
    buildMachine: () => wired,
    ctx,
    store,
    onError: (error) => {
      throw error;
    },
    now: () => 1,
    run: (machine, options) => run(machine, options),
    toSseFrame: () => null,
  });
  try {
    const runtime = await host.runtime();
    await runtime.dispatch({ _tag: "agent_start", runId: "photos", at: 1 });
    const final = runtime.getState();
    expect(final.run.phase).toBe("done");
    expect(capture).toBe(25);
    expect(modelInputs).toHaveLength(26);
    const rows = sql.db.prepare("SELECT record FROM tea_journal").all();
    const serialized = {
      // Every State the log stands for: its messages run through update (ADR 0049).
      state: JSON.stringify(
        logUpdates(wired.machine, (await store.readLog()) as never).map(
          ({ state }) => state,
        ),
      ),
      journal: rows
        .map((row) => Buffer.from(row.record as Uint8Array).toString())
        .join("\n"),
    };
    await runtime.stop();
    return { modelInputs, resolve, serialized };
  } finally {
    await host.reset();
  }
}

it("keeps 25 append-only image turns out of durable state while preserving serialized resolved model-input projections", async () => {
  const inline = await recordedRun(false);
  const referenced = await recordedRun(true);
  expectNoPersistedPixels(inline.serialized);
  expectNoPersistedPixels(referenced.serialized);
  expect(referenced.modelInputs).toEqual(inline.modelInputs);
  expect(inline.resolve).not.toHaveBeenCalled();
  expect(referenced.resolve).toHaveBeenCalledTimes(325);
  for (const request of referenced.modelInputs.slice(1))
    expect(request).toContain("signature-0");
});

it("detects a deliberately leaked final capture in state and journal independently", async () => {
  const leaked = await recordedRun(true, 24);
  for (const location of ["state", "journal"] as const) {
    expect(leaked.serialized[location]).toContain(PIXELS[24]);
    expect(() =>
      expectNoPersistedPixels({ [location]: leaked.serialized[location] }),
    ).toThrow(`${location} contains capture 25`);
  }
});

describe("resolveMediaParts", () => {
  it("resolves images and files without mutating the stored parts", async () => {
    const parts = [
      { type: "text", text: "Keep this" },
      {
        type: "image",
        mediaType: "image/png",
        source: { type: "reference", key: "image", byteLength: 2 },
      },
      {
        type: "file",
        mediaType: "application/pdf",
        source: { type: "reference", key: "file", byteLength: 3 },
      },
      {
        type: "image",
        mediaType: "image/jpeg",
        source: { type: "base64", data: "YQ==" },
      },
    ] as const satisfies readonly ContentPart[];
    const before = JSON.stringify(parts);
    const resolve = vi.fn(async ({ key }: { readonly key: string }) => ({
      type: "url" as const,
      url: `https://example.test/${key}`,
    }));
    expect(await resolveMediaParts(parts, resolve)).toEqual([
      parts[0],
      {
        ...parts[1],
        source: { type: "url", url: "https://example.test/image" },
      },
      {
        ...parts[2],
        source: { type: "url", url: "https://example.test/file" },
      },
      parts[3],
    ]);
    expect(resolve).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(parts)).toBe(before);
  });

  it("preserves a resolver failure for the model call's retry policy", async () => {
    const failure = new Error("media unavailable");
    await expect(
      resolveMediaParts(
        [
          {
            type: "image",
            mediaType: "image/jpeg",
            source: { type: "reference", key: "missing", byteLength: 1 },
          },
        ],
        async () => {
          throw failure;
        },
      ),
    ).rejects.toBe(failure);
  });
});
