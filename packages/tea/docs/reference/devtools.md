# @demlik/tea/devtools

> debugging tools for tea machines. They read only what tea already publishes: Msgs are data and update cells are pure.

Tier: `experimental`

```ts
import { … } from "@demlik/tea/devtools";
```

## Exports (7)

| Symbol | Kind | Tier | Summary |
| --- | --- | --- | --- |
| [`diffState`](#diffState) | Function | experimental | Deep-walk two states and return EVERY differing leaf value, in deterministic pre-order (the node before its children; children in array-index order, then sorted-union key order for objects). |
| [`formatDiff`](#formatDiff) | Function | experimental | Pretty multi-line text for a diffState result. |
| [`MachineVizOptions`](#MachineVizOptions) | Interface | experimental | Options controlling diagram emission. |
| [`safeId`](#safeId) | Function | experimental | Sanitize a discriminant string into a Mermaid-safe node identifier. |
| [`safeLabel`](#safeLabel) | Function | experimental | Sanitize text used as a Mermaid edge/transition label (the part after `:`). |
| [`StateChange`](#StateChange) | Interface | experimental | A single differing leaf value between two states. |
| [`toMermaid`](#toMermaid) | Function | experimental | Render a `Machine` as a Mermaid `stateDiagram-v2` string. |

## Declarations

<a id="diffState"></a>

### `diffState`

```ts
function diffState(expected: unknown, actual: unknown): StateChange[]
```

<a id="formatDiff"></a>

### `formatDiff`

```ts
function formatDiff(changes: StateChange[]): string
```

<a id="MachineVizOptions"></a>

### `MachineVizOptions`

```ts
interface MachineVizOptions<S, M> {
  /** Mermaid layout direction. Default `"TB"` (top-to-bottom). */
  direction?: "LR" | "TB";
  samples?: {
    /** Ctx for `init(null, ctx)` — unlocks the `[*] -->` initial-state edge. */
    ctx?: unknown;
    /** Sample msg per `msg._tag` — unlocks RESOLVED edges. */
    msgs?: Partial<Record<string, M>>;
    /** Sample state per `state._tag` — unlocks RESOLVED edges + sub annotations. */
    states?: Partial<Record<string, S>>;
  };
  /** Optional diagram title, emitted as a Mermaid front-matter `title:` block. */
  title?: string;
}
```

<a id="safeId"></a>

### `safeId`

```ts
function safeId(raw: string): string
```

<a id="safeLabel"></a>

### `safeLabel`

```ts
function safeLabel(raw: string): string
```

<a id="StateChange"></a>

### `StateChange`

```ts
interface StateChange {
  /** The value on the `actual` side (`undefined` when `removed`). */
  actual: unknown;
  /** The value on the `expected` side (`undefined` when `added`). */
  expected: unknown;
  /** How the cell differs between the two states. */
  kind: "added" | "changed" | "removed";
  /** Access path from the state root, e.g. `state.items[1].status`. */
  path: string;
}
```

<a id="toMermaid"></a>

### `toMermaid`

```ts
function toMermaid<
  S,
  M extends { _tag: string },
  C extends Cmd,
  U extends Sub,
  Ctx,
>(
  machine: Machine<S, M, C, U, Ctx>,
  opts?: MachineVizOptions<NoInfer<S>, NoInfer<M>>,
): string
```
