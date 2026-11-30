---
"@demlik/tea": minor
---

**Breaking:** `@demlik/tea/resilience` exports one thing for a resilient call, `resilientCall`, and the twenty-eight names it carried are gone ([ADR 0047](https://github.com/kamp-us/demlik/blob/main/.decisions/0047-one-concept-one-export.md)). `resilientCall(config)` builds the knob, `cmd` and `DEFAULT_NAME` are its members, and its types ride on it as a type-only namespace. `@demlik/tea/jev` no longer re-exports `ResilientState`.

- `createResilientCall(config, rng?)` is `resilientCall(config, rng?)`.
- `runCmdDef(name?)` is `resilientCall.cmd(name?)`, and `DEFAULT_RESILIENT_NAME` is `resilientCall.DEFAULT_NAME`.
- `ResilientConfig` is `resilientCall.Config`, `ResilientState` is `resilientCall.State`, `CallPhase` is `resilientCall.Phase`, `CallBudget` is `resilientCall.Budget` and `ResilientTimerMsg` is `resilientCall.TimerMsg`.
- `RunCmd`, `RunCmdDef`, `RunErr`, `SucceedMsg`, `FailMsg`, `SettleMsg`, `SettleOutcome` and `SettleResult` are `resilientCall.RunCmd`, `resilientCall.RunCmdDef`, `resilientCall.RunErr`, `resilientCall.SucceedMsg`, `resilientCall.FailMsg`, `resilientCall.SettleMsg`, `resilientCall.SettleOutcome` and `resilientCall.SettleResult`.
- `DefaultResilientName`, `ResilientRunType`, `ResilientOkType`, `ResilientErrType`, `ResilientDeadlineType` and `DeadlineNameOf` are `resilientCall.DefaultName`, `resilientCall.RunType`, `resilientCall.OkType`, `resilientCall.ErrType`, `resilientCall.DeadlineType` and `resilientCall.DeadlineNameOf`.
- `liftResilience(state, result)` is internal. `liftSlice("resilience", state, result)` from `@demlik/tea` does the same.
- `ResilientState` on `@demlik/tea/jev` is `resilientCall.State` from `@demlik/tea/resilience`.

Before:

```ts
import { createResilientCall, type ResilientState } from "@demlik/tea/resilience";

const rc = createResilientCall<string, User>({ retry: policy });
type Slice = ResilientState<string, User>;
```

After:

```ts
import { resilientCall } from "@demlik/tea/resilience";

const rc = resilientCall<string, User>({ retry: policy });
type Slice = resilientCall.State<string, User>;
```
