import { describe, expect, it } from "vitest";
import { cmdContractOver } from "../pure/core";
import { brainRun, errOf, type LlmCall, type LlmFailMsg } from "./call";

// ---------------------------------------------------------------------------
// The brain call's typed failure and its run Cmd. The slice that tracks the call
// is `internal/call-slice`, tested there.
// ---------------------------------------------------------------------------

const call: LlmCall<"act"> = { purpose: "act", payload: { prompt: "go" } };

describe("errOf", () => {
  const fail = (cause: unknown): LlmFailMsg<"act"> => ({
    _tag: "resilient_run_err",
    cmd: { _tag: "resilient_run", key: "act", input: call },
    error: { _tag: "port_rejected", cause },
    at: 5,
  });

  it("reads a settled failure back as the typed, purpose-tagged LlmErr", () => {
    const boom = new Error("provider 503");
    expect(errOf(fail(boom))).toEqual({
      key: "act",
      purpose: "act",
      reason: "provider 503",
      error: boom,
      // Logged before the handler wrote a type: the fallback.
      type: "_OTHER",
    });
  });

  it("reads the failure's class: the handler's type, or the kernel's own tag", () => {
    const written: LlmFailMsg<"act"> = {
      ...fail("x"),
      error: { _tag: "port_rejected", cause: "x", reason: "x", type: "429" },
    };
    const late: LlmFailMsg<"act"> = {
      ...fail("x"),
      error: { _tag: "deadline_exceeded" },
    };
    const malformed: LlmFailMsg<"act"> = {
      ...fail("x"),
      error: { _tag: "malformed_result", issues: [] },
    };
    expect(errOf(written).type).toBe("429");
    expect(errOf(late).type).toBe("deadline_exceeded");
    expect(errOf(malformed).type).toBe("malformed_result");
  });
});

describe("the run Cmd", () => {
  it("is Cmd.define'd: the engine mints resilient_run_ok / _err from the handler's outcome", () => {
    expect(brainRun.cmdType).toBe("resilient_run");
    expect(brainRun.okType).toBe("resilient_run_ok");
    expect(brainRun.errType).toBe("resilient_run_err");
    expect(brainRun.errTags).toContain("port_rejected");
  });

  it("settles carrying the call, not its prompt, and is checked against the full issued Cmd", () => {
    const contract = cmdContractOver([brainRun], () => 0);
    const prompt = { history: "x".repeat(10_000) };
    const issued = {
      _tag: "resilient_run",
      key: "act",
      input: { purpose: "act", payload: prompt },
    } as const;
    const answer = {
      _tag: "resilient_run_err",
      cmd: issued,
      error: { _tag: "port_rejected", cause: "x" },
      at: 4,
    };
    const settled = contract.answer(issued, answer);
    expect(settled).toEqual({
      ...answer,
      cmd: {
        _tag: "resilient_run",
        key: "act",
        input: { purpose: "act", payload: null },
      },
    });
    expect(JSON.stringify(settled).length).toBeLessThan(1_000);
    expect(issued.input.payload).toEqual(prompt);
    expect(() =>
      contract.answer(issued, {
        ...answer,
        cmd: { ...issued, input: { ...issued.input, payload: null } },
      }),
    ).toThrow("Answer Cmd mismatch");
  });
});
