# Handle a tool failure

**Goal:** declare a failure a tool may name, fail with it from the handler,
know exactly what the model reads on the next turn — including the four
failures you never declared — and branch on the tag in your own code.

Every sample below is inlined on this page rather than linked out, so it reads
the same here, on the published site, and in whatever the docs are bundled into.
The samples are quoted from a runnable script that lives in the repository at
`examples/agent-tool-failure.ts` — it runs in-process with a scripted model and
prints the transcript at the bottom of this page, verbatim. They start from two
imports:

```ts
import { defineAgent, tool } from "@demlik/tea/agent";
import { z } from "zod";
```

## Declare the failure tags

`err` is a list of `_tag` **name string literals** — not schemas. This is the
first thing readers get wrong: `fail({ _tag: "not_found" })` looks like a value
built from a schema, but `err` never sees a `z.object`. Passing one is a type
error with no runtime meaning.

```ts
const TABLE: Record<string, string> = { blue: "#2563eb", red: "#dc2626" };

const lookup = tool(
  "lookup",
  {
    description: "Look up the hex code for a colour name",
    input: z.object({ key: z.string() }),
    ok: z.object({ hex: z.string() }),
    err: ["not_found"],
  },
  async ({ key }, _ctx, { ok, fail }) => {
    if (key === "boom") throw new Error("the table went away");
    const hex = TABLE[key];
    // `fail` takes the tagged value itself: `_tag` must be one of the literals
    // in `err`, and every other field rides along as detail.
    if (hex === undefined) return fail({ _tag: "not_found", key });
    return ok({ hex });
  },
);
```

The handler takes three arguments and no others: the parsed `args`, the `ctx`
you handed `run`, and the settle pair. `ok(value)` is parsed against
`ok`; `fail(error)` takes the tagged value itself — `_tag` must be one of the
literals in `err`, and every other field on the object rides along as **detail**.
Here that detail is `key`, so the model is told which key was missing rather than
just that something was.

## The four failures you did not declare

`err: []` does **not** mean the tool cannot fail. Four failures exist whatever
you declare, and any of them can end any call.

| Tag | Minted by | Minted when | Detail it carries |
| --- | --- | --- | --- |
| `thrown` | `tool()` | the handler throws anything that is not one of *its own* declared tags — a network error, a `TypeError`, a rejected promise | `message`, the described throw |
| `malformed_result` | the kernel | the handler returned an `ok` value its own `ok` schema rejects | `issues` — one `{ path, message }` per schema violation |
| `unknown_tool` | the router | the model names a tool no `toolRouter` in this agent declares — a hallucinated name, or one from a stale prompt | `name`, the name it asked for |
| `malformed_args` | the router | the model names a real tool, but its `args` fail that tool's `input` schema | `name`, plus `issues` — one `{ path, message }` per schema violation |

`"thrown"` is appended to **every** tool's `err` by `tool()` itself, so
`ToolDef`'s error type is always `TaggedError<…yours | "thrown">`. A throw whose
`_tag` *is* one of your declared tags is passed through as that tag; anything
else becomes `{ _tag: "thrown", message }`.

The router's two are no tool's. Routing a call never throws inside the
reducer, so a call it cannot route rides its own Cmd and settles like any other
tool failure. Your reducer sees no special case.

## A slow or flaky tool

tea runs each tool handler once per call and sets no timer and no retry around
it. A tool that can hang or fail in passing bounds itself inside its handler:
pass the call it makes a deadline (`AbortSignal.timeout(ms)`), retry in a loop if
you want a retry, and when you give up, `fail` with a tag you declared. The
model then reads that tag like any other failure above.

The one retry tea owns is the model call's: `defineAgent`'s `retry` option. It
lives on the Model, so a process killed between two attempts resumes on the
attempt it was on.

## What the model actually receives

A settled call reaches the next brain call as a `tool` message whose `outcome`
is a `ToolOutcome<R>`:

```ts
type ToolOutcome<R> =
  | { readonly kind: "ok"; readonly result: R }
  | { readonly kind: "error"; readonly reason: string; readonly _tag?: string };
```

That is the whole union. Discriminate on `kind`; there is no third arm and no
`.d.ts` to open.

The `reason` string is rendered by `toolErrorReason`: **the tag, then the
remaining fields as JSON when there are any, and the bare `_tag` when there are
none.**

```
not_found {"key":"green"}
```

So a `fail({ _tag: "gone" })` with no detail renders as exactly `gone`, and the
detail you put beside the tag survives the rendering intact — which is the point.
The model reads this next turn and is expected to recover from it.

**The tag rides beside that string, it is not replaced by it.** The `{ _tag,
…payload }` you failed with is spread onto the outcome, so the failure the model
reads as prose is the same failure your code reads as data:

```json
{"_tag":"not_found","key":"green","reason":"not_found {\"key\":\"green\"}","kind":"error"}
```

