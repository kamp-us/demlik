# Decisions

One row per ADR, repo-wide. Read the file for the why.

| # | Title | Status | Date |
|---|-------|--------|------|
| [0001](./0001-no-offtheshelf-resilience.md) | Resilience is built in-house, not installed | Amended-in-part by [0022](./0022-no-battery-layer-plain-functions.md) | 2026-06-09 |
| [0002](./0002-do-host-layer.md) | A Durable-Object host layer, not a DO framework | Accepted | 2026-06-22 |
| [0003](./0003-do-targets-event-sourced-virtual-actors.md) | The DO host targets event-sourced virtual actors | Accepted | 2026-06-23 |
| [0004](./0004-agent-context-compaction.md) | An opt-in context-compaction seam on `createAgent` | Amended-in-part by [0040](./0040-running-agents-resume-on-wake.md) | 2026-06-23 |
| [0005](./0005-web-timeline-player-hosting-and-render-primitive.md) | Web timeline player: hosting + render primitive | Accepted | 2026-06-24 |
| [0006](./0006-client-prediction-fold-seam-and-pure-boundary.md) | Client-prediction fold seam + runtime-free import boundary | Amended-in-part by [0016](./0016-removal-lands-in-a-minor-at-0x.md), [0028](./0028-restored-init-may-resume.md), [0045](./0045-a-pure-fold-drops-what-the-engine-drops.md) | 2026-06-27 |
| [0007](./0007-source-generated-diataxis-docs-factory.md) | Docs are a source-generated, drift-gated Diátaxis factory | Accepted | 2026-07-17 |
| [0008](./0008-reference-drift-gate-fails-with-the-patch.md) | The reference drift gate fails with the patch, single-sourced | Amended-in-part by [0036](./0036-one-build-per-event.md) | 2026-07-17 |
| [0010](./0010-export-map-tiers.md) | Export-map tiers: kernel/battery/experimental, showcases off the map | Amended-in-part by [0016](./0016-removal-lands-in-a-minor-at-0x.md), [0022](./0022-no-battery-layer-plain-functions.md) | 2026-07-17 |
| [0011](./0011-errors-as-data.md) | Errors are data; a throw is reserved for a contract breach | Accepted | 2026-07-17 |
| [0013](./0013-fabrika-is-the-work-pipeline.md) | fabrika is this repo's work pipeline | Superseded by [0051](./0051-ticket-workflow.md) | 2026-08-16 |
| [0014](./0014-typed-effect-channels-on-cmd-constructors.md) | Effect's E and R channels are types on Cmd constructors, never Effect values at the core | Amended-in-part by [0020](./0020-tea-owns-no-dependency-injection.md), [0021](./0021-handler-outcome-becomes-the-msg.md) | 2026-09-04 |
| [0015](./0015-hide-the-wiring-never-the-state.md) | A convenience layer hides the wiring, never the state | Accepted | 2026-09-04 |
| [0016](./0016-removal-lands-in-a-minor-at-0x.md) | While 0.x, a removal lands in one minor with a changeset callout, never a deprecation lag | Accepted | 2026-09-04 |
| [0017](./0017-fencing-is-an-optional-store-widening.md) | Fencing is an optional `Store` widening, and a store conflict is a throw | Amended-in-part by [0041](./0041-store-save-receives-the-applied-message.md) | 2026-09-09 |
| [0018](./0018-tool-overlap-inside-the-cmd-handler.md) | `runInterpret` stays serial; tool overlap lives inside the tool Cmd handler | Accepted | 2026-09-09 |
| [0019](./0019-a-host-side-provider-graph-satisfies-r.md) | A host-side provider graph satisfies R, copying Effect's Layer + Scope | Superseded by [0020](./0020-tea-owns-no-dependency-injection.md) | 2026-09-09 |
| [0020](./0020-tea-owns-no-dependency-injection.md) | Dependencies belong to the handler, never to tea's core or its Cmds | Accepted | 2026-09-22 |
| [0021](./0021-handler-outcome-becomes-the-msg.md) | A Cmd handler returns its outcome and the engine mints the Msg, never the handler | Accepted | 2026-09-23 |
| [0022](./0022-no-battery-layer-plain-functions.md) | Reusable logic ships as plain functions and Cmds called from update, never a battery layer | Accepted | 2026-09-23 |
| [0023](./0023-door-identity-and-process-members.md) | A world door is named for what a use read, and Node's own process judges a declaration | Superseded by [0027](./0027-one-impure-kind-and-one-word-per-concept.md) | 2026-10-01 |
| [0024](./0024-admins-bypass-code-owner-review.md) | A repo admin may merge a governed-root PR without a second reviewer, never bypass the PR itself | Accepted | 2026-10-01 |
| [0025](./0025-stop-gives-up-on-handlers.md) | `stop()` gives up on a Cmd handler that has not returned at `disposeTimeoutMs`, never waits for it without limit | Amended-in-part by [0042](./0042-a-save-abandoned-at-dispose-never-overwrites-a-later-run.md) | 2026-10-13 |
| [0026](./0026-tea-owns-typed-ports-and-tell.md) | tea owns typed ports on a machine and a `tell` that never waits, never the program, the route graph or the registry | Amended-in-part by [0029](./0029-ports-live-at-program-layer.md) | 2026-10-13 |
| [0027](./0027-one-impure-kind-and-one-word-per-concept.md) | code-graph reports one impure kind, and each concept has one word in code-graph and tea | Accepted | 2026-10-16 |
| [0028](./0028-restored-init-may-resume.md) | Restored initialization may resume work | Accepted | 2026-10-18 |
| [0029](./0029-ports-live-at-program-layer.md) | Typed ports live on the program above tea, never on a tea machine | Accepted | 2026-10-18 |
| [0030](./0030-a-sub-failure-closes-the-runs-own-scope.md) | A Sub failure closes the run's own Scope, and `done()` reports it | Accepted | 2026-10-31 |
| [0031](./0031-a-fenced-run-must-pass-on-error.md) | A fenced run must pass an `onError`, held by its type, never a quieter default sink | Accepted | 2026-10-31 |
| [0032](./0032-effect-property-tests-draw-answers-from-cmd-schemas.md) | Effect property tests draw answers from each Cmd's schema, and the laws are plain functions | Accepted | 2026-11-01 |
| [0033](./0033-a-reducer-throw-stops-the-run-like-a-sub-failure.md) | A reducer throw under `stop` stops the run, the way a Sub failure does | Amended-in-part by [0049](./0049-a-log-store-keeps-messages-and-the-state-only-where-they-cannot-rebuild-it.md) | 2026-11-01 |
| [0034](./0034-use-machine-takes-either-engines-run.md) | `useMachine` takes either engine's `run`, and the Effect engine's is `runIn(runtime)`, never a second hook | Accepted | 2026-11-04 |
| [0035](./0035-effect-machines-infer-from-schemas.md) | Effect machines infer from schemas and command constructors and expose model and message schemas | Accepted | 2026-11-07 |
| [0036](./0036-one-build-per-event.md) | A pull request builds once, its tests follow the packages its change reaches, and one verdict job is the check main requires | Accepted | 2026-11-13 |
| [0037](./0037-tea-discriminants-are-keyed-tag.md) | Every discriminant tea owns is keyed `_tag`, never `type` | Accepted | 2026-11-15 |
| [0038](./0038-engine-owned-durable-log.md) | The engine owns logged admission, atomic steps and birth/wake recovery; this slice ships a memory log | Amended-in-part by [0046](./0046-a-log-store-wakes-from-its-latest-checkpoint-and-holds-only-the-tail.md), [0049](./0049-a-log-store-keeps-messages-and-the-state-only-where-they-cannot-rebuild-it.md) | 2026-11-16 |
| [0039](./0039-a-request-is-run-with-an-opt-in-restored-boot.md) | A request-scoped activation is `run` with an opt-in restored boot, never a second engine entry | Accepted | 2026-11-19 |
| [0040](./0040-running-agents-resume-on-wake.md) | A cold wake resumes a running agent, including one lost during compaction | Amended-in-part by [0044](./0044-agent-ended-status-table.md) | 2026-11-19 |
| [0041](./0041-store-save-receives-the-applied-message.md) | A store's save receives the applied message, as an optional argument | Accepted | 2026-11-20 |
| [0042](./0042-a-save-abandoned-at-dispose-never-overwrites-a-later-run.md) | A save abandoned at dispose never overwrites a later run, checked once at the store's write point | Accepted | 2026-11-20 |
| [0043](./0043-an-agent-keeps-its-domain-state-in-the-model-through-a-pure-fold-hook.md) | An agent keeps its domain state in the Model through a pure fold hook | Accepted | 2026-11-23 |
| [0044](./0044-agent-ended-status-table.md) | A run has ended when its status says so: one table, read by every surface | Accepted | 2026-11-28 |
| [0045](./0045-a-pure-fold-drops-what-the-engine-drops.md) | A pure fold drops the Msg the engine would drop, in the cell selection, as the State it arrived in | Accepted | 2026-11-28 |
| [0046](./0046-a-log-store-wakes-from-its-latest-checkpoint-and-holds-only-the-tail.md) | A log store wakes from its latest checkpoint and holds only the records after it; the log is the one fenced stream and a checkpoint rides in its transition's frame | Amended-in-part by [0049](./0049-a-log-store-keeps-messages-and-the-state-only-where-they-cannot-rebuild-it.md), [0050](./0050-an-owed-cmd-is-written-once-and-a-checkpoint-is-due-by-bytes.md) | 2026-11-29 |
| [0047](./0047-one-concept-one-export.md) | One concept, one export: a concept's verbs are its members and its types ride on it | Superseded by [0048](./0048-tea-is-cut-not-reshaped.md) | 2026-11-29 |
| [0048](./0048-tea-is-cut-not-reshaped.md) | tea is cut, not reshaped: published patterns are deleted and no codemod moves consumers | Accepted | 2026-12-06 |
| [0049](./0049-a-log-store-keeps-messages-and-the-state-only-where-they-cannot-rebuild-it.md) | A log store keeps messages, and the State only at birth and at checkpoints | Amended-in-part by [0050](./0050-an-owed-cmd-is-written-once-and-a-checkpoint-is-due-by-bytes.md) | 2026-12-08 |
| [0050](./0050-an-owed-cmd-is-written-once-and-a-checkpoint-is-due-by-bytes.md) | An owed Cmd is written once, and a checkpoint is also due by bytes | Accepted | 2026-12-15 |
| [0051](./0051-ticket-workflow.md) | Drive implementation from a ticket and its spec | Accepted | 2026-12-18 |

Numbers are inherited from the `csirin/monorepo` sequence this package was extracted
from, and the gaps are real: 0009 (the brain/hand seam) and 0012 (the single-root ADR
convention) are decisions about that monorepo, not about this package, and stayed
behind. Numbering continues from 0013 here.
