/**
 * @demlik/tea/agent — the model call.
 *
 * What the agent sends the model (`LlmCall`), what it takes back (`LlmOk` /
 * `LlmErr`), the run Cmd the brain handler answers, and the one slice that
 * tracks a call from `running` through its retries to `succeeded` or `failed`.
 * Two calls use the slice, each on its own field of the Model so one's backoff
 * never touches the other's: the brain call (key `act`) and the summarize call
 * (key `$compact`). Both are keyed by their `purpose`.
 *
 * Everything here is pure data in, pure data out. The slice's verbs emit no Cmd:
 * the caller builds the one it wants (`brainRun` for the brain, `compact_run`
 * for the summarize call) from the `key` and `input` the verb hands back. Time
 * arrives as an `at` argument. The retry's jitter is drawn from the run id, the
 * call's key and the attempt number, never from `Math.random`, so replaying a
 * log computes the same `retryAtMs` the run did.
 */

import { describeError } from "../describe-error";
import {
  Cmd,
  type CmdOf,
  type MalformedResult,
  type TaggedError,
} from "../index";
import { type deadline, deadlineSub } from "../internal/resilience/deadline";
import { unchecked } from "../internal/schema";
import { MsgType } from "../protocol";
import { without } from "../pure/core";
import {
  asRng,
  initRetry,
  nextDelayMs,
  type RetryPolicy,
  type RetryState,
  recordFailure,
  shouldRetry,
} from "../retry-backoff";
import type { AgentTurn } from "./types";

// ===========================================================================
// The structured-output schema contract.
// ===========================================================================

/**
 * The minimal structured-output schema contract: `parse(unknown) => T`, the
 * zod-style call the brain handler uses to validate the model's output before it
 * settles `resilient_run_ok`. A throwing `parse` (the zod contract on invalid
 * input) becomes a `port_rejected` outcome — a parse failure is a failure,
 * never a silent pass. Structural so a real `z.ZodType<T>` satisfies it
 * without an import.
 */
export interface Schema<T> {
  /** Validate + narrow `value` to `T`, or throw on mismatch (the zod contract). */
  parse(value: unknown): T;
}

// ===========================================================================
// The request / response shapes the call speaks.
// ===========================================================================

/**
 * One model call request, carried on the run Cmd as plain data — no closures,
 * so it survives persistence and replay. Purpose-discriminated: a `purpose`
 * naming the stage, and the opaque per-purpose `payload` the handler's model
 * reads.
 *
 * `key` is the `purpose`, so one in-flight call per purpose is tracked on the
 * slice.
 */
export interface LlmCall<P extends string> {
  /** The stage selector — also the call's key on the slice. */
  readonly purpose: P;
  /** The per-purpose prompt payload the model reads. Opaque to the agent. */
  readonly payload: unknown;
}

/** The parsed, typed success carried on `resilient_run_ok`, tagged with its purpose. */
export interface LlmOk<P extends string, O extends Record<P, unknown>> {
  readonly key: string;
  readonly purpose: P;
  readonly output: O[P];
}

/** The typed failure variant — every failure path surfaces this, tagged by purpose. */
export interface LlmErr<P extends string> {
  readonly key: string;
  readonly purpose: P;
  /** A human-readable cause (model throw, retry-exhaustion, or schema parse). */
  readonly reason: string;
  /** The original error, carried untouched for the consumer to inspect. */
  readonly error: unknown;
}

/**
 * The identity of one model call: the run, the conversation turn the call is
 * for, the call's `key` and how many failures of it came before this attempt.
 * The agent writes it on the run Cmd, and the settle Msg carries that Cmd back,
 * so the Msg says which call it answers. Two calls of a run never share one: a
 * turn is answered once, and a retry is a new attempt.
 */
export function callIdOf(
  runId: string,
  turn: number,
  key: string,
  attempt: number,
): string {
  return `${runId}:${turn}:${key}:${attempt}`;
}

/**
 * The run Cmd's definition: "run the model call for `key` with `input`". It is
 * `Cmd.define`d, so the handler returns an outcome and the engine mints
 * `resilient_run_ok` / `resilient_run_err` from it (ADR 0021). Its `settledCmd`
 * drops the prompt from the Cmd the settle Msg carries: the request is already
 * on the slice, and a log holds it once (#354).
 *
 * `id` is the call's {@link callIdOf}. The agent always sets it; the type leaves
 * it optional because a run logged before calls had ids carries none, and such
 * a Msg answers whatever call is in flight.
 */
