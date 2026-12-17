# Deploy an agent to a Durable Object

To run a `defineAgent` agent on Cloudflare, give `agent.run` a `Store` backed by
the Durable Object's storage. The tool, the `defineAgent` and the `agent.run`
are the three lines from [Build a durable agent](../tutorial/build-a-durable-agent.md);
only the `Store` changes, from `@demlik/tea/node`'s `fileStore` to
`@demlik/tea/do`'s `doStore`. The Model is saved after every transition, so a
DO evicted mid-run resumes on its next request rather than starting over.

## 1. Move the agent's definition into the Durable Object

The model needs the API key, and on Workers a secret arrives on `env`, not
`process.env` — so the agent is defined where `env` is in scope. `model.ts` is
the adapter from the tutorial, unchanged; `note` is the same `tool()`, exported
from its own `note.ts`:

```ts
import { DurableObject } from "cloudflare:workers";
import { type DefinedAgentState, defineAgent } from "@demlik/tea/agent";
import { doStore } from "@demlik/tea/do";
import { anthropic } from "./model";
import { note } from "./note";

interface Env {
  readonly ANTHROPIC_API_KEY: string;
}

export class Notebook extends DurableObject<Env> {
  private answer?: Promise<string | undefined>;

  async fetch(request: Request): Promise<Response> {
    this.answer ??= this.run(request);
    return Response.json({ answer: await this.answer });
  }

  private async run(request: Request): Promise<string | undefined> {
    const agent = defineAgent({
      model: anthropic([note], this.env.ANTHROPIC_API_KEY),
      tools: [note],
      instructions: "You keep a notebook. Save one note per turn, then answer in one line.",
    });
    const final = await agent.run(await request.text(), {
      store: doStore(this.ctx.storage, (raw) => raw as DefinedAgentState<typeof note>),
    });
    return final.output?.content;
  }
}
```

`doStore(storage, parse)` reads and writes one key of `DurableObjectStorage`;
the `parse` is the same trust-the-file function as the tutorial's, because this
runtime is the only writer of that key. The instance saves the promise before
awaiting it, so requests that arrive while the model is in flight share the
same run. Each request gets its own response body.

## 2. Route a request at one DO per run

One Durable Object instance serves one run. It loads the saved Model once per
activation and shares the result across requests. Name the instance by the run:

```ts
export default {
  async fetch(request: Request, env: { NOTEBOOK: DurableObjectNamespace<Notebook> }) {
    const runId = new URL(request.url).searchParams.get("run") ?? "default";
    return env.NOTEBOOK.get(env.NOTEBOOK.idFromName(runId)).fetch(request);
  },
};
```

With the binding in `wrangler.toml` and the secret set:

```sh
wrangler secret put ANTHROPIC_API_KEY
wrangler deploy
curl -X POST "https://<worker>/?run=colours" \
  --data "Note the three primary colours, one per note, then tell me you are done."
```

## 3. What a mid-run eviction does

If the runtime evicts the DO while `agent.run` is awaiting the model, the Model
in storage already holds every transition up to that call. The next request to
the same instance runs the same `agent.run`, which boots the stored Model at its
outstanding effect — same `runId`, the tool outcomes already folded — and
finishes. A saved retry wait resumes at its original deadline. A request to an
instance whose run is `done` gets the stored answer
back without a model call; a fresh input needs a fresh instance name.

## 4. Compose the host yourself: wake, stop and deadline

The sections above use `defineAgent` and `agent.run`, which build and boot their
own run. A Durable Object that holds the run itself, answers `/step` pulls from a
driver and wakes on an alarm composes the pieces from `@demlik/tea/do` instead:
the same `defineAgent` agent's `agent.machine(input)` and `createAgentHost`. That is a
different host with a different owner of boot, so use one host or the other for a
run, never both. Each block below is a piece of that Durable Object.

### Wake: reissue the outstanding operation once

With a snapshot store, `host.runtime()` builds the machine from the stored Model, waits for it to boot,
and dispatches `agent_boot` once if the run was `running` or `suspended`. That
covers a run lost while its model call or its compaction was in flight, and one
lost while its tools were. The one outstanding operation is issued again, and the
tool results already folded are not read again. `host.runtime()` resolves once
`agent_boot` is queued, not when the work it re-fired is done, so a run waiting
on a tool your driver has not answered does not hold it up. A run that is `idle`,
`done`, `failed` or `cancelled` is left alone. Do not dispatch `agent_boot`
yourself beside it, or the run boots twice.

With `eventSourcedStore`, the engine reissues owed deliveries from the log.
The host leaves that recovery to the engine.

```ts
const host = createAgentHost({
  run,
  buildMachine: () => agent.machine(input),
  store: doStore(this.ctx.storage, parse),
  ctx: {},
  toSseFrame: () => null,
});

// The first caller boots; every other caller shares that boot.
const runtime = await host.runtime();
```

Call it from the request or alarm that wakes the object: `host.runtime()` is the
point where a restored run starts working again.

To keep the run's messages as a log as well as its State, give the host an
`eventSourcedStore` over `doJournal(this.ctx.storage)` in place of `doStore`.
It reads each record through the schemas you give it for the State, the Msgs and
the Cmds:

