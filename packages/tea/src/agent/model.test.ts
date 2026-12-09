import { describe, expect, it } from "vitest";
import {
  createLlmCall,
  type LlmCall,
  type LlmRunCmd,
  type Schema,
} from "../internal/llm-call";
import {
  asModelFactory,
  brainHandler,
  isPlainModel,
  type ModelPort,
  PLAIN_MODEL_MISROUTE_REASON,
  plainModel,
} from "./model";
import { type AgentTurn, agentTurnSchema } from "./types";

// ---------------------------------------------------------------------------
// The agent's model ports and the brain call's Promise handler. `brainHandler`
// invokes the model and RETURNS the outcome `llm.decode` builds — the engine
// mints the settle Msg from it (ADR 0021).
// ---------------------------------------------------------------------------

type Message = { readonly role: string; readonly text: string };

const llm = createLlmCall<"act", { readonly act: AgentTurn }>({
  schemas: { act: agentTurnSchema },
});

const turn = (content: string): AgentTurn => ({ content, toolCalls: [] });
const NOT_A_TURN = "structured-output parse failed: not an AgentTurn";

function fakeModel(invoke: (messages: readonly Message[]) => Promise<unknown>) {
  return () => ({
    withStructuredOutput<T>(_s: Schema<T>) {
      return { invoke: invoke as (m: readonly Message[]) => Promise<T> };
    },
  });
}

function loaderOf(seen: LlmCall<"act">[]) {
  return async (call: LlmCall<"act">): Promise<readonly Message[]> => {
    seen.push(call);
    return [{ role: "user", text: `${call.purpose}:${String(call.payload)}` }];
  };
}

const cmdOf = (input: LlmCall<"act">): LlmRunCmd<"act"> =>
  ({ _tag: "resilient_run", key: input.purpose, input }) as LlmRunCmd<"act">;

describe("brainHandler — structured-output parse", () => {
  it("assembles messages via the loader, binds the turn schema, parses the output", async () => {
    const seen: LlmCall<"act">[] = [];
    const handle = brainHandler<Message>(llm, {
      model: fakeModel(async () => turn("ab")),
      loadMessages: loaderOf(seen),
    });
    const call: LlmCall<"act"> = {
      purpose: "act",
      model: "gemini",
      payload: "go",
    };
    expect(await handle(cmdOf(call))).toEqual({
      _tag: "Ok",
      value: { key: "act", purpose: "act", output: turn("ab") },
    });
    // The loader saw the full call (so it can branch on purpose, like the seed).
    expect(seen).toEqual([call]);
  });

  it("invokes with [] when no loadMessages port is configured", async () => {
    let sawMessages: readonly Message[] | null = null;
    const handle = brainHandler<Message>(llm, {
      model: fakeModel(async (messages) => {
        sawMessages = messages;
        return turn("nine");
      }),
    });
    const out = await handle(
      cmdOf({ purpose: "act", model: null, payload: 1 }),
    );
    expect(out._tag === "Ok" && out.value.output).toEqual(turn("nine"));
    expect(sawMessages).toEqual([]);
  });

  it("a structured-output mismatch is a port_rejected Err, never a corrupt success", async () => {
    const handle = brainHandler<Message>(llm, {
      model: fakeModel(async () => ({ content: 3 })),
    });
    const out = await handle(
      cmdOf({ purpose: "act", model: null, payload: 0 }),
    );
    expect(out._tag).toBe("Err");
    if (out._tag === "Err") {
      expect(out.error._tag).toBe("port_rejected");
      expect((out.error.cause as Error).message).toBe(NOT_A_TURN);
    }
  });

  it("a model throw is a port_rejected Err carrying the throw (so the loop can back off)", async () => {
    const boom = new Error("provider 503");
    const handle = brainHandler<Message>(llm, {
      model: fakeModel(async () => {
        throw boom;
      }),
    });
    expect(
      await handle(cmdOf({ purpose: "act", model: null, payload: 0 })),
    ).toEqual({ _tag: "Err", error: { _tag: "port_rejected", cause: boom } });
  });
});

