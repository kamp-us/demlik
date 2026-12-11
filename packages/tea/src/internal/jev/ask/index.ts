/**
 * @packageDocumentation
 * internal/jev/ask — one Cmd that asks Jev a question map, over the call slice
 * the agent's model call also keeps (`../../call-slice`), with a pure fallback
 * behind it. `../protocol` is the wire contract it speaks.
 *
 * It is a config object, the call slice (with the instant of its last
 * transition, so the built-in `timer` Sub can count down), the `Cmd.define`d
 * run Cmd, and the pure functions that turn an HTTP reply into that Cmd's
 * outcome. It ships no I/O (ADR 0021, 0022): the HTTP call is the handler YOU
 * write, in your engine's style, and it hands the reply to `decode`. There is
 * no retry loop and no clock read in any verb here, and the retry's jitter is
 * drawn from the knob's name, the call's key and the attempt, never from
 * `Math.random`, so a replay waits as the run did.
 *
 * ## The handler you write, and the one policy
 *
 *   - The `resilient_run` handler calls Jev and returns
 *     `ask.decode(cmd.input, { status, body })` — or `ask.rejected(cause)` when
 *     the call itself threw. The key lives in your handler's closure, never in
 *     config: this module never reads an env var or holds a key.
 *   - `fallback?: (request) => JevAnswers<Q> | JevErr` — a PURE deterministic
 *     decider. It answers on the two paths where the network cannot: a handler
 *     with no key returns `ask.offline(cmd.input)`, and the retry budget is
 *     spent. Pure is the requirement, not a preference — the
 *     exhaustion path calls it inside the `fail` verb, so a fallback that read
 *     a clock or a socket would break replay.
 *   - `retry: RetryPolicy` — how a transient failure backs off. Omit it and the
 *     first transient failure is terminal.
 *
 * ## A settle answers the one call it was issued for
 *
 * Every Cmd `attempt` and `onTimer` emit carries an `id`, and the settle Msg
 * carries the Cmd back. `succeed` and `fail` take a settle only when its Cmd is
 * the one that is out for its key now: the call is `running`, and the `id` is the
 * one its latest launch and latest attempt were given. A second copy of a
 * settle, the answer of an earlier ask of a key that was asked again, the failure
 * of an attempt the call has since retried, and a settle that names no call are
 * all dropped, and change nothing. The same holds for a timer: `onTimer` takes
 * only the one that names the wait the call is in. The slice keeps the count of
 * asks per key that makes two asks of one key differ.
 *
 * ## Which failures back off and which do not
 *
 * `classifyStatus` (the protocol child, the single reading of the error table)
 * splits the answer three ways, and that split IS the retry decision:
 *
 *   - `ok` → parse. A body that disagrees with the questions asked settles
 *     `resilient_run_err` carrying the protocol's own {@link JevErr} —
 *     terminal, because the same request will produce the same body.
 *   - `retry` (429 / 529) → a TRANSIENT {@link JevAskErr}. `fail` backs the call
 *     off, so it waits and re-issues.
 *   - `terminal` (401 / 422 / anything else non-2xx) → a terminal
 *     {@link JevAskErr}. `fail` settles it at once: the call ends now, its
 *     retry count is untouched and the handler is NOT run again.
 *
 * Every failure crosses the handler as the run Cmd's one declared tag,
 * `port_rejected`, with the typed {@link JevAskErr} riding on `jev`
 * ({@link JevRejected}). `fail` reads it back with {@link jevAskErrOf}.
 *
 * ## Typical wiring
 *
 *   const ask = createJevAsk({
 *     seed: hostId,
 *     questions,                        // the map; its keys type the answers
 *     fallback: (req) => offlineGuess(req),
 *     retry: defaultRetryPolicy,
 *   });
 *
 *   // in the machine:
 *   cmds: [ask.run],
 *   init: () => [{ resilience: ask.init(), answers: null, failure: null }, []],
 *   update: {
 *     ask_jev: (s, m) => liftJevAsk(s, ask.attempt(s.resilience, m.key, m.state, m.at)),
 *     resilient_run_ok: (s, m) => …ask.succeed(s.resilience, m)…,
 *     resilient_run_err: (s, m) => …ask.fail(s.resilience, m)…,
 *     deadline_exceeded: (s, m) => liftJevAsk(s, ask.onTimer(s.resilience, m)),
 *   },
 *   subs: [{ _tag: "timer", deps: (s) => ask.timer(s.resilience) }],
 *
 *   // and where it runs — the HTTP call is your handler:
 *   run(machine, {
 *     interpret: {
 *       resilient_run: async (cmd) => {
 *         try { return ask.decode(cmd.input, await callJev(apiKey, cmd.input)); }
 *         catch (cause) { return ask.rejected(cause); }
 *       },
 *     },
 *   });
 *
 * ## Naming a knob, when a machine holds more than one
 *
 * Two unnamed knobs both speak `resilient_run` / `resilient_run_ok` /
 * `resilient_run_err`, so their handlers and settle cells collide. `name`
 * renames the whole family for one knob:
 *
 *   const judge = createJevAsk({ questions: judgeQuestions, name: "judge", seed: hostId });
 *   const sort = createJevAsk({ questions: sortQuestions, name: "sort", seed: hostId });
 *
 *   cmds: [judge.run, sort.run],
 *   update: {
 *     judge_run_ok: (s, m) => …,   // m.value is JevOk<JudgeQuestions>
 *     sort_run_ok: (s, m) => …,    // m.value is JevOk<SortQuestions>
 *     judge_deadline: (s, m) => …, // a named knob's timer Msg
 *   },
 *
 * Both type parameters infer from the config. Omit `name` and every string
 * above is `resilient*`, with `deadline_exceeded` as the timer Msg.
 */

