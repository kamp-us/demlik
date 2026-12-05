---
"@demlik/tea": minor
---

The `effect` peer range is now `^4.2.0`, up from `~4.1.1`. A project on any effect 4.x from 4.2.0 up installs tea with no peer clash; before, effect 4.2 clashed. This is the rule Effect's own packages use: `^` on the `.0` of the minor tea builds with. Tea imports nothing from `effect/unstable/*`, and Effect keeps strict semver for every other module, so `^` promises only what it can keep. effect 4.1.x is no longer supported: a project still on effect 4.1 now gets a peer clash from tea and needs to move to effect 4.2.0 or later.
