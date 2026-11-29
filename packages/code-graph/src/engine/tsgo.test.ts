import { ChildProcess } from "node:child_process";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FIXTURE } from "../test-helpers/ratchet-repo.js";
import { openTypeProgram, openTypeSession, SessionLost } from "./tsgo.js";

const tsConfigPath = path.join(FIXTURE, "base", "tsconfig.json");
const entry = path.join(FIXTURE, "base", "src", "index.ts");

// The signals a close sends the tsgo server, in order.
function signalsOf(close: () => void): unknown[] {
  const kill = vi.spyOn(ChildProcess.prototype, "kill");
  close();
  return kill.mock.calls.map(([signal]) => signal);
}

describe("closing a tsgo session", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("kills the server before the API's own close can signal it", () => {
    const session = openTypeSession(tsConfigPath);
    const program = session.program({ rootFiles: [entry], includeConfigFiles: false });
    expect(program.sourceFile(entry)).toBeDefined();
    program.close();
    expect(signalsOf(session.close)[0]).toBe("SIGKILL");
  });

  it("does the same with a program still open", () => {
    const program = openTypeProgram({
      tsConfigPath,
      rootFiles: [entry],
      includeConfigFiles: false,
    });
    expect(signalsOf(program.close)[0]).toBe("SIGKILL");
  });
});

describe("a tsgo session after a request fails", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function twoPrograms() {
    const session = openTypeSession(tsConfigPath);
    const first = session.program({ rootFiles: [entry], includeConfigFiles: false });
    const second = session.program({ rootFiles: [entry], includeConfigFiles: false });
    const statement = (program: typeof first) => program.sourceFile(entry)?.statements[0];
    return { session, first, second, statement };
  }

  it("answers the next request when the server reports the error", () => {
    const { session, first, second, statement } = twoPrograms();
    const node = statement(first);
    if (node === undefined) throw new Error("fixture has no statement");
    first.close();
    expect(() => first.types.getTypeAtLocation(node)).toThrow(/snapshot \d+ not found/);
    expect(statement(second)).toBeDefined();
    expect(statement(second)).toBeDefined();
    session.close();
  });

  it("names the first failure on every later request and closes without throwing", () => {
    const { session, first, second, statement } = twoPrograms();
    const node = statement(first);
    if (node === undefined) throw new Error("fixture has no statement");
    // A stack that runs out while the channel reads the reply leaves the rest of the reply on the pipe.
    vi.spyOn(Buffer, "allocUnsafeSlow").mockImplementationOnce(() => {
      throw new RangeError("Maximum call stack size exceeded");
    });
    expect(() => first.types.getTypeAtLocation(node)).toThrow(RangeError);
    expect(() => second.sourceFile(entry)).toThrow(SessionLost);
    expect(() => second.sourceFile(entry)).toThrow(
      /session lost.*Maximum call stack size exceeded/,
    );
    expect(() => first.types.getTypeAtLocation(node)).toThrow(/session lost.*Maximum call stack/);
    expect(() => first.close()).not.toThrow();
    expect(signalsOf(session.close)[0]).toBe("SIGKILL");
  });
});