```ts
const wired = agent.machine(input);
const store = eventSourcedStore(doJournal(this.ctx.storage), {
  state: agentState,
  message: agentMsg,
  command: agentCmd,
  snapshotEvery: 50,
  fenced: true,
});

const host = createAgentHost({
  run,
  buildMachine: () => wired,
  store,
  onError: (error) => console.error(error),
  ctx: {},
  toSseFrame: () => null,
});
```

The store logs each message before the reducer runs, then the commands it started, and
takes a checkpoint every 50 messages, or sooner when 3,000,000 bytes of log have been
written since the last one (`snapshotEveryBytes`). The model call it logs leaves out its
prompt, the conversation, which the log holds as its messages and each checkpoint holds
in the State, and your `agentCmd` schema must accept that Cmd with `payload: null`. A run
lost inside a model call wakes with that call still owed, and `host.runtime()` issues it
again with the prompt built from the State; a call the State no longer waits on, because
the run was cancelled or ended meanwhile, is not issued. Nothing in your host appends: do not write the log from
`runtime.observe`, and do not append a message before you dispatch it.

The store is fenced: a run that loads the log takes it. A `reset()` whose
`stop()` gave up on a save at `disposeTimeoutMs` cannot then write over the run
that replaced it, so the new run's State stays. A fenced store needs `onError`.

