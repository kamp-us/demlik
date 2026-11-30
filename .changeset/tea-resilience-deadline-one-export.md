---
"@demlik/tea": minor
---

**Breaking:** `@demlik/tea/resilience` exports one thing for deadlines, `deadline`, and the fifteen names it carried are gone ([ADR 0047](https://github.com/kamp-us/demlik/blob/main/.decisions/0047-one-concept-one-export.md)). A deadline's verbs are the members of `deadline`, and its types ride on it as a type-only namespace.

- `deadlineSub(id, atMs, opts?)` is `deadline.sub(id, atMs, opts?)`.
- `deadlinesSub(select)` is `deadline.subs(select)`.
- `subscribeDeadline` is `deadline.subscribe`.
- `subscribeWith(armTimer)` is `deadline.subscribeWith(armTimer)`.
- `setTimeoutArmTimer()` is `deadline.armTimer()`.
- `deadlineExceeded(id, atMs, name?)` is `deadline.exceeded(id, atMs, name?)`.
- `deadlineMsgType(name?)` is `deadline.msgType(name?)`.
- `nextTimer(list, nowMs)` is `deadline.nextTimer(list, nowMs)`.
- `DeadlineSub<N>` is `deadline.Sub<N>`, `DeadlinesSub<N>` is `deadline.Subs<N>`, `DeadlineOpts<N>` is `deadline.Opts<N>`, `DeadlineExceeded<N>` is `deadline.Exceeded<N>`, `DeadlineMsgType<N>` is `deadline.MsgType<N>` and `ArmTimer<M>` is `deadline.ArmTimer<M>`.
- `ResilientCallDeadlineConfig` is `deadline.Config`, and `DeadlineExceededError` is `deadline.ExceededError`.
- `deadlines(list)` is internal. The `deadlines(state)` verb of a resilient call, a poller or a monitored run is unchanged.
- `@demlik/tea/timing` no longer exports the type `ThrottledInputSettled`. It was `DeadlineExceeded` under a second name: write `deadline.Exceeded` from `@demlik/tea/resilience`.
- `@demlik/tea/agent` no longer re-exports `subscribeDeadline`, `deadlineSub`, `deadlinesSub`, `DeadlineSub` or `DeadlinesSub`: import `deadline` from `@demlik/tea/resilience`.

Before:

```ts
import { deadlinesSub, subscribeDeadline, type DeadlineExceeded } from "@demlik/tea/resilience";

// subs: [deadlinesSub((s: State) => poll.subs(s.poll))]
// run(machine, { subscribe: { deadline: subscribeDeadline } })
```

After:

```ts
import { deadline } from "@demlik/tea/resilience";

// subs: [deadline.subs((s: State) => poll.subs(s.poll))]
// run(machine, { subscribe: { deadline: deadline.subscribe } })
// a Msg of the deadline: deadline.Exceeded
```
