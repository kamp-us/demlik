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
 *   • Replies and retry ticks carry the attempt number, so only the current
 *     attempt can change the machine.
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
  request: number;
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
  | { _tag: "fetch_ok"; request: number; body: string; at: number }
  | { _tag: "fetch_err"; request: number; error: string; at: number }
  | { _tag: "retry_due"; request: number; atMs: number };

type DoFetch = Cmd<"do_fetch"> & { url: string; request: number };

interface Ctx {
  http: (url: string) => Promise<string>;
}

export const resilientFetch = defineMachine({
  types: {
    model: {} as State,
    msg: {} as Msg,
    cmd: {} as DoFetch,
    ctx: {} as Ctx,
  },
  identity: {
    ofState: (s) => s.request,
    ofMsg: (m) => (m._tag === "fetch" ? undefined : m.request),
  },
  init: (loaded) =>
    loaded !== null
      ? [loaded, []]
      : [
          {
            phase: "idle",
            request: 0,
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
    fetch: (s, m) => {
      const request = s.request + 1;
      return [
        {
          ...s,
          request,
          phase: "fetching",
          url: m.url,
          error: null,
          retry: initRetry(),
        },
        [{ _tag: "do_fetch", url: m.url, request }],
      ];
    },

    fetch_ok: (s, m) =>
      s.phase === "fetching"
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
      if (s.phase !== "fetching") return [s, []];
      const retry = recordFailure(s.retry, m.error);
      if (!shouldRetry(retry, defaultRetryPolicy)) {
        return [{ ...s, retry, phase: "failed", error: m.error }, []];
      }
      const retryInMs = nextDelayMs(
        retry,
        defaultRetryPolicy,
        `${m.at}:${m.request}:${s.url}`,
      );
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

    retry_due: (s) => {
      if (s.phase !== "waiting_retry" || s.url === null) return [s, []];
      const request = s.request + 1;
      return [
        { ...s, request, phase: "fetching" },
        [{ _tag: "do_fetch", url: s.url, request }],
      ];
    },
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
              msg: {
                _tag: "retry_due",
                request: s.request,
                atMs: s.retryAtMs,
              } as const,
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
    (body, cmd) => ({
      _tag: "fetch_ok",
      request: cmd.request,
      body,
      at: Date.now(),
    }),
    (err, cmd) => ({
      _tag: "fetch_err",
      request: cmd.request,
      error: String(err),
      at: Date.now(),
    }),
  ),
};

async function fetchText(url: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.text();
}

export function startResilientFetch() {
  return run(resilientFetch, {
    interpret: resilientFetchInterpret,
    ctx: { http: fetchText },
  });
}
