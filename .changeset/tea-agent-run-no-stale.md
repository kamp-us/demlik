---
"@demlik/tea": minor
---

**Breaking:** an agent's `state.run.phase` is never `"stale"`. Nothing in the agent ever set that phase. Only the internal run code's own tests did, so no saved agent State holds it. Code that switches on `state.run.phase` can drop its `"stale"` case.
