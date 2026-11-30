/**
 * ADR 0047, slice S21: `@demlik/tea/jev` no longer carries a copy of the
 * resilient call's slice. A machine that holds an `ask` call types its Model
 * field `resilientCall.State<...>`, from `@demlik/tea/resilience`.
 */

import { describe, expect, it } from "vitest";
import * as barrel from "./index";

// @ts-expect-error `ResilientState` is `resilientCall.State` on `@demlik/tea/resilience`.
export type GoneState = barrel.ResilientState<string, string>;

describe("@demlik/tea/jev — one declaration of the slice", () => {
  it("does not export the old state alias", () => {
    expect(barrel).not.toHaveProperty("ResilientState");
  });
});
