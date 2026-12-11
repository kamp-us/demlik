---
id: 0047
title: "One concept, one export: a concept's verbs are its members and its types ride on it"
status: superseded by [0048](0048-tea-is-cut-not-reshaped.md)
date: 2026-11-29
tags: [tea, exports, api, codemod]
---

# 0047 — One concept, one export: a concept's verbs are its members and its types ride on it

**What this decides:** every concept in `@demlik/tea` has exactly one export, and that export is the only way to use it. Its verbs are its members (`machine.apply(state, msg)`, `workQueue(store).claimNext()`), and its types, errors and constants ride on it (`workQueue.Item<J>`, `Store.ConflictError`). The 1,054 public exports of 0.39.0 on the 22 in-scope import subpaths become 58 exports for 58 concepts; the 54 exports on `./effect` and `./testing/effect` stay exactly as on main. A codemod moves consumers in the same breaking 0.x release.

**Scope.** `./effect` and `./testing/effect` are owned by another lane and are out of scope. Their exports, names and shapes stay exactly as on main: `Machine.make`, `Cmd.make`, `CheckingSchema`, `run`, `runIn`, `spawn`, `stop`, `tell`, `drive`, `arbSchemaGuidedSequence`, and the laws, `foldEvents` and `Step` on `./testing/effect`. Where a root change touches what they import internally (`defineMachine` gaining verbs, the `Cmd` helpers that `./effect` spreads), the public root object is composed in a new file from the internal one, `src/pure/core.ts` and `src/runtime-types.ts` keep the shapes `src/effect/**` and `src/testing/effect/**` compile against, and every slice runs their tests unchanged. One exception, authorised by the owner: the `defineMachine` slice changes `Machine.make`'s return type in `src/effect/machine.ts` to the verb-bearing type, and nothing else there.

Canon this serves:

- `~/.claude/CLAUDE.md`: "No second copy. When two apps share a fact, define it once, in a contract." and "Delete an adapter that only forwards. When you replace a path, delete the old path in the same PR."
- `packages/tea/MAINTAINING.md`: "The npm export map **is** the contract: every subpath in `package.json` `exports` carries a semver promise and a servicing cost."
- [ADR 0027](./0027-one-impure-kind-and-one-word-per-concept.md): "each concept has one word in code-graph and tea". This ADR extends the one word to one export.

## Context

Numbers read from the machine, 2026-11-29, tea 0.39.0 (`3d9822a8`):

