---
"@demlik/code-graph": minor
---

**Breaking:** `code-graph` now checks these companion requirements before another mode can silently ignore the flag. A missing requirement exits 2 with one stderr line and nothing written:

- `--accept-crossings` needs `--boundaries`.
- `--write-ceilings` needs `--comments` or `--collapse`. `--boundaries --write-ceilings` keeps its existing retired-flag refusal.
- `--reason` needs an accepting run: `--boundaries --accept-crossings`, `--unreachable --accept-dead`, `--accept-smells`, `--api --accept-api`, or `--api --api-docs --accept-api-docs`.
- `--dead-only` needs `--unreachable --ci`.
- `--accept-dead` needs `--unreachable` and a non-empty `--reason`, without `--ci`.

The standalone `--dead-only` and `--accept-dead` refusals already existed; these checks now also apply when another mode would have dropped the flags. Previously successful runs of `--layers --write-ceilings`, `--layers --reason x`, `--smells --reason x`, and `--unreachable --write-ceilings` now exit 2. `--owners --dead-only` and `--owners --accept-dead --reason x` change from 0 to 2. `--hexagon` with either companion is also refused before looking for `ports.ts`.

`--ci --reason x` now exits 2 instead of running the smell gate, which ignored the reason (1 to 2 when that gate failed). `--spread ""` now exits 2 with `no closed set named ""`; it previously dropped the empty name and printed the summary with exit 0.

When two rules are broken, `--unreachable --accept-smells --reason x` now reports the `--accept-smells` refusal before the unreachable gate's reason refusal. Both versions exit 2.

The one-gate clause lists gateless modes in table order: `--hexagon, --owners and --env-keys`, previously `--hexagon, --env-keys and --owners`. Help follows the answer order, and its `--ci` sentence names every arming flag and the smell-acceptance gate.

Other modifiers remain valid alone, including `--max 3`, `--fail-on warn`, `--hotspots-days 30`, and a valid `--collapse-config <f>`.

For maintainers, a mode is one row of `src/modes/table.ts`, which owns dispatch order, help, gate rules and analysis passes.
