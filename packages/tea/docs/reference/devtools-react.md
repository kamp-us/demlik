# @demlik/tea/devtools/react

> React views over a tea run. Import `@demlik/tea/devtools/styles.css` once for their look.

Tier: `experimental`

```ts
import { … } from "@demlik/tea/devtools/react";
```

## Exports (10)

| Symbol | Kind | Tier | Summary |
| --- | --- | --- | --- |
| [`MsgLog`](#MsgLog) | Function | experimental | React component that renders a list of `MsgLogEntry` rows as a message log. |
| [`MsgLogEntry`](#MsgLogEntry) | Type | experimental | One row of the `MsgLog`: a timestamp, a category and the text to show. |
| [`MsgLogProps`](#MsgLogProps) | Interface | experimental | Props for `MsgLog`: the rows to render and an optional `className`. |
| [`ObservedRun`](#ObservedRun) | Type | experimental | What `useMsgHistory` reads: a run's `observe`, from either engine. |
| [`StateDiff`](#StateDiff) | Function | experimental | Presentational diff of two states. |
| [`StateDiffProps`](#StateDiffProps) | Interface | experimental | Props for `StateDiff`: the `expected` and `actual` states to compare, and an optional `className`. |
| [`StateInspector`](#StateInspector) | Function | experimental | React component that renders a state value as formatted JSON, and flashes when `flashKey` changes. |
| [`StateInspectorProps`](#StateInspectorProps) | Interface | experimental | Props for `StateInspector`: the `state` to show, an optional `flashKey`, and an optional `className`. |
| [`useMsgHistory`](#useMsgHistory) | Function | experimental | Every Msg `runtime` folds, newest first, as `MsgLog` rows. |
| [`UseMsgHistoryOpts`](#UseMsgHistoryOpts) | Type | experimental | Options for `useMsgHistory`. |

## Declarations

<a id="MsgLog"></a>

### `MsgLog`

```ts
function MsgLog(__namedParameters: MsgLogProps): Element
```

<a id="MsgLogEntry"></a>

### `MsgLogEntry`

```ts
type MsgLogEntry = {
  /** Visual category — drives the row icon. Defaults to "msg" via CSS. */
  kind?: "cmd" | "fail" | "msg" | "ok" | "sub";
  /** Row text — usually the Msg tag plus a short detail. */
  text: string;
  /** Display timestamp (whatever format you produced). */
  ts: string;
}
```

<a id="MsgLogProps"></a>

### `MsgLogProps`

```ts
interface MsgLogProps {
  className?: string;
  history: readonly MsgLogEntry[];
}
```

<a id="ObservedRun"></a>

### `ObservedRun`

```ts
type ObservedRun<M> = {
  observe(observer: (msg: M) => void): () => void;
}
```

<a id="StateDiff"></a>

### `StateDiff`

```ts
function StateDiff(__namedParameters: StateDiffProps): Element
```

<a id="StateDiffProps"></a>

### `StateDiffProps`

```ts
interface StateDiffProps {
  /**
   * The "after" state to compare against `expected` — the recomputed or
   * current model.
   */
  actual: unknown;
  /** Optional className appended to the container. Use to override layout. */
  className?: string;
  /**
   * The baseline / "before" state — what you expected. In a regression view
   * this is a trace's recorded `finalState`; in a time-travel view it's the
   * previous model.
   */
  expected: unknown;
}
```

<a id="StateInspector"></a>

### `StateInspector`

```ts
function StateInspector(__namedParameters: StateInspectorProps): Element
```

<a id="StateInspectorProps"></a>

### `StateInspectorProps`

```ts
interface StateInspectorProps {
  /** Optional className appended to the container. Use to override layout. */
  className?: string;
  /**
   * When this number changes, the inspector flashes. Pass `model.msgCount` or
   * any other monotonic counter you already have. Omit to disable flashing.
   */
  flashKey?: number;
  /**
   * The machine state to display. Render-derived shape — pass whatever you
   * want surfaced to the inspector (often a hand-picked subset of the model).
   */
  state: unknown;
}
```

<a id="useMsgHistory"></a>

### `useMsgHistory`

```ts
function useMsgHistory<M>(
  runtime: ObservedRun<M>,
  opts?: UseMsgHistoryOpts<M>,
): readonly [readonly MsgLogEntry[], () => void]
```

<a id="UseMsgHistoryOpts"></a>

### `UseMsgHistoryOpts`

```ts
type UseMsgHistoryOpts<M> = {
  /** Map a Msg to its row. Default: the Msg's `_tag`, as a `"msg"` row. */
  readonly derive?: (msg: M) => MsgLogEntry;
  /** The most rows kept; the oldest falls off. Default 60. */
  readonly max?: number;
  /** The timestamp source for the default `derive`. A test passes a fixed one. */
  readonly now?: () => string;
}
```
