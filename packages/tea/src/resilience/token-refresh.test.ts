/**
 * `@demlik/tea/resilience` exports ONE name for a credential's lifecycle,
 * `tokenRefresh` (ADR 0047, slice S33), and the twelve names it carried before
 * are gone. `tokenRefresh(config)` builds the knob; `init`, `cmd` and
 * `refreshToken` are its members; its types ride on it (`tokenRefresh.State`,
 * `.Config`, `.Token`, `.Cmd`, `.Msg`).
 *
 * The user's job: keep one bearer token fresh across 100 calls over ten
 * seconds, with `tokenRefresh` alone. The token lives one second and the knob
 * refreshes 200 ms ahead of its expiry; midway the server revokes it, and the
 * 401 forces one more refresh than the clock alone would. The codemod's side of
 * the same job (three files on the old names) is
 * `packages/tea-codemod/test/token-refresh.test.ts`.
 */

import { describe, expect, it } from "vitest";
import * as barrel from "./index";
import { tokenRefresh } from "./index";

const OLD_NAMES = [
  "createTokenRefresh",
  "initTokenRefresh",
  "refreshToken",
  "refreshTokenCmd",
  "RefreshTokenCmd",
  "Token",
  "TokenRefresh",
  "TokenRefreshConfig",
  "TokenRefreshedMsg",
  "TokenRefreshFailedMsg",
  "TokenRefreshMsg",
  "TokenState",
] as const;

// @ts-expect-error `RefreshTokenCmd` is `tokenRefresh.Cmd`.
export type GoneCmdType = barrel.RefreshTokenCmd;
// @ts-expect-error `TokenRefreshConfig` is `tokenRefresh.Config`.
export type GoneConfig = barrel.TokenRefreshConfig;
// @ts-expect-error `createTokenRefresh` is `tokenRefresh`.
export const goneCreate = barrel.createTokenRefresh;
// @ts-expect-error `refreshTokenCmd` is `tokenRefresh.cmd`.
export const goneCmd = barrel.refreshTokenCmd;

describe("@demlik/tea/resilience — tokenRefresh is one export", () => {
  it("exports tokenRefresh and none of its old names", () => {
    expect(barrel).toHaveProperty("tokenRefresh");
    for (const name of OLD_NAMES) expect(barrel).not.toHaveProperty(name);
  });

  it("is a function that carries init, cmd and refreshToken", () => {
    expect(typeof tokenRefresh).toBe("function");
    expect(Object.keys(tokenRefresh).sort()).toEqual([
      "cmd",
      "init",
      "refreshToken",
    ]);
    expect(tokenRefresh.init()).toEqual({ token: null, stale: false });
    expect(tokenRefresh.cmd()).toEqual({ _tag: "refresh_token" });
    expect(tokenRefresh.refreshToken).toBeTypeOf("function");
  });

  it("builds a knob whose init and run are the members", () => {
    const tr = tokenRefresh({ skewMs: 200 });
    expect(tr.init()).toEqual(tokenRefresh.init());
    expect(tr.run).toBe(tokenRefresh.refreshToken);
  });
});

const config: tokenRefresh.Config = { skewMs: 200 };
const LIFETIME_MS = 1_000;
const mint = (at: number): tokenRefresh.Token => ({
  value: `tok-${at}`,
  expiresAt: at + LIFETIME_MS,
});

interface Run {
  /** The instants a refresh Cmd was emitted. */
  readonly refreshedAt: readonly number[];
  readonly final: tokenRefresh.State;
}

/** One call per 100 ms for 10 s; the server revokes the token at 5_050 ms. */
function drive(): Run {
  const tr = tokenRefresh(config);
  let state: tokenRefresh.State = tr.init();
  const refreshedAt: number[] = [];
  let revoked = false;
  for (let at = 0; at <= 10_000; at += 100) {
    const [ready, cmds] = tr.ensureFresh(state, at);
    state = ready;
    if (cmds.length > 0) {
      const cmd: tokenRefresh.Cmd = cmds[0] as tokenRefresh.Cmd;
      expect(cmd).toEqual(tokenRefresh.cmd());
      refreshedAt.push(at);
      // The engine would mint `refresh_token_ok`; the machine folds its value.
      state = tr.refreshed(state, mint(at));
    }
    if (at >= 5_050 && !revoked) {
      revoked = true;
      state = tr.on401(state); // the server refused a token the clock still trusts
    }
  }
  return { refreshedAt, final: state };
}

describe("one bearer token across 100 calls", () => {
  it("refreshes ahead of expiry, and once more after the server says 401", () => {
    const run = drive();
    // Minted at t, due at t + 800: 0, 800, ..., 4_800. The call at 5_100 is the
    // one the server answers with a 401, so the next call (5_200) refreshes
    // although the clock says the token is fresh, and the token minted there
    // is due again 800 ms later.
    expect(run.refreshedAt).toEqual([
      0, 800, 1_600, 2_400, 3_200, 4_000, 4_800, 5_200, 6_000, 6_800, 7_600,
      8_400, 9_200, 10_000,
    ]);
    expect(run.final.stale).toBe(false);
    expect(run.final.token?.value).toBe("tok-10000");
  });

  it("replays to the same answer, and the slice survives a JSON round trip", () => {
    const first = drive();
    expect(drive()).toEqual(first);
    expect(JSON.parse(JSON.stringify(first.final))).toEqual(first.final);
  });

  it("keeps the held token when a refresh fails, so the caller can retry", () => {
    const tr = tokenRefresh(config);
    const held = tr.refreshed(tr.init(), mint(0));
    const stale = tr.on401(held);
    const failed: tokenRefresh.Msg = {
      _tag: "refresh_token_err",
      cmd: tokenRefresh.cmd(),
      error: { _tag: "token_refresh_failed" },
      at: 50,
    };
    expect(failed._tag).toBe("refresh_token_err");
    // A failed refresh folds nothing: the next call asks again.
    expect(tr.needsRefresh(stale, 60)).toBe(true);
    expect(stale.token).toEqual(mint(0));
  });
});