- `docs/reference/` lists **1,108 exports on 26 import subpaths**; 54 of them, on `./effect` and `./testing/effect`, are out of scope. The four consumer codebases, two of them public (tea-fabrika at tea 0.31, phoenix at 0.19), import **244 distinct subpath and name pairs** (248 rows in the census, because `Cmd`, `Outcome`, and two `./effect` names count as type and value); 227 of those rows are in scope. **681 exports are neither imported by a consumer nor named in a tutorial, how-to, explanation page, README or AGENTS.md**, 667 of them in scope. Census: the owner's `census.mjs` over the four codebases; slice S0 checks the script in as `scripts/consumer-census.mjs`, which takes the repository paths as arguments, so the numbers regenerate.
- **68 names are exported from more than one subpath** (73 extra exports): `debounce` and `subsFor` on `./flow` and `./timing`; the effect ledger on `.`, `./do` and `./flow`; and, on the out-of-scope subpaths, `Cmd`, `Machine`, `run`, `tell`, the laws, `Fold`, `Step`, `foldEvents` and `drive` repeating names that the root, `./promise`, `./pbt` and `./testing/promise` carry. The out-of-scope copies stay as they are (Scope).
- **Free functions sit beside the thing that owns them.** `applyCell(machine, state, msg)` takes S, M and C from its arguments and not from the machine ([#950](https://github.com/kamp-us/demlik/issues/950) "`applyCell` should take State, Msg and Cmd from the machine, so a wrong Msg fails to compile"). A host copies tea's machine shape because tea exports no guard ([#958](https://github.com/kamp-us/demlik/issues/958) "Export AnyMachine and a Machine.is guard, so a host does not copy tea's machine shape"). `bindMachine`'s own header says "Both forms coexist": the free `expect*` and the bound ones.
- **Agents pick the wrong way.** The owner's census finds 7 `Cmd.define` and 590 `phase:` model keys in tea-fabrika.
- **Precedent.** The #51 sweep "had to walk sixty-odd subpaths back down to thirteen" (`src/public-subpaths.test.ts`). It pinned subpaths. Nothing pins exports, so the count grew to 1,108 behind a pinned map.

## Decision

**A concept is one noun a user holds. It gets one export. Verbs are members of it. Types, errors and constants ride on it. Nothing else is exported beside it.** The nine rules below each name the reference that settles them and a check a reviewer can run.

| # | Rule | Reference | Check |
|---|---|---|---|
| R1 | One concept, one export. A barrel lists the concept table's names and nothing else. No name repeats inside the in-scope subpaths. | Elm: "What specific things are needed to solve that problem?" The export list is that answer, per concept. | Read the barrel: `rg "^export" src/*/index.ts` lists only names from the concept table, once each. |
| R2 | A verb is a member of its concept. No barrel exports a function whose first parameter is the concept's own value. | zod: "Given any Zod schema, use `.parse` to validate an input." XState: "Migrating from bare createMachine({ ... }) to setup({ ... }).createMachine({ ... }) to create a machine is simple." Elm: "A function called `State.runState` is redundant and silly." | Read the barrel: `rg "^export function \w+\((machine|runtime|store)\b" src/*/index.ts` finds nothing, and no exported function takes the concept's own value first. |
| R3 | Types ride on the export through a same-name namespace that holds types only. A barrel has no `export type` and no `export interface`. | TypeScript handbook: "Namespaces are flexible enough to also merge with other types of declarations." and "The resulting declaration has properties of both declaration types." | `rg "^export (type|interface)" src/*/index.ts` finds nothing. `pnpm typecheck:consumers` compiles `examples/` using `workQueue.Item<number>` and `Store.ConflictError`. To see the erasable-syntax claim yourself: `tsc --erasableSyntaxOnly` accepts a type-only namespace and refuses `export namespace f { export const x = 1 }` with TS1294 (run with TS 5.8.3 for this ADR). |
| R4 | Values live on a plain object, or on a function that carries one. A namespace body holds no value. | The TypeScript handbook merges a function with a namespace that holds values (its `buildLabel` example), but an instantiated namespace is not erasable syntax: run here, TS 5.8.3 `--erasableSyntaxOnly` refuses it with TS1294. And esbuild: "member access can invoke a getter which can also have side effects", so an object literal is the form the bundler can reason about. | Read the concept's file: `rg -n "namespace \w+ \{" src` shows only `declare namespace`, and the values sit on an object literal. The bundler claim is reproducible with one esbuild command per form (the four forms are measured in the R8 numbers). |
| R5 | An error class rides on the export that throws it, and a caller catches it as a member. | zod: `error instanceof z.ZodError`. | `rg "^export class \w+Error" src/*/index.ts` finds nothing; read the member list of the concept and find the error there. |
| R6 | A name is said once. A member does not repeat its export's word (`jev.Answer`, not `jev.JevAnswer`). The type of the thing a function builds may take the export's name (`defineMachine.Machine`, `recorder.Recorder`). | Elm: "With a name like `State.run` the user is encouraged to disambiguate functions with namespacing, leading to a codebase that will be clearer to people reading the project for the first time." | Read the member list: no member name starts with its export's word, except the type of the thing the export builds. |
| R7 | A hook stays a top-level `use…` export. | React: "Functions whose names start with `use` are called [*Hooks*](/reference/react) in React." The lint's `isHook` recognises a member hook only when `return obj.type === 'Identifier' && isPascalCaseNameSpace.test(obj.name);`. | `rg "\buse[A-Z]\w*:" src/*/index.ts` finds no hook as a member. `useMachine`, `useRuntime` and `useExtension` are the only `use` exports. |
| R8 | Split a concept only where a user needs one part without the others; everything on one concept object comes along when the object is imported. | esbuild: "Within esbuild, this term specifically refers to declaration-level dead code removal." Measured below. | Re-run the esbuild command of the table below on the concept alone and read the bytes against it. No script gates on them. |
| R9 | A replaced path is deleted in the same PR, with no alias and no deprecated copy. | Canon: "Delete an adapter that only forwards. When you replace a path, delete the old path in the same PR." [ADR 0016](./0016-removal-lands-in-a-minor-at-0x.md). | `rg "<old name>" packages/tea/src` finds nothing outside the changeset; the API ratchet that already exists passes a `removed` row only on a `**Breaking` changeset. |

**What is a member.** A verb or value is a member when a consumer imports it, a guide names it, or the concept cannot be used without it. A type rides on the export when a member's signature names it. Everything else is internal: the code stays, the name stops being public. Elm's rule has the same shape: "use a custom type where the type is exported but the tags are not".

**R8 in numbers.** esbuild, which Wrangler uses, shakes at the declaration, so everything on one concept object comes along when the object is used, and nothing comes along when it is not. These are the reference for the rule, measured on the 0.33.0 `dist` with esbuild 0.27.7, bytes of `esbuild <file> --bundle --minify --format=esm --platform=neutral --external:effect --external:react --external:react-dom --external:fast-check --external:'node:*'` where `<file>` is `import { X } from '<dist>/<subpath>/index.js'; console.log(X)`. No script gates on them; a reviewer who doubts a concept's cost re-runs the command:

| Probe | Bytes |
|---|---|
| `defineMachine` alone | 882 |
| `defineMachine` and the 11 old functions that become its verbs (`replay`, `applyCell`, `tryApplyCell`, `acceptedTypes`, `formOf`, `detectUpdateForm`, `describeMachine`, `foldMsgs`, `foldUpdates`, `msgKeysOf`, `acceptsOf`) | 5,906 |
| Promise `run` and `defineMachine` | 24,368 |
| the same, with the 11 verbs | 25,482 (+1,114) |
| `toMermaid` alone / Promise `run` alone / both | 5,124 / 23,047 / 25,893 (+2,846) |
| the three laws | 1,134 |
| `doStore` alone / `createAgentHost` alone / the whole `./do` entry | 4,145 / 8,564 / 27,245 |
| `chromeStorageStore` alone / `fakeChrome` alone / the whole `./extension` entry (React external) | 1,162 / 3,697 / 10,214 |
| the whole `./extension` entry with React bundled for the browser | 19,445 |
| `defineAgent` alone / `createAgent` alone / the whole `./agent` entry | 64,690 / 34,698 / 67,747 |

What follows: the machine's ten verbs ride on `defineMachine` (+1.1 KB beside an engine, +5.0 KB in a client-prediction bundle without one). `./do` is **not** one object, because one `doStore` import would carry 27 KB instead of 4 KB, so the Durable Object adapter is split into the concepts a user imports alone. `toMermaid` and `law` stay their own exports because most users of a machine never draw or check one. The cost that is the limit on Workers is startup, and the size limit is far away: Cloudflare says "A Worker must parse and execute its global scope (top-level code outside of handlers) within 1 second." and "Larger bundles and expensive initialization code in global scope increase startup time." and "Only the uncompressed bundle size counts." (64 MiB). A concept object is a literal built once at module scope, so no concept adds work to startup beyond its parse. The Wrangler docs confirm the bundler: "By default, Wrangler bundles your Worker code using [`esbuild`](https://esbuild.github.io/)." The `./extension` object carries `fake` (3.7 KB) and the React hook plumbing into the service worker bundle because the owner's accepted shape puts `.fake` there; the hook itself is a separate export (R7).

## References

Each was opened with a tool in this session and the quoted line was found verbatim in the fetched text (a script run for this ADR asserts all 23).

- Elm package design guidelines, `https://raw.githubusercontent.com/elm/package.elm-lang.org/master/assets/help/design-guidelines.md`: "What specific things are needed to solve that problem?"; "use a custom type where the type is exported but the tags are not"; "A function called `State.runState` is redundant and silly."; "With a name like `State.run` the user is encouraged to disambiguate functions with namespacing, leading to a codebase that will be clearer to people reading the project for the first time."
- TypeScript handbook, Declaration Merging, `https://raw.githubusercontent.com/microsoft/TypeScript-Website/v2/packages/documentation/copy/en/reference/Declaration%20Merging.md`: "Namespaces are flexible enough to also merge with other types of declarations."; "The resulting declaration has properties of both declaration types."; "you may also be familiar with the JavaScript practice of creating a function and then extending the function further by adding properties onto the function".
- zod, Basic usage, `https://raw.githubusercontent.com/colinhacks/zod/main/packages/docs/content/basics.mdx`: "Given any Zod schema, use `.parse` to validate an input."; `error instanceof z.ZodError`; "You can extract this type with the `z.infer<>` utility and use it however you like." One value (`Player`) owns `parse`, `safeParse` and `validate`; the types ride on `z`; the error rides on `z`.
- XState v5 Setup, `https://stately.ai/docs/setup`: "Migrating from bare createMachine({ ... }) to setup({ ... }).createMachine({ ... }) to create a machine is simple." and "Use setup.extend(...) to create a new setup from an existing setup." One entry (`setup`) returns the thing that carries `createMachine` and `extend`.
- React, Rules of Hooks, `https://raw.githubusercontent.com/reactjs/react.dev/main/src/content/reference/rules/rules-of-hooks.md`: "Functions whose names start with `use` are called [*Hooks*](/reference/react) in React." And the lint, `https://raw.githubusercontent.com/facebook/react/main/packages/eslint-plugin-react-hooks/src/rules/RulesOfHooks.ts`, function `isHook`: `return obj.type === 'Identifier' && isPascalCaseNameSpace.test(obj.name);`.
- esbuild API, Tree shaking, `https://esbuild.github.io/api/`: "Within esbuild, this term specifically refers to declaration-level dead code removal." and "member access can invoke a getter which can also have side effects".
- Cloudflare Workers limits, `https://developers.cloudflare.com/workers/platform/limits/`: "A Worker must parse and execute its global scope (top-level code outside of handlers) within 1 second."; "Larger bundles and expensive initialization code in global scope increase startup time."; "Only the uncompressed bundle size counts." Wrangler bundling, `https://developers.cloudflare.com/workers/wrangler/bundling/`: "By default, Wrangler bundles your Worker code using [`esbuild`](https://esbuild.github.io/)."
- jscodeshift README, `https://raw.githubusercontent.com/facebook/jscodeshift/main/README.md`: "jscodeshift is a toolkit for running codemods over multiple JavaScript or TypeScript files." Next.js codemods, `https://raw.githubusercontent.com/vercel/next.js/canary/docs/01-app/02-guides/upgrading/codemods.mdx`: "Codemods are transformations that run on your codebase programmatically." and `npx @next/codemod <transform> <path>`.

## The end state

**58 exports for 58 concepts on 22 in-scope import subpaths** (was 1,054 exports). `./retry-backoff` and `./mem` close; their parts are members. `./effect` and `./testing/effect` keep their 54 exports as on main, so the package ends with 24 import subpaths and 112 exports in place of 26 and 1,108. [ADR 0034](./0034-use-machine-takes-either-engines-run.md) and [ADR 0039](./0039-a-request-is-run-with-an-opt-in-restored-boot.md) stand untouched.

Of the 1,054 in-scope old exports (the two rows of each repeated name map to one member, so a repeated name counts twice here and survives once): **225 consumer-used ones become members or types** (the census's 227 in-scope rows, less two: `tryInterpret`, which `Cmd.define` replaces, and `debounce` on `./flow`, a copy), **140 more that a guide names stay as members or types**, **111 more are the working surface of a concept nobody imports or documents yet** (`circuitBreaker.canPass`, `saga.init`; a concept with no verbs cannot be used, so they ride as members), **521 become internal** (no consumer, no guide, not needed to use the concept; the code stays, the name stops being public), and **57 are deleted** (38 owed-ledger exports across three subpaths, 15 same-name copies on a second subpath, `tryInterpret`, `createAgent`, `awaitTerminal` and `detectUpdateForm`).

| Export | Subpath | Tier | Shape | Members (verbs and values) | Types, errors and constants that ride on it |
|---|---|---|---|---|---|
| `defineMachine` | `.` | stable | function; the machine it returns carries the verbs | instance: `apply` `tryApply` `accepts` `replay` `fold` `foldUpdates` `tryFold` `trace` `describe` `matches`; data: `init` `update` `subs` `cmds` `identity`. static: `is` `reducer` `noop` `absurd` | `Machine` `Any` `Types` `Reducer` `Transitions` `ExhaustiveTransitions` `SyncReturn` `Tagged` `UpdateForm` `Shape` `Identity` `Step` `Fold` `FoldRefusal`, extractors `Model<M>` `Msg<M>` `Cmd<M>` `Sub<M>` `Ctx<M>`; error `NoCellError` — closes #950 (State, Msg and Cmd come from the machine) and #958 (`is`, `Any`) for machines `defineMachine` builds; a machine from `./effect` `Machine.make` is accepted by `is` and carries no verbs while that subpath stays as it is |
| `Cmd` | `.` | stable | object + type | `define` `none` `batch` `when` `whenDefined` `ok` `err` `owed` `deliveryId` `detached` | `Def` `Input` `Of` `Value` `Settled` `SettledOk` `SettledErr` `OkOf` `ErrOf` `ErrorsOf` `DeclaredErrorsOf` `AnyDef` `Outcome` `Owed` `MalformedResult` `TaggedError` `Interpret` `InterpretCell` `InterpretDetached` `InterpretArg` `Helpers`; errors `NameCollisionError` `UndeclaredFailureError` `OutcomeContractError` `AsyncSchemaError` |
| `Sub` | `.` | stable | object + type | `timeout` `interval` `eventSource` `eventTarget` `broadcastChannel` `webSocket` `reconnectingWebSocket` `port` `transport` `define` `resource` `id` `idOf` `hash` | `Keyed` `Dispose` `Subscribe` `SubscribeArg` `Handler` `Timer` `TimerDeps` `Builtin` `BuiltinType` `Id` `ServerSentEvent` and the option types of each factory |
| `Store` | `.` | stable | object + interface | `memory` `memoryJournal` `eventSourced` `row` `isFenced` `isLogged` `refuse` `migrate` `ledger` `updates` | `Fenced` `Unfenced` `Deletable` `Logged` `Migrated` `Boundary` `Schema` `RowPort` `EventSourcedOptions` `FencedRead`, the journal contract (`Journal` `FencedJournal` `JournalEntry` `JournalRead` `JournalAppend` `JournalRefusal` `JournalConflict` `EncodedRecord`) and the log contract (`LogAppend` `LogCommit` `LogConfirmation` `LogDisposition` `LogFailure` `LogMessage` `LogRead` `LogRecord` `LogStep` `LoggedTimer` `PersistedLogRecord`); errors `ConflictError` `RefusedError` `Refusal` — `eventSourced`, `row` and `memoryJournal` keep their `@experimental` TSDoc on a stable export, as MAINTAINING.md already allows |
| `Runtime` | `.` | stable | object + interface | `history` | `Handle` `BootedHandle` `BootingRuntime` `Ref` `Options` `Engine` `HandlerFamily` `HandlersFor` `PromiseHandlers` `Handlers` `Wired` `CtxArg` `NoCtx` `Supervision` `SupervisionStrategy` `DispatchOptions` `DispatchSettle` `StoreAndOnError` `OnError` `ErrorContext` `ErrorPhase` `TelemetryEvent` `TelemetrySink` `TellAnswer`; errors and notices `DiscardedError` `DiscardNotice` `DispatchDiscardedError` `QuiescenceTimeoutError` `DisposeTimeoutNotice` `DrainTimeoutNotice` `IdentityDropNotice` `SubFailedError` |
| `definePort` | `.` | stable | function | (none) | `Port` `Emitter`; error `NameCollisionError` |
| `idempotentEffect` | `.` | stable | function | `guard` | `Guard` `Outcome` `Key` `Effect` — the receiver-side dedupe ADR 0038 keeps; the owed-ledger family around it is deleted |
| `prediction` | `.` | stable | object | `ack` `initAck` `none` `nextSeq` `tag` `partition` `reconcile` | `Ack` `AckPartition` `Seq` `SeqTagged` |
| `compose` | `.` | stable | object | `liftSlice` `readInOrder` | `ReadStep` |
| `law` | `.` | stable | object | `invariant` `terminates` `trace` | `Break` (was `LawBreak`) — the home of the laws on the non-Effect side, replacing the copy on `./pbt`; `./testing/effect` keeps its own copy as on main. Imports no `fast-check`, `effect` or `vitest` |
| `run` | `./promise` | stable | function | `toDone`; on the handle `ready` gives (`Booted`): `tell(msg)` | `Handle` `Booted` `BootingRuntime` `Options` `ToDoneOptions`; errors `DriveFailedError` `DriveStalledError` |
| `useMachine` | `./react` | stable | hook | (none) | `Opts` |
| `useRuntime` | `./react` | stable | hook | (none) | `Opts` `View` |
| `extension` | `./extension` | stable | function(machine) returning the host | `background` `connect` `store` `subs` `context` `fake` `passThrough` | `BridgeClient` `BridgeClientOpts` `BridgeRuntimeOpts` `BridgeTabClientOpts` `FakeChrome` and the option types of each Sub in `subs` — `subs` is `{ alarm, message, storageChange, tabsEvent }`; `connect({ tabId })` is the tab client |
| `useExtension` | `./extension` | stable | hook | (none) | `Opts` `Result` — the `use` name stays top-level so the Rules of Hooks lint sees the call; see Shapes |
| `node` | `./node` | stable | object | `fileStore` `fileJournal` `subs` `sendToWebSocket` | `FileStoreOptions` and the Node Sub types; error `FileLockTimeoutError` |
| `agentHost` | `./do` | stable | function | (none) | `Host`; error `HostOverlapError` |
| `doStore` | `./do` | stable | function | `eventSourced` `eventLog` `readTrace` | `EventSourced` `LogReader` `LogHead` `LogFormat` `StoredFrame` `FrameEvidence` `FrameReadOptions` `RecordingBreak` `Options`; errors `RestoreInterruptedError` `RecordingUnavailableError` |
| `stepHost` | `./do` | stable | function | `loop` `machine` `gateway` | `Engine` `Transport` `Execute` `NextStep` `Request` `Outcome` `LoopMsg` `LoopState` `DeferredResponse` `Alarm` |
| `sseHub` | `./do` | stable | function | `projection` `fromAgentEvents` | `Hub` `Frame` `Options`; error `FrameError` |
| `sockets` | `./do` | stable | object | `acceptCommand` `acceptDurableCommand` `acceptPresence` `broadcast` `broadcastFrame` `broadcastHibernatable` `register` `presenceCount` `OPEN` | `Attachable` `PresenceSocket` `BroadcastOptions` `BroadcastReport` |
| `projection` | `./do` | stable | object | `registry` `run` `drive` `rebuild` `idString` | `Projection` `Registry` `Runner` `Update` `Id` |
| `durableTimer` | `./do` | stable | function | (none) | `Timer` `Config` |
| `runToken` | `./do` | stable | object | `mint` `equal` | (none) |
| `testMachine` | `./testing` | stable | function(machine, ctx) returning the bound harness | `step` `expectFinalState` `expectCmdEmitted` `expectCmdSequence` `expectActiveSubs` `expectReplayDeterministic`; static: `stateFactory` `noopRuntime` | `Bound` `ReplayOpts` `StateFactory` — the free forms are deleted; `bindMachine`'s own TSDoc says both coexist |
| `drive` | `./testing/promise` | stable | function | `trace` `maxRounds` | `Options` `Result` `TraceEntry`; errors `NoHandlerError` `RoundsExceededError` |
| `property` | `./pbt` | stable | object | `invariant` `trace` `terminates` `arb` (`msg` `constant` `record` `sequence` `guided`) `msgTypeKeys` `stubCtx` | `MsgTable` `Opts` `Run` `MsgCount`; error `PropertyFailure` |
| `journalConformance` | `./pbt` | stable | function | (none) | `Fixture` `Factory` `Result` `Case` `Options` |
| `defineAgent` | `./agent` | experimental | function | `tool` `agentTool` `toolRouter` `status` `cancelMsg` `events` `renderPrompt` `isReservedToolName` `transcript` `plainModel` `contentParts` `resolveMediaParts` `toolErrorReason` `COMPACTION_PURPOSE` | `Model` `Msg` `State` `Event` `Message` `Turn` `Domain` `DomainEvent` `Compaction` `ContentPart` `PlainModel` `ToolCall` `ToolFailure` `ToolResult` and the other types a guide or consumer names; error `MissingAgentDomainError` — `createAgent` is deleted; the 111 agent exports no one names become internal |
| `traceAgent` | `./otel` | experimental | function | `spans` `traceId` `maskBase64` | `Spans` `Mask` `Options` `Source` |
| `retry` | `./resilience` | battery | function(fn, opts) = retryToSuccess | `init` `recordFailure` `shouldRetry` `nextDelayMs` `backoff` `elapsedMs` `rng` `defaultRng` `defaultPolicy` | `Policy` `AnyPolicy` `DurationPolicy` `Curve` `State` `TimedState` `Jitter` `Rng` `Budget` `Options`; error `ExhaustedError` — `./retry-backoff` closes; its parts are members |
| `resilientCall` | `./resilience` | battery | function(config) | `cmd` `DEFAULT_NAME` | `Config` `State` `Phase` `Budget` and the Msg types a member signature names |
| `circuitBreaker` | `./resilience` | battery | object | `init` `canPass` `onFailure` `onSuccess` `defaultPolicy` | `Config` `Policy` `State` |
| `rateLimit` | `./resilience` | battery | object | `initBucket` `refill` `tryConsume` `initWindow` `record` `remaining` | `Config` `TokenBucket` `SlidingWindow` |
| `ttlCache` | `./resilience` | battery | object | `init` `get` `set` `has` `remove` `evictExpired` `evictionSub` | `Config` `Entry` |
| `tokenRefresh` | `./resilience` | battery | function(config) | `init` `cmd` `refreshToken` | `State` `Config` `Msg` |
| `authedCall` | `./resilience` | battery | function(config) | (none) | `Config` `State` `Cmd` |
| `deadline` | `./resilience` | battery | object | `exceeded` `msgType` `sub` `subs` `subscribe` `nextTimer` `armTimer` | `Opts` `ExceededError` |
| `debounce` | `./timing` | battery | function | (none) | `Debounced` |
| `throttle` | `./timing` | battery | function | (none) | `Throttled` |
| `throttledInput` | `./timing` | battery | function(config) | `init` `input` `onFlush` `settled` `subsFor` `subscribe` | `Config` `Knob` `Settled` `Pending` |
| `batchWindow` | `./flow` | battery | function(config) | `init` `add` `onWindow` `expired` `subsFor` `subscribe` | `Config` `Knob` `Window` |
| `fanOut` | `./flow` | battery | function(config) | `init` `isComplete` | `Config` `State` `Ports` `Done` `Failed` |
| `monitoredRun` | `./flow` | battery | function(config) | (none) | `Config` `State` `Cmd` |
| `poller` | `./flow` | battery | function(config) | (none) | `Config` `State` `Sub` |
| `reconciler` | `./flow` | battery | function(config) | (none) | `Config` `State` `Phase` |
| `saga` | `./flow` | battery | function(config) | `init` `isAborted` `isCommitted` `isCompensationFailed` `isSettled` | `Config` `State` `Step` `Phase` |
| `workflow` | `./flow` | battery | function(config) | `fold` `route` `activityDef` `compensationDef` `MSG_TYPES` `STATUSES` | `Workflow` `State` `Step` `Msg` `Status` |
| `runToTerminal` | `./flow` | battery | function | (none) | `Options`; error `TimeoutError` |
| `idempotency` | `./idempotency` | battery | function(config) = createIntake | `init` `recall` `remember` `seen` `evictExpired` `processDef` `replayDef` | `Store` `Entry` `Config` `State` |
| `paginate` | `./paginate` | battery | function(config) = iteratePages | `walk` `init` `start` `recordPage` `drain` `resume` `isDone` `defaultPolicy` `PAGE_KEY` | `Config` `State` `Policy` `WalkConfig` |
| `workQueue` | `./work-queue` | battery | function(store) | on the queue it returns: `list` `enqueue` `claimNext` `markDone` `markFailed` `markCancelled` `retryItem` `resetRunningToPending` `removeItem` `bindOutput` | `Item<J>` `ItemStatus` `Queue<J>` — the pure ops and the verb seam `queueAdapter` stay in `src/internal/work-queue/`, where tea's own compositions already import them |
| `recorder` | `./persistence` | battery | function(runtime, opts) | `replay` `replayStored` `parse` `write` `attachment` `deepEqual` | `Recorder` `Trace` `Replay` `Options` — `./parity`'s `Trace` and `RecorderOptions` are these |
| `snapshot` | `./persistence` | battery | function(config) = createSnapshot | `writeDef` `loadDef` | `Config` `State` `Knob` |
| `jev` | `./jev` | battery | object | `ask` `askCmd` `classifyBatch` `questions` `decodeReply` `parseAnswers` `offlineAnswer` `classifyStatus` `isErr` `isTransientAskErr` `askErrOf` `callThrew` `ENDPOINT` `DEFAULT_MODEL` | the 60 protocol and ask types, without the `Jev` prefix: `Answer` `Answers` `Question` `QuestionMap` `State` `Text` `Usage` `Request` `HttpReply` `Ok` `AskErr` `ChoiceAnswer` `ChoiceQuestion` `NoulAnswer` `NoulQuestion` |
| `parity` | `./parity` | battery | object | `record` `golden` `normalize` `equal` | `Recording` `Schema` — grandfathered by production usage |
| `devtools` | `./devtools` | stable | object | `MsgLog` `StateDiff` `StateInspector` `diff` `formatDiff` | `MsgLogEntry` and the props types |
| `toMermaid` | `./machine-viz` | stable | function | (none) | `Options` |

`defineMachine` carries the verbs on the machine it returns. They are stamped non-enumerably, the way `__form` is today, so spreading a machine, `structuralHash`, and JSON of a machine see no change. `defineMachine.Model<M>`, `.Msg<M>`, `.Cmd<M>`, `.Sub<M>` and `.Ctx<M>` read the five types off a machine; `apply`, `tryApply`, `trace` and `fold` take State, Msg and Cmd from the machine they hang on, which closes #950, and `defineMachine.is` with `defineMachine.Any` closes #958.

### Shapes decided

- **Errors a user catches** ride on the export that throws them (R5): `Store.RefusedError` (what `ready` rejects with), `Store.ConflictError`, `Runtime.DiscardedError`, `defineMachine.NoCellError` (what `apply` throws), `Cmd.UndeclaredFailureError`, `run.DriveStalledError`, `retry.ExhaustedError`, `runToTerminal.TimeoutError`. Their `_tag`s and messages do not change.
- **`run` is the Promise engine's.** `driveToDone` is `run.toDone` with `DriveFailedError` and `DriveStalledError` beside it. `tell` belongs to the run, not the machine: its first parameter was the run, which R2 forbids on a free function and MAINTAINING.md states ("`tell` asks for a `Run`"). It becomes `rt.tell(msg)`, a member of the handle that `ready` resolves to (`run.Booted`), one implementation in `src/internal/engine/tell.ts`. A hand-built `Runtime` has no `tell`, so the compile-time refusal of #782 stays. `TellAnswer` rides on `Runtime`. The Effect engine keeps `tell(machine, rt, msg)`, `runIn`, `spawn` and `stop` exactly as on main and calls the same internal implementation; until its lane moves it the two engines differ here, and `useMachine(machine, { run: runIn(rt), ctx })` is unchanged.
- **`useMachine` and `useRuntime`** are two exports because they are two concepts: one owns a run for a mount, the other renders a run something else owns. Each is a top-level `use…` name (R7). This **departs from the owner's sketch** of `extension(machine).useState`: the React lint recognises a member hook only on a PascalCase identifier, and `extension(machine)` is a call, so hook-order mistakes on it would go unchecked. `useExtension(machine, opts)` is the hook; `extension(machine)` keeps `background`, `connect`, `store`, `subs`, `context`, `fake` and `passThrough`.
- **`./do` splits into eight concepts**, not one `do` object (R8): its four jobs are the agent host (`agentHost`), the store (`doStore`, with `eventSourced` and `eventLog` members), the step carrier (`stepHost`, with `loop`, `machine` and `gateway`, and `runToken` for its capability token) and SSE (`sseHub`, with `projection` and `fromAgentEvents`). Three more jobs sit in the same subpath and each is its own concept: `sockets` (command and presence sockets, hibernation), `projection` (registry, run, drive, rebuild) and `durableTimer`.
- **The hand-wired `/do` ledger goes** beside the engine-owned log of [ADR 0038](./0038-engine-owned-durable-log.md): `pendingEffectsLedger`, `survivingEffects`, `reissueSurvivingEffects`, `bootResume`, `autoBoot`, `durableDeferredGateway`, `durableCommandCarrier`, `emptyLedger`, `foldLedger`, `isOwed`, `applyEffectEvent` and their event and recorder types, on `.`, `./do` and `./flow`. A logged Cmd is `Cmd.owed()` and `Cmd.deliveryId(ctx)`, and its owner is `Store.eventSourced`. What 0038 keeps is the receiver's dedupe, `idempotentEffect` with `guard`. This supersedes 0038's closing line "Existing `/do` ledger import paths keep their current owner".
- **Stores.** `Store` is the port. `Store.memory` has no host, so it lives on the port, and `./mem` closes. A host-bound store is a member of its host's concept (`node.fileStore`, `doStore`, `extension(machine).store`), as the "Store factory per host" table of MAINTAINING.md already splits them.
- **Tier.** A member inherits its export's subpath tier. `Store.eventSourced`, `Store.row` and `Store.memoryJournal` move from `./persistence` (battery) and `./mem` to the stable root and keep their `@experimental` TSDoc, as MAINTAINING.md allows for `fileJournal`.

## Rules this changes

- **MAINTAINING.md, "Removal, while 0.x", rule 2** says "A collapse **moves parts, never drops them**: the grouped subpath re-exports every primitive of the subpaths it replaces." What it protects is a consumer losing a capability in a collapse. It is replaced in the slice that lands first with: *a collapse moves every capability a consumer or a guide uses to a member of the concept's export, and an export with no consumer and no guide page becomes internal; the changeset names each one.* The 535 internal exports are the case.
- **[ADR 0014](./0014-typed-effect-channels-on-cmd-constructors.md)** names `tryInterpret`; **[ADR 0015](./0015-hide-the-wiring-never-the-state.md)** and 0040/0043/0044 name `createAgent`; **[ADR 0017](./0017-fencing-is-an-optional-store-widening.md)** names `memoryStore`; **[ADR 0032](./0032-effect-property-tests-draw-answers-from-cmd-schemas.md)** names the laws on `./pbt`; **[ADR 0045](./0045-a-pure-fold-drops-what-the-engine-drops.md)** names `applyCell` and the folds, and ADR 0006 names `foldMsgs`, `replay` and `formOf`. Each gets a one-line amendment in the slice that renames the name, the way [ADR 0027](./0027-one-impure-kind-and-one-word-per-concept.md) carries one. ADRs 0034 and 0035 are not amended: they are about the Effect lane.
- **[ADR 0006](./0006-client-prediction-fold-seam-and-pure-boundary.md)** stands: `machine.fold(base, msgs)` is `foldMsgs` and still returns the State alone, `machine.replay(opts)` keeps `{ msgs, ctx, loaded? }` and its `loaded` contract, and the verbs live in `src/pure/`, whose import graph never reaches the runtime (`src/pure/import-graph.test.ts`). **[ADR 0026](./0026-tea-owns-typed-ports-and-tell.md)** and [0029](./0029-ports-live-at-program-layer.md): `tell` stands, as `rt.tell(msg)` on the run handle. **[ADR 0010](./0010-export-map-tiers.md)** stands: tiers stay per subpath. **[ADR 0011](./0011-errors-as-data.md)** stands: a thrown class is still a contract breach, and now rides on its export. **[ADR 0021](./0021-handler-outcome-becomes-the-msg.md)** stands: `Cmd.ok` and `Cmd.err` build the outcome the engine turns into the Msg. These came out of `fabrika adr sweep --new 0047`; the other ADRs it shortlisted do not touch an export name.
- **`src/public-subpaths.test.ts`** pins subpaths and stays; each slice updates its list. This ADR adds no new check: a reviewer reads the barrel against the concept table with the `rg` commands in the rules.

## Codemod

Shipped as `packages/tea-codemod` (`@demlik/tea-codemod`), a package of its own because "every package under `packages/` publishes to npm on its own version", on the model Next.js uses: "Codemods are transformations that run on your codebase programmatically." and `npx @next/codemod <transform> <path>`. It runs on jscodeshift, "a toolkit for running codemods over multiple JavaScript or TypeScript files." Use: `npx @demlik/tea-codemod one-export <path> [--dry] [--print]`.

The single source is `packages/tea-codemod/renames.json`, one row per old import. The table below is rendered from it between markers by `pnpm --filter @demlik/tea-codemod run table`, a generator and not a gate. No second copy. The codemod's own unit tests check its output on fixtures; no test gates the table. Kinds of rewrite:

- **same name**: the import path changes (`./flow` `debounce` to `./timing`) or nothing does.
- **renamed export**: the concept's one export takes the concept's word (`createAgentHost` becomes `agentHost`, `retryToSuccess` becomes `retry`, `iteratePages` becomes `paginate`).
- **member, type member, error member**: import the export and write the member (`fromTimeout` becomes `Sub.timeout`, `StoreConflictError` becomes `Store.ConflictError`). In type position the member is a type.
- **verb**: a call-shape rewrite, syntactic and without types: `applyCell(a, b, c)` becomes `a.apply(b, c)`, parenthesised when `a` is not an identifier, call or member expression; `foldEvents(m, ctx, loaded, msgs)` becomes `m.trace(msgs, { ctx, loaded })`. A first argument that is a bare `{ update }` object is left untouched and printed as a hand edit: wrap it in `defineMachine` first.
- **manual**: `tryInterpret`. The codemod leaves the code untouched and prints a hand-edit line naming the replacement (`Cmd.define` with a handler that returns `Cmd.ok` or `Cmd.err`), counted in the summary. It writes no comment into a consumer's code, so a `--dry` run and a real run list the same hand edits. The codemod never touches an import from `./effect` or `./testing/effect`.

Four import lines in the census are not exports. `forAll` and `property` from `./pbt` in tea-fabrika's `laws-scan.integration.test.ts` and `law-shape.test.ts` are string fixtures that a lint plugin analyses. Two namespace imports (`import * as X` from `./pbt` and `./react` in tea-fabrika) have no static member list; the codemod reports them.

Rename table, one row for every consumer-used export in scope (the census's 227 in-scope rows, 225 distinct pairs; the four import lines above that are not exports are not rows, and the 21 rows on `./effect` and `./testing/effect` are not changed). The goal column is the row number in `packages/tea/goals.json`.

<!-- tea-codemod:rename-table:start -->
| Old import | New import and member | Rewrite | Goal row |
|---|---|---|---|
| `.` `absurd` | `.` `defineMachine.absurd` | member | 1 |
| `.` `acceptedTypes` | `.` `machine.accepts(state)` | verb: `f(m, …)` becomes `m.verb(…)` | 2 |
| `.` `acceptsOf` | `.` `machine.accepts({ _tag })` | verb: `f(m, …)` becomes `m.verb(…)` | 2 |
| `.` `AnyCmdDef` | `.` `Cmd.AnyDef` | type member | 8 |
| `.` `appliedEffects` | `.` `idempotentEffect.guard` | member | 15 |
| `.` `AppliedEffectsGuard` | `.` `idempotentEffect.Guard` | type member | 15 |
| `.` `applyCell` | `.` `machine.apply(state, msg)` | verb: `f(m, …)` becomes `m.verb(…)` | 2 |
| `.` `applyCellChecked` | `.` `machine.apply(state, msg)` | verb: `f(m, …)` becomes `m.verb(…)` | 2 |
| `.` `asReducer` | `.` `defineMachine.reducer` | member | 1 |
| `.` `AsyncSchemaError` | `.` `Cmd.AsyncSchemaError` | error member | 8 |
| `.` `Cmd` | `.` `Cmd` | same name | 8 |
| `.` `CmdDef` | `.` `Cmd.Def` | type member | 8 |
| `.` `CmdInput` | `.` `Cmd.Input` | type member | 8 |
| `.` `CmdOf` | `.` `Cmd.Of` | type member | 8 |
| `.` `defineMachine` | `.` `defineMachine` | same name | 1 |
| `.` `DeletableStore` | `.` `Store.Deletable` | type member | 13 |
| `.` `deliveryIdOf` | `.` `Cmd.deliveryId` | member | 9 |
| `.` `DepKeyedSub` | `.` `Sub.Keyed` | type member | 10 |
| `.` `describeMachine` | `.` `machine.describe()` | verb: `f(m, …)` becomes `m.verb(…)` | 4 |
| `.` `Dispose` | `.` `Sub.Dispose` | type member | 10 |
| `.` `DriveStalledError` | `./promise` `run.DriveStalledError` | error member | 18 |
| `.` `ExhaustiveTransitions` | `.` `defineMachine.ExhaustiveTransitions` | type member | 1 |
| `.` `FencedStore` | `.` `Store.Fenced` | type member | 13 |
| `.` `foldMsgs` | `.` `machine.fold(base, msgs)` | verb: `f(m, …)` becomes `m.verb(…)` | 3 |
| `.` `foldUpdates` | `.` `machine.foldUpdates(base, msgs)` | verb: `f(m, …)` becomes `m.verb(…)` | 3 |
| `.` `formOf` | `.` `machine.describe().form` | verb: `f(m, …)` becomes `m.verb(…)` | 4 |
| `.` `fromEventSource` | `.` `Sub.eventSource` | member | 10 |
| `.` `fromInterval` | `.` `Sub.interval` | member | 10 |
| `.` `fromTimeout` | `.` `Sub.timeout` | member | 10 |
| `.` `idempotentEffect` | `.` `idempotentEffect` | same name | 15 |
| `.` `Interpret` | `.` `Cmd.Interpret` | type member | 9 |
| `.` `liftSlice` | `.` `compose.liftSlice` | member | 17 |
| `.` `logLedger` | `.` `Store.ledger` | member | 13 |
| `.` `Machine` | `.` `defineMachine.Machine` | type member | 1 |
| `.` `msgKeysOf` | `.` `machine.describe().msgs` | verb: `f(m, …)` becomes `m.verb(…)` | 4 |
| `.` `NoCellError` | `.` `defineMachine.NoCellError` | error member | 2 |
| `.` `NoCtx` | `.` `Runtime.NoCtx` | type member | 12 |
| `.` `noop` | `.` `defineMachine.noop` | member | 1 |
| `.` `OnError` | `.` `Runtime.OnError` | type member | 12 |
| `.` `Outcome` | `.` `Cmd.Outcome` (type), `Cmd.ok` and `Cmd.err` (values) | member | 9 |
| `.` `Owed` | `.` `Cmd.Owed` | type member | 9 |
| `.` `owed` | `.` `Cmd.owed` | member | 9 |
| `.` `PortEmitter` | `.` `definePort.Emitter` | type member | 11 |
| `.` `readInOrder` | `.` `compose.readInOrder` | member | 17 |
| `.` `ReadStep` | `.` `compose.ReadStep` | type member | 17 |
| `.` `Reducer` | `.` `defineMachine.Reducer` | type member | 1 |
| `.` `Refusal` | `.` `Store.Refusal` | error member | 13 |
| `.` `refuse` | `.` `Store.refuse` | member | 13 |
| `.` `replay` | `.` `machine.replay(opts)` | verb: `f(m, …)` becomes `m.verb(…)` | 3 |
| `.` `Runtime` | `.` `Runtime` | same name | 12 |
| `.` `RuntimeDiscardedError` | `.` `Runtime.DiscardedError` | error member | 12 |
| `.` `RuntimeDiscardNotice` | `.` `Runtime.DiscardNotice` | error member | 12 |
| `.` `ServerSentEvent` | `.` `Sub.ServerSentEvent` | type member | 10 |
| `.` `Settled` | `.` `Cmd.Settled` | type member | 8 |
| `.` `Store` | `.` `Store` | same name | 13 |
| `.` `StoreConflictError` | `.` `Store.ConflictError` | error member | 13 |
| `.` `StoreRefusedError` | `.` `Store.RefusedError` | error member | 13 |
| `.` `structuralHash` | `.` `Sub.hash` | member | 10 |
| `.` `Sub` | `.` `Sub` | same name | 10 |
| `.` `SubId` | `.` `Sub.Id` | type member | 10 |
| `.` `subIdOf` | `.` `Sub.idOf` | member | 10 |
| `.` `Subscribe` | `.` `Sub.Subscribe` | type member | 10 |
| `.` `SubscribeHandler` | `.` `Sub.Handler` | type member | 10 |
| `.` `SyncReturn` | `.` `defineMachine.SyncReturn` | type member | 1 |
| `.` `Tagged` | `.` `defineMachine.Tagged` | type member | 1 |
| `.` `TaggedError` | `.` `Cmd.TaggedError` | type member | 8 |
| `.` `TimerDeps` | `.` `Sub.TimerDeps` | type member | 10 |
| `.` `TimerSub` | `.` `Sub.Timer` | type member | 10 |
| `.` `Transitions` | `.` `defineMachine.Transitions` | type member | 1 |
| `.` `tryApplyCell` | `.` `machine.tryApply(state, msg)` | verb: `f(m, …)` becomes `m.verb(…)` | 2 |
| `.` `tryInterpret` | `.` `Cmd.define` with a handler that returns `Cmd.ok` or `Cmd.err`; the outcome Msgs the call hand-wrote go away | manual | 9 |
| `.` `Wired` | `.` `Runtime.Wired` | type member | 12 |
| `.` `wrapDetached` | `.` `Cmd.detached` | member | 9 |
| `./promise` `BootingRun` | `./promise` `run.Handle` | type member | 18 |
| `./promise` `driveToDone` | `./promise` `run.toDone` | member | 18 |
| `./promise` `run` | `./promise` `run` | same name | 18 |
| `./do` `AgentHost` | `./do` `agentHost.Host` | type member | 25 |
| `./do` `AlarmStorage` | `./do` `stepHost.Alarm` | type member | 27 |
| `./do` `appliedEffects` | `.` `idempotentEffect.guard` | member | 15 |
| `./do` `AppliedEffectsGuard` | `.` `idempotentEffect.Guard` | type member | 15 |
| `./do` `constantTimeEqual` | `./do` `runToken.equal` | member | 32 |
| `./do` `createAgentHost` | `./do` `agentHost` | renamed export | 25 |
| `./do` `deferredGateway` | `./do` `stepHost.gateway` | member | 27 |
| `./do` `DeferredStepResponse` | `./do` `stepHost.DeferredResponse` | type member | 27 |
| `./do` `doEventLogReader` | `./do` `doStore.eventLog` | member | 26 |
| `./do` `doEventSourcedStore` | `./do` `doStore.eventSourced` | member | 26 |
| `./do` `EventLogHead` | `./do` `doStore.LogHead` | type member | 26 |
| `./do` `EventLogReader` | `./do` `doStore.LogReader` | type member | 26 |
| `./do` `EventSourcedStore` | `./do` `doStore.EventSourced` | type member | 26 |
| `./do` `ExecuteStep` | `./do` `stepHost.Execute` | type member | 27 |
| `./do` `FrameEvidence` | `./do` `doStore.FrameEvidence` | type member | 26 |
| `./do` `FrameReadOptions` | `./do` `doStore.FrameReadOptions` | type member | 26 |
| `./do` `idempotentEffect` | `.` `idempotentEffect` | same name | 15 |
| `./do` `LogFormat` | `./do` `doStore.LogFormat` | type member | 26 |
| `./do` `mintRunToken` | `./do` `runToken.mint` | member | 32 |
| `./do` `NextStep` | `./do` `stepHost.NextStep` | type member | 27 |
| `./do` `RecordingBreak` | `./do` `doStore.RecordingBreak` | type member | 26 |
| `./do` `RestoreInterruptedError` | `./do` `doStore.RestoreInterruptedError` | error member | 26 |
| `./do` `runProjection` | `./do` `projection.run` | member | 30 |
| `./do` `runStepLoop` | `./do` `stepHost.loop` | member | 27 |
| `./do` `sseHub` | `./do` `sseHub` | same name | 28 |
| `./do` `StepEngine` | `./do` `stepHost.Engine` | type member | 27 |
| `./do` `stepHost` | `./do` `stepHost` | same name | 27 |
| `./do` `StepLoopMsg` | `./do` `stepHost.LoopMsg` | type member | 27 |
| `./do` `StepLoopState` | `./do` `stepHost.LoopState` | type member | 27 |
| `./do` `StepOutcome` | `./do` `stepHost.Outcome` | type member | 27 |
| `./do` `StepRequest` | `./do` `stepHost.Request` | type member | 27 |
| `./do` `StepTransport` | `./do` `stepHost.Transport` | type member | 27 |
| `./do` `StoredFrame` | `./do` `doStore.StoredFrame` | type member | 26 |
| `./node` `fileStore` | `./node` `node.fileStore` | member | 24 |
| `./mem` `memoryJournal` | `.` `Store.memoryJournal` | member | 13 |
| `./mem` `memoryStore` | `.` `Store.memory` | member | 13 |
| `./react` `useMachine` | `./react` `useMachine` | same name | 20 |
| `./react` `useRuntime` | `./react` `useRuntime` | same name | 21 |
| `./react` `ViewHandle` | `./react` `useRuntime.View` | type member | 21 |
| `./testing` `expectActiveSubs` | `./testing` `testMachine(machine, ctx).expectActiveSubs(opts)` | verb: `f(m, …)` becomes `m.verb(…)` | 33 |
| `./testing` `step` | `./testing` `testMachine(machine, ctx).step(state, msg)` | verb: `f(m, …)` becomes `m.verb(…)` | 33 |
| `./testing/promise` `drive` | `./testing/promise` `drive` | same name | 34 |
| `./pbt` `arbConstantMsg` | `./pbt` `property.arb.constant` | member | 37 |
| `./pbt` `arbGuidedSequence` | `./pbt` `property.arb.guided` | member | 37 |
| `./pbt` `arbMsg` | `./pbt` `property.arb.msg` | member | 37 |
| `./pbt` `arbMsgSequence` | `./pbt` `property.arb.sequence` | member | 37 |
| `./pbt` `arbRecordMsg` | `./pbt` `property.arb.record` | member | 37 |
| `./pbt` `foldEvents` | `.` `machine.trace(msgs, { ctx, loaded })` | verb: `f(m, …)` becomes `m.verb(…)` | 3 |
| `./pbt` `MsgArbitraryTable` | `./pbt` `property.MsgTable` | type member | 37 |
| `./pbt` `propertyInvariant` | `./pbt` `property.invariant` | member | 37 |
| `./pbt` `propertyTrace` | `./pbt` `property.trace` | member | 37 |
| `./pbt` `Step` | `.` `defineMachine.Step` | type member | 3 |
| `./pbt` `stubCtxThrowingProxy` | `./pbt` `property.stubCtx` | member | 37 |
| `./agent` `agentCancelMsg` | `./agent` `defineAgent.cancelMsg` | member | 39 |
| `./agent` `AgentDomain` | `./agent` `defineAgent.Domain` | type member | 39 |
| `./agent` `AgentDomainEvent` | `./agent` `defineAgent.DomainEvent` | type member | 39 |
| `./agent` `AgentEvent` | `./agent` `defineAgent.Event` | type member | 39 |
| `./agent` `AgentMessage` | `./agent` `defineAgent.Message` | type member | 39 |
| `./agent` `AgentTurn` | `./agent` `defineAgent.Turn` | type member | 39 |
| `./agent` `COMPACTION_PURPOSE` | `./agent` `defineAgent.COMPACTION_PURPOSE` | member | 39 |
| `./agent` `ContentPart` | `./agent` `defineAgent.ContentPart` | type member | 39 |
| `./agent` `defineAgent` | `./agent` `defineAgent` | same name | 39 |
| `./agent` `DefineAgentCompaction` | `./agent` `defineAgent.Compaction` | type member | 39 |
| `./agent` `DefinedAgentModel` | `./agent` `defineAgent.Model` | type member | 39 |
| `./agent` `DefinedAgentMsg` | `./agent` `defineAgent.Msg` | type member | 39 |
| `./agent` `DefinedAgentState` | `./agent` `defineAgent.State` | type member | 39 |
| `./agent` `isReservedToolName` | `./agent` `defineAgent.isReservedToolName` | member | 39 |
| `./agent` `PlainModel` | `./agent` `defineAgent.PlainModel` | type member | 39 |
| `./agent` `renderPrompt` | `./agent` `defineAgent.renderPrompt` | member | 39 |
| `./agent` `status` | `./agent` `defineAgent.status` | member | 39 |
| `./agent` `tool` | `./agent` `defineAgent.tool` | member | 39 |
| `./agent` `ToolCall` | `./agent` `defineAgent.ToolCall` | type member | 39 |
| `./agent` `ToolFailure` | `./agent` `defineAgent.ToolFailure` | type member | 39 |
| `./agent` `ToolResult` | `./agent` `defineAgent.ToolResult` | type member | 39 |
| `./agent` `toolRouter` | `./agent` `defineAgent.toolRouter` | member | 39 |
| `./otel` `agentSpans` | `./otel` `traceAgent.spans` | member | 40 |
| `./otel` `AgentSpans` | `./otel` `traceAgent.Spans` | type member | 40 |
| `./otel` `maskBase64DataUris` | `./otel` `traceAgent.maskBase64` | member | 40 |
| `./otel` `runTraceId` | `./otel` `traceAgent.traceId` | member | 40 |
| `./otel` `SpanMask` | `./otel` `traceAgent.Mask` | type member | 40 |
| `./retry-backoff` `AnyRetryPolicy` | `./resilience` `retry.AnyPolicy` | type member | 41 |
| `./retry-backoff` `asRng` | `./resilience` `retry.rng` | member | 41 |
| `./retry-backoff` `BackoffCurve` | `./resilience` `retry.Curve` | type member | 41 |
| `./retry-backoff` `backoffDelay` | `./resilience` `retry.backoff` | member | 41 |
| `./retry-backoff` `defaultRng` | `./resilience` `retry.defaultRng` | member | 41 |
| `./retry-backoff` `DurationRetryPolicy` | `./resilience` `retry.DurationPolicy` | type member | 41 |
| `./retry-backoff` `initRetry` | `./resilience` `retry.init` | member | 41 |
| `./retry-backoff` `nextDelayMs` | `./resilience` `retry.nextDelayMs` | member | 41 |
| `./retry-backoff` `recordFailure` | `./resilience` `retry.recordFailure` | member | 41 |
| `./retry-backoff` `retryElapsedMs` | `./resilience` `retry.elapsedMs` | member | 41 |
| `./retry-backoff` `RetryPolicy` | `./resilience` `retry.Policy` | type member | 41 |
| `./retry-backoff` `RetryState` | `./resilience` `retry.State` | type member | 41 |
| `./retry-backoff` `shouldRetry` | `./resilience` `retry.shouldRetry` | member | 41 |
| `./retry-backoff` `TimedRetryState` | `./resilience` `retry.TimedState` | type member | 41 |
| `./resilience` `createTokenRefresh` | `./resilience` `tokenRefresh` | renamed export | 46 |
| `./resilience` `RetryExhaustedError` | `./resilience` `retry.ExhaustedError` | error member | 41 |
| `./resilience` `retryToSuccess` | `./resilience` `retry` | renamed export | 41 |
| `./resilience` `TokenState` | `./resilience` `tokenRefresh.State` | type member | 46 |
| `./timing` `createThrottledInput` | `./timing` `throttledInput` | renamed export | 51 |
| `./timing` `debounce` | `./timing` `debounce` | same name | 49 |
| `./flow` `debounce` | `./timing` `debounce` | same name | 49 |
| `./flow` `runToTerminal` | `./flow` `runToTerminal` | same name | 59 |
| `./flow` `TerminalTimeoutError` | `./flow` `runToTerminal.TimeoutError` | error member | 59 |
| `./idempotency` `initStore` | `./idempotency` `idempotency.init` | member | 60 |
| `./idempotency` `recall` | `./idempotency` `idempotency.recall` | member | 60 |
| `./idempotency` `remember` | `./idempotency` `idempotency.remember` | member | 60 |
| `./paginate` `iteratePages` | `./paginate` `paginate` | renamed export | 61 |
| `./persistence` `eventSourcedStore` | `.` `Store.eventSourced` | member | 13 |
| `./persistence` `parseJSONL` | `./persistence` `recorder.parse` | member | 63 |
| `./persistence` `recorder` | `./persistence` `recorder` | same name | 63 |
| `./persistence` `Recorder` | `./persistence` `recorder.Recorder` | type member | 63 |
| `./persistence` `ReplayResult` | `./persistence` `recorder.Replay` | type member | 63 |
| `./persistence` `replayStoredTrace` | `./persistence` `recorder.replayStored` | member | 63 |
| `./persistence` `replayTrace` | `./persistence` `recorder.replay` | member | 63 |
| `./persistence` `RowPort` | `.` `Store.RowPort` | type member | 14 |
| `./persistence` `rowStore` | `.` `Store.row` | member | 14 |
| `./persistence` `Trace` | `./persistence` `recorder.Trace` | type member | 63 |
| `./persistence` `traceAttachment` | `./persistence` `recorder.attachment` | member | 63 |
| `./persistence` `writeTrace` | `./persistence` `recorder.write` | member | 63 |
| `./jev` `decodeJevReply` | `./jev` `jev.decodeReply` | member | 65 |
| `./jev` `DEFAULT_JEV_MODEL` | `./jev` `jev.DEFAULT_MODEL` | member | 65 |
| `./jev` `isTransientJevAskErr` | `./jev` `jev.isTransientAskErr` | member | 65 |
| `./jev` `JEV_ENDPOINT` | `./jev` `jev.ENDPOINT` | member | 65 |
| `./jev` `JevAnswer` | `./jev` `jev.Answer` | type member | 65 |
| `./jev` `JevAnswers` | `./jev` `jev.Answers` | type member | 65 |
| `./jev` `JevAskErr` | `./jev` `jev.AskErr` | type member | 65 |
| `./jev` `jevAskErrOf` | `./jev` `jev.askErrOf` | member | 65 |
| `./jev` `jevCallThrew` | `./jev` `jev.callThrew` | member | 65 |
| `./jev` `JevChoiceAnswer` | `./jev` `jev.ChoiceAnswer` | type member | 65 |
| `./jev` `JevChoiceQuestion` | `./jev` `jev.ChoiceQuestion` | type member | 65 |
| `./jev` `JevHttpReply` | `./jev` `jev.HttpReply` | type member | 65 |
| `./jev` `JevNoulAnswer` | `./jev` `jev.NoulAnswer` | type member | 65 |
| `./jev` `JevNoulQuestion` | `./jev` `jev.NoulQuestion` | type member | 65 |
| `./jev` `JevOk` | `./jev` `jev.Ok` | type member | 65 |
| `./jev` `JevQuestionMap` | `./jev` `jev.QuestionMap` | type member | 65 |
| `./jev` `jevQuestions` | `./jev` `jev.questions` | member | 65 |
| `./jev` `JevRequest` | `./jev` `jev.Request` | type member | 65 |
| `./jev` `JevState` | `./jev` `jev.State` | type member | 65 |
| `./jev` `JevText` | `./jev` `jev.Text` | type member | 65 |
| `./jev` `JevUsage` | `./jev` `jev.Usage` | type member | 65 |
| `./parity` `goldenReplay` | `./parity` `parity.golden` | member | 66 |
| `./parity` `normalizeForParity` | `./parity` `parity.normalize` | member | 66 |
| `./parity` `parityEqual` | `./parity` `parity.equal` | member | 66 |
| `./parity` `Recording` | `./parity` `parity.Recording` | type member | 66 |
| `./parity` `recordRun` | `./parity` `parity.record` | member | 66 |
| `./parity` `Trace` | `./persistence` `recorder.Trace` | type member | 63 |
| `./devtools` `MsgLog` | `./devtools` `devtools.MsgLog` | member | 67 |
| `./devtools` `StateDiff` | `./devtools` `devtools.StateDiff` | member | 67 |
| `./devtools` `StateInspector` | `./devtools` `devtools.StateInspector` | member | 67 |
<!-- tea-codemod:rename-table:end -->

## Consequences

- **Every in-scope consumer breaks, once, mechanically.** File-level occurrences in the census that the codemod rewrites: tea-fabrika 310 files (89 distinct imports), phoenix 73 files (22), demlik's other packages 44 files (31). tea-fabrika moves first, because a consumer that has not moved cannot take the release. Imports from `./effect` and `./testing/effect` do not change.
- **Tier moves.** The root grows `Store.eventSourced`, `Store.row` (experimental TSDoc) and `law` (experimental TSDoc). The root stays free of `effect`, `fast-check`, `vitest` and `node:`; `src/entry-points.import-graph.test.ts` keeps holding that.
- **Docs.** `docs/reference/` regenerates (typedoc already knows kind "Namespace" in `typedoc-model.ts`, and code-graph's `api` reader handles `ts.isModuleDeclaration`; the pilot slices prove both render a member's TSDoc). The executable guides under `src/docs/` and `AGENTS.md` rules are rewritten to the members.
- **Release.** One breaking minor after the last slice lands, per the no-backcompat-pre-1.0 rule: changesets accumulate with `**Breaking`, and the codemod publishes in the same release. The API ratchet reads the marker on each `removed` row.
- **Work in flight.** Of the five branches the other session named, four are merged (`can/tea-agent-ended-table` #1040, `can/tea-recover-from-projection` #1042, `can/tea-one-fold-step` #1043, `can/tea-checked-folds` #1044). `can/tea-bounded-log-store` has no pull request; its commit `32eaf2b5` is ADR 0046 and touches `src/runtime-types.ts`, `src/internal/engine/loop.ts`, `src/internal/persistence/log-store.ts`, `src/internal/persistence/durable-log/*`, `src/node/index.ts` and `src/mem/durable-log.test.ts`. The `Store`, `idempotentEffect`, `node`, `defineMachine`, `Runtime` and `run` slices wait for it. This ADR takes number 0047 because that branch holds 0046.
- **A machine from `./effect` gets the verbs at run time; its type comes from one line in the `defineMachine` slice.** `Machine.make` already calls the root `defineMachine` on the object it returns (`src/effect/machine.ts`), and `defineMachine` stamps that object in place (`Object.defineProperty(m, "__form", …)`, then `return m`). So the `defineMachine` slice stamps the verbs the same way, on the object it is given and never on a copy, and an Effect machine carries `apply`, `tryApply` and the rest at run time with no edit to `./effect`. Only the type is missing: `Machine.make` declares its return as the core `Machine`, which has no verbs. The fix is one return-type change in `src/effect/machine.ts`, to the verb-bearing type `defineMachine` returns. The owner authorised this one line as the single exception to the Scope paragraph, so the `defineMachine` slice makes it, and #950 closes for Effect machines too. `defineMachine.is` accepts both.

## Records

vocabulary: **concept** (one noun a user holds), **member** (a verb, value, type or error that hangs on a concept's export). The first slice adds both to `packages/tea/docs/glossary.md`.