import { liftSlice } from "../../../compose";
import { describeError } from "../../../describe-error";
import {
  Cmd,
  type CmdOf,
  type MalformedResult,
  Outcome,
  type TaggedError,
} from "../../../index";
import type { RetryPolicy } from "../../../retry-backoff";
import {
  attempt as attemptCall,
  type CallSlice,
  deadlines as callDeadlines,
  DEFAULT_CALL_NAME,
  onRetryTimer,
  settleErr,
  settleFailed,
  settleOk,
} from "../../call-slice";
import { type deadline, nextTimer } from "../../resilience/deadline";
import { unchecked } from "../../schema";
import {
  classifyStatus,
  isJevErr,
  type JevAnswers,
  type JevErr,
  type JevQuestionMap,
  type JevRequest,
  type JevState,
  type JevUsage,
  parseAnswers,
} from "../protocol";

// ===========================================================================
// The reply your handler hands back, and the fallback.
// ===========================================================================

/**
 * What an HTTP call to Jev came back with: the status and the undecoded body.
 *
 * Your handler returns this to {@link decodeJevReply} rather than throwing on a
 * non-2xx, because WHICH non-2xx it is decides whether the call backs off, and
 * a thrown error has already lost that.
 */
export interface JevHttpReply {
  readonly status: number;
  readonly body: unknown;
}

/**
 * The pure decider that answers when the network cannot.
 *
 * Called on exactly two paths: a handler with no key returns
 * {@link offlineJevAnswer}, and the resilient retry budget is spent. It must
 * be a pure function of the request — the exhaustion path runs it inside the
 * `fail` VERB, which replay re-runs, so a clock read or an I/O call here would
 * make the machine unreplayable. Returning a {@link JevErr} is how a fallback
 * says "I have no answer for this one"; the call then settles as that error.
 */
export type JevFallback<Q extends JevQuestionMap> = (
  request: JevRequest<Q>,
) => JevAnswers<Q> | JevErr;

// ===========================================================================
// Failures — the protocol's, plus the three this module adds.
// ===========================================================================