An object that ran on the removed `doEventSourcedStore` has its old run moved into
this log once, by [`convertDoLog`](../reference/do.md#convertDoLog) with the same
options. Do it for every stored run in one pass, before the host builds:
[Convert every stored run once](./convert-stored-runs-once.md).

### Stop: the run's signal

Stopping a run is tea's own `signal`, given to the engine's `run`. The Durable
Object keeps one `AbortController` per run in memory and hands its signal to
`run` with the Msg that cancels. A stop request records `stop:<runId>`, then
aborts the controller. A wake that finds the key set aborts it before any request
is served.

```ts
const stop = new AbortController();
const cancel = () => agentCancelMsg(Date.now());

const host = createAgentHost({
  run: (machine, options) =>
    run(machine, {
      ...options,
      cancellation: { signal: stop.signal, cancel },
    }),
  buildMachine: () => agent.machine(input),
  store: doStore(this.ctx.storage, parse),
  ctx: {},
  toSseFrame: () => null,
});

// In the constructor, before any request: a recorded stop aborts the signal.
this.ctx.blockConcurrencyWhile(async () => {
  if ((await this.ctx.storage.get<boolean>(`stop:${runId}`)) === true)
    stop.abort();
});

// The stop request: record it, then abort. It does not wait on the run.
await this.ctx.storage.put(`stop:${runId}`, true);
stop.abort();

// The pull's admission: the hands settle nothing for a stopped run. It answers
// once the cancel has folded: `dispatch` resolves when the engine has processed
// the Msg, so the same cancel, sent behind the abort's, is that wait.
const admit = async () => {
  if ((await this.ctx.storage.get<boolean>(`stop:${runId}`)) !== true)
    return null;
  await (await host.runtime()).dispatch(cancel());
  return { done: true as const, output: (await host.status()).kind };
};

const steps = stepHost({ storage: owner }, { ...engine, beforeResume: admit });
```

Once the signal aborts, the runtime queues `agentCancelMsg`, starts no further
model call, compaction or tool, and stops waiting on the tool the run is parked
on, so the stop never waits for a tool nobody has answered. The tool's handler
runs to its own end, and what it returns reaches no one. A signal that is already
aborted when the object wakes, or that aborts while the run is still loading,
settles the run `cancelled` before `host.runtime()` resolves, so a stopped run
re-fires nothing.

`stepHost` calls `beforeResume` for every authenticated pull, including the first
pull and a repeated post, after the token check and before it settles a posted
result, defers it, or reads the next step. Returning `null` continues as a host
without the hook does. Here it reads the key the stop request wrote and answers
with the run's status, so the hands of a stopped run settle nothing. The abort
stops the run; the hook only waits for it. It sends the same cancel the signal
queued, and `dispatch` resolves once the engine has processed it, so the status
it answers with is read after the abort's cancel has folded, even while the boot
save is still held. A cancel on a run that has ended is a no-op. A stop that
arrives after the hook returned is outside it. A throw or a rejection from the
hook propagates out of `handle`, and the same result posted again is still
treated as new. The hook runs inside the run's turn (see the next section), so
it must not call `handle` for the same run and wait for the answer.

### Requests: one at a time per run

`stepHost` checks the token and re-arms the alarm, then makes each request of a
run wait for the run's earlier requests to settle before it does anything else:
the hook, the settle or the deferred enqueue, and the read of the next step or
the output. So a result posted twice, or a pull that arrives while the first post is
still resuming, is answered from the State that resume produced, never from a
State in the middle of it. Your `nextStep` and `terminalOutput` read the State
as it is and need no wait of their own for a request that is already in flight:
do not add one with `runtime.idle()`.

```ts
const steps = stepHost({ storage: owner }, engine);
// Three requests at once for run "a": a result, the same result posted again,
// and a pull with nothing posted. Each moves the alarm as it arrives, then they
// take turns, in the order they passed the token check and the alarm, each
// reading the State the one before it left.
await Promise.all([
  steps.handle({ runId: "a", token, posted: first }, now),
  steps.handle({ runId: "a", token, posted: first }, now),
  steps.handle({ runId: "a", token, posted: null }, now),
]);
```

A request that fails the token check returns at once and takes no turn, so it
does not re-arm the alarm or reach the hook. A request that passes it re-arms the
alarm before it waits, so a run whose earlier turn is still waiting (the model is
thinking and there is no step to hand out) keeps moving its give-up deadline for
as long as the driver keeps polling. If that re-arm throws, only that request
fails, and it never takes a turn. A turn that throws releases the run:
its caller gets the error, the next request runs, and a `resume` that threw leaves
its `callId` open, so the same post is tried again. Runs do not wait for each
other, and two runs may use the same `callId`.

The queue belongs to one `stepHost`, which is one activation. It does not order
two hosts or two processes over the same run, and it cannot interrupt a model
call that is already running: a stop that arrives then is read on the run's next
turn, as in the section above. After an eviction the new host starts with an
empty ledger, and a repeated post settles again against the durable State, which
`resume` has to accept. Effects stay at least once.

Do not stop the run with `host.reset()`. It is the test and lifecycle seam, for
one caller at a time: a second `reset()` while one is stopping the run, a
`reset()` before `run()` has returned its handle, and a `runtime()` while a
`reset()` is stopping the run each throw a `HostOverlapError`. `engine` is the
`StepEngine` you already pass.

### Deadline: arm it when the run is created

A Durable Object alarm only schedules a wake: the platform calls your `alarm()`
handler at that time, and setting one ends nothing. The handler has to persist
the outcome you want, such as the run's expiry or a cancel. `durableTimer` is the
existing helper for that loop: `rearm()` computes the next deadline and arms it,
and `onAlarm()` runs your `onFire` and then re-arms, also when `onFire` throws.
After a throw the re-arm waits at least `retryAfterThrowMs` (default 30 s), so an
overdue deadline whose fire keeps throwing is retried at that pace.

Store the absolute deadline when the run is created, and `await timer.rearm()`
before you return the run's capability to the driver. A run whose driver never
sends its first pull then still reaches its deadline. After a cold wake, rebuild
the timer from the stored deadline and never from `Date.now() + timeout`, which
would move the deadline later on every wake.

```ts
interface Deadlines {
  startupBy: number | null;
  absoluteBy: number;
  idleBy: number | null;
  expired: boolean;
}

const earliestActive = (d: Deadlines): number | null =>
  d.expired
    ? null
    : Math.min(
        ...[d.startupBy, d.absoluteBy, d.idleBy].filter(
          (at): at is number => at !== null,
        ),
      );

const key = `deadlines:${this.runId}`;

const owner: AlarmStorage = {
  setAlarm: async (requestedAt) => {
    const d = await this.ctx.storage.get<Deadlines>(key);
    if (d === undefined) return;
    const next = { ...d, startupBy: null, idleBy: requestedAt };
    await this.ctx.storage.put(key, next);
    const at = earliestActive(next);
    if (at !== null) await this.ctx.storage.setAlarm(at);
  },
};

const timer = durableTimer({
  alarm: this.ctx.storage,
  nextDeadline: async () => {
    const d = await this.ctx.storage.get<Deadlines>(key);
    return d === undefined ? null : earliestActive(d);
  },
  onFire: () => this.expire(),
});

// Run creation: persist, arm, then answer.
await this.ctx.storage.put(key, {
  startupBy: Date.now() + STARTUP_MS,
  absoluteBy: Date.now() + MAX_RUN_MS,
  idleBy: null,
  expired: false,
} satisfies Deadlines);
await timer.rearm();
return Response.json({ runId: this.runId, token });

// The Durable Object's alarm handler.
async alarm() {
  await timer.onAlarm();
}
```

`this.runId` is the run this Durable Object holds, and `this.expire()` is your own
method: it marks `expired` in the stored deadlines and cancels the run, so the
timer finds nothing left to arm.

A Durable Object has one alarm, and `stepHost` also calls
`setAlarm(now + giveUpAfterMs)` on every authenticated request to re-arm its idle
give-up. A second writer would overwrite the first, so one function owns the
alarm: `earliestActive`, over the deadlines you persisted. The timer arms exactly
what `earliestActive` returns. `stepHost` gets `owner`, which records its idle
request and arms the same earliest value, and that is the `owner` the stop block
passes to `stepHost`. A pull moves the idle deadline and ends the startup
window, and never postpones the absolute deadline.

This is host policy, not a cancellation rule of tea's. If the Durable Object also
runs Cloudflare's `agents` SDK, which owns the alarm and a state table of its
own, do not override its alarm: adapt `AlarmStorage` onto its scheduler as
[Coexisting with Cloudflare's `agents` SDK](../explanation/agents-sdk-coexistence.md)
shows. This guide does not cover the rest of that composition.
