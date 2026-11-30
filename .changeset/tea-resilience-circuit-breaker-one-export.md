---
"@demlik/tea": minor
---

**Breaking:** `@demlik/tea/resilience` exports one thing for circuit breakers, `circuitBreaker`, and the eight names it carried are gone ([ADR 0047](https://github.com/kamp-us/demlik/blob/main/.decisions/0047-one-concept-one-export.md)). A breaker's verbs and default policy are the members of `circuitBreaker`, and its types ride on it as a type-only namespace.

- `initCircuit()` is `circuitBreaker.init()`.
- `canPass`, `onFailure` and `onSuccess` are `circuitBreaker.canPass`, `circuitBreaker.onFailure` and `circuitBreaker.onSuccess`.
- `defaultCircuitPolicy` is `circuitBreaker.defaultPolicy`.
- `CircuitPolicy` is `circuitBreaker.Policy`, `CircuitState` is `circuitBreaker.State`, and `CircuitConfig` (the knob of a resilient call) is `circuitBreaker.Config`.

Before:

```ts
import { canPass, defaultCircuitPolicy, initCircuit, onFailure } from "@demlik/tea/resilience";

let circuit = initCircuit();
const [next, allowed] = canPass(circuit, defaultCircuitPolicy, Date.now());
```

After:

```ts
import { circuitBreaker } from "@demlik/tea/resilience";

let circuit = circuitBreaker.init();
const [next, allowed] = circuitBreaker.canPass(circuit, circuitBreaker.defaultPolicy, Date.now());
```
