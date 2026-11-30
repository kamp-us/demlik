/**
 * `@demlik/tea/resilience` exports ONE name for an authed call, `authedCall`
 * (ADR 0047, slice S19), and the eight names it carried before are gone.
 * `authedCall(config)` builds the knob; its types ride on it
 * (`authedCall.Config`, `.State`, `.Cmd`).
 *
 * The user's job: three calls are in flight on one bearer token when the server
 * revokes it. Two of them get a 401 and each asks for a new token; one install
 * serves both, and each parked call goes out again with it. A call is retried
 * after a 401 once and no more, so the one the server keeps refusing fails as
 * `unauthorized`, and the call that never saw a 401 is untouched.
 */

import { describe, expect, it } from "vitest";
import * as barrel from "./index";
import { authedCall, tokenRefresh } from "./index";

const OLD_NAMES = [
  "AuthedCall",
  "AuthedCmd",
  "AuthedConfig",
  "AuthedState",
  "createAuthedCall",
  "liftAuthed",
  "Unauthorized",
  "UnauthorizedError",
] as const;

// @ts-expect-error `AuthedState` is `authedCall.State`.
export type GoneState = barrel.AuthedState<string, string>;
// @ts-expect-error `AuthedConfig` is `authedCall.Config`.
export type GoneConfig = barrel.AuthedConfig;
// @ts-expect-error `createAuthedCall` is `authedCall`.
export const goneCreate = barrel.createAuthedCall;
// @ts-expect-error `liftAuthed` is internal.
export const goneLift = barrel.liftAuthed;

describe("@demlik/tea/resilience — authedCall is one export", () => {
  it("exports authedCall and none of its old names", () => {
    expect(barrel).toHaveProperty("authedCall");
    for (const name of OLD_NAMES) expect(barrel).not.toHaveProperty(name);
  });

  it("is a function with no members: its verbs are on the knob it returns", () => {
    expect(typeof authedCall).toBe("function");
    expect(Object.keys(authedCall)).toEqual([]);
    const ac = authedCall<string, string>({ skewMs: 100 });
    expect(Object.keys(ac).sort()).toEqual(
      expect.arrayContaining([
        "attempt",
        "deadlines",
        "init",
        "installToken",
        "needsRefresh",
        "on401",
        "onRefreshed",
        "onTimer",
        "timer",
      ]),
    );
  });
});

const config: authedCall.Config = {
  skewMs: 100,
  retry: {
    baseMs: 100,
    factor: 2,
    capMs: 10_000,
    maxAttempts: 3,
    jitter: "none",
  },
};

describe("three calls in flight when the token is revoked", () => {
  it("re-issues each parked call once after one install, and fails the one still refused", () => {
    const ac = authedCall<string, string>(config, () => 0);
    let state: authedCall.State<string, string> = ac.init();
    const issued: string[] = [];
    const run = (cmds: readonly authedCall.Cmd<string>[]) => {
      for (const cmd of cmds) {
        if (cmd._tag === "refresh_token") issued.push("refresh");
        else issued.push(`run:${cmd.key}`);
      }
    };

    state = ac.installToken(state, { value: "t1", expiresAt: 10_000 });
    for (const key of ["k1", "k2", "k3"]) {
      const [next, cmds] = ac.attempt(state, key, `in-${key}`, 0);
      state = next;
      run(cmds);
    }
    expect(issued).toEqual(["run:k1", "run:k2", "run:k3"]);

    // t = 20: k3 answers, k1 and k2 are refused with a 401.
    const [afterK3, none] = ac.succeed(state, {
      _tag: "resilient_run_ok",
      cmd: { key: "k3" } as never,
      value: "C",
      at: 20,
    });
    state = afterK3;
    expect(none).toEqual([]);
    for (const key of ["k1", "k2"]) {
      const [next, cmds] = ac.on401(state, key, 20);
      state = next;
      run(cmds);
    }
    expect(state.auth.stale).toBe(true);
    expect(state.pendingAuthRetry).toEqual({ k1: "in-k1", k2: "in-k2" });
    // Each 401 asks for a mint; a host that wants one mint in flight dedupes.
    expect(issued).toEqual([
      "run:k1",
      "run:k2",
      "run:k3",
      "refresh",
      "refresh",
    ]);

    // The token is minted again; both parked calls go out again, exactly once.
    const reissued: string[] = [];
    const [refreshed, again] = ac.onRefreshed(
      ac.installToken(state, { value: "t2", expiresAt: 20_000 }),
      30,
    );
    state = refreshed;
    for (const cmd of again) {
      if (cmd._tag !== "refresh_token") reissued.push(cmd.key);
    }
    expect(reissued.sort()).toEqual(["k1", "k2"]);
    expect(state.auth).toEqual({
      token: { value: "t2", expiresAt: 20_000 },
      stale: false,
    });
    expect(state.pendingAuthRetry).toEqual({});

    // k1's second try answers; k2 is refused again and is not retried a second time.
    const [afterK1] = ac.succeed(state, {
      _tag: "resilient_run_ok",
      cmd: { key: "k1" } as never,
      value: "A",
      at: 40,
    });
    const [afterK2, last] = ac.on401(afterK1, "k2", 40);
    expect(last).toEqual([]);
    expect(afterK2.resilience.calls.k1?.phase).toBe("succeeded");
    expect(afterK2.resilience.calls.k2).toEqual({
      phase: "failed",
      error: { _tag: "unauthorized", key: "k2" },
    });
    expect(afterK2.resilience.calls.k3?.phase).toBe("succeeded");
  });

  it("replays to the same state, and the slice survives a JSON round trip", () => {
    const ac = authedCall<string, string>(config, () => 0);
    const first = ac.on401(
      ac.attempt(
        ac.installToken(ac.init(), { value: "t", expiresAt: 5_000 }),
        "k",
        "in",
        0,
      )[0],
      "k",
      10,
    )[0];
    const again = ac.on401(
      ac.attempt(
        ac.installToken(ac.init(), { value: "t", expiresAt: 5_000 }),
        "k",
        "in",
        0,
      )[0],
      "k",
      10,
    )[0];
    expect(again).toEqual(first);
    expect(JSON.parse(JSON.stringify(first))).toEqual(first);
    // The credential's own members stay on `tokenRefresh`, not here.
    expect(tokenRefresh.cmd()).toEqual({ _tag: "refresh_token" });
  });
});