// ---------------------------------------------------------------------------
// The plain-function model port (#58): `model: async (messages) => answer`
// beside the factory. Same handler, same schema validation, same failure path.
// ---------------------------------------------------------------------------

describe("model ports — plain-function model", () => {
  it("a bare async function receives the loaded messages and its answer is parsed by the turn schema", async () => {
    const seen: LlmCall<"act">[] = [];
    let sawMessages: readonly Message[] | null = null;
    const handle = brainHandler<Message>(llm, {
      model: async (messages: readonly Message[]) => {
        sawMessages = messages;
        return turn("a");
      },
      loadMessages: loaderOf(seen),
    });
    const out = await handle(
      cmdOf({ purpose: "act", model: null, payload: 1 }),
    );
    expect(out).toEqual({
      _tag: "Ok",
      value: { key: "act", purpose: "act", output: turn("a") },
    });
    expect(sawMessages).toEqual([{ role: "user", text: "act:1" }]);
  });

  it("an answer the turn schema rejects is an Err outcome, not a corrupt success", async () => {
    const handle = brainHandler<Message>(llm, {
      model: async () => ({ content: 3 }) as unknown as AgentTurn,
    });
    const out = await handle(
      cmdOf({ purpose: "act", model: null, payload: 0 }),
    );
    expect(out._tag).toBe("Err");
  });

  it("plainModel lifts a sync promise-returning function that carries no async tag", async () => {
    const answer = (_m: readonly Message[]) => Promise.resolve(turn("three"));
    expect(isPlainModel<Message, AgentTurn>(answer)).toBe(false);
    const handle = brainHandler<Message>(llm, {
      model: plainModel(answer),
    });
    const out = await handle(
      cmdOf({ purpose: "act", model: null, payload: 0 }),
    );
    expect(out._tag === "Ok" && out.value.output).toEqual(turn("three"));
  });

  it("a sync promise-returning function passed bare fails with the LlmErr reason naming plainModel, not a withStructuredOutput TypeError", async () => {
    let calledWith: unknown = "never";
    const bare = (m: unknown) => {
      calledWith = m;
      return Promise.resolve(turn("three"));
    };
    const handle = brainHandler<Message>(llm, {
      model: bare as ModelPort<Message, AgentTurn>,
    });
    const input: LlmCall<"act"> = {
      purpose: "act",
      model: "gpt",
      payload: 0,
    };
    const out = await handle(cmdOf(input));
    expect(out._tag).toBe("Err");
    if (out._tag === "Err") {
      const err = llm.errOf({
        _tag: "resilient_run_err",
        cmd: cmdOf(input),
        error: out.error,
        at: 0,
      });
      expect(err.reason).toBe(PLAIN_MODEL_MISROUTE_REASON);
      expect(err.reason).toContain("plainModel(fn)");
    }
    // The misroute is what the reason describes: the function was called as a
    // factory, with the modelId where its messages would be.
    expect(calledWith).toBe("gpt");
  });

  it("isPlainModel tells a bare async function from a factory", () => {
    expect(isPlainModel<Message, unknown>(async () => ({}))).toBe(true);
    expect(isPlainModel<Message, unknown>(fakeModel(async () => ({})))).toBe(
      false,
    );
  });

  it("asModelFactory refuses a thenable Llm with the misroute reason", () => {
    const factory = asModelFactory<Message, unknown>(((_id: string | null) =>
      Promise.resolve({})) as never);
    expect(() => factory(null)).toThrow(PLAIN_MODEL_MISROUTE_REASON);
  });

  it("the structured-output factory path binds the turn schema", async () => {
    let bound: Schema<unknown> | null = null;
    const handle = brainHandler<Message>(llm, {
      model: () => ({
        withStructuredOutput<T>(s: Schema<T>) {
          bound = s as Schema<unknown>;
          return { invoke: async () => turn("") as unknown as T };
        },
      }),
    });
    const out = await handle(
      cmdOf({ purpose: "act", model: null, payload: 0 }),
    );
    expect(out._tag === "Ok" && out.value.output).toEqual(turn(""));
    expect(bound).toBe(agentTurnSchema);
  });
});
