// Type-level test: the observers that read only `observe` accept a runtime that
// projects events. Compiled by `pnpm typecheck` (tsc over `src/**` includes
// `*.test-d.ts`); every line here must compile.
//
// A runtime built with `events` is a `BootingRuntime<S, M, E>`, and its `on`
// is typed by `E`. `recorder` and `historyTracker` never call `on`, so they
// must not demand a runtime without events.

import { historyTracker } from "../../../observability";
import type { BootingRuntime } from "../../../runtime-types";
import { recorder } from "./index";

type S = { readonly n: number };
type M = { readonly _tag: "inc" };
type E = { readonly _tag: "Counted"; readonly n: number };

declare const withEvents: BootingRuntime<S, M, E>;
declare const plain: BootingRuntime<S, M>;

recorder(withEvents, { captureSteps: true }).toJSONL();
recorder(plain).toJSONL();
historyTracker(withEvents, 10).snapshot();
historyTracker(plain, 10).snapshot();