function runCmdDef<P extends string, R>() {
  return Cmd.define(MsgType.ResilientRun, {
    input: unchecked<{
      readonly key: string;
      readonly id?: string;
      readonly input: LlmCall<P>;
    }>(),
    ok: unchecked<R>(),
    err: ["port_rejected", "deadline_exceeded"],
    settledCmd: (cmd) => ({
      ...cmd,
      input: { ...cmd.input, payload: null },
    }),
  });
}

/** The effect Cmd the agent emits for a model call: run it for `key` with `input`. */
export type LlmRunCmd<P extends string> = CmdOf<
  ReturnType<typeof runCmdDef<P, unknown>>
>;

/** The success Msg the engine mints, with the parsed `LlmOk`. */
export type LlmSucceedMsg<P extends string, O extends Record<P, unknown>> = {
  readonly _tag: typeof MsgType.ResilientOk;
  readonly cmd: LlmRunCmd<P>;
  readonly value: LlmOk<P, O>;
  readonly at: number;
};

/**
 * The failure Msg the engine mints. Its `error` is the handler's `port_rejected`
 * with the raw failure on `cause`; read it as the typed {@link LlmErr} with
 * {@link errOf}.
 */
export type LlmFailMsg<P extends string> = {
  readonly _tag: typeof MsgType.ResilientErr;
  readonly cmd: LlmRunCmd<P>;
  readonly error:
    | TaggedError<"port_rejected" | "deadline_exceeded">
    | MalformedResult;
  readonly at: number;
};

/** The one brain call's output, keyed by its purpose. */
export type BrainOutputs = { readonly act: AgentTurn };

/** The brain call's run Cmd definition — list it in the machine's `cmds`. */
export const brainRun = runCmdDef<"act", LlmOk<"act", BrainOutputs>>();

/**
 * Read a settled failure as the typed {@link LlmErr}: the call's key and purpose
 * off the run Cmd, and the handler's `cause` (or the whole error, when the
 * handler returned no `cause`).
 *
 * The `reason` is the text the handler wrote beside the cause when it caught the
 * failure. The cause itself is only as good as the log it travels in: an `Error`
 * is `{}` once it has been through JSON, and describing that would read
 * "[object Object]" on replay. A Msg logged before the handler wrote a reason
 * has none, and its reason is described from the cause as before. PURE.
 */
export function errOf<P extends string>(msg: LlmFailMsg<P>): LlmErr<P> {
  const error = msg.error;
  const cause = "cause" in error ? error.cause : error;
  const written = "reason" in error ? error.reason : undefined;
  return {
    key: msg.cmd.key,
    purpose: msg.cmd.input.purpose,
    reason: typeof written === "string" ? written : describeError(cause),
    error: cause,
  };
}

// ===========================================================================
// The slice — every call this Model has out, by key.
// ===========================================================================

/**
 * One call's phase, discriminated on `phase` so each carries only its own data:
 *
 *   - `running`       — the run Cmd is out; awaiting its settle. Carries the
 *                       `input` so a retry or a boot can re-issue it.
 *   - `waiting_retry` — a failure backed off; the retry timer is armed for
 *                       `retryAtMs`. Carries `input` for the re-attempt.
 *   - `succeeded`     — settled OK. `result` is what the model produced.
 *   - `failed`        — settled Err: out of retries, or none configured. `error`
 *                       carries the last failure.
 */
export type CallPhase<I, R> =
  | { readonly phase: "running"; readonly input: I }
  | {
      readonly phase: "waiting_retry";
      readonly input: I;
      readonly retryAtMs: number;
    }
  | { readonly phase: "succeeded"; readonly result: R }
  | { readonly phase: "failed"; readonly error: unknown };

/**
 * The slice: each call's phase by key, and each key's backoff counter. Plain
 * data, so the whole slice serializes into a `Store<S>` and survives eviction.
 * A success drops the key's counter, so only an unbroken run of failures climbs
 * the ladder.
 */
