# Turn an existing lifecycle into a machine

You have code that already has a lifecycle — a status column, a few booleans, a
`phase` field — and the rules for moving it are spread across every function
that writes it. This guide moves those rules into one
[machine](../glossary.md#machine): a table you can read, that refuses the moves
it does not list, and that every writer has to go through. Then it deletes the
old path.

The example is a job that can be queued, run and cancelled. Its "cancelling"
state has no name in the old code; it exists only as a combination of columns.

## 1. Write down the lifecycle you already have

Before you write a machine, list three things from the code as it stands:

- **Every writer.** Search for every assignment to the status field and every
  SQL `UPDATE` that sets it. Each one is a transition someone wrote by hand.
- **Every state, including the hidden ones.** A state can hide as a combination
  of fields ("interrupted, with reason `user_cancelled`, and no end time"), or as
  something derived at read time ("running, but its heartbeat is stale"). Each
  hidden state gets a name of its own.
- **Every guard.** An `if (row.status !== "running") return` at the top of a
  writer is a transition rule. Note which writers have one and which do not.

The old job code looks like this:

```ts
interface JobRow {
  readonly status: "queued" | "running" | "interrupted" | "done";
  readonly reason: "user_cancelled" | null;
  readonly ended: boolean;
}

function cancelBefore(row: JobRow): JobRow {
  // A guard, or a forgotten case? Nothing says which.
  if (row.status !== "running") return row;
  return { ...row, status: "interrupted", reason: "user_cancelled" };
}

function completeBefore(row: JobRow): JobRow {
  // No guard: a completion overwrites a cancel that is still under way.
  return { ...row, status: "done", ended: true };
}
```

The list for it: two writers, one guarded and one not; four states, one of them
("cancelling", which is `interrupted` + `user_cancelled` + `ended: false`)
hidden; and one real bug — a completion can overwrite a cancel.

## 2. Make each state a variant with only its own data

Write the Model as a discriminated union on `_tag`, one variant per state from
your list. A field belongs to a variant only if that state has it, so "a
cancelled job with no worker" or "a running job with an end time" cannot be
written down:

```ts
type Job =
  | { readonly _tag: "queued" }
  | { readonly _tag: "running"; readonly worker: string }
  | { readonly _tag: "cancelling"; readonly worker: string }
  | { readonly _tag: "ended"; readonly outcome: "done" | "cancelled" };

type JobMsg =
  | { readonly _tag: "start"; readonly worker: string }
  | { readonly _tag: "cancel" }
  | { readonly _tag: "finished" };
```

The hidden state is now `cancelling`. Each Msg is one thing that happens, named
for what happened, not for the column it sets.

## 3. Write the moves as a transitions table

Give `defineMachine` an `update` keyed by state, then by Msg. List only the moves
a state allows: a missing cell is a refusal, and dispatching that Msg in that
state raises `NoCellError` with the Msgs the state does accept. Work the old
code did in a writer (here, telling the worker to stop) becomes a
[Cmd](../glossary.md#cmd) the cell returns:

```ts
import { Cmd, defineMachine } from "@demlik/tea";
import { z } from "zod";

const stopWorker = Cmd.define("stop_worker", {
  input: z.object({ worker: z.string() }),
  ok: z.object({}),
  err: ["worker_gone"],
});

const job = defineMachine({
  types: { model: {} as Job, msg: {} as JobMsg },
  cmds: [stopWorker],
  init: (loaded) => [loaded ?? { _tag: "queued" }, []],
  update: {
    queued: {
      start: (_s, m) => [{ _tag: "running", worker: m.worker }, []],
      cancel: (_s) => [{ _tag: "ended", outcome: "cancelled" }, []],
    },
    running: {
      cancel: (s) => [
        { _tag: "cancelling", worker: s.worker },
        [stopWorker({ worker: s.worker })],
      ],
      finished: (_s) => [{ _tag: "ended", outcome: "done" }, []],
    },
    cancelling: {
      // The bug from step 1, decided once: a cancel under way wins.
      finished: (_s) => [{ _tag: "ended", outcome: "cancelled" }, []],
      stop_worker_ok: (_s) => [{ _tag: "ended", outcome: "cancelled" }, []],
      stop_worker_err: (_s) => [{ _tag: "ended", outcome: "cancelled" }, []],
    },
    ended: {},
  },
});
```

Each cell names its state parameter, `(_s) =>`, even when it does not read it.
A cell with no parameter is typed before `defineMachine` has read `types`, so
the literals it returns widen (`"ended"` to `string`) and the call is refused.
Naming the parameter, or passing every type argument
(`defineMachine<Job, JobMsg>(…)`), avoids that.

Every row is required, so a new state you add later does not compile until you
say what it accepts. To force a decision on every (state, Msg) pair while you
review the port, annotate the table with `ExhaustiveTransitions` for that review
and drop it after. [Which update form, and what a missing cell
means](../explanation/pick-an-update-form.md) explains the choice.

## 4. Ask the machine, from wherever the decision is made today

A use case that already loads and saves the record itself can step the machine
directly, with no runtime: `applyCell` answers the next State and the Cmds, and
`tryApplyCell` returns a refusal as a value instead of throwing.

```ts
import { tryApplyCell } from "@demlik/tea";

const decided = tryApplyCell(job, { _tag: "ended", outcome: "done" }, {
  _tag: "cancel",
});
if (decided._tag === "Err") {
  // The use case answers "nothing to cancel": decided.error.acceptedTypes is [].
}
```

This is the smallest move, and often the right first one: the table now owns the
rule, and the use case only does the I/O the answer names. When the use case
also owns the save, move to a store (next step) so the save and the decision
cannot drift apart.

## 5. Pick the host that owns the save

Where the State lives decides how the machine runs:

| The State lives in | Run it with | Guide |
|---|---|---|
| A use case that loads and saves it | `applyCell` / `tryApplyCell`, as in step 4 | this page |
| One SQL row, written by stateless requests | `rowStore` with `boot: "restored"`, one `run` per request | [`rowStore`](../reference/persistence.md#rowStore) |
| A React component | `useMachine` | [Drive a machine from React](./drive-from-react.md) |
| A Durable Object | `doStore` | [Deploy an agent to a Durable Object](./deploy-an-agent-to-a-durable-object.md) |
| A log you can append to | `eventSourcedStore` | [Make a machine durable](./make-durable.md) |
| A wait in a CLI or script | `runToTerminal` from `@demlik/tea/flow` | [`flow`](../reference/flow.md) |

For a row, keep the columns you have and translate them at the edge: `parse`
reads a row into the State, or refuses one it cannot read, and `encode` writes
the State back. Each column shape maps to one variant, so no cast stands between
the row and the State:

```ts
import { refuse, type Refusal } from "@demlik/tea";
import {
  type RowPort,
  type RowStoreOptions,
  rowStore,
} from "@demlik/tea/persistence";
import { run } from "@demlik/tea/promise";

const jobColumns = z.union([
  z
    .object({ status: z.literal("queued") })
    .transform((): Job => ({ _tag: "queued" })),
  z
    .object({ status: z.literal("running"), worker: z.string() })
    .transform((c): Job => ({ _tag: "running", worker: c.worker })),
  z
    .object({ status: z.literal("cancelling"), worker: z.string() })
    .transform((c): Job => ({ _tag: "cancelling", worker: c.worker })),
  z
    .object({
      status: z.literal("ended"),
      outcome: z.enum(["done", "cancelled"]),
    })
    .transform((c): Job => ({ _tag: "ended", outcome: c.outcome })),
]);

const jobRow: RowStoreOptions<Job> = {
  parse: (row): Job | Refusal => {
    const parsed = jobColumns.safeParse(row);
    return parsed.success ? parsed.data : refuse("not a job row");
  },
  encode: ({ _tag, ...rest }) => ({ status: _tag, ...rest }),
  fenced: true,
};

/** One request: boot from the row, apply one Msg, save, stop. */
async function sendToJob(port: RowPort, msg: JobMsg): Promise<Job> {
  const failures: unknown[] = [];
  const runtime = await run(job, {
    store: rowStore(port, jobRow),
    boot: "restored",
    interpret: {
      stop_worker: async (_cmd, { ok }) => ok({}),
    },
    onError: (error) => {
      failures.push(error);
    },
  }).ready;
  let state: Job;
  try {
    await runtime.dispatch(msg);
    state = runtime.getState();
  } finally {
    await runtime.stop();
  }
  if (failures.length > 0)
    throw new AggregateError(failures, `job request ${msg._tag} failed`);
  return state;
}
```

The `stop_worker` handler is where your real call to the worker goes. `dispatch`
resolves after the step settles, the Cmd's answer included, so the row already
reads `ended` when `sendToJob` returns.

Two failures reach `onError` rather than the Model, so the request has to hand
them back to its caller; an empty `onError` loses both:

- **A handler that throws.** The cell already moved the row to `cancelling` and
  saved it; the throw is not a `stop_worker_err`, so the row stays there. A
  failure you can name belongs in the Cmd's `err` list, returned with `err(...)`.
  A row left in `cancelling` is what a sweep finds and sends the stop again.
- **A second writer.** Two requests that read the same revision both decide, and
  the row's revision lets only the first save land. The second `dispatch`
  rejects with `StoreConflictError`. Run that request again: it re-reads the row,
  and the machine answers from the State that won.

## 6. Delete the old path in the same change

The table only owns the rule once nothing else writes the field:

- Replace each writer from step 1 with a Msg sent to the machine, and delete the
  old function. A writer you keep "for now" is a second copy of the rule.
- Delete any shadow state kept beside the machine — a local `isCancelling`
  flag, a second status field in a cache, a client-side guess. Read the
  machine's State instead.
- Add a check that keeps it deleted: a lint rule or a test that fails when code
  outside the machine's adapter writes the status column or compares the State's
  tag by hand.

## 7. Prove the new machine behaves like the old code

- When the old code is a machine already (a reducer, a hand-written state
  object), record a production run and replay it through the new one: [Gate a
  refactor on a parity check](./gate-a-refactor-on-parity.md).
- Drive each path with fake handlers and assert the final State and the Cmds:
  [Test a machine with `drive`](./test-a-machine-with-drive.md).
- State the rule the old code broke as a law ("a cancelled job never ends
  `done`") and let generated Msg lists look for a break: [Find a wrong machine
  with a law](./find-a-wrong-machine-with-a-law.md).
- A save from before the port that the new `parse` cannot read is refused, not
  guessed at: [Change a saved state's shape without losing old
  saves](./migrate-a-saved-state.md).

## When not to make it a machine

- **A category is not a lifecycle.** A plan, a kind or a severity has no moves
  between values. Leave it an enum.
- **A read-only projection needs a table, not a machine.** If code only maps a
  status to a label or a flag, write one `satisfies Record<Status, …>` table so
  the compiler proves every status is handled.
- **A stored shape keyed by a field other than `_tag`** (a saved `phase` you
  cannot rename) runs in the reducer form: wrap a record keyed by Msg tag with
  `asReducer` and branch on the phase inside each cell, or rename the key in a
  [migration](./migrate-a-saved-state.md) and use the transitions form.
