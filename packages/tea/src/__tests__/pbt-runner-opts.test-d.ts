// Type-level test for what the property runners take and hand back (#747).
// Compiled by `pnpm typecheck`, on the dev pin and on each folder in
// `packages/tea/fast-check-peers`, so nothing here may hold on one version only. Each `@ts-expect-error` MUST sit on a line that
// genuinely fails to type-check: if a setting that would break a runner's promise
// ever comes back, the directive turns "unused" and `tsc` fails the package.

import * as fc from "fast-check";
import type { Machine } from "../index";
import {
  type MsgCount,
  PropertyFailure,
  type PropertyOpts,
  type PropertyRun,
  propertyInvariant,
  propertyTerminates,
  propertyTrace,
} from "../testing/pbt";

type State = { readonly _tag: "idle" } | { readonly _tag: "done" };
type Msg = { readonly _tag: "finish" };

declare const machine: Machine<State, Msg, never, never, object>;
declare const seqArb: fc.Arbitrary<readonly Msg[]>;
declare const stateArb: fc.Arbitrary<State>;
declare const otherArb: fc.Arbitrary<{ readonly other: true }>;

const terminal = (s: State) => s._tag === "done";

// A failing run can't pass through a forwarded setting.
propertyTerminates(machine, {}, seqArb, terminal, {
  // @ts-expect-error a reporter stops a failing run from throwing
  reporter: () => {},
});
propertyInvariant(machine, {}, seqArb, () => true, {
  // @ts-expect-error an async reporter stops a failing run from throwing
  asyncReporter: async () => {},
});
propertyTrace(machine, {}, seqArb, () => true, {
  // @ts-expect-error examples has the shape of the drawn tuple
  examples: [],
});
propertyTrace(machine, {}, seqArb, () => true, {
  // @ts-expect-error timeout does nothing on a sync run
  timeout: 1,
});
propertyTrace(machine, {}, seqArb, () => true, {
  // @ts-expect-error only the newest fast-checks have plugins, so no version offers it
  plugins: [],
});

// `loaded` is a state, null, or an arbitrary of the machine's state that can
// also draw null: what storage hands back on a fresh start.
propertyTrace(machine, {}, seqArb, () => true, { loaded: { _tag: "idle" } });
propertyTrace(machine, {}, seqArb, () => true, { loaded: null });
propertyTrace(machine, {}, seqArb, () => true, { loaded: stateArb });
propertyTrace(machine, {}, seqArb, () => true, {
  loaded: fc.oneof(fc.constant(null), stateArb),
});
propertyTrace(machine, {}, seqArb, () => true, {
  // @ts-expect-error an arbitrary of something that is not the machine's state
  loaded: otherArb,
});

// A caller can name what the runners take, to share one set of options.
const shared: PropertyOpts<State> = {
  loaded: stateArb,
  failOnNeverActed: true,
  failOnUndeclaredCmd: true,
};
propertyTrace(machine, {}, seqArb, () => true, shared);

// Each check's last argument is what `init` sent, typed as the machine's Cmds.
type Ping = { readonly _tag: "ping" };
declare const pinging: Machine<State, Msg, Ping, never, object>;
const isPing = (cmds: readonly Ping[]) => cmds.every((c) => c._tag === "ping");
propertyTerminates(pinging, {}, seqArb, (_s, initCmds) => isPing(initCmds));
propertyInvariant(pinging, {}, seqArb, (_s, initCmds) => isPing(initCmds));
propertyTrace(pinging, {}, seqArb, (_s, _f, initCmds) => isPing(initCmds));
propertyInvariant(machine, {}, seqArb, () => true, {
  failOnUndeclaredCmd: true,
});

// The rest of fast-check's settings reach the run.
const run: PropertyRun = propertyInvariant(machine, {}, seqArb, () => true, {
  numRuns: 10,
  seed: 1,
  path: "0:1",
  endOnFailure: true,
  interruptAfterTimeLimit: 100,
  markInterruptAsFailure: true,
});

// Counts read without parsing text, on both arms, and the option takes a boolean.
const count: MsgCount | undefined = run.msgCounts.get("finish");
propertyTerminates(machine, {}, seqArb, terminal, { failOnNeverActed: true });
propertyTrace(machine, {}, seqArb, () => true, {
  // @ts-expect-error the option is a switch, not a list of types to exempt
  failOnNeverActed: ["finish"],
});

// A check answers `boolean | string | null`, on both runners that take one. A plain
// boolean check, however it was declared, still compiles.
declare const answer: boolean | string | null;
const plainStep = (step: { readonly next: State }): boolean =>
  step.next._tag === "done";
const plainTrace = (_steps: readonly unknown[], final: State): boolean =>
  final._tag === "done";
propertyInvariant(machine, {}, seqArb, plainStep);
propertyInvariant(machine, {}, seqArb, () => answer);
propertyTrace(machine, {}, seqArb, plainTrace);
propertyTrace(machine, {}, seqArb, () => answer);
// @ts-expect-error a check answers no other type
propertyInvariant(machine, {}, seqArb, () => 1);
// @ts-expect-error a check answers no other type
propertyTrace(machine, {}, seqArb, () => undefined);
// @ts-expect-error `terminal` names states rather than laws, so it stays a boolean
propertyTerminates(machine, {}, seqArb, () => answer);

// One shape on both arms.
declare const failure: PropertyFailure;
const failed: PropertyRun = failure.run;

export const _witness = [
  run,
  failed,
  count,
  new PropertyFailure("report", run),
];
