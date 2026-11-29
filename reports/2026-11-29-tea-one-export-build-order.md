# tea one export per concept — build order

Plan for [ADR 0047](../.decisions/0047-one-concept-one-export.md), 2026-11-29, tea 0.39.0 at `3d9822a8`. The ADR holds the end state, the rules and the rename table; this file holds the order of the work. Paper only: no source changed.

**How to read it.** One slice is one pull request and one concept. Slices run smallest risk first: zero consumers before one, one before four, and the machine, `Cmd` and `run` last, because every consumer imports them. Where a dependency beats risk (`machine.trace` before `law`, `property` and `testMachine`) the dependency is named. Merge each slice the day it is green; the release waits for S58.

**Scope.** `./effect` and `./testing/effect` are owned by another lane and are out of scope: no slice renames, deletes or reshapes anything on them, and the codemod never touches an import from either. Where a root change touches what they import internally (`defineMachine` gaining verbs, the `Cmd` helpers `./effect` spreads), the public root object is composed from the internal one, `src/pure/core.ts` and `src/runtime-types.ts` keep the shapes `src/effect/**` and `src/testing/effect/**` compile against, and the slice runs their tests unchanged (`pnpm --filter @demlik/tea exec vitest run src/effect src/testing/effect`). Slices that would have changed them are not in this plan: the Effect engine's `run`, `drive` and `arbSchemaGuidedSequence`.

**Every slice carries the same work**, and its row below names only what differs:

