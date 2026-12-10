---
"@demlik/tea": minor
---

**Breaking:** a log store keeps messages, and the State only at birth and at checkpoints ([ADR 0049](https://github.com/kamp-us/demlik/blob/main/.decisions/0049-a-log-store-keeps-messages-and-the-state-only-where-they-cannot-rebuild-it.md)). A wake starts from the newest checkpoint and runs the messages applied after it through `update`, with no Cmd and no Sub.

Before, every applied step stored the whole State. A State that grew made each step cost more than the last, and the store held a decoded State per step since its last checkpoint. An audit whose State grows to 6 MB over 300 steps stored 923 MB and peaked at 381 MB of memory, three times what a Durable Object gets. It now stores 18 MB and peaks at 19 MB, and an ordinary step writes about its message's size (20 KB there). A 2 MB State that changes a few bytes per step wrote 2 MB per step; it now writes 390 bytes.

What changes for a program:

- **`update` must be pure.** A wake runs it again on the messages since the newest checkpoint. In development each live step runs `update` twice and refuses a step whose two States differ.
- **A wake runs the code deployed now** over those messages. Keep a Msg's case in `update` while a running run still has that Msg after its newest checkpoint: a wake that meets a Msg `update` no longer handles, or one it now ignores, is refused with `StoreRefusedError`.
- **A State the store cannot encode is refused at the next checkpoint**, not at the step that made it.
- **`logUpdates` takes the machine:** `logUpdates(machine, log, range?)`. It runs the log's messages through `update` from birth and resumes from the decoded State at each checkpoint.
- **A log store does not hold the current State:** `load()` and `loadFenced()` on `eventSourcedStore` refuse. Read the runtime's State, or fold the log with `logUpdates`.
- **`LogCommit.state` is present only where the commit stored a State:** a birth, or an applied step whose frame carries the newest checkpoint. It is the decoded State a wake starts from. An applied step without a checkpoint, and a receipt, answer without one. An applied record in `readLog` carries no `state`.

Upgrading a running log: a log written before this reads unchanged. The State an old applied record carries is not read; every old checkpoint already stores the State, so the log wakes from its newest checkpoint like a new one. A log written by this version does not read on an earlier one, so do not roll back after a write. A host that copies an applied record's `state` into a new birth to compact a log must stop: applied records no longer carry one. Start a compacted log from a checkpoint's State instead.
