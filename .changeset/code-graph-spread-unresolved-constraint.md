---
"@demlik/code-graph": patch
---

`--spread` no longer crashes with `Maximum call stack size exceeded` on a project where a type parameter's constraint does not resolve, such as `<C extends Cmd>` while `Cmd` comes from an import that cannot be found, and a tsgo request that fails halfway ends the run with that first failure.

Before, the first such type sent the walk around `NonNullable<NonNullable<…>>` until the stack ran out. The overflow also left the rest of a tsgo reply on the pipe, so every later checker call failed with `Expected fixed 3-element array (0x93)`, the report printed dozens of `spread: skipped` lines, and the run exited 2 with that framing error. Now the walk strips `null` and `undefined` only from a union that has one, and a session that lost step with its server throws the first failure, `the tsgo session lost step with its server: …`, from every later call. An error the server reports for one node still skips only that node.
