# MAINTAINING — `@demlik/tea`

Maintainer policy for the published contract surface. The npm export map **is** the
contract: every subpath in `package.json` `exports` carries a semver promise and a
servicing cost. This file states that promise per tier and stamps every subpath.

Vocabulary (**tier stamp**, **battery**, **showcase**) is defined below.

## Tiers

Every published subpath carries exactly one **tier stamp**:

- **`stable`** — the kernel: the core loop, the pure/testing surface, and the host
  adapters. The package's one-sentence identity ("durable event-sourced TEA for
  TypeScript") lives here. Strongest promise, slowest movement.
- **`battery`** — a published named pattern built over the kernel (resilience,
  observability/persistence ops). Batteries are the differentiator and stay published,
  but they are allowed to move faster than the kernel — see the semver policy below.
- **`experimental`** — published with no stability promise. Highest strategic weight
  and least dogfooded (the agent layer); exactly the combination that must not carry a
  stability promise yet. Graduation to `battery`/`stable` is a deliberate re-stamp.

Not a tier: a **showcase** — an integration proof (the Raft showcase) that consumes the
published package like any customer. Showcases are **not published**; they live in the
a separate consumer repo, off the export map.

### Tier table — every published subpath

Canonical stamp per subpath. One row per entry in `package.json` `exports`; a new
export is not done until it has a row here. The list itself is pinned by
`src/public-subpaths.test.ts` — a subpath added or removed without that diff fails the suite.

