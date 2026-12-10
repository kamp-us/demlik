import { describe, expect, it } from "vitest";
import { MsgType } from "../protocol";
import type { LlmCall, LlmRunCmd } from "./call";
import {
  type AgentCompactRunCmd,
  COMPACTION_PURPOSE,
  type CompactionPurpose,
} from "./compaction";
import { brainHandler, compactHandler } from "./model";
import type { AgentTurn } from "./types";

// ---------------------------------------------------------------------------
// The agent's model port and the two Promise handlers that call it.
// `brainHandler` invokes the model and RETURNS the outcome of parsing its answer —
// the engine mints the settle Msg from it (ADR 0021). `compactHandler` settles
// the summarize attempt as a `compact_ok` / `compact_err` Msg itself.
// ---------------------------------------------------------------------------

const turn = (content: string): AgentTurn => ({ content, toolCalls: [] });
const NOT_A_TURN = "structured-output parse failed: not an AgentTurn";

const cmdOf = (input: LlmCall<"act">): LlmRunCmd<"act"> =>
  ({ _tag: "resilient_run", key: input.purpose, input }) as LlmRunCmd<"act">;

describe("brainHandler — the model and the structured-output parse", () => {
  it("hands the model the whole request and parses its answer by the turn schema", async () => {
    const seen: LlmCall<string>[] = [];
    const handle = brainHandler(async (call) => {
      seen.push(call);
      return turn("ab");
    });
    const call: LlmCall<"act"> = { purpose: "act", payload: "go" };
    expect(await handle(cmdOf(call))).toEqual({
      _tag: "Ok",
      value: { key: "act", purpose: "act", output: turn("ab") },
    });
    // The model saw the full call, so it can branch on `purpose` and read the
    // `payload` the agent built.
    expect(seen).toEqual([call]);
  });

  it("a model that returns a promise without being declared `async` runs", async () => {
    const handle = brainHandler((_call) => Promise.resolve(turn("three")));
    const out = await handle(cmdOf({ purpose: "act", payload: 0 }));
    expect(out._tag === "Ok" && out.value.output).toEqual(turn("three"));
  });

  it("an answer the turn schema rejects is a port_rejected Err, never a corrupt success", async () => {
    const handle = brainHandler(async () => ({ content: 3 }));
    const out = await handle(cmdOf({ purpose: "act", payload: 0 }));
    expect(out._tag).toBe("Err");
    if (out._tag === "Err") {
      expect(out.error._tag).toBe("port_rejected");
      expect((out.error.cause as Error).message).toBe(NOT_A_TURN);
      // A trace reads it as the model's bad answer, not a provider failure.
      expect(out.error.type).toBe("malformed_result");
    }
  });

  it("a model throw is a port_rejected Err carrying the throw (so the loop can back off)", async () => {
    const boom = new Error("provider 503");
    const handle = brainHandler(async () => {
      throw boom;
    });
    expect(await handle(cmdOf({ purpose: "act", payload: 0 }))).toEqual({
      _tag: "Err",
      // The reason is the text the log keeps; the cause is `{}` once logged.
      // A bare `Error` names no class, so its type is the fallback.
      error: {
        _tag: "port_rejected",
        cause: boom,
        reason: "provider 503",
        type: "_OTHER",
      },
    });
  });
});

describe("compactHandler — one summarize attempt with the agent's model", () => {
  const compactCmd = (payload: unknown): AgentCompactRunCmd => {
    const input: LlmCall<CompactionPurpose> = {
      purpose: COMPACTION_PURPOSE,
      payload,
    };
    return {
      _tag: MsgType.CompactRun,
      key: COMPACTION_PURPOSE,
      input,
    } as AgentCompactRunCmd;
  };

  it("hands the model the whole request, and the summary is the turn's content", async () => {
    const seen: LlmCall<string>[] = [];
    const handle = compactHandler(
      async (call) => {
        seen.push(call);
        return turn("the gist");
      },
      () => 7,
    );
    const cmd = compactCmd("folding");
    expect(await handle(cmd)).toEqual({
      _tag: MsgType.CompactOk,
      key: COMPACTION_PURPOSE,
      result: {
        key: COMPACTION_PURPOSE,
        purpose: COMPACTION_PURPOSE,
        output: { summary: "the gist" },
      },
      at: 7,
    });
    expect(seen).toEqual([cmd.input]);
  });

  it("a throw settles compact_err, stamped by the clock", async () => {
    const boom = new Error("provider 503");
    const handle = compactHandler(
      async () => {
        throw boom;
      },
      () => 9,
    );
    expect(await handle(compactCmd(null))).toMatchObject({
      _tag: MsgType.CompactErr,
      error: {
        purpose: COMPACTION_PURPOSE,
        reason: "provider 503",
        error: boom,
      },
      at: 9,
    });
  });

  it("an answer that is not a turn settles compact_err", async () => {
    const handle = compactHandler(
      async () => ({ content: 3 }),
      () => 1,
    );
    expect(await handle(compactCmd(null))).toMatchObject({
      _tag: MsgType.CompactErr,
      error: { reason: NOT_A_TURN },
    });
  });
});
