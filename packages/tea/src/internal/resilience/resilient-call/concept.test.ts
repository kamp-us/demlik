/**
 * ADR 0047, slice S21, first half: `resilient-call` declares its concept,
 * `resilientCall`, beside the verbs it already has. `resilientCall(config)`
 * builds the knob, `cmd` and `DEFAULT_NAME` are its members, and the types of
 * the knob's config, slice and timer ride on it as a type-only namespace
 * (`resilientCall.Config`, `.State`, `.Phase`, `.Budget`, `.TimerMsg`, ...).
 * The short names the compositions import (`ResilientState`, `CallPhase`, ...)
 * stay as aliases of those types, so no type is declared twice.
 *
 * The public barrel switches in the second half
 * (`src/resilience/resilient-call.test.ts`).
 */

import { describe, expect, expectTypeOf, it } from "vitest";
import type { deadline } from "../deadline";
import {
  type CallBudget,
  type CallPhase,
  createResilientCall,
  DEFAULT_RESILIENT_NAME,
  type DeadlineNameOf,
  type DefaultResilientName,
  type ResilientConfig,
  type ResilientDeadlineType,
  type ResilientErrType,
  type ResilientOkType,
  type ResilientRunType,
  type ResilientState,
  type ResilientTimerMsg,
  resilientCall,
  runCmdDef,
} from "./index";

describe("resilientCall — the concept beside the verbs", () => {
  it("is a function that carries cmd and DEFAULT_NAME", () => {
    expect(typeof resilientCall).toBe("function");
    expect(Object.keys(resilientCall).sort()).toEqual(["DEFAULT_NAME", "cmd"]);
    expect(resilientCall.DEFAULT_NAME).toBe(DEFAULT_RESILIENT_NAME);
    expect(resilientCall.cmd).toBe(runCmdDef);
    const input = { key: "k", input: "i" };
    expect(resilientCall.cmd()(input)._tag).toBe("resilient_run");
    expect(resilientCall.cmd("jev")(input)._tag).toBe("jev_run");
  });

  it("builds the knob createResilientCall builds", () => {
    const config: resilientCall.Config = {
      cache: { ttlMs: 1_000 },
      circuit: { threshold: 2, cooldownMs: 500 },
      rateLimit: { capacity: 2, refillPerSec: 1 },
      deadline: { ms: 5_000 },
    };
    const rc = resilientCall<string, string>(config, () => 0);
    const old = createResilientCall<string, string>(config, () => 0);
    expect(rc.init()).toEqual(old.init());
    expect(rc.attempt(rc.init(), "k", "in", 0)).toEqual(
      old.attempt(old.init(), "k", "in", 0),
    );
  });

  it("declares each type once: the short names are the namespace's", () => {
    expectTypeOf<ResilientConfig>().toEqualTypeOf<resilientCall.Config>();
    expectTypeOf<ResilientConfig<"jev">>().toEqualTypeOf<
      resilientCall.Config<"jev">
    >();
    expectTypeOf<ResilientState<string, number>>().toEqualTypeOf<
      resilientCall.State<string, number>
    >();
    expectTypeOf<CallPhase<string, number>>().toEqualTypeOf<
      resilientCall.Phase<string, number>
    >();
    expectTypeOf<CallBudget>().toEqualTypeOf<resilientCall.Budget>();
    expectTypeOf<DefaultResilientName>().toEqualTypeOf<resilientCall.DefaultName>();
    expectTypeOf<ResilientRunType<"jev">>().toEqualTypeOf<
      resilientCall.RunType<"jev">
    >();
    expectTypeOf<ResilientOkType<"jev">>().toEqualTypeOf<
      resilientCall.OkType<"jev">
    >();
    expectTypeOf<ResilientErrType<"jev">>().toEqualTypeOf<
      resilientCall.ErrType<"jev">
    >();
    expectTypeOf<ResilientDeadlineType<"jev">>().toEqualTypeOf<
      resilientCall.DeadlineType<"jev">
    >();
    expectTypeOf<DeadlineNameOf<"jev">>().toEqualTypeOf<
      resilientCall.DeadlineNameOf<"jev">
    >();
    expectTypeOf<ResilientTimerMsg<"jev">>().toEqualTypeOf<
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
