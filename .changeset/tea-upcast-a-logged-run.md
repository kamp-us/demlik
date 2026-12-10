---
"@demlik/tea": patch
---

The "change a saved state's shape" guide gains a section for a logged run: an `eventSourcedStore` parses every record it reads with the schemas you hand it, so a schema that upgrades an old record before it parses reads a whole run written in an older shape (at boot, in `readLog` and in `logUpdates`) without rewriting what is stored. `AGENTS.md` routes to it.
