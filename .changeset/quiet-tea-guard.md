---
"@demlik/tea": patch
---

Bound consecutive summarize failures in an agent run with `compaction.maxConsecutiveFailures` (default 3). The run keeps its transcript and emits `CompactionDisabled` once when the saved breaker trips. Check run guards before accepting a final answer or continuing after compaction, and preserve saved brain and summary retry deadlines on boot.
