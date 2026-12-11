import { describe, expect, it, vi } from "vitest";
import { type FencedStore, type OnError, StoreConflictError } from "../index";
import { memoryStore } from "../mem";
import { type AgentTurn, type DefinedAgentState, defineAgent } from "./index";

// A defined agent has to carry the `onError` a fenced store needs (ADR 0031), on
// its own `run`.

type NoTools = never;
type State = DefinedAgentState<NoTools>;

const FINAL: AgentTurn = { content: "done", toolCalls: [] };

describe("a defined agent's onError", () => {
  it("`run` hands it to the run: a fence lost once the agent finished reaches it at the final save", async () => {
    const inner = memoryStore<State>(null, undefined, { fenced: true });
    let lost = false;
    const store: FencedStore<State> = {
      ...inner,
      saveFenced: (state, version) =>
        lost
          ? Promise.reject(new StoreConflictError(version, version + 1))
          : inner.saveFenced(state, version),
    };
    const onError = vi.fn<OnError>();
    const agent = defineAgent<NoTools>({
      model: async () => FINAL,
      tools: [],
      instructions: "",
      maxTurns: 2,
    });

    await agent.run("go", {
      store,
      onError,
      onEvent: (event) => {
        if (event._tag === "RunDone") lost = true;
      },
    });

    expect(onError).toHaveBeenCalledWith(expect.any(StoreConflictError), {
      phase: "stop-save",
    });
  });
});