/**
 * Every way an ask can fail, as DATA.
 *
 * A superset of the protocol child's {@link JevErr}: a parse failure is
 * reported with the protocol's own tag untouched, and the tags below are the
 * ones only a caller can observe. `{_tag}`-discriminated and
 * JSON-round-trippable like the rest (ADR 0011), because it is carried on the
 * settle Msg and stored in the slice's `failed` phase.
 *
 * `http_retry` and `port_threw` are the TRANSIENT pair — {@link isTransientJevAskErr}
 * is the single reading, and `fail` backs off on exactly those two.
 */
export type JevAskErr =
  | JevErr
  /** 429 / 529 — the statuses `classifyStatus` says to back off on. */
  | { readonly _tag: "http_retry"; readonly status: number }
  /** 401 / 422 / any other non-2xx — this request fails identically forever. */
  | { readonly _tag: "http_terminal"; readonly status: number }
  /** The call itself threw (a socket error, a DNS failure) — transient. */
  | { readonly _tag: "port_threw"; readonly reason: string }
  /** No key and no `fallback`: the knob was configured with no way to answer. */
  | { readonly _tag: "no_answer_path" };

/**
 * Does this failure deserve another attempt?
 *
 * The one place the transient/terminal split is read. A rate limit and a dropped
 * socket are the two failures a second attempt can clear; a 401, a 422 and every
 * parse failure will reproduce exactly, so retrying one spends a real HTTP call
 * to learn nothing.
 */
export function isTransientJevAskErr(error: JevAskErr): boolean {
  return error._tag === "http_retry" || error._tag === "port_threw";
}

/**
 * How a {@link JevAskErr} crosses the handler: the run Cmd's declared
 * `port_rejected` tag, with the typed error on `jev`. The engine mints it into
 * `resilient_run_err` untouched, and {@link jevAskErrOf} reads it back.
 */
export type JevRejected = {
  readonly _tag: "port_rejected";
  readonly jev: JevAskErr;
};

/** Build the {@link JevRejected} outcome for one {@link JevAskErr}. PURE. */
function reject(jev: JevAskErr): Outcome<never, JevRejected> {
  return Outcome.err({ _tag: "port_rejected", jev });
}

/**
 * Read a settled failure back as a {@link JevAskErr}. PURE.
 *
 * A {@link JevRejected} yields its `jev`. Anything else a handler returned —
 * a bare `port_rejected`, a `deadline_exceeded` — is a failure this module did
 * not classify, and it reads as the transient `port_threw`, exactly as a
 * foreign throw always has.
 */
export function jevAskErrOf(error: unknown): JevAskErr {
  if (typeof error === "object" && error !== null) {
    const jev = (error as { readonly jev?: unknown }).jev;
    if (
      typeof jev === "object" &&
      jev !== null &&
      typeof (jev as { readonly _tag?: unknown })._tag === "string"
    ) {
      return jev as JevAskErr;
    }
  }
  return { _tag: "port_threw", reason: describeError(error) };
}

// ===========================================================================
// Config, request and result.
// ===========================================================================

/** The model the ask uses when config names none. */
export const DEFAULT_JEV_MODEL = "jev-latest";

/**
 * The name an unnamed knob speaks: `resilient_run` / `resilient_run_ok` /
 * `resilient_run_err`, with `deadline_exceeded` as the timer Msg. The types
 * below default to it, and `createJevAsk` reads the same literal.
 */
type DefaultName = typeof DEFAULT_CALL_NAME;

/**
 * The name a knob's timer carries: none for the default family, so it keeps
 * dispatching the bare `deadline_exceeded` literal, and the name itself
 * otherwise (`<name>_deadline`).
 */
type DeadlineNameOf<N extends string> = N extends DefaultName ? undefined : N;

/** No tokens were spent — what a fallback answer's usage is. */
const NO_USAGE: JevUsage = { input_tokens: 0, output_tokens: 0 };

