---
"@demlik/tea": minor
---

**Breaking:** `compaction` on `defineAgent` takes one predicate, `compactWhen`, in place of five separate thresholds.

- Removed from `DefineAgentCompaction` (`@demlik/tea/agent`): `afterTurns`, `afterContextTokens`, `afterInputTokens`, `afterImageBytes` and `afterImageCount`. The type is now `{ compactWhen, keepTurns? }`. `keepTurns` is unchanged.
- `compactWhen(facts)` answers `true` to fold. `facts` is five plain numbers the agent measures before each brain call: `turns`, `contextTokens`, `inputTokens`, `imageBytes` and `imageCount`. The two token facts are `0` when the provider reported nothing, and after a fold, so a token threshold above zero never fires on a missing reading, as before. Several thresholds that used to be OR-ed are now one `||` in your predicate.
- How to rewrite each removed option:
  - `afterTurns: n` becomes `compactWhen: (f) => f.turns >= n`.
  - `afterContextTokens: n` becomes `compactWhen: (f) => f.contextTokens >= n`.
  - `afterInputTokens: n` becomes `compactWhen: (f) => f.inputTokens > n`.
  - `afterImageBytes: n` becomes `compactWhen: (f) => f.imageBytes > n`.
  - `afterImageCount: n` becomes `compactWhen: (f) => f.imageCount >= n`.
  - Two or more together, such as `{ afterTurns: 20, afterImageCount: 8 }`, become `compactWhen: (f) => f.turns >= 20 || f.imageCount >= 8`.
- Keep the predicate pure: it is asked again on replay, so it must not read a clock, a counter or anything outside `facts`.
- A fold of fewer than two turns is still skipped, and no saved Model changes: the facts are computed from the conversation each time, and nothing new is stored.
