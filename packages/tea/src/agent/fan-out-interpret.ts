/**
 * The overlap `toolConcurrency > 1` buys, and nothing else: `fanOutInterpret`
 * wraps a router's interpret table so a turn's tools run at once. Private to
 * the agent core, which is the only caller.
 */

import type { Interpret } from "../index";
import { cmdEdgeOf, detachWorkOf } from "../pure/core";
import type { AnyToolDef, ToolCmd, ToolMsg, ToolsCtx } from "./tool";

/** One interpret cell, erased of its per-tool narrowing. */
type AnyCell = (
  cmd: never,
  ctx: never,
  dispatch?: (msg: never) => void,
) => Promise<unknown>;

/**
 * Give a router's interpret cells real wall-clock overlap without touching the
 * kernel — pass the table `toolRouter` built, get back one whose cells launch
 * their tool and RETURN, so `runInterpret` reaches the next Cmd of the turn
 * while the first tool is still running.
 *
 * This is ADR 0018's option (c), and the whole of it. `runInterpret` stays the
 * serial loop the ADR ruled it must be: it still awaits one handler before
 * reaching the next Cmd — the handlers just stop being the thing that takes the
 * time. Three properties are what make that safe, and each is a line below:
 *
 * - **Settles in a turn fold in Cmd-emission order.** Each cell chains its
 *   dispatch behind the previous cell in the same batch, so tools that overlap
 *   on the clock still settle a-then-b when a's Cmd was emitted first, whichever
 *   finished first. That is invariant 2's serializability, and it is what keeps
 *   a replay of a fanned run identical to the run itself.
 * - **The settle crosses the SAME edge.** A returned Msg is parsed and stamped
 *   by `run`'s `cmdEdge`; a dispatched one would not be, so the cell settles
 *   through `cmdEdgeOf(ctx)` — the edge `run` hands handlers for exactly this.
 *   One parse, one clock, fanned or not.
 * - **The work stays counted.** The promise the cell does not return is enlisted
 *   with `detachWorkOf(ctx)`, so `stop()` and `idle()` account for unfinished
 *   tools while other messages can still fold.
 *
 * The ordering has a price, and it is the honest one: a call whose Cmd was
 * emitted FIRST holds its siblings' settles until it finishes. They still RUN
 * in parallel — the turn costs the slowest call, not the sum — but a first call
 * that never returns leaves the later folds parked behind it, exactly as a
 * serial run would leave them unstarted. A tool that can hang bounds itself
 * inside its own handler, fanned or not. A replacement run has a different
 * batch id and its tools settle independently.
 *
 * The per-turn LIMIT is not this function's: the agent's fan-out slice already
 * launches at most `toolConcurrency` calls per transition, so the table simply
 * must not block. Nothing here is applied below that knob — `toMachine` wires
 * the bare cells at the serial default, and a tool that never overlaps is the
 * exact function `toolRouter` built.
 */
export function fanOutInterpret<T extends AnyToolDef>(
  interpret: Interpret<ToolMsg<T>, ToolCmd<T>, ToolsCtx<T>>,
): Interpret<ToolMsg<T>, ToolCmd<T>, ToolsCtx<T>> {
  // The Cmd's identity names the run and turn, including backfills of the batch.
  const releases = new Map<string, Promise<void>>();
  const fanned: Record<string, AnyCell> = {};
  for (const [type, cell] of Object.entries(
    interpret as unknown as Record<string, AnyCell>,
  )) {
    fanned[type] = async (cmd, ctx, dispatch) => {
      const edge = cmdEdgeOf(ctx);
      const detach = detachWorkOf(ctx);
      // Launched, NOT awaited — this one line is the overlap.
      const work = (async () => cell(cmd, ctx, dispatch))();
      const { id } = cmd as { readonly id?: string };
      const prior = id === undefined ? undefined : releases.get(id);
      // Only settlements queue, so the tools run while their siblings' answers
      // are still pending.
      const settled = work.then(async (follow) => {
        await prior;
        const msg = edge(cmd, follow);
        if (msg === undefined || msg === null) return;
        dispatch?.(msg as never);
      });
      if (id !== undefined) {
        // A rejection reaches the runtime immediately, but cannot let a later
        // answer overtake the earlier calls.
        const release = settled.then(undefined, () => prior);
        releases.set(id, release);
        void release.then(() => {
          if (releases.get(id) === release) releases.delete(id);
        });
      }
      detach(settled);
      return undefined;
    };
  }
  return fanned as unknown as Interpret<ToolMsg<T>, ToolCmd<T>, ToolsCtx<T>>;
}
