---
"@demlik/tea": minor
---

`deferredGateway` keeps a reply that arrives before its call is awaited, and the first `await` of that call takes it. A Durable Object that restarts mid-call loses its waiters. The hands still hold the reply of the call that was in flight and post it first. `settle` found no waiter and dropped it, `stepHost` marked that `callId` settled, and the replay then awaited the call again and waited for a second reply that `stepHost` took for a duplicate. The run stood still until the call's deadline.

- `settle(callId, result)` for a call nobody has awaited keeps the result. The first `await(callId, …)` returns it at once and does not fire `send`, because the call needs no sending. A reply is taken once; a second `await` waits for a new one.
- A `settle` for a call that was already answered (settled, failed or past its deadline) is still a no-op, so a late or duplicate reply is not kept.
- `held()` lists the callIds whose reply is kept for a first `await`, as `inFlight()` lists the open ones.
- `durableDeferredGateway` and `durableCommandCarrier` know the survivors of a restored recorder, so awaiting one after a wake does not owe it a second time, and a reply that arrives before the replay confirms the survivor. A call answered by a held reply is not owed.

A held reply lives in the isolate, as the waiters do. If the object restarts again before the replay takes it, the reply is gone together with the `stepHost` intake that recorded it, and the hands run that call again.