/**
 * The jev-ask knob. `questions` is the load-bearing one: it is both the map
 * sent on every request and the type that makes the answers narrow at the call
 * site, so it belongs to the knob rather than to a call.
 */
export interface JevAskConfig<
  Q extends JevQuestionMap,
  N extends string = DefaultName,
> {
  /** The question map every request carries; its keys type the answers. */
  readonly questions: Q;
  /**
   * A stable host-supplied seed for retry jitter. Use distinct seeds for
   * independent instances and reuse the original seed when restoring or replaying.
   */
  readonly seed: string;
  /**
   * What this knob's Cmd and Msgs are called: `<name>_run`, `<name>_run_ok`,
   * `<name>_run_err` and the timer Msg `<name>_deadline`. Omit it and they are
   * `resilient_run`, `resilient_run_ok`, `resilient_run_err` and
   * `deadline_exceeded`. Name a knob when a machine holds more than one, so
   * each settles into its own `update` cell with its own answer type.
   */
  readonly name?: N;
  /** The pure decider for the no-key and budget-spent paths. Absent → those settle as an error. */
  readonly fallback?: JevFallback<Q>;
  /** Backoff policy for a transient failure. Omit → the first one is terminal. */
  readonly retry?: RetryPolicy;
  /** The model id asked for. Defaults to {@link DEFAULT_JEV_MODEL}. */
  readonly model?: string;
}

/**
 * The slice a jev ask owns in your Model, kept under `resilience`. Name it in
 * your State as `readonly resilience: JevSlice<Questions>`.
 *
 * Each call's phase by key and each key's backoff counter, plus `clockMs`: the
 * instant of the latest transition the slice saw. `timer` counts the soonest
 * retry down from it, so the built-in `timer` Sub gets a relative `ms` without
 * anything reading a clock.
 */
export interface JevSlice<Q extends JevQuestionMap>
  extends CallSlice<JevRequest<Q>, JevOk<Q>> {
  /**
   * How many times each key has been asked. With the key's failure count it
   * names the call that is out, so a settle of an earlier ask of the key is told
   * from the live one. Never reset: a key asked again is a new call.
   */
  readonly asks: Readonly<Record<string, number>>;
  /** The `at` of the latest `attempt`, settle or timer fire. `0` until the first. */
  readonly clockMs: number;
}

/**
 * The settled answer carried on `resilient_run_ok`.
 *
 * `source` is not decoration: a fallback answer and a model answer are both
 * valid answers with identical shape, and a host that routes on confidence — or
 * bills on usage — has to be able to tell them apart. A fallback's `usage` is
 * zero because nothing was spent.
 */
export interface JevOk<Q extends JevQuestionMap> {
  /** The typed answers, one per question id. */
  readonly answers: JevAnswers<Q>;
  /** The model that answered, as the response reported it (or the requested one, for a fallback). */
  readonly model: string;
  /** Tokens spent. Zero on the fallback path. */
  readonly usage: JevUsage;
  /** Which path produced this answer. */
  readonly source: "port" | "fallback";
}

// ===========================================================================
// The pure outcome builders your handler returns.
// ===========================================================================

/**
 * A fallback's answer or its refusal.
 *
 * The discriminant is the protocol child's own {@link isJevErr} — the `_tag`
 * VALUE read against the closed `JevErr` tag set. Testing for the KEY instead
 * reads a caller's question ids as a discriminant they never agreed to: a
 * question legally named `_tag` makes `"_tag" in decided` true on a perfectly
 * good answers map, and the successful fallback then settles as a refusal
 * carrying the answers map as its error. An answer is always an object and
 * never one of those five tag literals, so the value test cannot collide.
 */
function isErrDecision<Q extends JevQuestionMap>(
  decided: JevAnswers<Q> | JevErr,
): decided is JevErr {
  return isJevErr(decided);
}

