---
"@demlik/tea": minor
---

**Breaking:** the agent no longer writes checkpoints of its own, and `@demlik/tea/persistence` no longer exports the snapshot helper.

- `createAgent` drops the `snapshotEvery` option, and with it the `snapshot_write` cell that `toMachine` required. The store already checkpoints a logged run: set `snapshotEvery` on `eventSourcedStore`, as before. `createAgent` now has two overloads, one with a compaction policy and one without. `AgentKnob`, `AgentToMachine` and `AgentCmd` each lose their snapshot type parameter (for example, `AgentCmd<P, TC, Compact>`), and `SnapshotInterpret`, `AgentSnapshotConfig` and `MonitoredRunCmd` are removed. `snapshot_write` is no longer a reserved tool name.
- `createSnapshot`, `snapshotWriteDef`, `snapshotLoadDef` and the types `SnapshotConfig`, `SnapshotState`, `SnapshotKnob`, `SnapshotWriteCmd`, `SnapshotLoadCmd`, `SnapshotSavedMsg`, `SnapshotFailedMsg`, `SnapshotLoadedMsg` and `SnapshotLoadFailedMsg` are removed from `@demlik/tea/persistence`. They wrote a second copy of the State to a separate store every N steps. A logged store keeps the run itself and checkpoints it.
- An agent's State no longer has `run.snapshot`. A saved State that still carries it loads and runs; the field is never read.
