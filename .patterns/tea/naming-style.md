# TEA Naming Conventions

> This is a port of the Elm community's settled naming conventions to the
> `@demlik/tea` TypeScript substrate. The rules are not invented here — they
> come from the talks, gists, and style guides cited at the bottom. The
> substrate rules live in [`tea-invariants.md`](./tea-invariants.md) and the
> architecture port in [`elm-canon.md`](./elm-canon.md). This doc is the
> interface-design layer above them: what to *call* the State / Msg / Cmd /
> Sub variants the canon already defines.
>
> The convention is older than this repo. Erlang's `gen_server` call/cast
> (1986), Akka's ask/tell, Redux's `REQUEST/SUCCESS/FAILURE` triplet, and
> Elm's `Cmd Msg` carrying a constructor are the same idea rediscovered in
> four languages over four decades. We are inheriting, not inventing.

## The four naming positions

Every TEA machine has four discriminated unions to name (plus optional Port
and Store). The canon defines what each *is* — this doc gives style rules
for the variant names *inside* each.

| Position    | Canon reference                   | Style rule                                                       |
| ----------- | --------------------------------- | ---------------------------------------------------------------- |
| State variant | the 5 named pieces               | Way of being (noun / gerund-noun)                                |
| Msg variant   | canon §2.4                      | **Who** did **what** (and optionally **where/how**) — past tense |
| Cmd variant   | canon §2.4, Invariant 3         | Imperative verb-phrase; `Cmd.define` mints the Msgs it settles with |
| Sub variant   | canon §2.5, Invariant 4         | Source noun (short name; also the `SubId`)                       |

All variant discriminator strings use **snake_case**: a State, a Msg, a Cmd
and a Sub. The casing is not a free choice. `Cmd.define("fetch_file", …)`
mints the Msgs `fetch_file_ok` and `fetch_file_err` (see the minted names in
[Add your first effect](../../packages/tea/docs/tutorial/add-your-first-effect.md)),
so every tag a machine writes by hand has to read next to them. A
transitions table reads as a state-machine table:

```ts
signed_out: {
  customer_clicked_sign_in_button: …,     // not "CustomerClickedSignInButton"
},
```

## Msg — Who did What (and optionally Where/How)