/**
 * Turn an HTTP reply into the run Cmd's outcome. PURE: classify the status,
 * then parse the body against the questions the request carried.
 *
 * `ok` → the typed {@link JevOk}; a 429 / 529 → the transient `http_retry`;
 * any other non-2xx → the terminal `http_terminal`; a body that disagrees with
 * the questions → the protocol's own {@link JevErr}. Every failure is a
 * {@link JevRejected}.
 */
export function decodeJevReply<Q extends JevQuestionMap>(
  request: JevRequest<Q>,
  reply: JevHttpReply,
): Outcome<JevOk<Q>, JevRejected> {
  const kind = classifyStatus(reply.status);
  if (kind === "retry")
    return reject({ _tag: "http_retry", status: reply.status });
  if (kind === "terminal") {
    return reject({ _tag: "http_terminal", status: reply.status });
  }
  const parsed = parseAnswers(request.questions, reply.body);
  if (!parsed.ok) return reject(parsed.error);
  return Outcome.ok({
    answers: parsed.answers,
    model: parsed.model,
    usage: parsed.usage,
    source: "port",
  });
}

/**
 * The outcome for a call that threw before Jev answered — a socket error, a
 * DNS failure. PURE. It is the transient `port_threw`, so it backs off.
 */
export function jevCallThrew(cause: unknown): Outcome<never, JevRejected> {
  return reject({ _tag: "port_threw", reason: describeError(cause) });
}

/**
 * The outcome with no network at all: the fallback's answer, or its refusal,
 * or `no_answer_path` when there is no fallback. PURE — what a handler with
 * no key returns.
 */
export function offlineJevAnswer<Q extends JevQuestionMap>(
  request: JevRequest<Q>,
  fallback: JevFallback<Q> | undefined,
): Outcome<JevOk<Q>, JevRejected> {
  if (fallback === undefined) return reject({ _tag: "no_answer_path" });
  const decided = fallback(request);
  if (isErrDecision(decided)) return reject(decided);
  return Outcome.ok({
    answers: decided,
    model: request.model,
    usage: NO_USAGE,
    source: "fallback",
  });
}

// ===========================================================================
// The Cmd + Msgs the knob speaks.
// ===========================================================================

/**
 * The Cmd def behind a knob's run Cmd: `<name>_run`, carrying the call's `key`,
 * its `id` and its input as plain data (no closure, invariant 3). `Cmd.define`d,
 * so the handler returns an outcome and the engine mints `<name>_run_ok` /
 * `<name>_run_err` from it (ADR 0021). `port_rejected` is the call failing;
 * `deadline_exceeded` is a handler that timed the call out itself. Either one
 * settles as `<name>_run_err`; any other failure is a contract breach and goes
 * to the error sink.
 *
 * `id` names the call: the verbs of {@link createJevAsk} always set it, and
 * the settle Msg carries the Cmd back, so a settle says which call it answers.
 * The type leaves it optional because the batch classifier shares this def and
 * names its calls by `key` alone.
 */
function runCmdDef<I, R, N extends string>(name: N) {
  return Cmd.define(`${name}_run` as `${N}_run`, {
    input: unchecked<{
      readonly key: string;
      readonly id?: string;
      readonly input: I;
    }>(),
    ok: unchecked<R>(),
    err: ["port_rejected", "deadline_exceeded"],
  });
}

/**
 * The one effect this knob emits: run the ask for `key` with the plain-data
 * {@link JevRequest} (ADR 0014 — a Cmd is DECLARED, so its input, ok and err
 * channels are types on the constructor rather than a convention). `Q` is a
 * type parameter, so the def is a factory and not a module constant. `name` is
 * the knob's name; omit it for the `resilient` family.
 */
export function jevAskCmdDef<
  Q extends JevQuestionMap,
  N extends string = DefaultName,
>(name?: N) {
  return runCmdDef<JevRequest<Q>, JevOk<Q>, N>(
    name ?? (DEFAULT_CALL_NAME as N),
  );
}

