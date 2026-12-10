/**
 * @demlik/tea/agent — the tool ledger: one turn's tool calls, and which of them
 * are waiting, in flight or settled.
 *
 * A turn's calls are scattered across it at most `concurrency` at a time. The
 * ledger is plain data on the Model (`state.tools`), so a cold wake knows which
 * calls were in flight and boot re-fires exactly those. Every verb is pure and
 * returns the calls it just launched, for the caller to turn into Cmds. A
 * fresh ledger starts every turn, so nothing here tracks more than one batch.
 */

import type { ToolCall, ToolOutcome } from "./types";

/**
 * One turn's tool calls by state: accepted but not launched (`pending`, held
 * back by `concurrency`), in flight (`running`), and settled (`done` with the
 * outcome it produced, `failed` with the failure it surfaced).
 */
export interface ToolLedger<R> {
  /** Calls accepted but not yet launched. */
  readonly pending: readonly ToolCall[];
  /** Calls whose tool Cmd is out; never more than the concurrency cap. */
  readonly running: readonly ToolCall[];
  /** Calls whose tool settled OK, with the outcome it produced. */
  readonly done: readonly {
    readonly item: ToolCall;
    readonly result: ToolOutcome<R>;
  }[];
  /** Calls whose tool failed, with the failure it surfaced. */
  readonly failed: readonly {
    readonly item: ToolCall;
    readonly error: ToolOutcome<R>;
  }[];
}

/** The starting ledger: nothing scattered yet. */
export function emptyLedger<R>(): ToolLedger<R> {
  return { pending: [], running: [], done: [], failed: [] };
}

/**
 * Move `pending` calls to `running` until `concurrency` are in flight. A cap
 * below one would launch nothing and wedge the batch, so it reads as one. PURE.
 */
function launch<R>(
  ledger: ToolLedger<R>,
  concurrency: number,
): readonly [ToolLedger<R>, readonly ToolCall[]] {
  const slots = Math.max(1, Math.floor(concurrency)) - ledger.running.length;
  if (slots <= 0 || ledger.pending.length === 0) return [ledger, []];
  const launched = ledger.pending.slice(0, slots);
  return [
    {
      ...ledger,
      pending: ledger.pending.slice(slots),
      running: [...ledger.running, ...launched],
    },
    launched,
  ];
}

/**
 * Open a batch: every call pending, then up to `concurrency` launched. The
 * calls must have distinct `callId`s (the caller dedupes), because a settle
 * addresses its call by `callId`. PURE.
 */
export function scatter<R>(
  calls: readonly ToolCall[],
  concurrency: number,
): readonly [ToolLedger<R>, readonly ToolCall[]] {
  return launch({ ...emptyLedger<R>(), pending: calls }, concurrency);
}

/**
 * Settle the running `call` with `outcome`, then launch the next pending call
 * into the slot it freed. The caller found `call` among `running`; a call that
 * is not there is a stale settle and is the caller's no-op. PURE.
 */
export function settle<R>(
  ledger: ToolLedger<R>,
  call: ToolCall,
  outcome: ToolOutcome<R>,
  concurrency: number,
): readonly [ToolLedger<R>, readonly ToolCall[]] {
  const running = ledger.running.filter((c) => c.callId !== call.callId);
  return launch(
    outcome.kind === "ok"
      ? {
          ...ledger,
          running,
          done: [...ledger.done, { item: call, result: outcome }],
        }
      : {
          ...ledger,
          running,
          failed: [...ledger.failed, { item: call, error: outcome }],
        },
    concurrency,
  );
}

/** Whether every call of the batch has settled: none pending, none in flight. */
export function isComplete<R>(ledger: ToolLedger<R>): boolean {
  return ledger.pending.length === 0 && ledger.running.length === 0;
}
