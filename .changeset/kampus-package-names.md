---
"@kampus/tea": minor
"@kampus/code-graph": minor
---

**Breaking:** Publish TEA and code-graph under the Kampus npm organization. Replace the package scope in dependency declarations and import specifiers, retaining the same subpaths.

The optional EngineRun handler-family type marker is renamed to `~kampus/tea/handlers`; use the new package types together when wiring host adapters.
