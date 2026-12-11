---
"@demlik/tea": minor
---

- Wake starts from the newest valid checkpoint, including legacy side-stream checkpoints, and refuses when the deployed identity would discard a previously applied message it must replay. `logUpdates` uses decoded checkpoint States and replays the steps between them.
- **Additive (declaration only):** `LogRead` gains an optional `checkpoints` field. Full reads from `eventSourcedStore` include the decoded checkpoint States for history inspection.
- `logState` reads the current committed journal head on every call. A `logUpdates` range folds only through its requested `toSeq`.
