---
"@demlik/tea": patch
---

`createAgentHost` (`@demlik/tea/do`): `host.result()` returns the Model of a run a guard stopped. A run that `maxTurns`, `maxElapsedMs` or an exhausted brain retry ended is `failed` but keeps `run.phase` at `running`, and the default `terminal` read only the phase, so `result()` answered `undefined` on every wake while `status()` and the `RunDone` event said `failed`. The default now reads the agent's own status: `done`, `failed` by either failure channel, or `cancelled`. A host that passes its own `terminal` is unchanged. A caller that polled `result()` for such a run and read `undefined` as "still running" now gets the failed Model: read `status()` to tell `failed` from `done`. `defineAgent`, `createAgent` and `agent.isSettled` already ended these runs and behave as before.
