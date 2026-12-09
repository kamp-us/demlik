/**
 * `resilient-call` names the types of its knob on one type-only namespace,
 * `resilientCall`: `resilientCall.Config`, `.State`, `.Phase`, `.Budget`,
 * `.TimerMsg`, and the rest. Compositions import it with `import type` and name
 * the knob's types on it. These tests pin that every name is there and that the
 * slice is typed on the bricks' own namespaces.
 */

import { describe, expectTypeOf, it } from "vitest";
import type { deadline } from "../deadline";
import type { resilientCall } from "./index";

describe("resilientCall — the knob's type namespace", () => {
  it("declares each type once: the short names are the namespace's", () => {
    expectTypeOf<resilientCall.Config>().toEqualTypeOf<resilientCall.Config>();
    expectTypeOf<resilientCall.Config<"jev">>().toEqualTypeOf<
      resilientCall.Config<"jev">
    >();
    expectTypeOf<resilientCall.State<string, number>>().toEqualTypeOf<
      resilientCall.State<string, number>
    >();
    expectTypeOf<resilientCall.Phase<string, number>>().toEqualTypeOf<
      resilientCall.Phase<string, number>
    >();
    expectTypeOf<resilientCall.Budget>().toEqualTypeOf<resilientCall.Budget>();
    expectTypeOf<resilientCall.DefaultName>().toEqualTypeOf<resilientCall.DefaultName>();
    expectTypeOf<resilientCall.RunType<"jev">>().toEqualTypeOf<
      resilientCall.RunType<"jev">
    >();
    expectTypeOf<resilientCall.OkType<"jev">>().toEqualTypeOf<
      resilientCall.OkType<"jev">
    >();
    expectTypeOf<resilientCall.ErrType<"jev">>().toEqualTypeOf<
      resilientCall.ErrType<"jev">
    >();
    expectTypeOf<resilientCall.DeadlineType<"jev">>().toEqualTypeOf<
      resilientCall.DeadlineType<"jev">
    >();
    expectTypeOf<resilientCall.DeadlineNameOf<"jev">>().toEqualTypeOf<
      resilientCall.DeadlineNameOf<"jev">
    >();
    expectTypeOf<resilientCall.TimerMsg<"jev">>().toEqualTypeOf<
      resilientCall.TimerMsg<"jev">
    >();
  });

  it("types the slice on the bricks' own namespaces", () => {
    expectTypeOf<
      resilientCall.State<string, string>["circuit"]
    >().toEqualTypeOf<import("../circuit-breaker").circuitBreaker.State>();
    expectTypeOf<resilientCall.State<string, string>["bucket"]>().toEqualTypeOf<
      import("../rate-limit").rateLimit.TokenBucket
    >();
    expectTypeOf<resilientCall.State<string, string>["cache"]>().toEqualTypeOf<
      import("../cache").ttlCache.State<string>
    >();
    expectTypeOf<resilientCall.TimerMsg>().toEqualTypeOf<
      deadline.Exceeded<undefined>
    >();
    expectTypeOf<
      NonNullable<resilientCall.Config["deadline"]>
    >().toEqualTypeOf<deadline.Config>();
  });
});
