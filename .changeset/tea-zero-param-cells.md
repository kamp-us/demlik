---
"@demlik/tea": minor
---

**Additive (declaration only):** `defineMachine` (`@demlik/tea`) compiles a cell or `init` with no parameter that returns a literal-tagged State. `defineMachine({ types, init: () => [{ _tag: "queued" }, []], update: { queued: { cancel: () => [{ _tag: "ended" }, []] }, ended: {} } })` used to fail with `{ _tag: string }` is not assignable; the `_tag` now stays literal. The two `types` overloads give their `S`, `M` and `D` type parameters defaults, which only the compiler's first pass reads; a call with every type argument, or with none, resolves as before. A call naming only the Model, `defineMachine<Model>({ … })`, stays an error, now at `types.msg` with "name every type argument of defineMachine, or none". Another literal field such as `outcome: "done"` still widens in a cell with no parameter, so that cell names one (`(_s) =>`).