A Msg names something that *happened*. Past tense. The canonical Elm
community framework (Noah Z. Gordon's talk, see Sources) says a Msg name
answers three questions in order:

| # | Question                | Answer becomes...                                                                              |
| - | ----------------------- | ---------------------------------------------------------------------------------------------- |
| 1 | **What happened?**      | Past-tense event verb: `clicked`, `hovered`, `focused`, `blurred`, `pressed`, `moved`, `changed`, `received`, `created`, `closed`, `attached`, `detached`, `ticked` |
| 2 | **Who did it?**         | Actor: `customer`, `browser`, `server`, `gateway`, `warehouse`, `timer`, `queue`, `web_app`    |
| 3 | **Where / how?** (optional) | Specifier: `sign_in_button`, `modal_close_button`, `cancel_button`, `order_page`, `heartbeat` |

Result: `customer_clicked_sign_in_button`, `gateway_sent_hello`,
`warehouse_created_order`, `timer_fired_heartbeat`,
`gateway_connection_errored`.

These are the Msgs that come from outside the machine: people, the wire, a
Sub. The two Msgs a Cmd settles with are not named here. `Cmd.define` mints
them from the Cmd's own name (`charge_card_ok`, `charge_card_err`), so an
author never writes a `payment_succeeded` or a `payment_failed` Msg for a
Cmd's result (see "Cmd" below).

### Actor is required

The actor (Question 2) goes **in the name** — always. Impersonal names
hide the causal story. `order_cancelled` is wrong because the customer and
the warehouse can both cancel an order in different paths;
`customer_cancelled_order` vs. `warehouse_cancelled_order` keeps the cause
visible to the reader of the table.

### Multiple Msgs for the same effect is a feature, not duplication

The single all-purpose Msg (`navigate`, `start_checkout`, `submit`) is the
anti-pattern. Chadtech's gist (see Sources) names this directly:

> "If you have a `Msg` named `Navigate`, it's going to be the one `Msg`
> you use whenever you want to navigate. But if you are naming `Msg` as
> past-tense descriptions, then several different things could happen that
> could cause a navigation."

So `start_checkout` correctly splits into:

```ts
| { _tag: "web_app_requested_checkout_start"; ... }
| { _tag: "queue_requested_checkout_start"; ... }
```

The cell body may be identical for both today. That's fine. The Msgs
differ because the *causes* differ, and the transitions table preserves the
causal record. When the queue path later needs a different cleanup
behavior, the split is already there.

### No-op cells are valid

```ts
paying: {
  gateway_decoder_failed: (s) => [s, []],     // ← perfectly fine
},
signed_in: {
  customer_signed_out: (s) => [s, []],
},
```

These are "a perfect record of what happened" (Chadtech). The Msg log is
the operator's window into the machine; a no-op cell tells the operator the
event was *observed and decided not actionable*, distinct from *never
arrived*. A no-op cell is not a missing cell. A cell that returns `[s, []]`
says the State saw the Msg and chose to do nothing. A missing cell says the
State does not accept the Msg, and a dispatch of it is refused (see
[Which update form, and what a missing cell means](../../packages/tea/docs/explanation/pick-an-update-form.md)).

### Anti-names

| Anti-name                  | Why                                                                       |
| -------------------------- | ------------------------------------------------------------------------- |
| `navigate`                 | All-purpose verb — split into per-cause past-tense Msgs.                  |
| `start_checkout`           | Imperative, no actor — that's a Cmd. Try `web_app_requested_checkout_start`. |
| `on_bridge_connect`        | `on_` is a handler prefix, not a Msg.                                     |
| `bridge_msg`               | Tautology, says nothing.                                                  |
| `ws_card_check_received`   | Transport prefix forbidden (see §"Wire vs machine"). Try `gateway_requested_card_check`. |
| `order_created`            | No actor — the warehouse or the customer? Try `warehouse_created_order`.  |
| `payment_succeeded`        | A Cmd's result is minted. Declare the Cmd and handle `charge_card_ok`.    |

## Cmd — imperative; `Cmd.define` mints the Msgs it settles with

A `Cmd` is a request the update issues to the runtime. Verb-first
snake_case. The actor is implicit (the runtime); the recipient subsystem is
implicit in the verb (`charge_card` → the payment gateway, `send_email` →
the mailer).

A Cmd is declared once with `Cmd.define`: its name, the shape of its input,
the shape of what it gives back (`ok`) and the tags it can fail with
(`err`). The machine lists it in `defineMachine({ cmds })`.

```ts
const chargeCard = Cmd.define("charge_card", {
  input: z.object({ cents: z.number() }),
  ok: z.object({ receipt: z.string() }),
  err: ["declined"],
});
```

The engine mints the Msgs the Cmd settles with from its name:
`charge_card_ok` (its `m.value` is the `ok` shape) and `charge_card_err` (its
`m.error._tag` is one of the `err` tags, or `"malformed_result"` when the
handler's `ok(...)` value fails the `ok` schema). The update hears back about a
Cmd's result **iff** the handler returns `ok(...)` or `err(...)`. The constructor is
a camelCase identifier (`chargeCard`); the `_tag` it builds is the snake_case
name. A Cmd nobody needs an answer from is declared the same way, and its
handler returns nothing:

```ts
// Fire-and-forget — the handler returns nothing, so no Msg comes back.
const focusWindow = Cmd.define("focus_window", {
  input: z.object({ windowId: z.number() }),
  ok: z.object({}),
  err: [],
});
```

### When a Cmd reports back

| Cmd kind                                                   | What the handler returns                                                                               |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Branches on result (success → one State, failure → another) | `ok(...)` or `err({ _tag })`. Declare each failure in `err`, and handle `<name>_ok` and `<name>_err` in the State that waits for the Cmd. Type a reason set from `m.error._tag` as the `err` tags plus `"malformed_result"`. |
| Single-shape ack (always resolves to one Msg)              | `ok(...)`. `err: []`, and handle `<name>_ok` and `<name>_err`: `"malformed_result"` is always possible, so `err: []` still settles. |
| Fire-and-forget (no observation needed)                    | Nothing. No settled Msg arrives, and the table has no cell to write for it.                            |

The "no lying names" rule: if a Cmd's handler returns nothing, don't write a
Msg variant pretending to be its ack — there is no ack. Conversely, if a Cmd
declares `err` tags, every one must be a failure the State waiting for it
handles.

### Anti-names

| Anti-name               | Why                                  |
| ----------------------- | ------------------------------------ |
| `window_opener`         | Noun-ified — Cmd is a verb.          |
| `do_send_email`         | `do_` is filler.                     |
| `send_email_cmd`        | `…_cmd` is type-noise.               |
| `window_opened`         | Past tense — that's a Msg.           |
| `customer_create_order` | Cmds don't need actors — the issuer is the runtime. |
| `charge_card_succeeded` | A hand-written settled Msg. `Cmd.define` already mints `charge_card_ok`. |

## State — ways of being

A `State` variant is a noun (or gerund-noun) describing what *is*. The
variant completes *"We are **X**."*

> "We are **idle**." ✓  "We are **paying**." ✓  "We are **connect**." ✗

Examples from a checkout machine's State union:

```
idle | paying | confirmed | refused | cancelled
```

| Anti-name           | Why                                  |
| ------------------- | ------------------------------------ |
| `connect`           | Verb — sounds like a Cmd.            |
| `connect_action`    | `…_action` belongs to Msg/Cmd.       |
| `bridge_open_state` | `…_state` is tautology.              |

## Sub — sources

A `Sub` variant is a noun describing a stream. Completes
*"…is listening to the **X**."*

```
ws | recorder | heartbeat
```

Sub names are also identities (canon Invariant 7 — the type is half of
every derived `SubId`), and each one keys its runner in `subscribe`. Keep
**short names**, snake_case when it takes two words (`job_poll`) — they
match the substrate's `Sub<"ws", Deps>` declaration and read naturally in a
machine's `subs: [{ _tag: "ws", … }]`. `timer` is taken: it names the
built-in countdown.

| Anti-name              | Why                                  |
| ---------------------- | ------------------------------------ |
| `subscribe_to_runtime` | Verb — that's a Cmd.                 |
| `runtime_subscription` | `…_subscription` is tautology.       |

## Wire vs machine vocabulary

The wire protocol (`gateway:hello`, `card:check`, `checkout:done`,
`receipt:frame`) is duplicated **verbatim** on both sides of the wire — the
client's `protocol.ts` and the server's. That duplication IS the contract —
neither side may rename without breaking the other. The wire vocabulary is
**shared and stable**.

Machine vocabulary (`gateway_sent_hello`, `gateway_requested_card_check`) is
**local and renameable**. Each machine translates wire → past-tense
snake_case Msg at its **boundary parse** (the Sub runner).

```ts
// the Sub runner — the boundary parse
ws.onmessage = (e) => {
  const parsed = parseGatewayMessage(e.data);   // wire type: "gateway:hello"
  if (parsed === null) return;
  switch (parsed.type) {
    case "gateway:hello": return dispatch({ _tag: "gateway_sent_hello", hello: parsed });
    case "card:check":    return dispatch({ _tag: "gateway_requested_card_check", check: parsed });
    case "checkout:done": return dispatch({ _tag: "gateway_signalled_checkout_done" });
    default: absurd(parsed);
  }
};
```

Two layers, two vocabularies, one explicit translation. The boundary parse
is the only file that knows both names — the rest of the machine reads
only the past-tense snake_case form.

### What this forbids

| Forbidden                                  | Why                                                                                |
| ------------------------------------------ | ---------------------------------------------------------------------------------- |
| `ws_card_check_received` (transport `ws_…`) | The transport is the Sub's concern; the machine sees the *fact*, not the wire.    |
| `ws_closed` / `ws_errored`                 | Same. Also collides with `window_closed`. Use `gateway_connection_closed`.         |
| `window/created` / `connection/opened`     | Namespace prefixes leak structure that belongs to the fact's actor + verb.         |
| Renaming the wire types in `protocol.ts`   | The wire is the contract with the other side. Rename in the boundary parse instead. |

## Worked example

A checkout machine's Msg union, renamed. Only the Msgs that arrive from
outside are listed; `charge_card_ok` and `charge_card_err` are minted by the
Cmd, not written.

```ts
// Before — wire-mirror dialect, colon-namespaced, no actors
type CheckoutMsg =
  | { _tag: "start_checkout"; ... }
  | { _tag: "stop_checkout" }
  | { _tag: "order_created"; orderId: string }
  | { _tag: "window:closed" }
  | { _tag: "ws:open" }
  | { _tag: "ws:gateway:hello"; hello: HelloMessage }
  | { _tag: "ws:card:check"; check: CardCheckMessage }
  | { _tag: "ws:checkout:done" }
  | { _tag: "ws:close"; code: number }
  | { _tag: "ws:error"; error: string; at: number }
  | { _tag: "cancel_clicked" }
  | { _tag: "heartbeat_tick" };

// After — Elm convention (3-question framework, snake_case, actor-in-name)
type CheckoutMsg =
  | { _tag: "web_app_requested_checkout_start"; ... }
  | { _tag: "queue_requested_checkout_start"; ... }       // split: different cause, same body
  | { _tag: "web_app_requested_checkout_stop" }
  | { _tag: "warehouse_created_order"; orderId: string }
  | { _tag: "customer_closed_checkout_window" }
  | { _tag: "gateway_connection_opened" }
  | { _tag: "gateway_sent_hello"; hello: HelloMessage }
  | { _tag: "gateway_requested_card_check"; check: CardCheckMessage }
  | { _tag: "gateway_signalled_checkout_done" }
  | { _tag: "gateway_connection_closed"; code: number }
  | { _tag: "gateway_connection_errored"; error: string; at: number }
  | { _tag: "customer_clicked_cancel_button" }
  | { _tag: "timer_fired_heartbeat" };
```

The transitions table reads as a sentence per cell, and a State lists only
the Msgs it accepts:

```ts
const update: Transitions<CheckoutState, CheckoutMsg, CheckoutCmd> = {
  paying: {
    gateway_requested_card_check:   (s, m) => [s, [answerCardCheck({ orderId: s.orderId, check: m.check })]],
    charge_card_ok:                 (s, m) => [{ _tag: "confirmed", receipt: m.value.receipt }, []],
    gateway_connection_errored:     (s, m) => [{ ...s, connection: { _tag: "degraded", lastError: m.error, degradedAt: m.at } }, []],
    timer_fired_heartbeat:          (s)    => [s, [sendPing({ orderId: s.orderId })]],
    customer_clicked_cancel_button: (s)    => [{ _tag: "cancelled" }, [releaseStock({ orderId: s.orderId })]],
  },
  // ... other states, each with only the cells it accepts
};
```

Read out loud: "paying — when the gateway requested a card check → stay,
answer it. When the charge succeeded → become confirmed. When the gateway's
connection errored → mark degraded. When the timer fired the heartbeat →
send a ping. When the customer clicked the cancel button → become cancelled,
release the stock."

That's the poem the convention exists to produce.

## What this doc deliberately doesn't cover

- Cmd algebra, Sub lifecycle, `Transitions` mapped-type semantics — see
  [`tea-invariants.md`](./tea-invariants.md) and the substrate API in
  [`README.md`](../../packages/tea/README.md).
- GraphQL schema design — see the Domain-Driven Schema guidance in the originating monorepo.
  Both docs are about naming things that cross a boundary; they apply to
  different boundaries.

## Sources

The conventions in this doc are not invented. They are the Elm community's
settled answer to "how to name a Msg," ported to TypeScript:

- **Noah Z. Gordon — "Message Naming Conventions"** (talk). The 3-question
  framework (What/Who/Where) originates here. Summarized by Duncan
  Malashock at <https://dmalashock.com/posts/summary-message-naming-conventions/>.
- **Chadtech — "Naming Elm Msgs"** (gist). The "split per cause, not per
  effect" principle and the endorsement of no-op Msgs.
  <https://gist.github.com/Chadtech/89d9e085c3c5bf79602cceb53fbd6e31>.
- **NoRedInk Elm Style Guide.** The "long descriptive names always" rule
  and the exhaustive-case rule.
  <https://github.com/NoRedInk/elm-style-guide>.
- **Elm official style guide.** <https://elm-lang.org/docs/style-guide>.
- **The Elm Architecture (guide).** <https://guide.elm-lang.org/architecture/>.

Older lineage the binary `Cmd` distinction descends from:

- Erlang's `gen_server` (1986) — `call` (request-response) / `cast`
  (fire-and-forget).
- Akka actors — `ask` / `tell`.
- Redux community pattern — `REQUEST` → `SUCCESS` / `FAILURE` triplet is the
  same pair `Cmd.define` mints as `<name>_ok` and `<name>_err`.
