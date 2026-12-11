/**
 * internal/call-slice — every model call a Model has out, by key, and the pure
 * verbs that move one from `running` through its retries to `succeeded` or
 * `failed`.
 *
 * The agent keeps two of these (the brain call and the summarize call) and the
 * Jev ask keeps one. Both read it the same way: the verbs emit no Cmd, the
 * caller builds the one it wants from the `key` and `input` a verb hands back,
 * and time arrives as an `at` argument. A retry's jitter is drawn from a seed,
 * the call's key and the attempt number, never from `Math.random`, so replaying
 * a log computes the same `retryAtMs` the run did.
 */

import { without } from "../../pure/core";
import {
  asRng,
  initRetry,
  nextDelayMs,
  type RetryPolicy,
  type RetryState,
  recordFailure,
  shouldRetry,
} from "../../retry-backoff";
import { type deadline, deadlineSub } from "../resilience/deadline";

/**
 * One call's phase, discriminated on `phase` so each carries only its own data:
 *
 *   - `running`       — the run Cmd is out; awaiting its settle. Carries the
 *                       `input` so a retry or a boot can re-issue it.
 *   - `waiting_retry` — a failure backed off; the retry timer is armed for
 *                       `retryAtMs`. Carries `input` for the re-attempt.
 *   - `succeeded`     — settled OK. `result` is what the call produced.
 *   - `failed`        — settled Err: out of retries, or none configured. `error`
 *                       carries the last failure.
 */
export type CallPhase<I, R> =
  | { readonly phase: "running"; readonly input: I }
  | {
      readonly phase: "waiting_retry";
      readonly input: I;
      readonly retryAtMs: number;
      /** Absent on waits saved before timer IDs included a sequence. */
      readonly waitSequence?: number;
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
  /** Last issued wait sequence. Absent before the first sequenced wait. */
  readonly waitSequence?: number;
}

/** The starting slice: nothing in flight. */
export function initCalls<I, R>(waitSequence?: number): CallSlice<I, R> {
  return {
    retry: {},
    calls: {},
    ...(waitSequence === undefined ? {} : { waitSequence }),
  };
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
 * Settle `key` failed with `error` now, leaving its backoff counter as it is.
 * For a failure no second attempt can clear. PURE.
 */
export function settleFailed<I, R>(
  s: CallSlice<I, R>,
  key: string,
  error: unknown,
): CallSlice<I, R> {
  return setCall(s, key, { phase: "failed", error });
}

/**
 * Record a failure observed at `at`. With a `policy` that permits another
 * attempt the call enters `waiting_retry`, its timer due at `at` plus the
 * backoff; otherwise it settles `failed`. A failure for a key that is not
 * `running` (a late settle) has nothing to re-issue and settles `failed`. PURE.
 *
 * The backoff's jitter is {@link jitterOf} `seed`, the key and the attempt, so
 * the same failure replayed waits the same. Pass something that tells this
 * caller's runs apart as `seed` (the agent passes the run's id): runs then
 * spread out from each other, which is what jitter is for.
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
    return settleFailed(s, key, error);
  }
  const retry = recordFailure(s.retry[key] ?? initRetry(), error, at);
  const withRetry = { ...s, retry: { ...s.retry, [key]: retry } };
  if (!shouldRetry(retry, policy, at)) {
    return settleFailed(withRetry, key, error);
  }
  const delay = nextDelayMs(
    retry,
    policy,
    asRng(() => jitterOf(`${seed}:${key}:${retry.attempt}`)),
  );
  const waitSequence = (s.waitSequence ?? 0) + 1;
  return setCall({ ...withRetry, waitSequence }, key, {
    phase: "waiting_retry",
    waitSequence,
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

/**
 * The family every unnamed caller speaks: the retry timer of `key` is
 * `resilient:retry-wait:<sequence>:<key>`, firing `deadline_exceeded`.
 */
export const DEFAULT_CALL_NAME = "resilient";

/**
 * The Sub id identifies the slice, wait and call. Restored legacy waits
 * retain their original IDs.
 */
export function retryTimerId(
  key: string,
  waitSequence: number | undefined,
  name: string = DEFAULT_CALL_NAME,
): string {
  return waitSequence === undefined
    ? `${name}:retry:${key}`
    : `${name}:retry-wait:${waitSequence}:${key}`;
}

/**
 * A retry timer fired. When it is the timer of the wait a call is in now, the
 * call goes back to `running` and its `key` and `input` come back to be
 * re-issued; any other fire changes nothing and returns `null`. PURE.
 *
 * The ID distinguishes waits that share a deadline. The fire also echoes the
 * absolute target so a message with the wrong target changes nothing.
 */
export function onRetryTimer<I, R>(
  s: CallSlice<I, R>,
  fired: { readonly id: string; readonly atMs: number },
  name: string = DEFAULT_CALL_NAME,
): readonly [
  CallSlice<I, R>,
  { readonly key: string; readonly input: I } | null,
] {
  for (const [key, call] of Object.entries(s.calls)) {
    if (
      call.phase !== "waiting_retry" ||
      fired.id !== retryTimerId(key, call.waitSequence, name) ||
      fired.atMs !== call.retryAtMs
    )
      continue;
    return [attempt(s, key, call.input), { key, input: call.input }];
  }
  return [s, null];
}

/**
 * The retry timers this slice is waiting on, one per `waiting_retry` call.
 * A named slice's timers carry its `name`, so each fires `<name>_deadline`
 * rather than the bare `deadline_exceeded`. PURE.
 */
export function deadlines<I, R, N extends string | undefined = undefined>(
  s: CallSlice<I, R>,
  name?: N,
): readonly deadline.Sub<N>[] {
  return Object.entries(s.calls).flatMap(([key, call]) =>
    call.phase === "waiting_retry"
      ? [
          deadlineSub<N>(
            retryTimerId(key, call.waitSequence, name),
            call.retryAtMs,
            name === undefined ? undefined : { name },
          ),
        ]
      : [],
  );
}
