# Draw a machine, diff two States, and watch a run

**Goal:** see what a machine does while you debug it: a diagram of where each
Msg takes each State, the exact cells two States differ at, and a live list of
the Msgs a run folds. Everything here is on `@demlik/tea/devtools`, and the
React views are on `@demlik/tea/devtools/react`.

## 1. Draw a machine

`toMermaid` returns a Mermaid `stateDiagram-v2`. It runs the machine's pure update
cells on sample States to find where each Msg goes, so the edges are real, not
parsed from source. A State with no sample gets a `?` self-edge.

```ts
import { toMermaid } from "@demlik/tea/devtools";

const diagram = toMermaid(checkout, {
  samples: {
    states: { cart: { _tag: "cart", items: [] }, paying: { _tag: "paying" } },
    msgs: { pay: { _tag: "pay" }, paid: { _tag: "paid" } },
  },
});
```

## 2. Diff two States

`diffState(expected, actual)` lists every cell two States differ at, as `added`,
`removed` or `changed`, and `formatDiff` prints them. Paths use the grammar
`replayTrace` uses, so a `divergence.path` from a replay is one of the paths here.

```ts
import { diffState, formatDiff } from "@demlik/tea/devtools";
import { replayTrace } from "@demlik/tea/persistence";

const result = replayTrace(checkout, trace);
if (!result.matches) console.log(formatDiff(diffState(result.expected, result.actual)));
```

## 3. Watch a run in React

`useMsgHistory(runtime)` records every Msg the run folds, through its `observe`,
including the Msgs its handlers and Subs send back. `<MsgLog>` lists them,
`<StateInspector>` shows a State as JSON, and `<StateDiff>` shows `diffState` as a
list. Import the stylesheet once.

```tsx
import { MsgLog, StateInspector, useMsgHistory } from "@demlik/tea/devtools/react";
import "@demlik/tea/devtools/styles.css";
import { useRuntime } from "@demlik/tea/react";

function Debugger({ runtime }) {
  const [state] = useRuntime(runtime);
  const [history] = useMsgHistory(runtime);
  return (
    <>
      <StateInspector state={state} flashKey={history.length} />
      <MsgLog history={history} />
    </>
  );
}
```

`<StateInspector>`, `<StateDiff>` and `<MsgLog>` take State and rows as props, so
they show whatever you hold. `useMsgHistory` is the one that needs a run: it
reads `observe` on a run you started with `run(...)`, the one you also hand
`useRuntime`. `useMachine` keeps its run to itself, so it gives `useMsgHistory`
nothing to read.