export interface CallSlice<I, R> {
  /** Per-key backoff counter: failures so far, and when the streak began. */
  readonly retry: Readonly<Record<string, RetryState>>;
  readonly calls: Readonly<Record<string, CallPhase<I, R>>>;
}

/** The starting slice: nothing in flight. */
export function initCalls<I, R>(): CallSlice<I, R> {
  return { retry: {}, calls: {} };
}

function setCall<I, R>(
  s: CallSlice<I, R>,
  key: string,
  phase: CallPhase<I, R>,
): CallSlice<I, R> {
  return { ...s, calls: { ...s.calls, [key]: phase } };
}

/**
 * Mark the call for `key` running with `input`. The caller emits the run Cmd.
 * Re-issuing a live key (the boot path's move) just re-marks it. PURE.
 */
export function attempt<I, R>(
  s: CallSlice<I, R>,
  key: string,
  input: I,
): CallSlice<I, R> {
  return setCall(s, key, { phase: "running", input });
}

/** Record a success: settle `succeeded` and end the key's retry run. PURE. */
export function settleOk<I, R>(
  s: CallSlice<I, R>,
  key: string,
  result: R,
): CallSlice<I, R> {
  return {
    ...setCall(s, key, { phase: "succeeded", result }),
    retry: without(s.retry, key),
  };
}

/**
 * Record a failure observed at `at`. With a `policy` that permits another
 * attempt the call enters `waiting_retry`, its timer due at `at` plus the
 * backoff; otherwise it settles `failed`. A failure for a key that is not
 * `running` (a late settle) has nothing to re-issue and settles `failed`. PURE.
 *
 * The backoff's jitter is {@link jitterOf} `seed`, the key and the attempt, so
 * the same failure replayed waits the same. Pass the run's id as `seed`: runs
 * then spread out from each other, which is what jitter is for.
 */
export function settleErr<I, R>(
  s: CallSlice<I, R>,
  key: string,
  error: unknown,
  at: number,
  policy: RetryPolicy | undefined,
  seed: string,
): CallSlice<I, R> {
  const call = s.calls[key];
  if (call?.phase !== "running" || policy === undefined) {
    return setCall(s, key, { phase: "failed", error });
  }
  const retry = recordFailure(s.retry[key] ?? initRetry(), error, at);
  const withRetry = { ...s, retry: { ...s.retry, [key]: retry } };
  if (!shouldRetry(retry, policy, at)) {
    return setCall(withRetry, key, { phase: "failed", error });
  }
  const delay = nextDelayMs(
    retry,
    policy,
    asRng(() => jitterOf(`${seed}:${key}:${retry.attempt}`)),
  );
  return setCall(withRetry, key, {
    phase: "waiting_retry",
    input: call.input,
    retryAtMs: at + delay,
  });
}

/**
 * A number in `[0, 1)` fixed by `seed`: the same seed always gives the same
 * number, and nearby seeds give unrelated ones (FNV-1a, then the murmur3
 * finalizer). It stands where a random draw would, with nothing to record.
 */
export function jitterOf(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 0x01000193);
  }
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 0x1_0000_0000;
}

/** The Sub id of the retry timer for `key`. */
function retryTimerId(key: string): string {
  return `resilient:retry:${key}`;
}

/**
 * A retry timer fired. When it is the timer of a call that is `waiting_retry`,
 * the call goes back to `running` and its `key` and `input` come back to be
 * re-issued; any other fire (a stale one, or another slice's) changes nothing
 * and returns `null`. PURE.
 */
export function onRetryTimer<I, R>(
  s: CallSlice<I, R>,
  id: string,
): readonly [
  CallSlice<I, R>,
  { readonly key: string; readonly input: I } | null,
] {
  for (const [key, call] of Object.entries(s.calls)) {
    if (id !== retryTimerId(key)) continue;
    if (call.phase !== "waiting_retry") return [s, null];
    return [attempt(s, key, call.input), { key, input: call.input }];
  }
  return [s, null];
}

/** The retry timers this slice is waiting on, one per `waiting_retry` call. PURE. */
export function deadlines<I, R>(s: CallSlice<I, R>): readonly deadline.Sub[] {
  return Object.entries(s.calls).flatMap(([key, call]) =>
    call.phase === "waiting_retry"
      ? [deadlineSub(retryTimerId(key), call.retryAtMs)]
      : [],
  );
}
