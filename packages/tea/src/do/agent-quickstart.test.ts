import { readFileSync } from "node:fs";
import { ModuleKind, ScriptTarget, transpile } from "typescript";
import { expect, it } from "vitest";
import { z } from "zod";
import * as agent from "../agent";
import { tsBlocksOf } from "../docs/page-mirrors";
import { deferred } from "./host-lifecycle";
import { doStore } from "./index";

it("shares one runtime between overlapping requests in the DO quickstart", async () => {
  const page = readFileSync(
    new URL(
      "../../docs/how-to/deploy-an-agent-to-a-durable-object.md",
      import.meta.url,
    ),
    "utf8",
  );
  const [quickstart] = tsBlocksOf(page);
  if (quickstart === undefined) throw new Error("missing Notebook quickstart");

  const saved = new Map<string, unknown>();
  const storage = {
    get: async (key: string) => saved.get(key),
    put: async (key: string, state: unknown) => {
      saved.set(key, state);
    },
  };
  class DurableObject {
    readonly ctx = { storage };
    readonly env = { ANTHROPIC_API_KEY: "test" };
  }
  const started = deferred<void>();
  const final = deferred<agent.AgentTurn>();
  let calls = 0;
  let runtimes = 0;
  const modules = new Map<string, unknown>([
    ["cloudflare:workers", { DurableObject }],
    ["@demlik/tea/do", { doStore }],
    [
      "@demlik/tea/agent",
      {
        defineAgent: (config: agent.DefineAgentConfig<never>) => {
          const defined = agent.defineAgent(config);
          return {
            ...defined,
            run: (...args: Parameters<typeof defined.run>) => {
              runtimes++;
              return defined.run(...args);
            },
          };
        },
      },
    ],
    [
      "./model",
      {
        anthropic: () => () => {
          calls++;
          started.resolve();
          return final.promise;
        },
      },
    ],
    [
      "./note",
      {
        note: agent.tool(
          "note",
          {
            description: "Save a note",
            input: z.object({}),
            ok: z.string(),
            err: [],
          },
          async (_args, _ctx, { ok }) => ok("saved"),
        ),
      },
    ],
  ]);
  const exports: {
    Notebook?: new () => { fetch(request: Request): Promise<Response> };
  } = {};
  new Function(
    "require",
    "exports",
    transpile(quickstart, {
      module: ModuleKind.CommonJS,
      target: ScriptTarget.ES2022,
    }),
  )((name: string) => modules.get(name), exports);
  if (exports.Notebook === undefined)
    throw new Error("missing Notebook export");
  const notebook = new exports.Notebook();
  const post = () =>
    notebook.fetch(
      new Request("https://notebook.test", { method: "POST", body: "note" }),
    );
  const first = post();
  await started.promise;
  const second = post();
  await new Promise<void>((resolve) => setImmediate(resolve));
  final.resolve({ content: "done", toolCalls: [] });
  const responses = await Promise.all([first, second]);
  expect(
    await Promise.all(responses.map((response) => response.json())),
  ).toEqual([{ answer: "done" }, { answer: "done" }]);
  expect(runtimes).toBe(1);
  expect(calls).toBe(1);
});
