/**
 * ADR 0047, slice S21: `@demlik/tea/jev` carries one declaration of the ask's
 * slice, `JevSlice<Questions>`, and no old `ResilientState` alias beside it.
 */

import { describe, expect, it } from "vitest";
import * as barrel from "./index";

// @ts-expect-error `ResilientState` is gone: the slice is `JevSlice`.
export type GoneState = barrel.ResilientState<string, string>;

describe("@demlik/tea/jev — one declaration of the slice", () => {
  it("does not export the old state alias", () => {
    expect(barrel).not.toHaveProperty("ResilientState");
  });
});