/** The run Cmd of the `N` family, whose handler answers with an `R`. */
type RunCmd<I, R, N extends string> = CmdOf<
  ReturnType<typeof runCmdDef<I, R, N>>
>;

/** The Cmd the verbs emit — `<name>_run` carrying the request. */
export type JevAskCmd<
  Q extends JevQuestionMap,
  N extends string = DefaultName,
> = RunCmd<JevRequest<Q>, JevOk<Q>, N>;

/** The run Cmd a settle Msg carries back, whatever it asked. */
type SettledCmd<N extends string> = RunCmd<unknown, unknown, N>;

/** The success settle Msg the engine mints, with `value` narrowed to {@link JevOk}. */
export type JevSucceedMsg<
  Q extends JevQuestionMap,
  N extends string = DefaultName,
> = {
  readonly _tag: `${N}_run_ok`;
  readonly cmd: SettledCmd<N>;
  readonly value: JevOk<Q>;
  readonly at: number;
};

/**
 * The failure settle Msg the engine mints. Its `error` is a {@link JevRejected}
 * when your handler used this module's builders; `fail` reads it with
 * {@link jevAskErrOf}.
 */
export type JevFailMsg<N extends string = DefaultName> = {
  readonly _tag: `${N}_run_err`;
  readonly cmd: SettledCmd<N>;
  readonly error:
    | TaggedError<"port_rejected" | "deadline_exceeded">
    | MalformedResult;
  readonly at: number;
};

/**
 * The retry timer Msg. `deadline_exceeded` for an unnamed knob,
 * `<name>_deadline` for a named one.
 */
export type JevTimerMsg<N extends string = DefaultName> = deadline.Exceeded<
  DeadlineNameOf<N>
>;

// ===========================================================================
// The knob factory.
// ===========================================================================

/**
 * Build a jev-ask knob from `config`.
 *
 * The slice and its verbs are `../../call-slice`'s. `fail` is the one composed
 * verb: it reads the {@link JevAskErr} back off the settled Msg and routes on it
 * (see its docblock); it computes no delay itself. `decode`, `rejected` and
 * `offline` are the pure outcome builders your handler returns.
 *
 * Retry jitter depends on the instance seed, knob name, call key and attempt.
 * Distinct instance seeds spread retries across hosts. Reuse the original seed
 * to reproduce the same wait on replay.
 */
export function createJevAsk<
  Q extends JevQuestionMap,
  N extends string = DefaultName,
