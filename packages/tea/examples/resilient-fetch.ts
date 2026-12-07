/**
 * A fetch that retries with exponential backoff, written in the machine's own
 * `update`.
 *
 *   • The retry counter is a field in the Model. `update` folds
 *     `@demlik/tea/retry-backoff`'s pure ops to decide whether to try again and
 *     how long to wait. They never run effects.
 *   • The retry timer is the engine's built-in `timer` Sub, on only while a
 *     retry is waiting, so `run` needs no runner for it.
 *   • The HTTP call lives in `interpret`, via `tryInterpret`.
 *   • Time is data: every Msg that drives a time-dependent op carries `at`, and
 *     `interpret` stamps it. The reducer never reads the clock.
 *   • An answer for a URL the machine is no longer fetching is ignored, so a
 *     late reply cannot overwrite a newer one.
 */

import {
  type Cmd,
  defineMachine,
  type Interpret,
  tryInterpret,
} from "@demlik/tea";
import { run } from "@demlik/tea/promise";
import {
  defaultRetryPolicy,
  initRetry,
  nextDelayMs,
  type RetryState,
  recordFailure,
  shouldRetry,
} from "@demlik/tea/retry-backoff";

type Phase = "idle" | "fetching" | "waiting_retry" | "succeeded" | "failed";

interface State {
  phase: Phase;
  url: string | null;
  body: string | null;
  error: string | null;
  /** When the armed retry is due, and how long the wait is from arming it. */
  retryAtMs: number;
  retryInMs: number;
  retry: RetryState;
}

type Msg =
  | { _tag: "fetch"; url: string; at: number }
  | { _tag: "fetch_ok"; url: string; body: string; at: number }
  | { _tag: "fetch_err"; url: string; error: string; at: number }
  | { _tag: "retry_due"; atMs: number };

type DoFetch = Cmd<"do_fetch"> & { url: string };

interface Ctx {
  http: (url: string) => Promise<string>;
}

/** True when an answer for `url` is the one the machine is waiting on. */
function answersCurrent(s: State, url: string): boolean {
  return s.phase === "fetching" && s.url === url;
}

export const resilientFetch = defineMachine({
  types: {
    model: {} as State,
    msg: {} as Msg,
    cmd: {} as DoFetch,
    ctx: {} as Ctx,
  },
  init: (loaded) =>
    loaded !== null
      ? [loaded, []]
      : [
          {
            phase: "idle",
            url: null,
            body: null,
            error: null,
            retryAtMs: 0,
            retryInMs: 0,
            retry: initRetry(),
          },
          [],
        ],

  update: {
    fetch: (s, m) => [
      { ...s, phase: "fetching", url: m.url, error: null, retry: initRetry() },
      [{ _tag: "do_fetch", url: m.url }],
    ],

    fetch_ok: (s, m) =>
      answersCurrent(s, m.url)
        ? [
            {
              ...s,
              retry: initRetry(),
              phase: "succeeded",
              body: m.body,
              error: null,
            },
            [],
          ]
        : [s, []],

    fetch_err: (s, m) => {
      if (!answersCurrent(s, m.url)) return [s, []];
      const retry = recordFailure(s.retry, m.error);
      if (!shouldRetry(retry, defaultRetryPolicy)) {
        return [{ ...s, retry, phase: "failed", error: m.error }, []];
      }
      const retryInMs = nextDelayMs(retry, defaultRetryPolicy);
      return [
        {
          ...s,
          retry,
          phase: "waiting_retry",
          retryAtMs: m.at + retryInMs,
          retryInMs,
        },
        [],
      ];
    },

    retry_due: (s) =>
      s.phase === "waiting_retry" && s.url !== null
        ? [{ ...s, phase: "fetching" }, [{ _tag: "do_fetch", url: s.url }]]
        : [s, []],
  },

  // The built-in `timer` is on only while a retry is waiting. When the phase
  // changes, the engine stops it.
  subs: [
    {
      _tag: "timer",
      deps: (s: State) =>
        s.phase === "waiting_retry"
          ? {
              ms: s.retryInMs,
              msg: { _tag: "retry_due", atMs: s.retryAtMs } as const,
            }
          : null,
    },
  ],
});

// The handlers ride beside the machine, never on it: `run` takes them.
// tryInterpret routes Ok/Err to two Msgs and stamps the time: interpret is the
// one place a clock read is allowed.
export const resilientFetchInterpret: Interpret<Msg, DoFetch, Ctx> = {
  do_fetch: tryInterpret<DoFetch, string, Msg, Ctx>(
    (cmd, ctx) => ctx.http(cmd.url),
    (body, cmd) => ({ _tag: "fetch_ok", url: cmd.url, body, at: Date.now() }),
    (err, cmd) => ({
      _tag: "fetch_err",
      url: cmd.url,
      error: String(err),
      at: Date.now(),
    }),
  ),
};

export function startResilientFetch() {
  return run(resilientFetch, {
    interpret: resilientFetchInterpret,
    ctx: { http: (url) => fetch(url).then((r) => r.text()) },
  });
}