| Subpath | Tier stamp | Notes |
|---|---|---|
| `.` | stable | the neutral core: defineMachine / Cmd / replay / supervision / ports — plus the runtime-free surface, the Sub factories, and the composition seam (`liftSlice` / `readInOrder`) both `./resilience` and `./jev` import. It imports no engine; also `HandlerFamily`, `HandlersFor` and `PromiseHandlers`, the family `EngineRun` and `RunOptions` take to say whose handlers a `run` carries, the Promise engine's unless it says otherwise (#852) |
| `./promise` | stable | the Promise engine: `run` and `driveToDone`, moved off `.`; also `tell`, the same helper `./effect` carries, which puts a Msg on a run's line without waiting (#639), and `BootingRun` and `Run`, the handle types `run` and `ready` give; `tell` asks for a `Run` (#782) |
| `./effect` | stable | the Effect engine: `run` with Effect handlers, Stream sub runners, Layers and interruption, against Effect 4.2 (peer range `^4.2.0`); `effect` is an optional peer, and only this entry and `./testing/effect` may import it; also `spawn`, `stop` and `tell`, the helpers a host runs child machines under a parent with, which keep no table of runs (#556, #567); also `EffectBootingRun` and `EffectRun`, the handle types `run` and `ready` give; `tell` asks for an `EffectRun` (#782); also `Cmd`, the core's list helpers and `Cmd.make`, which takes plain Effect schemas (#631), and `Cmd.answers`, a member and no new export, which gives a cell in a logged run its in-cell answers: `save` one under a part and `kept` to read it back (#1060); graduated from `experimental` once it ran Tuval fully (kamp-us/phoenix#9798); also `runIn`, which turns the caller's `ManagedRuntime` into the `run` `useMachine` takes, and `BridgedRun`, `EffectHandlers` and `EffectHandlerTables`, the types that say which handlers it takes (#852) |
| `./testing` | stable | testing infra is kernel, and needs only `vitest`: the helpers (`expectFinalState`, `step`, `expectReplayDeterministic`, …), `drive` for the Promise engine, `foldEvents` and the laws; it imports neither `effect` nor `fast-check`. The testing entries split by the one optional peer each needs, and by nothing else |
| `./testing/effect` | stable | `drive` for the Effect engine: Effect handlers, Layers for `R`, Subs; graduated with `./effect`, and is the one entry besides it that may import `effect`. It needs `vitest` as well as `effect`: `drive` runs on the drive loop `./testing` shares, and that loop reaches `vitest` through `bindMachine` |
| `./testing/pbt` | stable | property-based testing on `fast-check`: arbitraries, the property runners, `journalConformance`; the one entry that may import `fast-check` |
| `./do` | stable | durable/host seam |
| `./react` | stable | `useMachine` takes either engine's `run`, and its declaration names no Effect type: the Effect engine's is `runIn(runtime)` on `./effect`, which carries its handler family in the type of `run` (#852) |
| `./node` | stable | |
| `./mem` | stable | |
| `./package.json` | stable | metadata passthrough, not an API subpath |
| `./retry-backoff` | battery | call-hardening |
| `./resilience` | battery | `deadline`: deadlines kept in State, armed through the `timer` Sub |
| `./persistence` | battery | record a run, replay a trace, checkpoint a long-running machine; also `rowStore`, a fenced Store over one SQL row (experimental) |
| `./jev` | battery | TypeSafe Jev (System One): the wire contract, the one `ask` Cmd over it, and the batching composition — and it breaks when that third-party wire contract does |
| `./agent` | experimental | agent layer; the brain migration graduates it |
| `./otel` | experimental | an agent run as OpenTelemetry spans (GenAI conventions + Langfuse's observation attributes); `@opentelemetry/api` is an optional peer, and only this entry may import it. Graduates with `./agent`, whose events it reads |
| `./devtools` | experimental | debugging tools: `toMermaid` draws a machine by running its pure update cells, `diffState` and `formatDiff` list every cell two States differ at, in `replayTrace`'s path grammar |
| `./devtools/react` | experimental | React views over a run (`useMsgHistory`, `MsgLog`, `StateInspector`, `StateDiff`); its own subpath so `./devtools` never imports React |
| `./devtools/styles.css` | experimental | the stylesheet the `./devtools/react` views use; not a module |

**A new export added to an existing subpath inherits that subpath's stamp** and earns no row of its
own — the table is per subpath, and a per-export list here would drift the moment a module is
split. So a new agent-layer export is `experimental`, on `./agent`'s promise,
and graduates with the rest of the layer rather than separately.

`eventSourcedStore`, `rowStore`, `RowPort` and `RowStoreOptions`, and the journal contract types
on `./persistence`, `memoryJournal` on `./mem`, and `journalConformance`, `JournalKitFixture`,
`JournalKitFactory`, `KitResult`, `KitCase` and `KitOptions` on `./testing/pbt`
carry `@experimental` independently of the containing
subpath's stamp, following `fileJournal`'s existing exception.

`doJournal` on `./do`, and `convertDoLog` with `ConvertDoLogStorage`, `ConvertDoLogOptions` and
`DoLogConversion`, carry it the same way. `convertDoLog` is also temporary: it moves a Durable
Object's run from the log `doEventSourcedStore` kept into `doJournal`, once, and a later release
removes it together with the reader of that old format. Convert every stored run before you
upgrade past it ([Convert every stored run once](./docs/how-to/convert-stored-runs-once.md)).

**Property testing on Effect's `Arbitrary` is experimental on two stable subpaths**, the way
`fileJournal` is on `./node` (below): `arbSchemaGuidedSequence` on `./testing/effect`, with its
option type `SchemaGuidedOptions`, its error union `SchemaAnswersError` and the three errors in
it, and the laws `lawTerminates`, `lawInvariant` and `lawTrace` with `LawBreak` on `./testing`.
Each carries `@experimental` in its TSDoc, which makes its row on the generated reference page
read `experimental` while the page reads `stable`. The laws import neither `fast-check` nor
`effect`, which is how `./testing/pbt`'s runners and Effect's `Arbitrary.checkEffect` both run
them ([ADR 0032](../../.decisions/0032-effect-property-tests-draw-answers-from-cmd-schemas.md)).
`foldEvents`, `Fold` and `Step` on `./testing` carry no `@experimental`: they keep that
subpath's `stable` promise.

### Internal parts

Everything under `src/internal/` is **not** a tier and carries no promise: the engine, the call
slice, the Jev ask and batch classifier, the resilience family, the persistence ops, the journal.
A part lives there when it is real code the package depends on but not something a consumer is
invited to import — the way in is a published subpath that re-exports what it chooses to. Moving,
renaming or deleting an internal part is not a break and needs no changelog entry.

Prose that names an internal part points at its **in-tree path** (`src/internal/journal/`), never
at a `@demlik/tea/…` specifier — `src/closed-subpath-specifiers.test.ts` fails any tracked file under
`.patterns/` or `src/` that names a subpath `exports` does not carry.

Promoting an internal part to a subpath is the deliberate act this file governs: it earns a row in
the table above, a line in `src/public-subpaths.test.ts`, an entry in `tsup.config.ts` and a
changeset.

## Store factory per host

Each host adapter ships one factory that builds a `Store<S>` over that host's
persistence primitive. The names carry a **deliberate split**: two are
*mechanism*-named (they name the backing store) and one is *host*-named (it
names the DO host). Renaming any of them is a breaking change to a `stable`
subpath, so the split is documented here rather than flattened.

| Host adapter (subpath) | Store factory | Backing primitive | Signature | Naming |
|---|---|---|---|---|
| `./node` | `fileStore` | JSON file on disk | `fileStore<S>(path, parse)` | mechanism |
| `./mem` | `memoryStore` | in-process cell | `memoryStore<S>(initial?, parse?)` | mechanism |
| `./do` | `doStore` | `DurableObjectStorage` | `doStore<S>(storage, parse, key?)` | host |

**Fencing is an opt-in per factory, not a fourth factory** ([ADR
0017](../../.decisions/0017-fencing-is-an-optional-store-widening.md)). `fileStore`, `memoryStore`
and `doStore` each take `{ fenced: true }` and return a `FencedStore<S>` — the optional widening
of `Store<S>` that carries a version and a compare-and-swap. A store over storage with no atomic
compare-and-swap, such as `chrome.storage`, does not fence: a fence that reports success while
both writers win is worse than none. Adding fencing to a factory is a **minor**; `Store<S>`
itself is unchanged, so no implementor breaks.

**Deletion is the same kind of widening.** `DeletableStore<S>` (root entry, beside
`FencedStore`) adds `delete(): Promise<void>`, and `fileStore`, `memoryStore` and `doStore`
return one in both forms, and `rowStore` returns one in its fenced form. Adding `delete` to a
factory is a **minor**; moving it onto `Store<S>` would break every external implementor, so it
stays off.

**A SQL row is a mechanism, not a host.** `rowStore` on `./persistence` takes
`rowStore<S>(port, { parse, encode, fenced: true })`, where the host binds a four-method `RowPort`
to its table and row id and tea imports no SQL library. It has no unfenced form (a row many
requests write has no safe one) and returns `FencedStore<S> & DeletableStore<S>`. It carries
`@experimental` independently of the subpath, like `eventSourcedStore`.

`./react` is a host adapter but binds the runtime to a view; it owns no `Store`
factory and so has no row. If a future factory is added, prefer the
mechanism-named form for consistency with the majority — but do **not** rename
the existing three to converge; that break is not worth the churn (this table is
the cheaper fix).

Snapshot Store factories load and save one State value. Journal drivers store
opaque ordered text; `eventSourcedStore` on `./persistence` composes any such
driver and schemas into tea's engine-facing durable log store. It keeps each applied
Msg and the work still owed, and the State only at birth and at each checkpoint
([ADR 0049](../../.decisions/0049-a-log-store-keeps-messages-and-the-state-only-where-they-cannot-rebuild-it.md)).
A wake reads the newest State and folds the Msgs after it through `update`, and the work it
recovers is the owed work the log holds. A `Journal` (`src/internal/journal/`) stores opaque,
well-formed Unicode text in order.

Plain journal-backed stores require one active writer per stream throughout the loaded activation; concurrent plain writers can corrupt history.
Opt into fencing explicitly with a `FencedJournal` and factory `{ fenced: true }`.
A driver returns each record exactly, code unit for code unit; it never parses,
trims, normalizes or re-encodes it. Tea writes JSON text into it; a driver must
not rely on that. `append` takes one nonempty atomic batch and acknowledges its
exact text and assigned positions;
`read(stream, after)` returns every stored entry whose `seq` is greater than `after`, in order, for ANY number; it never refuses a position. A driver with `ranged: true` also honors a positive integer or `Infinity` as `limit`, returning the first `limit` entries while keeping the stream's head (K9). Invalid limits are refused with `journal_io` for `read`, `uncertain: false` (K10). Other drivers return the whole tail and the reader cuts it.
Drivers know no log schema or rule. Refusals are tagged data; an uncertain append requires
reopening and reading before deciding how to recover.

`memoryJournal` on `./mem` and `fileJournal` on `./node` are the published journal
drivers. `memoryJournal({ fenced: true })` opts into atomic in-process expected-head
comparison. `fileJournal(dir)` (beside `fileStore`) takes no cross-process lock;
one writer per stream is the
caller's precondition; the old implementation locked every append.
`fileJournal(dir, { fenced: true })` adds `appendFenced` beside the unconditional
`append`. The checked method reads the real head, compares the expected head and
appends under the existing `wx` stream lock. A mismatch is `journal_conflict`
with the real head and no write. A lock that cannot be taken is `journal_io`
for `append`, with `uncertain: false` and a message naming the lock and clear step.
Stream file names encode UTF-8 bytes: a-z, 0-9, `-` and `_` remain literal;
all other bytes become `%` plus two lowercase hex digits, with a `.jsonl` suffix.
This distinguishes letter case and Unicode normalization forms on every volume.
A name the filesystem refuses answers `journal_io` with `uncertain: false`
before writing. Each LF-terminated file frame stores a complete batch of opaque
strings. Reads omit an incomplete tail without changing it; the next append truncates that tail before writing. Controlled byte
cuts prove whole-batch recovery, not fsync or power-loss durability.

`fileJournal` carries the journal's **experimental** promise, not the `stable`
stamp of `./node`. Its `@experimental` TSDoc makes its generated reference row
read `experimental` while the page reads `stable`. The contract types `Journal`,
`FencedJournal`, `JournalEntry`, `JournalRead`, `JournalAppend`, `JournalRefusal`,
`JournalConflict` and `EncodedRecord` are experimental aliases on `./persistence`;
`memoryJournal`, including its opt-in `{ fenced: true }` widening, is experimental
on `./mem`. The K1–K10 runner `journalConformance` and its caller types
`JournalKitFixture`, `JournalKitFactory`, `KitResult`, `KitCase` and `KitOptions`
are experimental on `./testing/pbt`, requiring only the optional peer `fast-check`.
`describeJournalConformance` remains internal; nothing of the kit is on `./testing`,
which requires `vitest` and loads without `fast-check`. The kit checks order, exclusive reads,
atomicity, reopen, append cost, stream isolation, optional fencing, torn tails and limits on ranged reads.

## Semver policy

The package is at 0.x. Semver's 0.x escape hatch is not the policy — the tier stamp is:

- **`stable`** — breaking changes are deliberate and rare. At 0.x a break in a stable
  subpath lands in a **minor** with an explicit breaking-change callout in the
  changelog; from 1.0 on it forces a **major**. This is the promise the kernel
  consumers (the `./do`/`./react` seam) are buying.
- **`battery`** — **may break in a minor**, before and after 1.0, provided the break is
  flagged in the changelog for that minor. A battery break never forces a major on
  kernel users who never imported it — that is the point of the tier split.
- **`experimental`** — may change or disappear in **any** release; no changelog
  obligation beyond noting the change. Do not build a stability-sensitive consumer on
  an experimental subpath.

An added published name on an existing subpath owes at least a **minor** changeset on a
`stable` or `battery` subpath and any bump on an `experimental` one, with no separate
changelog callout on any tier — the changeset entry naming the export is the record
([ruling](https://github.com/kamp-us/demlik/issues/612#issuecomment-6102843973)).

A changed published name on a `stable` or `battery` subpath owes at least a **minor**
changeset, and that changeset says which kind of change it is
([ruling](https://github.com/kamp-us/demlik/issues/777#issuecomment-6564371162)):

- **It breaks a call:** `**Breaking`, the changelog callout the tiers above ask for. A
  removed name always takes this marker; the other one does not meet it.
- **It only adds to the declaration,** such as a new optional option:
  `**Additive (declaration only)`. The changelog then carries no break warning. It says
  "declaration only" because an added option can still break a weak-type caller: given
  `f(o: { a?: number })`, a variable typed `{ a: number; size: string }` compiles until
  `f` gains `size?: number`.

The API ratchet (`pnpm --filter @demlik/tea run api:ratchet`) passes a `changed` row on
either marker and a `removed` row on `**Breaking` alone. It reads the markers and not the
change, and one marker meets every row of its kind in the pull request, so the marker is
the author's word: a real break labelled additive passes, and only reading the changeset
catches it. A pull request holding both kinds states both, in separate changesets or one.

### Removal, while 0.x

A subpath, module or exported name is removed in the **same PR** that replaces it — no
deprecated re-export is published first
([ADR 0016](../../.decisions/0016-removal-lands-in-a-minor-at-0x.md)):

1. The removal, every internal import rewrite and a changeset land together. The
   changeset is `minor` for a `stable` or `battery` subpath and its breaking-change note
   names where each thing went (`propertyTrace` from `./pbt` → `./testing/pbt`).
   `experimental` removes silently, as its tier allows.
2. A collapse **moves every capability a consumer or a guide uses** to a member of the
   concept's export, and an export with no consumer and no guide page becomes internal:
   the code stays, the name stops being public, and the changeset names each one
   ([ADR 0047](../../.decisions/0047-one-concept-one-export.md)). Only a genuinely dead
   twin — a superseded implementation, an inverted-name alias — is deleted, with its
   migration named.
3. A `@deprecated` stamp is not a holding pattern. If the removal can land now, it lands.

This section is rewritten at `1.0.0`: post-1.0, removing a `stable` subpath is a major
and earns a staged ritual written for the consumers that exist then.