1. **Brief first.** List what the area already has with `pnpm code-graph` and `pnpm code-graph --blast` on each old export; the brief is that inventory, the ADR rows for the concept, and the first criterion below. No rule list.
2. **First criterion (outcome).** The slice's fixture (a tea-fabrika or phoenix file named in its row, or a synthetic fixture written in the slice) compiles against the new surface after `npx @demlik/tea-codemod one-export <paths>`, imports only the concept's one export from tea for this concept, and passes its own assertions. Realistic N: at least three files, a second codemod run that changes nothing, and for slices with a verb rewrite a file that mixes the old and the new form. Mechanism rows come after it.
3. **Source.** The concept's barrel `src/<subpath>/index.ts` exports the concept and nothing else. The implementation stays in `src/internal/…` or a sibling file. Values on a plain object; types in a same-name `declare namespace` that holds types only (R3, R4). Delete the old exports from the barrel and every importer in this PR (R9). A type the dispositions file marks `internal` still rides on the export when a member's signature names it.
4. **Pins.** Update `src/public-subpaths.test.ts` only when a subpath opens or closes. A subpath that closes also leaves `package.json` `exports`, `tsup.config.ts`, `src/closed-subpath-specifiers.test.ts` and the MAINTAINING.md tier table in the same diff. No new pin on exports: the reviewer reads the barrel against the concept table with the `rg` commands of ADR 0047's rules.
5. **Docs.** Rewrite the executable guides (`src/docs/**` tests and their `docs/**` pages) and the `AGENTS.md` rules to the members; run `pnpm --filter @demlik/tea docs:reference` and `docs:agents`. `pnpm typecheck:consumers` covers `examples/`.
6. **Codemod.** S0 seeded every row in `packages/tea-codemod/renames.json`. A slice adds one fixture folder per rewrite kind it exercises under `packages/tea-codemod/fixtures/<concept>/`, and corrects its rows only where the landed shape differs from the seed.
7. **Changeset.** `minor` for a stable or battery subpath, `**Breaking`, naming each old name and its new member (the rename table row). The API ratchet's `removed` rows pass on that marker alone.
8. **Checks.** The ones that already exist: `pnpm typecheck && pnpm typecheck:test && pnpm lint && pnpm test`; `TEA_API_BASE="$(git merge-base origin/main HEAD)" pnpm --filter @demlik/tea run api:ratchet`; `node packages/tea/scripts/check-export-stamps.mjs`; `pnpm --filter @demlik/tea run docs:reference:check` and `docs:agents:check`; `pnpm --filter @demlik/tea-codemod test` (the codemod's own unit tests on fixtures); and the Effect lane's own tests, run unchanged. This plan adds no check.

## Waiting on other work

Of `can/tea-one-fold-step`, `can/tea-checked-folds`, `can/tea-bounded-log-store`, `can/tea-agent-ended-table` and `can/tea-recover-from-projection`, four are merged: #1043, #1044, #1040 and #1042 (checked with `gh pr list --state all`; their branches still show a diff against `origin/main` only because the squash merge left their commits unmerged). Slices that start from `main` already carry them.

`can/tea-bounded-log-store` (commit `32eaf2b5`, ADR 0046, no pull request, not pushed) is the one still open. It changes `src/runtime-types.ts`, `src/internal/engine/loop.ts`, `src/internal/persistence/log-store.ts`, `src/internal/persistence/durable-log/{codec,format,operations,projection,refusals}.ts`, `src/node/index.ts` (+199 lines), `src/mem/durable-log.test.ts`, `docs/reference/tea.md` and `.decisions/index.md`. These slices wait for it to merge: **S42 node, S43 idempotentEffect, S44 Store, S47 defineMachine, S53 Runtime, S54 run (./promise)**. Everything else can run beside it. The index row for 0047 sits where 0046's row will land, so whichever merges second resolves one adjacent-line conflict.

**Update, 2026-11-29.** `can/tea-bounded-log-store` failed review twice and is being re-planned as "one authoritative fenced stream (the log); a checkpoint locator is an unfenced hint", then rebuilt. Do not build on that branch. The slices above wait for its replacement.

**The "one event log" lane** (another session) renames and deletes names on `./persistence`, `./do` and `./pbt`. Its slices are: a Durable Object journal driver, ranged reads, delta records, graduating `eventSourcedStore` and the journal types out of `@experimental` (its S5), and moving the DO host onto the one store and deleting `doEventSourcedStore` (its S7). Both sessions agreed on three rules:
- Its S5 and S7 land before this plan's **S6 journalConformance, S40 doStore, S43 idempotentEffect and S44 Store**. Those slices re-read main and rename only what survives.
- Its new exports start in this ADR's shape: `doStore.journal`, `Store.eventSourced`, `Store.Journal`.
- ADR 0047's placement wins. Its graduation sets the tier promise in TSDoc, and the second ADR to land amends the first in one line.

S7 sockets and S8 durableTimer are not affected.

## The order

| Slice | Concept | Public consumers that break | Old names: consumer-used / guide-named / by design / internal / deleted | Codemod rows | Waits |
|---|---|---|---|---|---|
| S0 | Codemod skeleton | none | — | — | — |
| P0 | Fix the canon agents copy from (patterns, template and tutorials) | none | — | — | — |
| S1 | workQueue (`./work-queue`) — pilot | none | 0 / 1 / 0 / 11 / 0 | 0 | — |
| S2 | extension and useExtension (`./extension`) — pilot | none | 0 / 4 / 8 / 12 / 0 | 0 | — |
| S3 | prediction (`.`) | none | 0 / 0 / 7 / 4 / 0 | 0 | — |
| S4 | toMermaid (`./machine-viz`) | none | 0 / 0 / 0 / 4 / 0 | 0 | — |
| S5 | snapshot (`./persistence`) | none | 0 / 0 / 3 / 9 / 0 | 0 | — |
| S6 | journalConformance (`./pbt`) | none | 0 / 1 / 0 / 5 / 0 | 0 | — |
| S7 | sockets (`./do`) | none | 0 / 4 / 5 / 8 / 0 | 0 | — |
| S8 | durableTimer (`./do`) | none | 0 / 1 / 0 / 2 / 0 | 0 | — |
| S9 | batchWindow (`./flow`) | none | 0 / 0 / 7 / 6 / 0 | 0 | — |
| S10 | fanOut (`./flow`) | none | 0 / 0 / 3 / 5 / 0 | 0 | — |
| S11 | monitoredRun (`./flow`) | none | 0 / 0 / 1 / 8 / 0 | 0 | — |
| S12 | poller (`./flow`) | none | 0 / 0 / 1 / 7 / 0 | 0 | — |
| S13 | reconciler (`./flow`) | none | 0 / 0 / 1 / 8 / 0 | 0 | — |
| S14 | saga (`./flow`) | none | 0 / 0 / 6 / 5 / 0 | 0 | — |
| S15 | workflow (`./flow`) | none | 0 / 0 / 7 / 24 / 0 | 0 | — |
| S16 | circuitBreaker (`./resilience`) | none | 0 / 0 / 5 / 2 / 0 | 0 | — |
| S17 | rateLimit (`./resilience`) | none | 0 / 2 / 4 / 2 / 0 | 0 | — |
| S18 | ttlCache (`./resilience`) | none | 0 / 4 / 3 / 7 / 0 | 0 | — |
| S19 | authedCall (`./resilience`) | none | 0 / 0 / 1 / 7 / 0 | 0 | — |
| S20 | deadline (`./resilience`) | none | 0 / 4 / 5 / 6 / 0 | 0 | — |
| S21 | resilientCall (`./resilience`) | none | 0 / 4 / 2 / 22 / 0 | 0 | — |
| S22 | throttle (`./timing`) | none | 0 / 1 / 0 / 1 / 0 | 0 | — |
| S23 | throttledInput (`./timing`) | none | 1 / 1 / 5 / 8 / 0 | 1 | — |
| S24 | debounce (`./timing`) | none | 1 / 0 / 0 / 1 / 0 | 1 | — |
| S25 | idempotency (`./idempotency`) | none | 3 / 3 / 3 / 7 / 0 | 3 | — |
| S26 | paginate (`./paginate`) | none | 1 / 4 / 5 / 10 / 0 | 1 | — |
| S27 | devtools (`./devtools`) | none | 3 / 0 / 2 / 6 / 0 | 3 | — |
| S28 | compose (`.`) | none | 3 / 0 / 0 / 0 / 0 | 3 | — |
| S29 | parity (`./parity`) | none | 5 / 1 / 0 / 0 / 0 | 5 | — |
| S30 | traceAgent (`./otel`) | tea-fabrika | 5 / 2 / 0 / 1 / 0 | 5 | — |
| S31 | runToTerminal (`./flow`) | none | 2 / 0 / 0 / 1 / 1 | 2 | — |
| S32 | jev (`./jev`) | demlik's other packages, tea-fabrika | 21 / 5 / 4 / 31 / 0 | 21 | — |
| S33 | tokenRefresh (`./resilience`) | none | 2 / 1 / 3 / 6 / 0 | 2 | — |
| S34 | retry (`./resilience`, closes `./retry-backoff`) | demlik's other packages, tea-fabrika | 16 / 4 / 0 / 5 / 0 | 16 | — |
| S35 | recorder (`./persistence`) | none | 10 / 1 / 0 / 7 / 0 | 10 | — |
| S36 | runToken (`./do`) | none | 2 / 0 / 0 / 0 / 0 | 2 | — |
| S37 | sseHub (`./do`) | none | 1 / 2 / 0 / 5 / 0 | 1 | — |
| S38 | projection (`./do`) | none | 1 / 1 / 3 / 7 / 0 | 1 | — |
| S39 | stepHost (`./do`) | none | 13 / 2 / 0 / 12 / 4 | 13 | — |
| S40 | doStore (`./do`) | none | 11 / 5 / 0 / 11 / 0 | 11 | — |
| S41 | agentHost (`./do`) | none | 2 / 2 / 0 / 2 / 4 | 2 | — |
| S42 | node (`./node`) | phoenix | 1 / 2 / 2 / 15 / 0 | 1 | `can/tea-bounded-log-store` |
| S43 | idempotentEffect, and the owed ledger deleted (`.`, `./do`, `./flow`) | none | 6 / 8 / 0 / 12 / 26 | 6 | `can/tea-bounded-log-store` |
| S44 | Store (`.`, closes `./mem`) | phoenix, tea-fabrika | 13 / 8 / 3 / 21 / 0 | 13 | `can/tea-bounded-log-store` |
| S45 | definePort (`.`) | none | 1 / 1 / 0 / 2 / 0 | 1 | — |
| S46 | Sub (`.`) | demlik's other packages, phoenix, tea-fabrika | 14 / 3 / 6 / 20 / 0 | 14 | — |
| S47 | defineMachine (`.`) | demlik's other packages, phoenix, tea-fabrika | 24 / 4 / 0 / 6 / 1 | 24 | `can/tea-bounded-log-store` |
| S48 | law (`.`) | none | 0 / 4 / 0 / 0 / 0 | 0 | — |
| S49 | property (`./pbt`) | tea-fabrika | 9 / 0 / 2 / 6 / 0 | 9 | — |
| S50 | testMachine (`./testing`) | tea-fabrika | 2 / 4 / 3 / 4 / 0 | 2 | — |
| S51 | drive (`./testing/promise`) | none | 1 / 8 / 0 / 0 / 0 | 1 | — |
| S52 | Cmd (`.`) | demlik's other packages, phoenix, tea-fabrika | 16 / 2 / 0 / 16 / 1 | 15 | — |
| S53 | Runtime (`.`) | phoenix, tea-fabrika | 6 / 8 / 1 / 20 / 0 | 6 | `can/tea-bounded-log-store` |
| S54 | run (`./promise`) | tea-fabrika | 4 / 4 / 0 / 1 / 0 | 4 | `can/tea-bounded-log-store` |
| S55 | useMachine (`./react`) | tea-fabrika | 1 / 0 / 0 / 1 / 0 | 1 | — |
| S56 | useRuntime (`./react`) | tea-fabrika | 2 / 0 / 0 / 1 / 0 | 2 | — |
| S57 | defineAgent (`./agent`) | tea-fabrika | 22 / 24 / 0 / 111 / 1 | 22 | — |
| S58 | Close-out | none | — | — | — |

A row that counts consumer-used old names but lists no public consumer is imported by code outside the public repositories; its codemod rows apply to that code too. The counts are the census aggregate and are not split by repository.

## Slice by slice

### S0 — Codemod skeleton

The tool every later slice runs, and nothing that gates:

- `packages/tea-codemod`: jscodeshift transform `one-export`, `renames.json` (the single source, seeded once from the ADR's rename table), `pnpm --filter @demlik/tea-codemod run table` (renders the ADR table between markers; a generator, not a gate), and unit tests of the codemod's output on fixtures (one input and one expected file per rewrite kind).
- `scripts/consumer-census.mjs`: the owner's `census.mjs`, checked in so the 1,108, 248 and 681 regenerate. It takes the repository paths (and a label and ref each) as arguments, hard-codes no repository, and prints numbers; it gates nothing.
- `packages/tea/docs/glossary.md`: **concept** and **member**.
- First criterion: `--dry` of the codemod over the four consumer checkouts prints a summary and zero errors, twice, with the same output.

### P0 — Fix the canon agents copy from (patterns, template and tutorials)

Agents copy the template and the tutorials, so the canon they copy teaches the shapes this plan deletes. The owner's census finds 7 `Cmd.define` and 590 `phase:` model keys in tea-fabrika. `.patterns/tea/machine-template.ts` teaches a reducer-form machine, hand-written outcome Msgs (`fetch_succeeded`, `fetch_failed`) and `tryInterpret`. The two tutorials and one explanation page teach `phase:` States and reducer cells that guard on it (`if (s.phase !== "downloading") return [s, []]`). No rename and no consumer breaks, so it starts now, beside the codemod skeleton, and every later slice then rewrites guides that already show the target shape.

- **Waits on.** nothing; starts from `main`.
- **Target shape** (references, read before writing): `packages/tea/docs/explanation/pick-an-update-form.md`, "Pick the reducer form when your Model has no phase — a counter, a cache, a form's field bag. Pick the transitions form when it does, because only the transitions form can answer which messages a phase accepts."; and `packages/tea/docs/how-to/turn-a-lifecycle-into-a-machine.md`, section 3, "Write the moves as a transitions table".
- **Rewrite** `.patterns/tea/machine-template.ts` to a `_tag` State, the transitions form (`update` keyed by `state._tag`, then by Msg `_tag`, with a cell only where the State accepts the Msg) and `Cmd.define` (the Cmd declared with its input, `ok` schema and `err` tags, listed in `defineMachine({ cmds })`, its handler returning `ok(...)` or `err(...)`). No `tryInterpret`, no hand-written `fetch_succeeded` or `fetch_failed` Msg: the settled Msgs are the ones `Cmd.define` mints. Keep its Sub example (always-on `visibility`, state-gated `heartbeat`, the built-in `timer`) over `_tag` States. Its comments point at documents that survive: `.patterns/tea/tea-invariants.md`, `.patterns/tea/tea-discipline.md`, `.patterns/tea/naming-style.md` and `pick-an-update-form.md`. It names only subpaths `package.json` `exports` carries, because `src/closed-subpath-specifiers.test.ts` reads `.patterns/`.
- **Move** `packages/tea/docs/tutorial/build-your-first-machine.md` (the `phase` field and the reducer cell `chunk` that guards on it become `_tag` States and a transitions table where `chunk` has a cell only in `downloading`; the `terminal` predicate and the `state.phase` prints read `_tag`; the closing paragraph that names "the reducer form" names the transitions form and keeps the link to `pick-an-update-form.md`), `packages/tea/docs/tutorial/add-your-first-effect.md` (the `phase` States and cells at its State block, `fetch_file_ok` and `fetch_file_err` cells, the diff block that adds `save_file`, and the printed `{ phase: 'failed', … }` results) and `packages/tea/docs/explanation/cmd-or-sub.md` (the vending example with `phase: "awaiting_payment"` and its cell that guards on `s.phase`). Their executable tests move with them: `packages/tea/src/docs/tutorial/build-your-first-machine.test.ts`, `add-your-first-effect.test.ts`, `program.ts`, `follow.ts` and `tutorials-typecheck.test.ts` are the files that hold the same code. The explanation page has no executable twin.
- **Delete** `.patterns/tea/patterns/01-invariants.md` through `17-spa-patterns.md`, `.patterns/tea/patterns/README.md` and `sources.md` (19 files), `.patterns/tea/sensei-journal.md`, `.patterns/tea/durable-actors.md` and `.patterns/tea-do/recovery.md`. The last two teach the owed ledger that S43 deletes.
- **Repoint or drop the links that named them**, in the same slice: `.patterns/index.md` (the rows for `durable-actors.md` and `sensei-journal.md`, the whole "Prior-art corpora" row for `tea/patterns/`, the tea-do "11 docs" count, and the line about `tea/machine-template.ts`, which now says the template is the shape a new machine starts from), `.patterns/tea-do/index.md` (the `recovery.md` row), `.patterns/tea-do/{durable-effects,event-handler,event-sourcing,offset-tracking,reentrancy-deadlock,reentrancy,reliable-delivery,snapshotting}.md` (each links `recovery.md`), `.patterns/tea/{brain-hand-seam,client-prediction,tea-discipline}.md` (links to `durable-actors.md` or the numbered docs), `packages/tea/docs/explanation/index.md` (its "TEA discipline & patterns" link to `.patterns/tea/patterns/README.md` goes to `tea-discipline.md`), the comments in `packages/tea/src/do/{host,index,durable-timer,event-sourced-store}.ts`, `packages/tea/src/do/event-sourced-store.test.ts` and `packages/tea/src/internal/persistence/durable-log/durable-effects.ts` that name `recovery.md` or `durable-actors.md`, and the path examples in the comments of `packages/tea/scripts/project-docs.mjs`. `docs/reference/do.md` is generated and regenerates. [ADR 0003](../.decisions/0003-do-targets-event-sourced-virtual-actors.md) and [ADR 0018](../.decisions/0018-tool-overlap-inside-the-cmd-handler.md) name the deleted docs; each gets a one-line amendment and its body stays as the record.
- **Root `CLAUDE.md`**, doc-surface line for `.patterns/`: "how the code is shaped. Read the area before writing against it; where a doc contradicts your recollection, follow the doc." gains one sentence: `tea/machine-template.ts` is where a new machine starts, with a `_tag` State, the transitions form and `Cmd.define`. The line under "What fabrika reads here" that names `.patterns/` stays.
- **Also rewrite** `.patterns/tea/elm-canon.md` (9 mentions of `tryInterpret`, 6 `phase`) and `.patterns/tea/tea-invariants.md` (3 and 2) to `_tag`, the transitions form and `Cmd.define`: they teach the same shapes the template does, and `Cmd.define` already exists, so nothing waits on the `Cmd` slice. That slice still deletes `tryInterpret` itself and rewrites `docs/how-to/add-resilience.md`.
- **Codemod rows:** none. **Consumer repos that break:** none.
- **First criterion (outcome).** An agent given only `.patterns/tea/machine-template.ts` writes a phased machine that uses the transitions form and `Cmd.define`. Realistic fixture: three fresh agents, none shown any other file, each asked for a checkout machine with five States (`idle`, `paying`, `confirmed`, `refused`, `cancelled`), two Cmds (charge a card, release the stock) and a Sub that times `paying` out. Each result is read by eye: `rg "phase:|tryInterpret"` finds nothing, `update` is keyed by `state._tag` and a State leaves out the Msgs it does not accept, and `rg "Cmd.define"` finds one hit per Cmd with no hand-written settled Msg. Run it twice with fresh agents, and read both rounds. Mechanism rows come after: the three tutorials and the page read `_tag` and transitions, and `rg "phase:" packages/tea/docs/tutorial packages/tea/docs/explanation/cmd-or-sub.md` finds nothing.

### S1 — workQueue (`./work-queue`) — pilot

- **Note.** zero consumers; proves function + type-only namespace through tsup, typedoc, code-graph `--api` and `docs:reference`
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/work-queue/index.ts`; declaring files `src/internal/work-queue/` (adapter.ts, index.ts, ops.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Guides and docs that name an old export** (1): `docs/how-to/migrate-from-0-15.md`.
- **Old path deleted in this PR** (all 12 old names leave the barrel): `claimNextOp`, `createQueue`, `EnqueueInput`, `enqueueOp`, `markDoneOp`, `patchItemOp`, `queueAdapter`, `QueueAdapter`, `QueueItem`, `QueueItemStatus`, `removeOp`, `resetRunningOp`.
- **Codemod rows:** none; no consumer imports the old names. The codemod still carries the rows for the guides' sake only if a guide names them (none are consumer-facing).
- **Public consumers that break:** none.
- **First criterion fixture:** the concept's own guide test under `src/docs/` rewritten to the member, plus the `examples/` file that uses it when one exists, compiled through `pnpm typecheck:consumers` against `dist`.

### S2 — extension and useExtension (`./extension`) — pilot

- **Note.** zero consumers; proves a host object with many members, the hook-name rule, and the bundle probe
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/extension/index.ts`; declaring files `src/extension/` (bridge.ts, index.ts, react.tsx, test-utils.ts); `src/extension/subs/` (from-chrome-alarm.ts, from-chrome-message.ts, from-chrome-storage-change.ts, from-chrome-tabs-event.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Guides and docs that name an old export** (4): `README.md`, `docs/explanation/durability-model.md`, `docs/how-to/drive-from-react.md`, `docs/how-to/make-durable.md`.
- **Old path deleted in this PR** (all 24 old names leave the barrel): `bridgeClient`, `BridgeClient`, `BridgeClientOpts`, `bridgeRuntime`, `BridgeRuntimeOpts`, `bridgeTabClient`, `BridgeTabClientOpts`, `ChromeMessageOpts`, `ChromeStorageChangeOpts`, `chromeStorageStore`, `ChromeTabsEventOpts`, `fakeChrome`, `FakeChrome`, `fromChromeAlarm`, `fromChromeMessage`, `fromChromeStorageChange`, `fromChromeTabsEvent`, `passThroughMsg`, `TabsEventName`, `BackgroundRuntimeContext`, `createBackgroundRuntimeContext`, `useBackgroundRuntime`, `UseBackgroundRuntimeOpts`, `UseBackgroundRuntimeResult`.
- **Codemod rows:** none; no consumer imports the old names. The codemod still carries the rows for the guides' sake only if a guide names them (none are consumer-facing).
- **Public consumers that break:** none.
- **First criterion fixture:** the concept's own guide test under `src/docs/` rewritten to the member, plus the `examples/` file that uses it when one exists, compiled through `pnpm typecheck:consumers` against `dist`.

### S3 — prediction (`.`)

- **Note.** none.
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/index.ts`; declaring files `src/internal/prediction/` (index.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Old path deleted in this PR** (all 11 old names leave the barrel): `ack`, `Ack`, `AckPartition`, `initAck`, `nextSeq`, `NO_ACK`, `partitionByAck`, `reconcile`, `Seq`, `SeqTagged`, `tagSeq`.
- **Codemod rows:** none; no consumer imports the old names. The codemod still carries the rows for the guides' sake only if a guide names them (none are consumer-facing).
- **Public consumers that break:** none.
- **First criterion fixture:** the concept's own guide test under `src/docs/` rewritten to the member, plus the `examples/` file that uses it when one exists, compiled through `pnpm typecheck:consumers` against `dist`.

### S4 — toMermaid (`./machine-viz`)

- **Note.** none.
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/machine-viz/index.ts`; declaring files `src/machine-viz/` (index.ts, mermaid-id.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Old path deleted in this PR** (all 4 old names leave the barrel): `MachineVizOptions`, `safeId`, `safeLabel`, `toMermaid`.
- **Codemod rows:** none; no consumer imports the old names. The codemod still carries the rows for the guides' sake only if a guide names them (none are consumer-facing).
- **Public consumers that break:** none.
- **First criterion fixture:** the concept's own guide test under `src/docs/` rewritten to the member, plus the `examples/` file that uses it when one exists, compiled through `pnpm typecheck:consumers` against `dist`.

### S5 — snapshot (`./persistence`)

- **Note.** none.
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/persistence/index.ts`; declaring files `src/internal/persistence/snapshot/` (index.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Old path deleted in this PR** (all 12 old names leave the barrel): `createSnapshot`, `SnapshotConfig`, `SnapshotFailedMsg`, `SnapshotKnob`, `SnapshotLoadCmd`, `snapshotLoadDef`, `SnapshotLoadedMsg`, `SnapshotLoadFailedMsg`, `SnapshotSavedMsg`, `SnapshotState`, `SnapshotWriteCmd`, `snapshotWriteDef`.
- **Codemod rows:** none; no consumer imports the old names. The codemod still carries the rows for the guides' sake only if a guide names them (none are consumer-facing).
- **Public consumers that break:** none.
- **First criterion fixture:** the concept's own guide test under `src/docs/` rewritten to the member, plus the `examples/` file that uses it when one exists, compiled through `pnpm typecheck:consumers` against `dist`.

### S6 — journalConformance (`./pbt`)

- **Note.** none.
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/pbt/index.ts`; declaring files `src/pbt/` (index.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Guides and docs that name an old export** (5): `AGENTS.md`, `docs/explanation/export-tiers.md`, `src/docs/agents/rules.ts`, `src/docs/reference/generate-reference.test.ts`, `src/docs/reference/generate-reference.ts`.
- **Old path deleted in this PR** (all 6 old names leave the barrel): `journalConformance`, `JournalKitFactory`, `JournalKitFixture`, `KitCase`, `KitOptions`, `KitResult`.
- **Codemod rows:** none; no consumer imports the old names. The codemod still carries the rows for the guides' sake only if a guide names them (none are consumer-facing).
- **Public consumers that break:** none.
- **First criterion fixture:** the concept's own guide test under `src/docs/` rewritten to the member, plus the `examples/` file that uses it when one exists, compiled through `pnpm typecheck:consumers` against `dist`.

### S7 — sockets (`./do`)

- **Note.** none.
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/do/index.ts`; declaring files `src/do/` (command-socket.ts, presence.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Guides and docs that name an old export** (1): `docs/explanation/agents-sdk-coexistence.md`.
- **Old path deleted in this PR** (all 17 old names leave the barrel): `acceptCommandSocket`, `acceptDurableCommandSocket`, `acceptPresenceSocket`, `AttachableSocket`, `broadcast`, `broadcastFrame`, `broadcastHibernatable`, `BroadcastOptions`, `BroadcastReport`, `HibernatableCtx`, `presenceCount`, `PresenceCtx`, `PresenceSocket`, `PresenceUpgrade`, `registerHibernatableSocket`, `RegisterOptions`, `WS_READY_STATE_OPEN`.
- **Codemod rows:** none; no consumer imports the old names. The codemod still carries the rows for the guides' sake only if a guide names them (none are consumer-facing).
- **Public consumers that break:** none.
- **First criterion fixture:** the concept's own guide test under `src/docs/` rewritten to the member, plus the `examples/` file that uses it when one exists, compiled through `pnpm typecheck:consumers` against `dist`.

### S8 — durableTimer (`./do`)

- **Note.** none.
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/do/index.ts`; declaring files `src/do/` (durable-timer.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Guides and docs that name an old export** (2): `docs/explanation/agents-sdk-coexistence.md`, `docs/how-to/deploy-an-agent-to-a-durable-object.md`.
- **Old path deleted in this PR** (all 3 old names leave the barrel): `durableTimer`, `DurableTimer`, `DurableTimerConfig`.
- **Codemod rows:** none; no consumer imports the old names. The codemod still carries the rows for the guides' sake only if a guide names them (none are consumer-facing).
- **Public consumers that break:** none.
- **First criterion fixture:** the concept's own guide test under `src/docs/` rewritten to the member, plus the `examples/` file that uses it when one exists, compiled through `pnpm typecheck:consumers` against `dist`.

### S9 — batchWindow (`./flow`)

- **Note.** none.
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/flow/index.ts`; declaring files `src/internal/flow/batch-window/` (index.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Old path deleted in this PR** (all 13 old names leave the barrel): `addItem`, `BatchWindow`, `BatchWindowConfig`, `batchWindowExpired`, `BatchWindowExpired`, `BatchWindowKnob`, `BatchWindowSub`, `createBatchWindow`, `initBatchWindow`, `onWindow`, `subscribeBatchWindow`, `subsFor`, `timerFor`.
- **Codemod rows:** none; no consumer imports the old names. The codemod still carries the rows for the guides' sake only if a guide names them (none are consumer-facing).
- **Public consumers that break:** none.
- **First criterion fixture:** the concept's own guide test under `src/docs/` rewritten to the member, plus the `examples/` file that uses it when one exists, compiled through `pnpm typecheck:consumers` against `dist`.

### S10 — fanOut (`./flow`)

- **Note.** none.
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/flow/index.ts`; declaring files `src/internal/flow/fan-out/` (index.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Old path deleted in this PR** (all 8 old names leave the barrel): `createFanOut`, `FanOutConfig`, `FanOutDone`, `FanOutFailed`, `FanOutPorts`, `FanOutState`, `initFanOut`, `isComplete`.
- **Codemod rows:** none; no consumer imports the old names. The codemod still carries the rows for the guides' sake only if a guide names them (none are consumer-facing).
- **Public consumers that break:** none.
- **First criterion fixture:** the concept's own guide test under `src/docs/` rewritten to the member, plus the `examples/` file that uses it when one exists, compiled through `pnpm typecheck:consumers` against `dist`.

### S11 — monitoredRun (`./flow`)

- **Note.** none.
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/flow/index.ts`; declaring files `src/internal/flow/monitored-run/` (index.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Old path deleted in this PR** (all 9 old names leave the barrel): `createMonitoredRun`, `EndedRun`, `liftRun`, `MonitoredRunCmd`, `MonitoredRunConfig`, `MonitoredRunState`, `MonitoredRunTimerMsg`, `RunFailure`, `StageResult`.
- **Codemod rows:** none; no consumer imports the old names. The codemod still carries the rows for the guides' sake only if a guide names them (none are consumer-facing).
- **Public consumers that break:** none.
- **First criterion fixture:** the concept's own guide test under `src/docs/` rewritten to the member, plus the `examples/` file that uses it when one exists, compiled through `pnpm typecheck:consumers` against `dist`.

### S12 — poller (`./flow`)

- **Note.** none.
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/flow/index.ts`; declaring files `src/internal/flow/poller/` (index.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Old path deleted in this PR** (all 8 old names leave the barrel): `createPoller`, `Poller`, `PollerConfig`, `PollerDone`, `PollerGaveUp`, `PollerPolling`, `PollerState`, `PollerSub`.
- **Codemod rows:** none; no consumer imports the old names. The codemod still carries the rows for the guides' sake only if a guide names them (none are consumer-facing).
- **Public consumers that break:** none.
- **First criterion fixture:** the concept's own guide test under `src/docs/` rewritten to the member, plus the `examples/` file that uses it when one exists, compiled through `pnpm typecheck:consumers` against `dist`.

### S13 — reconciler (`./flow`)

- **Note.** none.
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/flow/index.ts`; declaring files `src/internal/flow/reconciler/` (index.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Old path deleted in this PR** (all 9 old names leave the barrel): `createReconciler`, `liftReconciler`, `ReconcilePhase`, `ReconcilerConfig`, `ReconcilerState`, `ReconcilerTimerMsg`, `ScanPageCmd`, `ScanPageErrMsg`, `ScanPageOkMsg`.
- **Codemod rows:** none; no consumer imports the old names. The codemod still carries the rows for the guides' sake only if a guide names them (none are consumer-facing).
- **Public consumers that break:** none.
- **First criterion fixture:** the concept's own guide test under `src/docs/` rewritten to the member, plus the `examples/` file that uses it when one exists, compiled through `pnpm typecheck:consumers` against `dist`.

### S14 — saga (`./flow`)

- **Note.** none.
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/flow/index.ts`; declaring files `src/internal/flow/saga/` (index.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Old path deleted in this PR** (all 11 old names leave the barrel): `createSaga`, `initSaga`, `isAborted`, `isCommitted`, `isCompensationFailed`, `isSettled`, `SagaConfig`, `SagaPhase`, `SagaState`, `SagaStep`, `StepId`.
- **Codemod rows:** none; no consumer imports the old names. The codemod still carries the rows for the guides' sake only if a guide names them (none are consumer-facing).
- **Public consumers that break:** none.
- **First criterion fixture:** the concept's own guide test under `src/docs/` rewritten to the member, plus the `examples/` file that uses it when one exists, compiled through `pnpm typecheck:consumers` against `dist`.

### S15 — workflow (`./flow`)

- **Note.** none.
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/flow/index.ts`; declaring files `src/internal/flow/workflow/` (index.ts, route.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Guides and docs that name an old export** (1): `src/docs/reference/generate-reference.test.ts`.
- **Old path deleted in this PR:** all 31 old exports leave the barrel; 7 come back as members or types (listed in the dispositions file; types ride only where a member's signature names them), 0 are deleted, the rest become internal. Dispositions: `reports/2026-11-29-tea-one-export-dispositions.tsv`, rows where `concept_export` is `workflow`.
- **Codemod rows:** none; no consumer imports the old names. The codemod still carries the rows for the guides' sake only if a guide names them (none are consumer-facing).
- **Public consumers that break:** none.
- **First criterion fixture:** the concept's own guide test under `src/docs/` rewritten to the member, plus the `examples/` file that uses it when one exists, compiled through `pnpm typecheck:consumers` against `dist`.

### S16 — circuitBreaker (`./resilience`)

- **Note.** none.
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/resilience/index.ts`; declaring files `src/internal/resilience/circuit-breaker/` (index.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Old path deleted in this PR** (all 7 old names leave the barrel): `canPass`, `CircuitPolicy`, `CircuitState`, `defaultCircuitPolicy`, `initCircuit`, `onFailure`, `onSuccess`.
- **Codemod rows:** none; no consumer imports the old names. The codemod still carries the rows for the guides' sake only if a guide names them (none are consumer-facing).
- **Public consumers that break:** none.
- **First criterion fixture:** the concept's own guide test under `src/docs/` rewritten to the member, plus the `examples/` file that uses it when one exists, compiled through `pnpm typecheck:consumers` against `dist`.

### S17 — rateLimit (`./resilience`)

- **Note.** none.
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/resilience/index.ts`; declaring files `src/internal/resilience/rate-limit/` (index.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Guides and docs that name an old export** (21): `docs/explanation/durability-model.md`, `docs/explanation/errors-as-data.md`, `docs/explanation/export-tiers.md`, `docs/explanation/index.md`, `docs/explanation/pick-an-update-form.md`, `docs/explanation/retained-case-history.md`, `docs/how-to/ask-jev-a-typed-question.md`, `docs/how-to/deploy-an-agent-to-a-durable-object.md`, `docs/how-to/gate-a-refactor-on-parity.md`, `docs/how-to/handle-a-tool-failure.md`, `docs/how-to/index.md`, `docs/how-to/make-durable.md`, `docs/how-to/replay-in-a-test.md`, `docs/how-to/run-on-the-promise-engine.md`, and 7 more.
- **Old path deleted in this PR** (all 8 old names leave the barrel): `initBucket`, `initWindow`, `record`, `refill`, `remaining`, `SlidingWindow`, `TokenBucket`, `tryConsume`.
- **Codemod rows:** none; no consumer imports the old names. The codemod still carries the rows for the guides' sake only if a guide names them (none are consumer-facing).
- **Public consumers that break:** none.
- **First criterion fixture:** the concept's own guide test under `src/docs/` rewritten to the member, plus the `examples/` file that uses it when one exists, compiled through `pnpm typecheck:consumers` against `dist`.

### S18 — ttlCache (`./resilience`)

- **Note.** none.
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/resilience/index.ts`; declaring files `src/internal/resilience/cache/` (index.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Guides and docs that name an old export** (75): `AGENTS.md`, `README.md`, `docs/explanation/agents-sdk-coexistence.md`, `docs/explanation/cmd-or-sub.md`, `docs/explanation/durability-model.md`, `docs/explanation/errors-as-data.md`, `docs/explanation/export-tiers.md`, `docs/explanation/index.md`, `docs/explanation/pick-an-update-form.md`, `docs/explanation/retained-case-history.md`, `docs/explanation/what-bounds-a-run.md`, `docs/how-to/add-resilience.md`, `docs/how-to/ask-jev-a-typed-question.md`, `docs/how-to/bound-a-run.md`, and 61 more.
- **Old path deleted in this PR** (all 14 old names leave the barrel): `CacheEntry`, `CacheEvictionDeps`, `cacheEvictionSub`, `CacheEvictionSub`, `cacheEvictionSubscribe`, `cacheEvictMsg`, `CacheEvictMsg`, `evictExpired`, `get`, `has`, `initCache`, `remove`, `set`, `TtlCache`.
- **Codemod rows:** none; no consumer imports the old names. The codemod still carries the rows for the guides' sake only if a guide names them (none are consumer-facing).
- **Public consumers that break:** none.
- **First criterion fixture:** the concept's own guide test under `src/docs/` rewritten to the member, plus the `examples/` file that uses it when one exists, compiled through `pnpm typecheck:consumers` against `dist`.

### S19 — authedCall (`./resilience`)

- **Note.** none.
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/resilience/index.ts`; declaring files `src/internal/resilience/authed-call/` (index.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Guides and docs that name an old export** (1): `src/docs/doc-specifiers.test.ts`.
- **Old path deleted in this PR** (all 8 old names leave the barrel): `AuthedCall`, `AuthedCmd`, `AuthedConfig`, `AuthedState`, `createAuthedCall`, `liftAuthed`, `Unauthorized`, `UnauthorizedError`.
- **Codemod rows:** none; no consumer imports the old names. The codemod still carries the rows for the guides' sake only if a guide names them (none are consumer-facing).
- **Public consumers that break:** none.
- **First criterion fixture:** the concept's own guide test under `src/docs/` rewritten to the member, plus the `examples/` file that uses it when one exists, compiled through `pnpm typecheck:consumers` against `dist`.

### S20 — deadline (`./resilience`)

- **Note.** deletes the copies `./agent` re-exports
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/resilience/index.ts`; declaring files `src/internal/resilience/deadline/` (index.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Guides and docs that name an old export** (7): `AGENTS.md`, `docs/explanation/export-tiers.md`, `docs/how-to/deploy-an-agent-to-a-durable-object.md`, `docs/how-to/make-durable.md`, `docs/how-to/migrate-from-0-15.md`, `src/docs/agents/rules.ts`, `src/docs/how-to/make-durable.test.ts`.
- **Old path deleted in this PR** (all 15 old names leave the barrel): `ArmTimer`, `deadlineExceeded`, `DeadlineExceeded`, `deadlineMsgType`, `DeadlineMsgType`, `DeadlineOpts`, `deadlines`, `deadlinesSub`, `DeadlinesSub`, `deadlineSub`, `DeadlineSub`, `nextTimer`, `setTimeoutArmTimer`, `subscribeDeadline`, `subscribeWith`.
- **Codemod rows:** none; no consumer imports the old names. The codemod still carries the rows for the guides' sake only if a guide names them (none are consumer-facing).
- **Public consumers that break:** none.
- **First criterion fixture:** the concept's own guide test under `src/docs/` rewritten to the member, plus the `examples/` file that uses it when one exists, compiled through `pnpm typecheck:consumers` against `dist`.

### S21 — resilientCall (`./resilience`)

- **Note.** none.
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/resilience/index.ts`; declaring files `src/internal/resilience/resilient-call/` (index.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Guides and docs that name an old export** (6): `docs/how-to/ask-jev-a-typed-question.md`, `docs/how-to/hand-wire-a-resilient-call.md`, `docs/how-to/index.md`, `docs/how-to/migrate-from-0-15.md`, `src/docs/how-to/hand-wire-resilient-call.test.ts`, `src/docs/how-to/jev-ask.test.ts`.
- **Old path deleted in this PR** (all 28 old names leave the barrel): `CacheConfig`, `CallBudget`, `CallPhase`, `CircuitConfig`, `createResilientCall`, `DeadlineExceededError`, `DeadlineNameOf`, `DEFAULT_RESILIENT_NAME`, `DefaultResilientName`, `FailMsg`, `liftResilience`, `RateLimitConfig`, `ResilientCallDeadlineConfig`, `ResilientConfig`, `ResilientDeadlineType`, `ResilientErrType`, `ResilientOkType`, `ResilientRunType`, `ResilientState`, `ResilientTimerMsg`, `RunCmd`, `runCmdDef`, `RunCmdDef`, `RunErr`, `SettleMsg`, `SettleOutcome`, `SettleResult`, `SucceedMsg`.
- **Codemod rows:** none; no consumer imports the old names. The codemod still carries the rows for the guides' sake only if a guide names them (none are consumer-facing).
- **Public consumers that break:** none.
- **First criterion fixture:** the concept's own guide test under `src/docs/` rewritten to the member, plus the `examples/` file that uses it when one exists, compiled through `pnpm typecheck:consumers` against `dist`.

### S22 — throttle (`./timing`)

- **Note.** none.
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/timing/index.ts`; declaring files `src/internal/timing/throttle/` (index.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Guides and docs that name an old export** (1): `docs/explanation/export-tiers.md`.
- **Old path deleted in this PR** (all 2 old names leave the barrel): `throttle`, `Throttled`.
- **Codemod rows:** none; no consumer imports the old names. The codemod still carries the rows for the guides' sake only if a guide names them (none are consumer-facing).
- **Public consumers that break:** none.
- **First criterion fixture:** the concept's own guide test under `src/docs/` rewritten to the member, plus the `examples/` file that uses it when one exists, compiled through `pnpm typecheck:consumers` against `dist`.

### S23 — throttledInput (`./timing`)

- **Note.** none.
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/timing/index.ts`; declaring files `src/internal/resilience/deadline/` (index.ts); `src/internal/timing/throttled-input/` (index.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Guides and docs that name an old export** (47): `AGENTS.md`, `docs/explanation/agents-sdk-coexistence.md`, `docs/explanation/cmd-or-sub.md`, `docs/explanation/durability-model.md`, `docs/explanation/export-tiers.md`, `docs/explanation/retained-case-history.md`, `docs/explanation/what-bounds-a-run.md`, `docs/how-to/ask-jev-a-typed-question.md`, `docs/how-to/bound-a-run.md`, `docs/how-to/compose-two-battery-slices.md`, `docs/how-to/delegate-to-a-sub-agent.md`, `docs/how-to/deploy-an-agent-to-a-durable-object.md`, `docs/how-to/find-a-wrong-machine-with-a-law.md`, `docs/how-to/gate-a-refactor-on-parity.md`, and 33 more.
- **Old path deleted in this PR** (all 15 old names leave the barrel): `createThrottledInput`, `initThrottledInput`, `input`, `onFlush`, `PendingInput`, `subscribeThrottledInput`, `subsFor`, `ThrottledInput`, `ThrottledInputConfig`, `ThrottledInputKnob`, `ThrottledInputNoCache`, `throttledInputSettled`, `ThrottledInputSettled`, `ThrottledInputSub`, `ThrottledInputWithCache`.
- **Codemod rows** (1; 1 same): ADR rename table, rows whose new import names `throttledInput`.
- **Public consumers that break:** none. The census counts 1 consumer-used old names for this concept, so the codemod rows still apply to code outside the public repositories.
- **First criterion fixture (synthetic, written in the slice):** three files that import `createThrottledInput` from the old paths, one of them mixing the old and the new form. After the codemod all three compile against the new surface, a second run changes nothing, and the files' own assertions still pass.

### S24 — debounce (`./timing`)

- **Note.** deletes the `./flow` copy
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/timing/index.ts`; declaring files `src/internal/timing/debounce/` (index.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Guides and docs that name an old export** (1): `docs/explanation/export-tiers.md`.
- **Old path deleted in this PR** (all 2 old names leave the barrel): `debounce`, `Debounced`.
- **Codemod rows** (1; 1 same): ADR rename table, rows whose new import names `debounce`.
- **Public consumers that break:** none. The census counts 1 consumer-used old names for this concept, so the codemod rows still apply to code outside the public repositories.
- **First criterion fixture (synthetic, written in the slice):** three files that import `debounce` from the old paths, one of them mixing the old and the new form. After the codemod all three compile against the new surface, a second run changes nothing, and the files' own assertions still pass.

### S25 — idempotency (`./idempotency`)

- **Note.** none.
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/idempotency/index.ts`; declaring files `src/internal/idempotency/idempotency/` (index.ts); `src/internal/idempotency/idempotent-intake/` (index.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Guides and docs that name an old export** (8): `AGENTS.md`, `docs/how-to/compose-two-battery-slices.md`, `docs/how-to/keep-domain-state-in-the-model.md`, `docs/tutorial/build-a-durable-agent.md`, `src/docs/agents/rules.ts`, `src/docs/how-to/compose-slices.test.ts`, `src/docs/how-to/delegate-to-a-sub-agent.test.ts`, `src/docs/reference/typedoc-model.ts`.
- **Old path deleted in this PR** (all 16 old names leave the barrel): `createIntake`, `evictExpired`, `IdempotencyEntry`, `IdempotencyStore`, `initStore`, `IntakeCmd`, `IntakeConfig`, `IntakeEntry`, `IntakeProcessCmd`, `intakeProcessDef`, `IntakeReplayCmd`, `intakeReplayDef`, `IntakeState`, `recall`, `remember`, `seen`.
- **Codemod rows** (3; 3 val): ADR rename table, rows whose new import names `idempotency`.
- **Public consumers that break:** none. The census counts 3 consumer-used old names for this concept, so the codemod rows still apply to code outside the public repositories.
- **First criterion fixture (synthetic, written in the slice):** three files that import `initStore`, `recall`, `remember` from the old paths, one of them mixing the old and the new form. After the codemod all three compile against the new surface, a second run changes nothing, and the files' own assertions still pass.

### S26 — paginate (`./paginate`)

- **Note.** none.
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/paginate/index.ts`; declaring files `src/internal/paginate/iterate-pages/` (index.ts); `src/internal/paginate/paginated-walk/` (index.ts); `src/internal/paginate/paginator/` (index.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Guides and docs that name an old export** (40): `docs/explanation/agents-sdk-coexistence.md`, `docs/explanation/durability-model.md`, `docs/explanation/index.md`, `docs/explanation/retained-case-history.md`, `docs/explanation/what-bounds-a-run.md`, `docs/how-to/bound-a-run.md`, `docs/how-to/delegate-to-a-sub-agent.md`, `docs/how-to/deploy-an-agent-to-a-durable-object.md`, `docs/how-to/drive-from-react.md`, `docs/how-to/hand-wire-a-resilient-call.md`, `docs/how-to/handle-a-tool-failure.md`, `docs/how-to/index.md`, `docs/how-to/keep-domain-state-in-the-model.md`, `docs/how-to/make-durable.md`, and 26 more.
- **Old path deleted in this PR** (all 20 old names leave the barrel): `createPaginatedWalk`, `defaultPaginatorPolicy`, `drain`, `FetchPageCmd`, `initPaginator`, `isDone`, `iteratePages`, `IteratePagesConfig`, `liftWalk`, `PAGE_KEY`, `PageErrMsg`, `PageOkMsg`, `PaginatedWalkConfig`, `PaginatedWalkState`, `PaginatedWalkTimerMsg`, `PaginatorPolicy`, `PaginatorState`, `recordPage`, `resume`, `start`.
- **Codemod rows** (1; 1 same): ADR rename table, rows whose new import names `paginate`.
- **Public consumers that break:** none. The census counts 1 consumer-used old names for this concept, so the codemod rows still apply to code outside the public repositories.
- **First criterion fixture (synthetic, written in the slice):** three files that import `iteratePages` from the old paths, one of them mixing the old and the new form. After the codemod all three compile against the new surface, a second run changes nothing, and the files' own assertions still pass.

### S27 — devtools (`./devtools`)

- **Note.** none.
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/devtools/index.ts`; declaring files `src/devtools/` (msg-log.tsx, state-diff-view.tsx, state-diff.ts, state-inspector.tsx, use-msg-history.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Old path deleted in this PR** (all 11 old names leave the barrel): `diffState`, `formatDiff`, `MsgLog`, `MsgLogEntry`, `MsgLogProps`, `StateChange`, `StateDiff`, `StateDiffProps`, `StateInspector`, `StateInspectorProps`, `useMsgHistory`.
- **Codemod rows** (3; 3 val): ADR rename table, rows whose new import names `devtools`.
- **Public consumers that break:** none. The census counts 3 consumer-used old names for this concept, so the codemod rows still apply to code outside the public repositories.
- **First criterion fixture (synthetic, written in the slice):** three files that import `MsgLog`, `StateDiff`, `StateInspector` from the old paths, one of them mixing the old and the new form. After the codemod all three compile against the new surface, a second run changes nothing, and the files' own assertions still pass.

### S28 — compose (`.`)

- **Note.** `liftSlice` and `readInOrder` are consumer-used; every battery slice after this one lifts through it
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/index.ts`; declaring files `src/compose/` (index.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Guides and docs that name an old export** (5): `docs/how-to/ask-jev-a-typed-question.md`, `docs/how-to/compose-two-battery-slices.md`, `docs/how-to/index.md`, `src/docs/how-to/compose-slices.test.ts`, `src/docs/how-to/jev-ask.test.ts`.
- **Old path deleted in this PR** (all 3 old names leave the barrel): `liftSlice`, `readInOrder`, `ReadStep`.
- **Codemod rows** (3; 1 type, 2 val): ADR rename table, rows whose new import names `compose`.
- **Public consumers that break:** none. The census counts 3 consumer-used old names for this concept, so the codemod rows still apply to code outside the public repositories.
- **First criterion fixture (synthetic, written in the slice):** three files that import `liftSlice`, `readInOrder`, `ReadStep` from the old paths, one of them mixing the old and the new form. After the codemod all three compile against the new surface, a second run changes nothing, and the files' own assertions still pass.

### S29 — parity (`./parity`)

- **Note.** `Trace` and `RecorderOptions` point at the recorder's
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/parity/index.ts`; declaring files `src/parity/` (index.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Guides and docs that name an old export** (3): `docs/how-to/gate-a-refactor-on-parity.md`, `docs/how-to/index.md`, `docs/how-to/replay-in-a-test.md`.
- **Old path deleted in this PR** (all 6 old names leave the barrel): `goldenReplay`, `normalizeForParity`, `parityEqual`, `ParitySchema`, `Recording`, `recordRun`.
- **Codemod rows** (5; 1 type, 4 val): ADR rename table, rows whose new import names `parity`.
- **Public consumers that break:** none. The census counts 5 consumer-used old names for this concept, so the codemod rows still apply to code outside the public repositories.
- **First criterion fixture (synthetic, written in the slice):** three files that import `goldenReplay`, `normalizeForParity`, `parityEqual`, `Recording`, `recordRun` from the old paths, one of them mixing the old and the new form. After the codemod all three compile against the new surface, a second run changes nothing, and the files' own assertions still pass.

### S30 — traceAgent (`./otel`)

- **Note.** none.
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/otel/index.ts`; declaring files `src/otel/` (index.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Guides and docs that name an old export** (4): `docs/how-to/index.md`, `docs/how-to/trace-an-agent-run-in-langfuse.md`, `src/docs/how-to/trace-in-langfuse.test.ts`, `src/docs/reference/generate-reference.ts`.
- **Old path deleted in this PR** (all 8 old names leave the barrel): `AgentEventSource`, `agentSpans`, `AgentSpans`, `maskBase64DataUris`, `runTraceId`, `SpanMask`, `traceAgent`, `TraceAgentOptions`.
- **Codemod rows** (5; 2 type, 3 val): ADR rename table, rows whose new import names `traceAgent`.
- **Public consumers that break:** tea-fabrika (5 files).
- **First criterion fixture:** tea-fabrika: `packages/fabrika/src/agents/acp/program.ts`; tea-fabrika: `packages/fabrika/src/agents/trace/agent.ts`.

### S31 — runToTerminal (`./flow`)

- **Note.** none.
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/flow/index.ts`; declaring files `src/internal/flow/await-terminal/` (index.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Guides and docs that name an old export** (1): `docs/how-to/turn-a-lifecycle-into-a-machine.md`.
- **Old path deleted in this PR** (all 4 old names leave the barrel): `awaitTerminal`, `AwaitTerminalOptions`, `runToTerminal`, `TerminalTimeoutError`.
- **Codemod rows** (2; 1 err, 1 same): ADR rename table, rows whose new import names `runToTerminal`.
- **Public consumers that break:** none. The census counts 2 consumer-used old names for this concept, so the codemod rows still apply to code outside the public repositories.
- **First criterion fixture (synthetic, written in the slice):** three files that import `runToTerminal`, `TerminalTimeoutError` from the old paths, one of them mixing the old and the new form. After the codemod all three compile against the new surface, a second run changes nothing, and the files' own assertions still pass.

### S32 — jev (`./jev`)

- **Note.** largest battery rename: 60 types lose the `Jev` prefix
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/jev/index.ts`; declaring files `src/internal/jev/ask/` (index.ts); `src/internal/jev/classify-batch/` (index.ts); `src/internal/jev/protocol/` (index.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Guides and docs that name an old export** (2): `docs/how-to/ask-jev-a-typed-question.md`, `src/docs/how-to/jev-ask.test.ts`.
- **Old path deleted in this PR:** all 61 old exports leave the barrel; 30 come back as members or types (listed in the dispositions file; types ride only where a member's signature names them), 0 are deleted, the rest become internal. Dispositions: `reports/2026-11-29-tea-one-export-dispositions.tsv`, rows where `concept_export` is `jev`.
- **Codemod rows** (21; 14 type, 7 val): ADR rename table, rows whose new import names `jev`.
- **Public consumers that break:** demlik's other packages (42 files); tea-fabrika (5 files).
- **First criterion fixture:** demlik's other packages: `packages/backlog-sweep/src/jev.ts`; demlik's other packages: `packages/backlog-sweep/src/run.ts`; tea-fabrika: `packages/pipeline/src/jev-live.test.ts`.

### S33 — tokenRefresh (`./resilience`)

- **Note.** none.
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/resilience/index.ts`; declaring files `src/internal/resilience/token-refresh/` (index.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Guides and docs that name an old export** (1): `docs/how-to/bound-a-run.md`.
- **Old path deleted in this PR** (all 12 old names leave the barrel): `createTokenRefresh`, `initTokenRefresh`, `refreshToken`, `refreshTokenCmd`, `RefreshTokenCmd`, `Token`, `TokenRefresh`, `TokenRefreshConfig`, `TokenRefreshedMsg`, `TokenRefreshFailedMsg`, `TokenRefreshMsg`, `TokenState`.
- **Codemod rows** (2; 1 same, 1 type): ADR rename table, rows whose new import names `tokenRefresh`.
- **Public consumers that break:** none. The census counts 2 consumer-used old names for this concept, so the codemod rows still apply to code outside the public repositories.
- **First criterion fixture (synthetic, written in the slice):** three files that import `createTokenRefresh`, `TokenState` from the old paths, one of them mixing the old and the new form. After the codemod all three compile against the new surface, a second run changes nothing, and the files' own assertions still pass.

### S34 — retry (`./resilience`, closes `./retry-backoff`)

- **Note.** `./retry-backoff` leaves `package.json`, `tsup.config.ts`, MAINTAINING.md and `src/public-subpaths.test.ts`
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/resilience/index.ts`; declaring files `src/internal/resilience/retry-to-success/` (index.ts); `src/retry-backoff/` (index.ts); their colocated `*.test.ts` and `*.test-d.ts`; the subpath's `package.json` `exports` key, `tsup.config.ts` entry, MAINTAINING.md row and `src/public-subpaths.test.ts` line.
- **Guides and docs that name an old export** (4): `docs/how-to/add-resilience.md`, `docs/how-to/handle-a-tool-failure.md`, `src/docs/doc-specifiers.test.ts`, `src/docs/how-to/add-resilience.test.ts`.
- **Old path deleted in this PR** (all 25 old names leave the barrel): `AnyRetryPolicy`, `asRng`, `BackoffCurve`, `backoffDelay`, `CountBound`, `defaultRetryPolicy`, `defaultRng`, `DurationBound`, `DurationRetryPolicy`, `initRetry`, `Jitter`, `nextDelayMs`, `recordFailure`, `RetryBudget`, `retryElapsedMs`, `RetryPolicy`, `RetryState`, `Rng`, `shouldRetry`, `TimedRetryState`, `Unbounded`, `UnboundedRetryPolicy`, `RetryExhaustedError`, `retryToSuccess`, `RetryToSuccessOptions`.
- **Codemod rows** (16; 1 err, 1 same, 6 type, 8 val): ADR rename table, rows whose new import names `retry`.
- **Public consumers that break:** tea-fabrika (5 files); demlik's other packages (2 files).
- **First criterion fixture:** tea-fabrika: `apps/fabrika/src/main.ts`; tea-fabrika: `apps/fabrika/src/reconnect.laws.test.ts`; demlik's other packages: `packages/backlog-sweep/src/jev.ts`.

### S35 — recorder (`./persistence`)

- **Note.** none.
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/persistence/index.ts`; declaring files `src/internal/persistence/recorder/` (index.ts); `src/internal/persistence/trace-replay/` (index.ts); `src/internal/persistence/write-trace/` (index.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Guides and docs that name an old export** (14): `AGENTS.md`, `docs/explanation/durability-model.md`, `docs/how-to/gate-a-refactor-on-parity.md`, `docs/how-to/index.md`, `docs/how-to/keep-domain-state-in-the-model.md`, `docs/how-to/make-durable.md`, `docs/how-to/replay-in-a-test.md`, `docs/how-to/run-on-the-promise-engine.md`, `docs/how-to/trace-an-agent-run-in-langfuse.md`, `src/docs/how-to/every-cell-reached.ts`, `src/docs/how-to/make-durable.test.ts`, `src/docs/how-to/replay-in-a-test.test.ts`, `src/docs/how-to/test-a-machine-with-drive.test.ts`, `src/docs/how-to/trace-in-langfuse.test.ts`.
- **Old path deleted in this PR** (all 18 old names leave the barrel): `breadcrumbsFromTrace`, `BreadcrumbsOptions`, `deepEqual`, `parseJSONL`, `recorder`, `Recorder`, `RecorderOptions`, `ReplayResult`, `replayStoredTrace`, `replayTrace`, `Trace`, `traceAttachment`, `TraceAttachment`, `TraceBreadcrumb`, `TraceStep`, `writeTrace`, `RecorderOptions`, `Trace`.
- **Codemod rows** (10; 1 same, 4 type, 5 val): ADR rename table, rows whose new import names `recorder`.
- **Public consumers that break:** none. The census counts 10 consumer-used old names for this concept, so the codemod rows still apply to code outside the public repositories.
- **First criterion fixture (synthetic, written in the slice):** three files that import `parseJSONL`, `recorder`, `Recorder`, `ReplayResult`, `replayStoredTrace` from the old paths, one of them mixing the old and the new form. After the codemod all three compile against the new surface, a second run changes nothing, and the files' own assertions still pass.

### S36 — runToken (`./do`)

- **Note.** none.
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/do/index.ts`; declaring files `src/do/` (step-host.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Guides and docs that name an old export** (1): `docs/explanation/agents-sdk-coexistence.md`.
- **Old path deleted in this PR** (all 2 old names leave the barrel): `constantTimeEqual`, `mintRunToken`.
- **Codemod rows** (2; 2 val): ADR rename table, rows whose new import names `runToken`.
- **Public consumers that break:** none. The census counts 2 consumer-used old names for this concept, so the codemod rows still apply to code outside the public repositories.
- **First criterion fixture (synthetic, written in the slice):** three files that import `constantTimeEqual`, `mintRunToken` from the old paths, one of them mixing the old and the new form. After the codemod all three compile against the new surface, a second run changes nothing, and the files' own assertions still pass.

### S37 — sseHub (`./do`)

- **Note.** none.
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/do/index.ts`; declaring files `src/do/` (sse.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Guides and docs that name an old export** (1): `docs/explanation/agents-sdk-coexistence.md`.
- **Old path deleted in this PR** (all 8 old names leave the barrel): `SseFrame`, `SseFrameError`, `sseFromAgentEvents`, `sseHub`, `SseHub`, `SseHubOptions`, `sseProjection`, `SseStreamHub`.
- **Codemod rows** (1; 1 same): ADR rename table, rows whose new import names `sseHub`.
- **Public consumers that break:** none. The census counts 1 consumer-used old names for this concept, so the codemod rows still apply to code outside the public repositories.
- **First criterion fixture (synthetic, written in the slice):** three files that import `sseHub` from the old paths, one of them mixing the old and the new form. After the codemod all three compile against the new surface, a second run changes nothing, and the files' own assertions still pass.

### S38 — projection (`./do`)

- **Note.** none.
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/do/index.ts`; declaring files `src/do/` (projection.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Guides and docs that name an old export** (1): `docs/explanation/agents-sdk-coexistence.md`.
- **Old path deleted in this PR** (all 12 old names leave the barrel): `driveProjections`, `Projection`, `ProjectionErrorContext`, `ProjectionId`, `projectionIdString`, `ProjectionOnError`, `projectionRegistry`, `ProjectionRegistry`, `ProjectionRunner`, `ProjectionUpdate`, `rebuildProjection`, `runProjection`.
- **Codemod rows** (1; 1 val): ADR rename table, rows whose new import names `projection`.
- **Public consumers that break:** none. The census counts 1 consumer-used old names for this concept, so the codemod rows still apply to code outside the public repositories.
- **First criterion fixture (synthetic, written in the slice):** three files that import `runProjection` from the old paths, one of them mixing the old and the new form. After the codemod all three compile against the new surface, a second run changes nothing, and the files' own assertions still pass.

### S39 — stepHost (`./do`)

- **Note.** deletes `durableCommandCarrier` and `durableDeferredGateway` here; the recorder types they take go with the owed ledger in S43
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/do/index.ts`; declaring files `src/do/` (deferred-gateway.ts, step-host.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Guides and docs that name an old export** (4): `docs/explanation/agents-sdk-coexistence.md`, `docs/how-to/add-resilience.md`, `docs/how-to/deploy-an-agent-to-a-durable-object.md`, `docs/how-to/replay-in-a-test.md`.
- **Old path deleted in this PR:** all 31 old exports leave the barrel; 15 come back as members or types (listed in the dispositions file; types ride only where a member's signature names them), 4 are deleted, the rest become internal. Dispositions: `reports/2026-11-29-tea-one-export-dispositions.tsv`, rows where `concept_export` is `stepHost`.
- **Codemod rows** (13; 1 same, 10 type, 2 val): ADR rename table, rows whose new import names `stepHost`.
- **Public consumers that break:** none. The census counts 13 consumer-used old names for this concept, so the codemod rows still apply to code outside the public repositories.
- **First criterion fixture (synthetic, written in the slice):** three files that import `AlarmStorage`, `deferredGateway`, `DeferredStepResponse`, `ExecuteStep`, `NextStep` from the old paths, one of them mixing the old and the new form. After the codemod all three compile against the new surface, a second run changes nothing, and the files' own assertions still pass.

### S40 — doStore (`./do`)

- **Note.** none.
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/do/index.ts`; declaring files `src/do/` (event-sourced-store.ts, index.ts, recording-frames.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Guides and docs that name an old export** (14): `README.md`, `docs/explanation/agents-sdk-coexistence.md`, `docs/explanation/durability-model.md`, `docs/how-to/delegate-to-a-sub-agent.md`, `docs/how-to/deploy-an-agent-to-a-durable-object.md`, `docs/how-to/index.md`, `docs/how-to/keep-domain-state-in-the-model.md`, `docs/how-to/make-durable.md`, `docs/how-to/migrate-from-0-15.md`, `docs/how-to/replay-in-a-test.md`, `docs/how-to/run-on-the-promise-engine.md`, `docs/how-to/turn-a-lifecycle-into-a-machine.md`, `src/docs/how-to/delegate-to-a-sub-agent.test.ts`, `src/docs/how-to/replay-in-a-test.test.ts`.
- **Old path deleted in this PR** (all 27 old names leave the barrel): `doEventLogReader`, `doEventSourcedStore`, `doStore`, `DoStoreOptions`, `EventLogHead`, `EventLogRange`, `EventLogReader`, `EventLogReaderOptions`, `EventSourcedOptions`, `EventSourcedStore`, `EvidenceEncoding`, `FrameEvidence`, `FrameReadOptions`, `FrameRefusal`, `LogFormat`, `PersistedEvent`, `readTrace`, `RecordedTrace`, `RecordingBreak`, `RecordingUnavailableError`, `RestoreAttempt`, `RestoreInterruptedError`, `StoredEvent`, `StoredEventRange`, `StoredEventRefusal`, `StoredFrame`, `TraceUnavailableReason`.
- **Codemod rows** (11; 1 err, 8 type, 2 val): ADR rename table, rows whose new import names `doStore`.
- **Public consumers that break:** none. The census counts 11 consumer-used old names for this concept, so the codemod rows still apply to code outside the public repositories.
- **First criterion fixture (synthetic, written in the slice):** three files that import `doEventLogReader`, `doEventSourcedStore`, `EventLogHead`, `EventLogReader`, `EventSourcedStore` from the old paths, one of them mixing the old and the new form. After the codemod all three compile against the new surface, a second run changes nothing, and the files' own assertions still pass.

### S41 — agentHost (`./do`)

- **Note.** deletes `bootResume`, `autoBoot`, `reissueSurvivingEffects` and `ResumePort` here (all of `src/do/resume.ts`); the ledger they fed goes in S43
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/do/index.ts`; declaring files `src/do/` (agent-host.ts, host-lifecycle.ts, resume.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Guides and docs that name an old export** (6): `docs/explanation/agents-sdk-coexistence.md`, `docs/explanation/durability-model.md`, `docs/how-to/deploy-an-agent-to-a-durable-object.md`, `docs/how-to/make-durable.md`, `docs/how-to/migrate-from-0-15.md`, `docs/how-to/trace-an-agent-run-in-langfuse.md`.
- **Old path deleted in this PR** (all 10 old names leave the barrel): `AgentHost`, `AgentHostConfig`, `AgentHostWiring`, `agentIsResumable`, `autoBoot`, `bootResume`, `createAgentHost`, `HostOverlapError`, `reissueSurvivingEffects`, `ResumePort`.
- **Codemod rows** (2; 1 same, 1 type): ADR rename table, rows whose new import names `agentHost`.
- **Public consumers that break:** none. The census counts 2 consumer-used old names for this concept, so the codemod rows still apply to code outside the public repositories.
- **First criterion fixture (synthetic, written in the slice):** three files that import `AgentHost`, `createAgentHost` from the old paths, one of them mixing the old and the new form. After the codemod all three compile against the new surface, a second run changes nothing, and the files' own assertions still pass.

### S42 — node (`./node`)

- **Note.** touches `src/node/index.ts`, which the unmerged branch rewrites (199 lines)
- **Waits on.** `can/tea-bounded-log-store`
- **Files touched** (`packages/tea/`): barrels `src/node/index.ts`; declaring files `src/node/` (file-lock.ts, index.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Guides and docs that name an old export** (17): `README.md`, `docs/explanation/durability-model.md`, `docs/explanation/export-tiers.md`, `docs/explanation/retained-case-history.md`, `docs/how-to/delegate-to-a-sub-agent.md`, `docs/how-to/deploy-an-agent-to-a-durable-object.md`, `docs/how-to/keep-domain-state-in-the-model.md`, `docs/how-to/make-durable.md`, `docs/how-to/migrate-a-saved-state.md`, `docs/how-to/migrate-from-0-15.md`, `docs/how-to/reopen-a-retained-case.md`, `docs/how-to/restore-or-refuse.md`, `docs/tutorial/build-a-durable-agent.md`, `docs/tutorial/index.md`, and 3 more.
- **Old path deleted in this PR** (all 20 old names leave the barrel): `fileJournal`, `FileLockBlock`, `FileLockTimeoutError`, `fileStore`, `FileStoreOptions`, `NodeSignalDeps`, `NodeSignalSub`, `NodeSub`, `nodeSubscribe`, `NodeSubscribeBase`, `NodeSubscribeCtx`, `NodeSubscribeOpts`, `NodeSubscribeWithWs`, `NodeTimerDeps`, `NodeTimerSub`, `NodeWsDeps`, `NodeWsHandlers`, `NodeWsRegistry`, `NodeWsSub`, `sendToWebSocket`.
- **Codemod rows** (1; 1 val): ADR rename table, rows whose new import names `node`.
- **Public consumers that break:** phoenix (1 files).
- **First criterion fixture:** phoenix: `packages/tuval/src/durability/stores.ts`.

### S43 — idempotentEffect, and the owed ledger deleted (`.`, `./do`, `./flow`)

- **Note.** touches `src/internal/persistence/durable-log/*`
- **Waits on.** `can/tea-bounded-log-store`
- **Files touched** (`packages/tea/`): barrels `src/index.ts`; declaring files `src/internal/persistence/durable-log/` (durable-effects.ts, idempotent-effect.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Guides and docs that name an old export** (2): `docs/explanation/agents-sdk-coexistence.md`, `docs/explanation/durability-model.md`.
- **Old path deleted in this PR:** all 52 old exports leave the barrel; 14 come back as members or types (listed in the dispositions file; types ride only where a member's signature names them), 26 are deleted, the rest become internal. Dispositions: `reports/2026-11-29-tea-one-export-dispositions.tsv`, rows where `concept_export` is `idempotentEffect`.
- **Codemod rows** (6; 2 same, 2 type, 2 val): ADR rename table, rows whose new import names `idempotentEffect`.
- **Public consumers that break:** none. The census counts 6 consumer-used old names for this concept, so the codemod rows still apply to code outside the public repositories.
- **First criterion fixture (synthetic, written in the slice):** three files that import `appliedEffects`, `AppliedEffectsGuard`, `idempotentEffect`, `appliedEffects`, `AppliedEffectsGuard` from the old paths, one of them mixing the old and the new form. After the codemod all three compile against the new surface, a second run changes nothing, and the files' own assertions still pass.

### S44 — Store (`.`, closes `./mem`)

- **Note.** moves `eventSourced`, `row`, `memoryStore`, `memoryJournal` onto the port; touches `runtime-types.ts` and `log-store.ts`
- **Waits on.** `can/tea-bounded-log-store`
- **Files touched** (`packages/tea/`): barrels `src/index.ts`; declaring files `src/internal/persistence/durable-log/` (format.ts); `src/internal/persistence/` (log-store.ts); `src/internal/persistence/row-store/` (index.ts); `src/mem/` (index.ts); `src/persistence/` (index.ts); `src/` (runtime-types.ts); their colocated `*.test.ts` and `*.test-d.ts`; the subpath's `package.json` `exports` key, `tsup.config.ts` entry, MAINTAINING.md row and `src/public-subpaths.test.ts` line.
- **Guides and docs that name an old export** (38): `AGENTS.md`, `README.md`, `docs/explanation/agents-sdk-coexistence.md`, `docs/explanation/durability-model.md`, `docs/explanation/errors-as-data.md`, `docs/explanation/export-tiers.md`, `docs/explanation/index.md`, `docs/explanation/retained-case-history.md`, `docs/how-to/bound-a-run.md`, `docs/how-to/delegate-to-a-sub-agent.md`, `docs/how-to/deploy-an-agent-to-a-durable-object.md`, `docs/how-to/drive-from-react.md`, `docs/how-to/find-a-wrong-machine-with-a-law.md`, `docs/how-to/gate-a-refactor-on-parity.md`, and 24 more.
- **Old path deleted in this PR:** all 45 old exports leave the barrel; 24 come back as members or types (listed in the dispositions file; types ride only where a member's signature names them), 0 are deleted, the rest become internal. Dispositions: `reports/2026-11-29-tea-one-export-dispositions.tsv`, rows where `concept_export` is `Store`.
- **Codemod rows** (13; 3 err, 1 same, 3 type, 6 val): ADR rename table, rows whose new import names `Store`.
- **Public consumers that break:** tea-fabrika (8 files); phoenix (6 files).
- **First criterion fixture:** tea-fabrika: `apps/fabrika/src/main.ts`; tea-fabrika: `kalfa/program/src/Program.test-support.ts`; phoenix: `apps/tuval/src/durability/desk-state.ts`.

### S45 — definePort (`.`)

- **Note.** none.
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/index.ts`; declaring files `src/pure/` (core.ts); `src/` (runtime-types.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Guides and docs that name an old export** (1): `docs/explanation/errors-as-data.md`.
- **Old path deleted in this PR** (all 4 old names leave the barrel): `definePort`, `Port`, `PortEmitter`, `PortNameCollisionError`.
- **Codemod rows** (1; 1 type): ADR rename table, rows whose new import names `definePort`.
- **Public consumers that break:** none. The census counts 1 consumer-used old names for this concept, so the codemod rows still apply to code outside the public repositories.
- **First criterion fixture (synthetic, written in the slice):** three files that import `PortEmitter` from the old paths, one of them mixing the old and the new form. After the codemod all three compile against the new surface, a second run changes nothing, and the files' own assertions still pass.

### S46 — Sub (`.`)

- **Note.** `fromPort` becomes `Sub.port`
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/index.ts`; declaring files `src/pure/` (core.ts); `src/subs/` (define-listener.ts, from-broadcast-channel.ts, from-event-source.ts, from-event-target.ts, from-interval.ts, from-port.ts, from-reconnecting-web-socket.ts, from-timeout.ts, from-web-socket.ts, managed-resource.ts, transport.ts, types.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Guides and docs that name an old export** (18): `AGENTS.md`, `README.md`, `docs/explanation/cmd-or-sub.md`, `docs/explanation/durability-model.md`, `docs/explanation/index.md`, `docs/how-to/drive-from-react.md`, `docs/how-to/gate-a-refactor-on-parity.md`, `docs/how-to/index.md`, `docs/how-to/make-durable.md`, `docs/how-to/migrate-from-0-15.md`, `docs/how-to/run-many-machines.md`, `docs/how-to/run-on-the-effect-engine.md`, `docs/how-to/run-on-the-promise-engine.md`, `docs/tutorial/add-your-first-effect.md`, and 4 more.
- **Old path deleted in this PR:** all 43 old exports leave the barrel; 23 come back as members or types (listed in the dispositions file; types ride only where a member's signature names them), 0 are deleted, the rest become internal. Dispositions: `reports/2026-11-29-tea-one-export-dispositions.tsv`, rows where `concept_export` is `Sub`.
- **Codemod rows** (14; 1 same, 8 type, 5 val): ADR rename table, rows whose new import names `Sub`.
- **Public consumers that break:** tea-fabrika (66 files); phoenix (12 files); demlik's other packages (1 files).
- **First criterion fixture:** tea-fabrika: `apps/fabrika/src/asks.ts`; tea-fabrika: `apps/fabrika/src/reconnect.laws.test.ts`; phoenix: `apps/tuval/src/demo/counter.ts`.

### S47 — defineMachine (`.`)

- **Note.** closes #950 and #958 for the machines it builds; the public `defineMachine` is composed from the internal one so `src/effect/**` compiles unchanged and `Machine.make` keeps its shape; waits only because `defineMachine` lives in `src/runtime-types.ts`, which the unmerged branch edits
- **Waits on.** `can/tea-bounded-log-store`
- **Files touched** (`packages/tea/`): barrels `src/index.ts`; declaring files `src/pbt/runners/` (replay-fold.ts); `src/pure/` (core.ts); `src/` (runtime-types.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Guides and docs that name an old export** (51): `AGENTS.md`, `README.md`, `docs/explanation/cmd-or-sub.md`, `docs/explanation/durability-model.md`, `docs/explanation/errors-as-data.md`, `docs/explanation/export-tiers.md`, `docs/explanation/index.md`, `docs/explanation/pick-an-update-form.md`, `docs/explanation/what-bounds-a-run.md`, `docs/how-to/add-resilience.md`, `docs/how-to/ask-jev-a-typed-question.md`, `docs/how-to/bound-a-run.md`, `docs/how-to/compose-two-battery-slices.md`, `docs/how-to/drive-from-react.md`, and 37 more.
- **Old path deleted in this PR:** all 35 old exports leave the barrel; 28 come back as members or types (listed in the dispositions file; types ride only where a member's signature names them), 1 are deleted, the rest become internal. Dispositions: `reports/2026-11-29-tea-one-export-dispositions.tsv`, rows where `concept_export` is `defineMachine`.
- **Codemod rows** (24; 1 err, 1 same, 7 type, 3 val, 12 verb): ADR rename table, rows whose new import names `defineMachine`.
- **Public consumers that break:** tea-fabrika (220 files); phoenix (60 files); demlik's other packages (2 files).
- **First criterion fixture:** tea-fabrika: `apps/fabrika/shots.ts`; tea-fabrika: `apps/fabrika/src/asks.ask-desk.test.ts`; phoenix: `apps/tuval/src/ai-agent/ai-agent-ports.unit.test.ts`.
- **Stamp in place.** Stamp the verbs non-enumerably on the object `defineMachine` is given, the way `__form` is stamped, and return that same object. `Machine.make` in `src/effect/machine.ts` calls `defineMachine` on its own object and returns that object, so stamping in place gives Effect machines the verbs at run time without touching `./effect`. Mechanism row: a machine from `Machine.make` has a working `apply` at run time, asserted in a test under `src/` outside `src/effect/**`.
- **Effect return type, in this slice.** Change `Machine.make`'s return type in `src/effect/machine.ts` to the verb-bearing type `defineMachine` returns. That is one line, the only edit under `src/effect/**` in the whole plan, and the owner authorised it. Mechanism row: `machine.apply(state, msg)` on a `Machine.make` machine refuses a Msg the machine does not declare at compile time (`@ts-expect-error`), and the Effect lane's tests pass unchanged. Closes #950 for both builders.
- **One clear error per wrong cell.** The overloads of `defineMachine` hide the real error. In P0's test, a cell whose State field could not hold `m.error._tag` (it was missing `"malformed_result"`) was reported as `'idle' does not exist in type 'Reducer<State, { _tag: "payment_timed_out"; }, never>'`, which is the last overload's complaint, not the cell's. 5 of 6 agents hit it. This slice collapses the overloads so that a mismatched cell is reported at that cell, with the State and Msg it expected. Mechanism row: the same mistake, compiled, names the `charge_card_err` cell and `"malformed_result"`.

### S48 — law (`.`)

- **Note.** deletes the copies on `./pbt`; `./testing/effect` keeps its own, untouched; needs `machine.trace` from S47
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/index.ts`; declaring files `src/pbt/` (laws.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Guides and docs that name an old export** (1): `docs/how-to/find-a-wrong-machine-with-a-law.md`.
- **Old path deleted in this PR** (all 4 old names leave the barrel): `LawBreak`, `lawInvariant`, `lawTerminates`, `lawTrace`.
- **Codemod rows:** none; no consumer imports the old names. The codemod still carries the rows for the guides' sake only if a guide names them (none are consumer-facing).
- **Public consumers that break:** none.
- **First criterion fixture:** the concept's own guide test under `src/docs/` rewritten to the member, plus the `examples/` file that uses it when one exists, compiled through `pnpm typecheck:consumers` against `dist`.

### S49 — property (`./pbt`)

- **Note.** needs S47 and S48
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/pbt/index.ts`; declaring files `src/pbt/arbitraries/` (ctx.ts, msg.ts, sequence.ts); `src/pbt/runners/` (msg-tally.ts, property.ts); `src/pbt/util/` (msg-keys.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Guides and docs that name an old export** (1): `docs/how-to/find-a-wrong-machine-with-a-law.md`.
- **Old path deleted in this PR** (all 17 old names leave the barrel): `AnswerCell`, `arbConstantMsg`, `arbGuidedSequence`, `arbMsg`, `arbMsgSequence`, `arbRecordMsg`, `GuidedCells`, `MsgArbitraryTable`, `MsgCount`, `msgTypeKeys`, `PropertyFailure`, `propertyInvariant`, `PropertyOpts`, `PropertyRun`, `propertyTerminates`, `propertyTrace`, `stubCtxThrowingProxy`.
- **Codemod rows** (9; 1 type, 8 val): ADR rename table, rows whose new import names `property`.
- **Public consumers that break:** tea-fabrika (75 files).
- **First criterion fixture:** tea-fabrika: `.github/ci/l11-machine.test.ts`; tea-fabrika: `.github/ci/plant-machine.test.ts`.

### S50 — testMachine (`./testing`)

- **Note.** needs S47
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/testing/index.ts`; declaring files `src/testing/` (assertions.ts, bind-machine.ts, expect-replay-deterministic.ts, noop-runtime.ts, state-factory.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Guides and docs that name an old export** (38): `AGENTS.md`, `README.md`, `docs/explanation/agents-sdk-coexistence.md`, `docs/explanation/cmd-or-sub.md`, `docs/how-to/add-resilience.md`, `docs/how-to/ask-jev-a-typed-question.md`, `docs/how-to/bound-a-run.md`, `docs/how-to/compose-two-battery-slices.md`, `docs/how-to/delegate-to-a-sub-agent.md`, `docs/how-to/deploy-an-agent-to-a-durable-object.md`, `docs/how-to/drive-from-react.md`, `docs/how-to/find-a-wrong-machine-with-a-law.md`, `docs/how-to/gate-a-refactor-on-parity.md`, `docs/how-to/hand-wire-a-resilient-call.md`, and 24 more.
- **Old path deleted in this PR** (all 13 old names leave the barrel): `bindMachine`, `BoundMachine`, `expectActiveSubs`, `expectCmdEmitted`, `expectCmdSequence`, `expectFinalState`, `expectReplayDeterministic`, `noopRuntime`, `ReplayOpts`, `stateFactory`, `StateFactoryAPI`, `StateFactoryDefaults`, `step`.
- **Codemod rows** (2; 2 verb): ADR rename table, rows whose new import names `testMachine`.
- **Public consumers that break:** tea-fabrika (2 files).
- **First criterion fixture:** tea-fabrika: `.github/ci/l11-machine.test.ts`; tea-fabrika: `.github/ci/plant-machine.test.ts`.

### S51 — drive (`./testing/promise`)

- **Note.** none.
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/testing/promise/index.ts`; declaring files `src/testing/` (drive-loop.ts); `src/testing/promise/` (drive.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Guides and docs that name an old export** (23): `AGENTS.md`, `README.md`, `docs/how-to/ask-jev-a-typed-question.md`, `docs/how-to/find-a-wrong-machine-with-a-law.md`, `docs/how-to/ignore-a-late-answer.md`, `docs/how-to/index.md`, `docs/how-to/make-durable.md`, `docs/how-to/migrate-from-0-15.md`, `docs/how-to/replay-in-a-test.md`, `docs/how-to/run-on-the-effect-engine.md`, `docs/how-to/run-on-the-promise-engine.md`, `docs/how-to/show-a-run-in-progress.md`, `docs/how-to/test-a-machine-with-drive.md`, `docs/how-to/trace-an-agent-run-in-langfuse.md`, and 9 more.
- **Old path deleted in this PR** (all 9 old names leave the barrel): `DEFAULT_MAX_ROUNDS`, `drive`, `DriveCtxArg`, `DriveNoHandlerError`, `DriveOptions`, `DriveResult`, `DriveRoundsExceededError`, `DriveTraceEntry`, `driveTraceOf`.
- **Codemod rows** (1; 1 same): ADR rename table, rows whose new import names `drive`.
- **Public consumers that break:** none. The census counts 1 consumer-used old names for this concept, so the codemod rows still apply to code outside the public repositories.
- **First criterion fixture (synthetic, written in the slice):** three files that import `drive` from the old paths, one of them mixing the old and the new form. After the codemod all three compile against the new surface, a second run changes nothing, and the files' own assertions still pass.

### S52 — Cmd (`.`)

- **Note.** deletes `tryInterpret`; `Outcome` becomes `Cmd.ok` and `Cmd.err`; the public `Cmd` is composed from the internal helpers that `./effect` spreads, so `Cmd.make` keeps its shape
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/index.ts`; declaring files `src/pure/` (core.ts); `src/` (runtime-types.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Guides and docs that name an old export** (37): `AGENTS.md`, `README.md`, `docs/explanation/cmd-or-sub.md`, `docs/explanation/durability-model.md`, `docs/explanation/errors-as-data.md`, `docs/explanation/export-tiers.md`, `docs/explanation/index.md`, `docs/how-to/add-resilience.md`, `docs/how-to/ask-jev-a-typed-question.md`, `docs/how-to/compose-two-battery-slices.md`, `docs/how-to/drive-from-react.md`, `docs/how-to/find-a-wrong-machine-with-a-law.md`, `docs/how-to/hand-wire-a-resilient-call.md`, `docs/how-to/handle-a-tool-failure.md`, and 23 more.
- **Old path deleted in this PR:** all 35 old exports leave the barrel; 18 come back as members or types (listed in the dispositions file; types ride only where a member's signature names them), 1 are deleted, the rest become internal. Dispositions: `reports/2026-11-29-tea-one-export-dispositions.tsv`, rows where `concept_export` is `Cmd`.
- **Codemod rows** (15; 1 err, 1 manual, 1 same, 8 type, 4 val): ADR rename table, rows whose new import names `Cmd`.
- **Public consumers that break:** tea-fabrika (47 files); phoenix (17 files); demlik's other packages (1 files).
- **First criterion fixture:** tea-fabrika: `apps/fabrika/src/reconnect.test.ts`; tea-fabrika: `next/apps/fabrika/e2e/chaos-revoke.integration.test.ts`; phoenix: `apps/tuval/src/ai-agent/backends.unit.test.ts`.

### S53 — Runtime (`.`)

- **Note.** touches `runtime-types.ts`
- **Waits on.** `can/tea-bounded-log-store`
- **Files touched** (`packages/tea/`): barrels `src/index.ts`; declaring files `src/internal/engine/` (loop.ts); `src/` (observability.ts, runtime-types.ts); `src/pure/` (core.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Guides and docs that name an old export** (10): `README.md`, `docs/explanation/agents-sdk-coexistence.md`, `docs/how-to/drive-from-react.md`, `docs/how-to/ignore-a-late-answer.md`, `docs/how-to/make-durable.md`, `docs/how-to/migrate-from-0-15.md`, `docs/how-to/run-on-the-effect-engine.md`, `docs/how-to/run-on-the-promise-engine.md`, `src/docs/how-to/drive-from-react.test.tsx`, `src/docs/how-to/make-durable.test.ts`.
- **Old path deleted in this PR:** all 35 old exports leave the barrel; 15 come back as members or types (listed in the dispositions file; types ride only where a member's signature names them), 0 are deleted, the rest become internal. Dispositions: `reports/2026-11-29-tea-one-export-dispositions.tsv`, rows where `concept_export` is `Runtime`.
- **Codemod rows** (6; 2 err, 1 same, 3 type): ADR rename table, rows whose new import names `Runtime`.
- **Public consumers that break:** tea-fabrika (2 files); phoenix (1 files).
- **First criterion fixture:** tea-fabrika: `packages/fabrika/src/program/kept.test.ts`; tea-fabrika: `packages/fabrika/src/program/kept.ts`; phoenix: `packages/tuval/src/process/Processes.ts`.

### S54 — run (`./promise`)

- **Note.** `tell` becomes `rt.tell(msg)` on the handle `ready` gives, one implementation in `src/internal/engine/tell.ts` that the Effect engine's own `tell` keeps calling unchanged; deletes `./promise` `tell`; `driveToDone` becomes `run.toDone`
- **Waits on.** `can/tea-bounded-log-store`
- **Files touched** (`packages/tea/`): barrels `src/promise/index.ts`; declaring files `src/promise/` (run.ts, tell.ts); `src/` (runtime-types.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Guides and docs that name an old export** (78): `AGENTS.md`, `README.md`, `docs/explanation/agents-sdk-coexistence.md`, `docs/explanation/cmd-or-sub.md`, `docs/explanation/durability-model.md`, `docs/explanation/errors-as-data.md`, `docs/explanation/export-tiers.md`, `docs/explanation/index.md`, `docs/explanation/pick-an-update-form.md`, `docs/explanation/retained-case-history.md`, `docs/explanation/what-bounds-a-run.md`, `docs/how-to/add-resilience.md`, `docs/how-to/ask-jev-a-typed-question.md`, `docs/how-to/bound-a-run.md`, and 64 more.
- **Old path deleted in this PR** (all 9 old names leave the barrel): `DriveFailedError`, `DriveStalledError`, `BootingRun`, `driveToDone`, `DriveToDoneOptions`, `PromiseRunOptions`, `run`, `Run`, `tell`.
- **Codemod rows** (4; 1 err, 1 same, 1 type, 1 val): ADR rename table, rows whose new import names `run`.
- **Public consumers that break:** tea-fabrika (1 files).
- **First criterion fixture:** tea-fabrika: `next/packages/libfabrika/src/runtime/MsgKey.test.ts`.

### S55 — useMachine (`./react`)

- **Note.** type names only
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/react/index.ts`; declaring files `src/react/` (index.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Guides and docs that name an old export** (7): `README.md`, `docs/how-to/drive-from-react.md`, `docs/how-to/index.md`, `docs/how-to/migrate-from-0-15.md`, `docs/how-to/run-on-the-effect-engine.md`, `docs/how-to/turn-a-lifecycle-into-a-machine.md`, `src/docs/how-to/drive-from-react.test.tsx`.
- **Old path deleted in this PR** (all 2 old names leave the barrel): `useMachine`, `UseMachineOpts`.
- **Codemod rows** (1; 1 same): ADR rename table, rows whose new import names `useMachine`.
- **Public consumers that break:** tea-fabrika (3 files).
- **First criterion fixture:** tea-fabrika: `apps/fabrika/src/window/frame.tsx`; tea-fabrika: `programs/ticket/src/ask-status.ask-desk.test.ts`.

### S56 — useRuntime (`./react`)

- **Note.** `ViewHandle` becomes `useRuntime.View`
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/react/index.ts`; declaring files `src/react/` (index.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Guides and docs that name an old export** (5): `README.md`, `docs/how-to/drive-from-react.md`, `docs/how-to/migrate-from-0-15.md`, `docs/how-to/run-on-the-effect-engine.md`, `src/docs/how-to/drive-from-react.test.tsx`.
- **Old path deleted in this PR** (all 3 old names leave the barrel): `useRuntime`, `UseRuntimeOpts`, `ViewHandle`.
- **Codemod rows** (2; 1 same, 1 type): ADR rename table, rows whose new import names `useRuntime`.
- **Public consumers that break:** tea-fabrika (2 files).
- **First criterion fixture:** tea-fabrika: `next/packages/tuval/src/window/main.tsx`; tea-fabrika: `oxlint-plugins/one-store-hook.test.ts`.

### S57 — defineAgent (`./agent`)

- **Note.** deletes `createAgent`; 111 exports become internal; amends ADRs 0015, 0040, 0043, 0044
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels `src/agent/index.ts`; declaring files `src/agent/` (agent-tool.ts, compaction.ts, content.ts, define-agent.ts, index.ts, machine.ts, model.ts, tool-cell.ts, tool.ts, transcript.ts, types.ts); `src/internal/llm-call/` (index.ts); their colocated `*.test.ts` and `*.test-d.ts`.
- **Guides and docs that name an old export** (47): `AGENTS.md`, `README.md`, `docs/explanation/agents-sdk-coexistence.md`, `docs/explanation/cmd-or-sub.md`, `docs/explanation/durability-model.md`, `docs/explanation/errors-as-data.md`, `docs/explanation/index.md`, `docs/explanation/retained-case-history.md`, `docs/explanation/what-bounds-a-run.md`, `docs/how-to/add-resilience.md`, `docs/how-to/ask-jev-a-typed-question.md`, `docs/how-to/bound-a-run.md`, `docs/how-to/delegate-to-a-sub-agent.md`, `docs/how-to/deploy-an-agent-to-a-durable-object.md`, and 33 more.
- **Old path deleted in this PR:** all 158 old exports leave the barrel; 46 come back as members or types (listed in the dispositions file; types ride only where a member's signature names them), 1 are deleted, the rest become internal. Dispositions: `reports/2026-11-29-tea-one-export-dispositions.tsv`, rows where `concept_export` is `defineAgent`.
- **Codemod rows** (22; 1 same, 14 type, 7 val): ADR rename table, rows whose new import names `defineAgent`.
- **Public consumers that break:** tea-fabrika (8 files).
- **First criterion fixture:** tea-fabrika: `packages/fabrika/src/agents/acp/program.ts`; tea-fabrika: `packages/fabrika/src/agents/acp/spans.ts`.

### S58 — Close-out

- **Note.** delete `reports/2026-11-29-tea-one-export-dispositions.tsv`; release changeset; publish `@demlik/tea-codemod` with `@demlik/tea`
- **Waits on.** nothing; starts from `main`.
- **Files touched** (`packages/tea/`): barrels ; declaring files ; their colocated `*.test.ts` and `*.test-d.ts`.
- **Old path deleted in this PR** (all 0 old names leave the barrel): .
- **Codemod rows:** none; no consumer imports the old names. The codemod still carries the rows for the guides' sake only if a guide names them (none are consumer-facing).
- **Public consumers that break:** none.
- **First criterion fixture:** the concept's own guide test under `src/docs/` rewritten to the member, plus the `examples/` file that uses it when one exists, compiled through `pnpm typecheck:consumers` against `dist`.

