---
"@demlik/tea": minor
---

**Breaking:** removed `saga`, `poller`, `reconciler` and `workflow` from `@demlik/tea/flow`, and the
whole `@demlik/tea/paginate` subpath (`createPaginator`, the paginated walk, `iteratePages`).

None had a caller, and the audit found that `saga`, `reconciler` and the paginated walk advance on
a duplicate or late answer, and that `workflow`'s reducer is impure. Write the steps as State and
Msgs in your own machine's `update` instead. `fan-out`, `batch-window`, `monitored-run` and
`await-terminal` stay in `@demlik/tea/flow`.
