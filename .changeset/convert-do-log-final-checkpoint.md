---
"@demlik/tea": patch
---

`convertDoLog` stores a converted recording's last State as its one checkpoint, whatever `snapshotEvery` the options carry. It used the options' `snapshotEvery` for the move, so a host that runs at a short cadence to bound its wake paid that cadence on every conversion. At `snapshotEvery: 4` and States of 1.6 to 2.8 MB, a run of 416 converted steps held 104 checkpoints, 129 MB of a 4.6 MB log of Msgs, and each step wrote more than the one before until the object's storage call timed out. The converted log is now the birth State, every Msg and the last State, as `convert-stored-runs-once.md` says. `snapshotEvery` is still the cadence a run keeps once it goes on.

A converted recording also used to keep a checkpoint every `snapshotEvery` steps (100 by default); it no longer does. A wake and `logState` are unchanged: they start at the last State. `logUpdates` of a converted recording now folds every old Msg with today's `update` from the birth State, as it already did for a log of bare Msgs, where before it restarted from the State the old store recorded at each of those checkpoints.
