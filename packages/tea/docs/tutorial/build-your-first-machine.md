# Build and replay your first machine

In this lesson you build a working `@demlik/tea` machine from nothing, run it
until it finishes, and then *replay* the exact same run to see the payoff that
makes tea worth using: given the same messages, a machine always lands in the
same state. By the end you will have written a Model, a Msg, an `update`, and
watched determinism fall out for free.

## Set up the project

You need Node 22.6.0 or newer, the release that added
`--experimental-strip-types`. In an empty directory:

```sh
pnpm init
npm pkg set type=module
pnpm add @demlik/tea
pnpm add -D typescript @types/node
```

The `type=module` line is not optional. `pnpm init` writes a CommonJS
`package.json`, and the program below uses a top-level `await` — without
`"type": "module"` TypeScript rejects it with TS1309 ("The current file is a
CommonJS module and cannot use 'await' at the top level"), which points at the
`await` rather than at the missing field.

Write a `tsconfig.json`:

```json
{
  "compilerOptions": {
    "target": "es2023",
    "module": "nodenext",
    "moduleResolution": "nodenext",
    "strict": true,
    "noEmit": true,
    "types": ["node"]
  },
  "include": ["*.ts"]
}
```

`noEmit` is what you want here: Node runs the `.ts` file directly, so there is
nothing to emit.

The whole lesson is one file, `main.ts`. Every TypeScript block below goes into
it, in the order you meet them. Start it with the core and the Promise engine:

```ts
import { defineMachine, replay } from "@demlik/tea";
import { run } from "@demlik/tea/promise";
```

## Describe the world with a Model

A machine's Model is a plain, serializable snapshot of everything it knows. You
are building a tiny file download, so the Model has one variant for each place
the download can be, and each variant carries only the data that place has:

```ts
type State =
  | { readonly _tag: "idle" }
  | {
      readonly _tag: "downloading";
      readonly received: number;
      readonly total: number;
    }
  | { readonly _tag: "done"; readonly total: number };
```

Notice there is no `isLoading` boolean and no half-filled optional. The `_tag`
names exactly where the download is, so an impossible in-between can't be
represented: a download that has not started has no byte count, and a finished
one has no bytes still to come.

## Name the things that happen with Msgs

Nothing mutates the Model directly. Instead, events arrive as messages, and each
message is a value with a `_tag`:

```ts
type Msg =
  | { readonly _tag: "start"; readonly total: number }
  | { readonly _tag: "chunk"; readonly size: number };
```

`start` kicks off a download of a known size; each `chunk` reports bytes that
just arrived.

## Fold messages into new state with `update`

`update` is the heart of the machine: a pure function from `(state, msg)` to the
next state plus any effects to run. It is a table keyed by state, then by Msg.
Here you emit no effects, so every cell returns an empty effect list `[]`:

```ts
const downloader = defineMachine({
  types: { model: {} as State, msg: {} as Msg },
  init: (loaded) => [loaded ?? { _tag: "idle" }, []],
  update: {
    idle: {
      start: (_s, m) => [
        { _tag: "downloading", received: 0, total: m.total },
        [],
      ],
    },
    downloading: {
      chunk: (s, m) => {
        const received = s.received + m.size;
        return received >= s.total
          ? [{ _tag: "done", total: s.total }, []]
          : [{ ...s, received }, []];
      },
    },
    done: {},
  },
});
```

`types` names your Model and your Msg once, as values — `{} as State` carries
the type and nothing else. Everything after it is inferred from it: `s` and `m`
in every cell are already narrowed to the state and Msg the cell is for, and a
state with no row is a compile error. You never write a type argument on
`defineMachine`.

`init` returns the starting state (and rehydrates a loaded snapshot when one is
handed in — you can ignore that for now). Each `update` cell returns
`[nextState, effects]`. When enough bytes have arrived, the `chunk` cell moves
the machine to `done` — that is your terminal state.

Read the table as a list of what each state accepts. `idle` accepts `start`.
`downloading` accepts `chunk`. `done` accepts nothing, and says so with an empty
row. A cell you leave out is a refusal: a `chunk` that arrives in `idle` or in
`done` raises an error that names the Msgs that state does accept, so there is no
guard at the top of any cell.

The empty list is where effects go, and this lesson never fills it. The next
lesson, [Add your first effect](./add-your-first-effect.md), does.

## Run it and watch it finish

`run` builds a live runtime. Tell it which states count as finished with a
`terminal` predicate, then dispatch messages and await the result:

```ts
const isDone = (s: State) => s._tag === "done";

const runtime = await run(downloader, { terminal: isDone }).ready;

await runtime.dispatch({ _tag: "start", total: 3 });
await runtime.dispatch({ _tag: "chunk", size: 1 });
await runtime.dispatch({ _tag: "chunk", size: 1 });
await runtime.dispatch({ _tag: "chunk", size: 1 });

const final = await runtime.done(); // resolves when `isDone` first holds
console.log(final._tag); // "done"
if (final._tag === "done") console.log(final.total, "bytes"); // 3 bytes
await runtime.stop();
```

`await runtime.dispatch(msg)` resolves once the message and all of its
consequences have settled, so by the time `done()` resolves the download has
genuinely reached `done`. `final` is a `State`, and `total` is only on the `done`
variant, so the compiler lets you read it once the `if` has checked the `_tag`.

Check the types, then run the file:

```sh
pnpm exec tsc --noEmit
node --experimental-strip-types main.ts
```

`tsc` prints nothing, which means the program typechecks. Node prints:

```text
done
3 bytes
```

You just ran your first machine.

## Replay the run — the payoff

Here is why the pure `update` was worth the discipline. Collect the same
messages you dispatched, and hand them to `replay`:

```ts
const msgs: Msg[] = [
  { _tag: "start", total: 3 },
  { _tag: "chunk", size: 1 },
  { _tag: "chunk", size: 1 },
  { _tag: "chunk", size: 1 },
];

const { state } = replay(downloader, { msgs, ctx: undefined });
console.log(state._tag); // "done" — the exact same terminal Model
```

`replay` asks for a `ctx`, the value a machine reads its outside dependencies
from. This machine has none, so you pass `undefined`.

Run the file again:

```sh
node --experimental-strip-types main.ts
```

The live run prints its two lines, and the replay adds the same state under
them:

```text
done
3 bytes
done
```

`replay` folds `init` + `update` and nothing else — it never runs an effect,
never touches storage, never starts a timer. Because your machine's transitions
are pure, the replayed Model is identical to the one the live run produced. The
same messages always yield the same state.

That is the property every other part of tea is built on: a run is data you can
re-fold. Once you trust it, testing becomes "replay the messages and check the
state," and debugging a production run becomes "replay its recorded trace
locally." Both start right here, with a Model, a Msg, and a pure `update`.

The `update` you just wrote is the **transitions form** — a table keyed by state
and then message, where leaving a cell out declares that the state does not
accept that message at all. A Model with no states, such as a counter or a form's
field bag, has a flat form open to it instead: one cell per message type, the
**reducer form**. Which one to reach for, and what that absence promises, is
[Which update form, and what a missing cell
means](../explanation/pick-an-update-form.md).

## Next step

Go on to [Add your first effect](./add-your-first-effect.md), where this
machine fetches its own data and handles a failure.
