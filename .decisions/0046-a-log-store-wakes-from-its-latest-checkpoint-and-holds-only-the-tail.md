---
id: 0046
title: A log store wakes from its latest checkpoint and holds only the tail
status: amended-in-part by [0049](0049-a-log-store-keeps-messages-and-the-state-only-where-they-cannot-rebuild-it.md), [0050](0050-an-owed-cmd-is-written-once-and-a-checkpoint-is-due-by-bytes.md)
date: 2026-11-29
tags: [tea, persistence, recovery, fencing]
---

# 0046 — A log store wakes from its latest checkpoint and holds only the tail

**What this decides:** A checkpoint rides in its transition's atomic log append. A wake reads that checkpoint and its tail, and the live store retains that tail and unfinished admissions. Full history remains in the journal and is read on demand. Caller IDs are deduplicated within the retained window.

## Context

[ADR 0038](./0038-engine-owned-durable-log.md) requires an atomic transition append and recovery from a checkpoint and its tail. The store instead read and held the whole history. The acceptance workload, 10,041 transitions with a 16 KB State, held 25,058 records and read 170,138,090 bytes on every wake.

A prior bounded-wake design moved checkpoints to a second fenced stream after each transition. Two reviews reproduced lost updates and an availability regression: swallowing a checkpoint conflict let a zombie rebase; swallowing a refused or lost-ack write dropped the cache and re-learned a head a later writer had advanced; a zombie's checkpoint write could also refuse the rightful owner. Hardening each error path exposed the next interaction. The cause was the second write.

[Akka Persistence snapshotting](https://doc.akka.io/libraries/akka-core/current/typed/persistence-snapshot.html) recovers from the latest usable snapshot and subsequent events, and falls back to retained events when no snapshot is usable. Snapshot failures do not stop the actor. [Journal failures](https://doc.akka.io/libraries/akka-core/current/typed/persistence.html#journal-failures) stop it because persistence may have succeeded without an acknowledgement. The journal owns ordering; a snapshot caches its fold. Here the log's expected head is that authority.

## Decision

**The log is the one authoritative fenced stream, and every checkpoint is part of its transition's frame.**

1. The pure `decide` table owns checkpoint cadence and manual requests. `anchorOf` names the counters, pending admission positions and owed delivery IDs immediately before the applied record. The store serializes their retained stored forms so non-idempotent schemas decode each value once. The applied record already carries State, new work and timers. The frame keeps the protocol-2 `snapshot` field for old readers and adds `anchor` and `checkpointAt` inside the same append.
2. Every frame names the newest checkpoint known to its writer. A wake probes the head, reads the newest record, follows its pointer and installs the anchor at the checkpoint's sequence minus one before folding the frame and tail. Shape and coherence are checked. A stale pointer to a valid older checkpoint merely replays more. A missing or unusable pointer or anchor falls back to the whole log, then the sibling checkpoint stream written by 0.39. No history is deleted. An anchored wake ignores the sibling stream.
3. Acknowledging a checkpoint frame trims rows, indexes and stored forms below it, retaining admissions its anchor carried and the settled-ID window it wrote. Live and cold recovery must agree, including their read models. `fileJournal` separately retains a bounded deque of recent records, scans complete frames in chunks and uses sparse byte marks for reads behind its cache. A handle scans a stream once to learn its head.
4. `checkpoint()` writes nothing and returns true only when it newly requests that the next applied commit carry a checkpoint. A crash before that commit leaves no manual checkpoint. It has no production caller. A separate durable manual record would require a protocol old readers could not read; the automatic cadence already bounds the applied tail.
5. `readLog()` validates and returns the entire retained history through a throwaway full recovery on every call, O(history) in time and memory. It does not refresh the live store's fence.
6. `settledAfter()` defines one shared admission and commitment retry window: sources consumed since the last checkpoint and at least the last `snapshotEvery` consumed sources, with their commit positions. A settled repeat appends nothing; when its original admission has been dropped, its response echoes the caller's message with `seq: 0` and `appended: false`. A commitment retry in the window reads its original commitment on demand if needed. Outside it, commitment is refused with `commit_outside_window`, and a repeated admission is a new message. Pending duplicate admissions are still refused when folding corrupt history.
7. The engine folds exactly when the store reports `appended`. Its consumed-ID set is removed. A delivery ID at or below the high-water that is no longer owed is settled, so a late answer is a no-op even after its admission is dropped. An ID above the high-water is unknown.

**Binding constraints.**

- Only an append to the log carries or advances its fence. No other write may re-learn or rebase it during a live activation. Any out-of-log locator would be an unfenced hint whose failure changes no store state and whose validity is checked against the log.
- An append failure still invalidates the cache, as ADR 0038 requires. The engine poisons that activation's later writes on a failed logged mutation. A direct store user may retry by recovering from the current log, as before.
- A change to the fenced write path ships with the writer-interleaving matrix: every append point and outcome, takeover before/during/after, no lost rival transition, no poisoning the rightful owner, and cold recovery equal to the full fold.
- A checkpoint's content is trusted after shape/coherence checks. The differential property guards writer bugs by comparing live and cold recovery with a full-log fold after every generated action, including owed work crossing checkpoints.

## Consequences

ADR 0038 is amended in part: manual checkpoints become requests, initial recovery uses the newest usable log checkpoint with a legacy sibling fallback, and caller-ID deduplication is bounded by the retained window. Its atomic-append sentence stands, now including the anchor and pointer. Its full-history retention, cache invalidation and poisoned-activation rules stand. [ADR 0017](./0017-fencing-is-an-optional-store-widening.md), [0041](./0041-store-save-receives-the-applied-message.md) and [0042](./0042-a-save-abandoned-at-dispose-never-overwrites-a-later-run.md) are unchanged.

### Compatibility

Old logs first read whole, then gain bounded wakes at their next new checkpoint. Older readers ignore the new fields and can read and continue writing new logs only while those logs contain no repeated admission whose id left the settled window. A downgrade followed by an upgrade reads whole until another new checkpoint supplies a pointer.

**Expired-id reuse prevents downgrade.** Once a caller id has left the settled window and is admitted again, the log legitimately contains that id twice. Code from 223bd4a3 refuses this log loudly: `readLog()` and `load()` reject with "Duplicate log source", and engine boot rejects with `StoreRefusedError`. For example, at cadence 2, admit `X`, apply ten newer messages, then admit `X` again on a new activation. This version applies it as a new message; the older reader refuses the repeated admission and cannot continue writing that log.

No public export changes; the export moves in [ADR 0047](./0047-one-concept-one-export.md) remain a separate slice.

### Retention limits

The cadence counts applied commits, so a machine that only ignores or rejects messages never checkpoints and keeps those receipts in the tail, as before this change. A checkpoint frame carries the whole owed set, so its size grows with owed work; delta encoding is a later slice.

`snapshotEvery` remains the existing option name. It controls checkpoint cadence, the applied tail replayed on wake, and the minimum repeat window. Applications requiring longer-lived deduplication must settle business identity in their own model. Storage retains full history; `readLog()` costs a full read each time. A persisted file offset index, the engine's `turns` map and bounded owed-work access are outside this slice.

## Records

No vocabulary impact. Checkpoint, admission, delivery and fence keep their existing meanings.
