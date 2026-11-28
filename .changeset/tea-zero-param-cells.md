---
"@demlik/tea": patch
---

fix(tea): a cell or `init` with no parameter compiles when it returns a literal-tagged State. `defineMachine({ types, init: () => [{ _tag: "queued" }, []], update: { queued: { cancel: () => [{ _tag: "ended" }, []] }, ended: {} } })` used to fail with `{ _tag: string }` is not assignable; the `_tag` now stays literal. Another literal field such as `outcome: "done"` still widens in a cell with no parameter, so that cell names one (`(_s) =>`). A call that names only some type arguments, `defineMachine<Model>({ … })`, is now refused at `types.msg` with "name every type argument of defineMachine, or none".