>(config: JevAskConfig<Q, N>) {
  const name = config.name ?? (DEFAULT_CALL_NAME as N);
  const runCmd = runCmdDef<JevRequest<Q>, JevOk<Q>, N>(name);
  const jitterSeed = JSON.stringify([config.seed, name]);
  const model = config.model ?? DEFAULT_JEV_MODEL;
  // The name each retry timer carries, which fixes the Msg tag it dispatches.
  // `undefined` for the default family: an unnamed knob keeps the bare
  // `deadline_exceeded` literal.
  const timerName = (
    name === DEFAULT_CALL_NAME ? undefined : name
  ) as DeadlineNameOf<N>;

  type State = JevSlice<Q>;
  type Calls = CallSlice<JevRequest<Q>, JevOk<Q>>;

  /** The request a call under `key` is live with, or `undefined` if it is not live. */
  function liveRequest(s: State, key: string): JevRequest<Q> | undefined {
    const call = s.calls[key];
    if (call?.phase === "running" || call?.phase === "waiting_retry") {
      return call.input;
    }
    return undefined;
  }

  /**
   * The slice after a transition at `at`: `from`'s ask counts, the calls the
   * transition left, and `at` as the latest instant.
   */
  function stamped(from: State, calls: Calls, at: number): State {
    return {
      asks: from.asks,
      retry: calls.retry,
      calls: calls.calls,
      ...(calls.waitSequence === undefined
        ? {}
        : { waitSequence: calls.waitSequence }),
      clockMs: at,
    };
  }

  /** The starting slice: nothing in flight. */
  function init(): State {
    return { asks: {}, retry: {}, calls: {}, clockMs: 0 };
  }

  /**
   * The identity of the call `key` is on now: its latest ask and the failures
   * since the call last succeeded, which is the attempt. The Cmd that starts
   * the call carries it, and the settle Msg carries the Cmd back. Two Cmds of one
   * key never share one: an ask is counted, and a retry follows a failure. PURE.
   */
  function callIdFor(s: State, key: string): string {
    return `${s.asks[key] ?? 0}.${s.retry[key]?.attempt ?? 0}:${key}`;
  }

  /**
   * Is `cmd` the Cmd of the call that is out for its key now? A call that is
   * not `running` has no Cmd out, and a Cmd that names no id, or another call's,
   * is a settle this slice has moved past. PURE.
   */
  function isOut(
    s: State,
    cmd: { readonly key: string; readonly id?: string },
  ): boolean {
    return (
      s.calls[cmd.key]?.phase === "running" && cmd.id === callIdFor(s, cmd.key)
    );
  }

  /**
   * Ask the configured questions about `content` under `key`. PURE — it builds
   * the plain-data request (no closures: `state`, `model` and `questions` are
   * all values), marks the call running and emits its run Cmd.
   */
  function attempt(
    s: State,
    key: string,
    content: JevState,
    at: number,
  ): readonly [State, readonly JevAskCmd<Q, N>[]] {
    const request: JevRequest<Q> = {
      state: content,
      model,
      questions: config.questions,
    };
    const asked = stamped(
      { ...s, asks: { ...s.asks, [key]: (s.asks[key] ?? 0) + 1 } },
      attemptCall(s, key, request),
      at,
    );
    return [
      asked,
      [runCmd({ key, id: callIdFor(asked, key), input: request })],
    ];
  }

  /**
   * Record a settled answer. PURE. A settle that is not for the call out for its
   * key changes nothing.
   */
  function succeed(
    s: State,
    msg: JevSucceedMsg<Q, N>,
  ): readonly [State, readonly JevAskCmd<Q, N>[]] {
    if (!isOut(s, msg.cmd)) return [s, []];
    return [stamped(s, settleOk(s, msg.cmd.key, msg.value), msg.at), []];
  }

  /**
   * Settle `key` from the fallback, as if the fallback's answer were the
   * response. PURE — the fallback is a pure decider. `s` is the state BEFORE the
   * failing attempt was recorded, so the call is still live and settles
   * normally.
   */
  function settleFromFallback(
    s: State,
    key: string,
    request: JevRequest<Q>,
    fallback: JevFallback<Q>,
    at: number,
  ): readonly [State, readonly JevAskCmd<Q, N>[]] {
    const decided = offlineJevAnswer(request, fallback);
    if (decided._tag === "Err") {
      return [stamped(s, settleFailed(s, key, decided.error.jev), at), []];
    }
    return [stamped(s, settleOk(s, key, decided.value), at), []];
  }

  /**
   * Record a failure. PURE. The backoff itself is the call slice's — nothing
   * here computes a delay, counts an attempt or reads a clock. What this verb
   * adds is the routing the typed error makes possible, and it is two
   * decisions:
   *
   *   1. A TERMINAL error settles the call at once and leaves its retry
   *      counter alone. Handing a 401 or a parse failure to the backoff
   *      instead would re-issue the identical request.
   *   2. When the transient path EXHAUSTS the retry budget and a `fallback` is
   *      configured, the fallback answers instead of the call settling failed.
   *      This is the one place that can be observed — exhaustion is a fact of
   *      the slice, not of the handler, so the handler cannot know it is on the
   *      last attempt.
   *
   * The slice's `failed` phase stores the typed {@link JevAskErr}, never the
   * {@link JevRejected} carrier.
   *
   * Only the call that is out can fail. A failure that arrives while a retry
   * waits, after the call settled, or for an attempt the call has since retried,
   * answers a call that is no longer the live one, and folding it would end a
   * call that is only backing off, or spend an attempt the next one is owed.
   */
  function fail(
    s: State,
    msg: JevFailMsg<N>,
  ): readonly [State, readonly JevAskCmd<Q, N>[]] {
    if (!isOut(s, msg.cmd)) return [s, []];
    const { key } = msg.cmd;
    const error = jevAskErrOf(msg.error);
    if (!isTransientJevAskErr(error)) {
      return [stamped(s, settleFailed(s, key, error), msg.at), []];
    }
    const request = liveRequest(s, key);
    const backedOff = settleErr(
      s,
      key,
      error,
      msg.at,
      config.retry,
      jitterSeed,
    );
    if (
      backedOff.calls[key]?.phase !== "failed" ||
      config.fallback === undefined ||
      request === undefined
    ) {
      return [stamped(s, backedOff, msg.at), []];
    }
    return settleFromFallback(s, key, request, config.fallback, msg.at);
  }

  /**
   * A retry timer fired. PURE — the call it was armed for goes back to running
   * and is re-issued. A fire that names another wait, or a call that is not
   * waiting, changes nothing, the instant included: a stale timer is no
   * transition.
   */
  function onTimer(
    s: State,
    msg: JevTimerMsg<N>,
  ): readonly [State, readonly JevAskCmd<Q, N>[]] {
    const [next, due] = onRetryTimer(s, msg, name);
    if (due === null) return [s, []];
    const reissued = stamped(s, next, msg.atMs);
    return [
      reissued,
      [
        runCmd({
          key: due.key,
          id: callIdFor(reissued, due.key),
          input: due.input,
        }),
      ],
    ];
  }

  /** The retry timers this slice is waiting on, one per call backing off. */
  function deadlines(s: State): readonly deadline.Sub<DeadlineNameOf<N>>[] {
    return callDeadlines(s, timerName);
  }

  return {
    name,
    /** The `Cmd.define`d run Cmd — list it in the machine's `cmds`. */
    run: runCmd,
    init,
    attempt,
    succeed,
    fail,
    onTimer,
    deadlines,
    /** The built-in `timer` Sub's deps: the soonest retry, counted down from the slice's `clockMs`. */
    timer: (s: State) => nextTimer(deadlines(s), s.clockMs),
    /** Your handler's outcome for an HTTP reply — {@link decodeJevReply}. */
    decode: (request: JevRequest<Q>, reply: JevHttpReply) =>
      decodeJevReply(request, reply),
    /** Your handler's outcome when the call threw — {@link jevCallThrew}. */
    rejected: jevCallThrew,
    /** Your handler's outcome with no network — {@link offlineJevAnswer}. */
    offline: (request: JevRequest<Q>) =>
      offlineJevAnswer(request, config.fallback),
  };
}

/**
 * The Cmd type a host machine declares in `types.cmd` when it splices a
 * {@link createJevAsk} knob in — {@link JevAskCmd} under the name a `types`
 * block reads well with. It is stated here so a host writes `cmd: {} as
 * JevCmd<Questions>` rather than deriving it from the knob's shape.
 */
export type JevCmd<
  Q extends JevQuestionMap,
  N extends string = DefaultName,
> = JevAskCmd<Q, N>;

/**
 * Lift a knob result `[slice, cmds]` into a host `[State, cmds]` where the slice
 * lives at `state.resilience`, so a consumer wires one import. Pure.
 *
 * The record rebuild is `liftSlice` from the root entry (#231) — this stays as
 * the named, pre-keyed convenience for this module, unchanged in name,
 * signature and subpath.
 */
export function liftJevAsk<
  S extends { resilience: JevSlice<Q> },
  Q extends JevQuestionMap,
  C extends Cmd,
>(
  state: S,
  result: readonly [JevSlice<Q>, readonly C[]],
): readonly [S, readonly C[]] {
  return liftSlice("resilience", state, result);
}
