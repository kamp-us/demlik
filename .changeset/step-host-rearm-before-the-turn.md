---
"@demlik/tea": patch
---

`stepHost` re-arms the give-up alarm as soon as a request passes the token check, and no longer waits for the run's turn to do it. A run whose earlier turn was waiting for minutes (no step to hand out while the model thinks, or a slow resume) used to leave every later poll queued behind it with its re-arm unrun, so the deadline stayed where the first request put it and a driver that never stopped polling still hit `giveUpAfterMs`. Now each authenticated request arms the alarm once, before it waits, and not again in its own turn. The order the admission hook sees is the same: the alarm is armed before `beforeResume` for every request. A request with a bad token still arms nothing, and a re-arm that throws rejects that request before it takes a turn. The requests of one run still take turns for the settle, the hook and the step read. The turn order is now the order requests passed the token check and the alarm re-arm.
