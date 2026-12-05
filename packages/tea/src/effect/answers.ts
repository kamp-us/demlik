/**
 * An Effect cell's in-cell answers (#1060): in a logged run a cell saves a
 * step's answer on the log before it returns, and reads back what an earlier
 * run of the same delivery already kept, so a rerun after a stop skips the
 * steps it finished. The Promise engine's handler saves through its third
 * argument; the Effect engine hands that same dispatch on here.
 */

import { Effect } from "effect";
import {
  answerPartMessage,
  type HandlerDispatch,
  isAnswerPart,
} from "../internal/engine/loop";
import { keptAnswerOf } from "../internal/engine/store-session";
import { deliveryIdOf } from "../pure/core";

/** A logged cell's answers: save one under a part, or read the one kept there. */
export interface CellAnswers<M extends { readonly _tag: string }> {
  /**
   * Put `msg` on the log now as this delivery's answer `part` (a whole number
   * of 1 or more), and succeed once the log keeps it. A part the log already
   * holds writes nothing and succeeds. A part that is not a whole number of 1
   * or more, a refused admission and a failed one each fail the cell as a
   * defect.
   */
  readonly save: (msg: M, part: number) => Effect.Effect<void>;
  /**
   * The answer the log keeps under `part` for this delivery, or `undefined`
   * when it holds none — an earlier run's saved step, read before redoing it.
   * A part that is not a whole number of 1 or more, or a log that cannot be
   * read, fails the cell as a defect.
   */
  readonly kept: (part: number) => Effect.Effect<M | undefined>;
}

const answersKey: unique symbol = Symbol("tea.effect.answers");

const refusedPart = (part: unknown) =>
  Effect.die(new Error(answerPartMessage(part)));

/**
 * The ctx a cell is handed: in a logged delivery, the handler's ctx with its
 * answers on it; otherwise the ctx unchanged, so the answers read as absent.
 */
export function withAnswers<M extends { readonly _tag: string }>(
  ctx: unknown,
  dispatch: HandlerDispatch<M>,
): unknown {
  const kept = keptAnswerOf<M>(ctx);
  if (deliveryIdOf(ctx) === undefined || kept === undefined) return ctx;
  const answers: CellAnswers<M> = {
    save: (msg, part) =>
      Effect.suspend(() => {
        if (!isAnswerPart(part)) return refusedPart(part);
        const admitted = dispatch(msg, part);
        if (admitted === undefined)
          return Effect.die(
            new Error(`@demlik/tea: the answer "${msg._tag}" was refused`),
          );
        return Effect.promise(() => admitted);
      }),
    kept: (part) =>
      Effect.suspend(() =>
        isAnswerPart(part)
          ? Effect.promise(() => kept(part))
          : refusedPart(part),
      ),
  };
  return { ...(ctx as object), [answersKey]: answers };
}

/** The answers on a cell's ctx, or `undefined` outside a logged delivery. */
export function answersOf<M extends { readonly _tag: string }>(
  ctx: unknown,
): CellAnswers<M> | undefined {
  return typeof ctx === "object" && ctx !== null
    ? (ctx as { [answersKey]?: CellAnswers<M> })[answersKey]
    : undefined;
}
