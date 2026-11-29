import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { API_LEDGER_FILENAME } from "../api/ledger/names.js";
import { type FiveGateRepo, fiveGateRepo, LEDGER_FILES } from "../test-helpers/five-gate-repo.js";
import { runCli } from "../test-helpers/ratchet-repo.js";

// The rules of dispatch are tested without a process in decide.test.ts. These runs prove the wiring:
// that what `decide` refuses the CLI refuses, in one line, with every file as it was.
let repo: FiveGateRepo;
beforeEach(() => {
  repo = fiveGateRepo();
});
afterEach(() => {
  repo.dispose();
});

const rules = (): string[] => repo.gates.boundaries.slice(-2);

// A refused run: exit 2, nothing on stdout, one line on stderr, no file touched.
function expectRefused(args: readonly string[], line: string): void {
  const before = repo.ledgers();
  const run = runCli(args);
  expect(run.code, args.join(" ")).toBe(2);
  expect(run.stdout).toBe("");
  expect(run.stderr.trimEnd().split("\n")).toHaveLength(1);
  expect(run.stderr).toContain(line);
  expect(repo.ledgers()).toEqual(before);
}

describe("a command that names several gates is refused", () => {
  it("exits 2 with one line and no ledger read or written, whatever the ledgers hold", () => {
    for (const name of LEDGER_FILES) fs.writeFileSync(path.join(repo.top, name), "not json");
    expectRefused(
      [repo.app, ...repo.gates.layers, ...repo.gates.comments, ...repo.gates.unreachable],
      "a run takes one gate",
    );
  });

  it("exits 2 where the report's own reproduction exited 0", () => {
    expectRefused(
      [repo.app, "--unreachable", "--ci", "--boundaries", ...rules()],
      "got --boundaries, --unreachable;",
    );
  });

  it("refuses --env-keys beside a gate, which runs without one", () => {
    expectRefused([repo.app, "--env-keys", "--ci"], "got --env-keys, --ci;");
  });
});

describe("a flag that rides a mode, given without it", () => {
  it.each([
    ["--accept-crossings", ["--accept-crossings", "--reason", "x"]],
    ["--write-ceilings", ["--write-ceilings"]],
    ["--reason", ["--reason", "x"]],
  ])("%s exits 2, alone and beside a mode that does not take it", (flag, args) => {
    const line = `${flag} only rides`;
    expectRefused([repo.app, ...args], line);
    expectRefused([repo.app, ...args], line);
    for (const beside of [["--comments"], ["--env-keys"], ["--smells"]]) {
      if (flag === "--write-ceilings" && beside[0] === "--comments") continue;
      expectRefused([repo.app, ...beside, ...args], line);
    }
  });

  it("leaves the valid commands as they were", () => {
    const accept = [repo.app, "--boundaries", "--accept-crossings", "--reason", "x", ...rules()];
    const first = runCli(accept);
    expect(first.code).toBe(0);
    const recorded = repo.ledgers();
    expect(runCli(accept).code).toBe(0);
    expect(repo.ledgers()).toEqual(recorded);
    expect(runCli([repo.app, "--boundaries", "--ci", ...rules()]).code).toBe(0);
    expect(runCli([repo.app, "--comments", "--write-ceilings"]).code).toBe(0);
    expect(runCli([repo.app, "--collapse", "--write-ceilings"]).code).toBe(0);
  });

  it("keeps the refusals that were there", () => {
    expectRefused([repo.app, "--boundaries", "--write-ceilings", ...rules()], "is retired");
    expectRefused(
      [repo.app, "--accept-dead", "--reason", "x"],
      "--accept-dead only rides --unreachable; nothing was written.",
    );
    expectRefused(
      [repo.app, "--accept-api", "--reason", "x"],
      "--accept-api needs --api <map>; nothing was written.",
    );
  });
});

describe("one gate in a run behaves as it did", () => {
  it("fails on each gate alone, so a refusal of a pair is not a gate that never ran", () => {
    const openers = {
      layers: "LAYER GATE FAILED.",
      boundaries: "BOUNDARY LEDGER FAILED",
      comments: "COMMENT RATCHET FAILED",
      collapse: "PARTIAL-TWIN RATCHET FAILED",
      unreachable: "UNREACHABLE LEDGER FAILED",
    } as const;
    for (const [name, opener] of Object.entries(openers)) {
      const run = runCli([repo.app, ...repo.gates[name as keyof typeof openers]]);
      expect(run.code, name).toBe(1);
      expect(run.stdout, name).toContain(opener);
    }
    const smell = runCli([repo.app, "--ci"]);
    expect(smell.code).toBe(1);
    expect(smell.stdout).toContain("SMELL LEDGER FAILED");
  });

  it("keeps the --api refusal its own, and every gate beside the API ledger refused", () => {
    const map = path.join(repo.top, "api-map.json");
    fs.writeFileSync(map, JSON.stringify({ ".": { entry: "src/commented.ts" } }));
    const stray = runCli([repo.app, "--api", map, "--layers", "--comments"]);
    expect(stray.code).toBe(2);
    expect(stray.stderr).toContain("--api takes only");
    expectRefused(
      [repo.app, "--api", map, "--ci", ...repo.gates.layers],
      "--api --ci and --api --accept-api take only",
    );
    fs.writeFileSync(path.join(repo.top, "unreachable-ledger.json"), "not json");
    for (const arming of ["--ci", "--accept-api"]) {
      expectRefused(
        [repo.app, "--api", map, arming, "--unreachable", "--reason", "x"],
        "--api --ci and --api --accept-api take only --json, --pretty and --out; got --unreachable; nothing was written.",
      );
    }
    expect(fs.existsSync(path.join(repo.top, API_LEDGER_FILENAME))).toBe(false);
  });

  it("runs --owners and --env-keys on their own, reading no ledger", () => {
    for (const name of LEDGER_FILES) fs.writeFileSync(path.join(repo.top, name), "not json");
    const junk = repo.ledgers();
    const owners = runCli([repo.app, "--owners", ...rules()]);
    expect(owners.code).toBe(0);
    expect(owners.stderr).toBe("");
    expect(owners.stdout).toContain("packages/app");
    expect(runCli([repo.app, "--env-keys"]).code).toBe(0);
    expect(repo.ledgers()).toEqual(junk);
  });

  it("refuses a path that is not a directory, and an option that is gone", () => {
    expectRefused([path.join(repo.top, "smell-ledger.json"), "--owners"], "is not a directory");
    const gone = runCli([repo.app, "--boundaries", "--migrate-ceilings"]);
    expect(gone.code).toBe(1);
    expect(gone.stderr).toContain("error: unknown option '--migrate-ceilings'");
  });
});