`kind` and `reason` are written last, so a payload field of either name can
never shadow the discriminant or the model's channel.

Why `_tag` is *optional* in the union above: a run persisted by 0.12.x or
earlier was written before the tag was kept, so a `Store` can hand back a
failure that has none. For the exhaustive per-tag type — where an unhandled
failure is a compile error — take `onToolError` below, which is typed from the
tools themselves.

## The transcript

Running the example prints one line per settled call — the `outcome` half is
exactly what the adapter renders into the provider's `tool_result` block:

```
hook: lookup missed the key green
c1 lookup → {"kind":"ok","result":{"hex":"#2563eb"}}
c2 lookup → {"_tag":"not_found","key":"green","reason":"not_found {\\"key\\":\\"green\\"}","kind":"error"}
hook: lookup failed with thrown
c3 lookup → {"_tag":"thrown","message":"the table went away","reason":"thrown {\\"message\\":\\"the table went away\\"}","kind":"error"}
hook: no tool called lookyp
c4 lookyp → {"_tag":"unknown_tool","name":"lookyp","reason":"unknown_tool {\\"name\\":\\"lookyp\\"}","kind":"error"}
hook: lookup failed with malformed_args
c5 lookup → {"_tag":"malformed_args","name":"lookup",…,"kind":"error"}
done: Blue is #2563eb; everything else failed.
```

`c1` is the declared success. `c2` is the declared failure. `c3` to `c5` are three
of the four nobody declared; the script has no call that ends `malformed_result`.
Note that all four failed calls are the same shape —
`{ kind: "error", _tag, …payload, reason }` — so an adapter that renders one
renders all of them. The `hook:` lines are `onToolError`, below.

## Branch on the failure in your own code

The model gets `reason`. Your program gets the tag, through `onToolError`.
`model` is yours; the example's is a script:

```ts
const agent = defineAgent({
  model,
  tools: [lookup],
  instructions: "You look colours up.",
  onToolError: (outcome, { name }) => {
    switch (outcome._tag) {
      case "not_found":
        return console.log(`hook: ${name} missed the key ${outcome.key}`);
      case "unknown_tool":
        return console.log(`hook: no tool called ${name}`);
      default:
        return console.log(`hook: ${name} failed with ${outcome._tag}`);
    }
  },
});
```

`outcome` is typed from **this agent's tools**, so the `switch` narrows the
payload per tag — `outcome.key` above exists only in the `not_found` arm — and
the tags it must cover are every failure the run can produce: each tool's
declared tags, and the four in
[the table above](#the-four-failures-you-did-not-declare). Handle them all and
the default arm is `never`; miss one and it is a compile error rather than a
failure you find in a log.

`ctx.name` is the tool the **model** asked for, which for an `unknown_tool` is
the name it invented — there is no declared tool to name there.

Four things worth knowing before you put anything real in it:

- **It fires once per failed call**, at the interpret boundary: after the
  handler settled, before the failure is folded into the conversation.
- **It is awaited.** An async hook holds that settle until it resolves, so keep
  it short and put anything slow on your own queue.
- **A resume does not replay it.** An outcome a previous process already folded
  is in the Model the `Store` handed back and is never re-interpreted, so a
  durable run does not re-fire the hook over its own history.
- **A throw is contained**, exactly as `onEvent`'s is: it is warned about and
  the run goes on. The hook cannot fail the run.

It observes; it does not decide. The model still reads `reason` next turn either
way — the hook cannot suppress a failure, retry it, or rewrite what the model is
told. Use it to log, to count, to page.

## Render it for your provider

The adapter decides how a failure reads to its model. The tutorial's Anthropic
adapter sends the whole outcome and flags it. This is the `tool` arm of
[its `toParam`](../tutorial/build-a-durable-agent.md#give-the-agent-a-brain):

```ts
case "tool":
  return [
    {
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: m.callId,
          // A tool that declared `content` sends parts the model should
          // see (a screenshot, say); every other outcome goes as data.
          content: m.parts === undefined
            ? JSON.stringify(m.outcome)
            : (await resolveMediaParts(m.parts, readMedia)).map(toBlock),
          is_error: m.outcome.kind !== "ok",
        },
      ],
    },
  ];
```

A failure never carries `parts`, so it always goes as the JSON of its outcome.
Sending `reason` alone is also fine — `is_error` already carries the polarity.
What you should not do is drop the failure, or replace it with a generic string:
the detail beside the tag is the only thing that lets the model fix its own call
instead of retrying the identical one.

## See also

- [Build a durable agent](../tutorial/build-a-durable-agent.md) — where `tool()`
  and the adapter are introduced.
- [`@demlik/tea/agent` reference](../reference/agent.md) — `tool`, `toolRouter`,
  `toolErrorReason`, `ToolOutcome`, `ToolError`, `defineAgent`.
