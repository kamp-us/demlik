---
"@demlik/tea": minor
---

**Breaking:** the transcript collector is gone. To read what a run did, look at `state.conversation` while the run is live, or listen to `onEvent` and keep what you need.

- Removed from `@demlik/tea/agent`: `transcript`, `Transcript`, `TranscriptOutcome`, `TranscriptSeed`, `TranscriptSnapshot` and `TranscriptToolResult`.
- A collector you wrote with `transcript()` becomes a few lines in `onEvent`: push each `TurnSettled` event's `turn`, and its `nudge` when it has one. Seed it from the saved Model's `conversation` when the run is a resume, because a resumed process emits only its own events.
- No saved Model changes.
