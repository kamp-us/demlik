import { useCallback, useEffect, useRef, useState } from "react";
import type { MsgLogEntry } from "./msg-log";

function nowTs(): string {
  return new Date().toLocaleTimeString("en-GB", { hour12: false }).slice(3);
}

/** What `useMsgHistory` reads: a run's `observe`, from either engine. */
export type ObservedRun<M> = {
  observe(observer: (msg: M) => void): () => void;
};

/** Options for `useMsgHistory`. */
export type UseMsgHistoryOpts<M> = {
  /** The most rows kept; the oldest falls off. Default 60. */
  readonly max?: number;
  /** Map a Msg to its row. Default: the Msg's `_tag`, as a `"msg"` row. */
  readonly derive?: (msg: M) => MsgLogEntry;
  /** The timestamp source for the default `derive`. A test passes a fixed one. */
  readonly now?: () => string;
};

/**
 * Every Msg `runtime` folds, newest first, as `MsgLog` rows. It reads the run's
 * `observe`, so a Msg a handler or a Sub sends back is recorded too, not only
 * the ones a component sends. Returns `[history, clear]`.
 */
export function useMsgHistory<M>(
  runtime: ObservedRun<M>,
  opts: UseMsgHistoryOpts<M> = {},
): readonly [readonly MsgLogEntry[], () => void] {
  const max = opts.max ?? 60;
  const now = opts.now ?? nowTs;
  const derive =
    opts.derive ??
    ((msg: M): MsgLogEntry => {
      const tag =
        msg && typeof msg === "object" && "_tag" in msg
          ? String((msg as { _tag: unknown })._tag)
          : String(msg);
      return { ts: now(), kind: "msg", text: tag };
    });
  // Read per Msg, so a `derive` passed inline does not re-register the observer.
  const deriveRef = useRef(derive);
  deriveRef.current = derive;

  const [history, setHistory] = useState<readonly MsgLogEntry[]>([]);
  useEffect(
    () =>
      runtime.observe((msg) => {
        const entry = deriveRef.current(msg);
        setHistory((prev) => [entry, ...prev].slice(0, max));
      }),
    [runtime, max],
  );

  const clear = useCallback(() => setHistory([]), []);
  return [history, clear] as const;
}
