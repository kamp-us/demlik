/** Serialized logged-store mutations owned by one engine activation. */
import type { DeliveryId } from "../../pure/core";
import type { LoggedStore, Store } from "../../runtime-types";
import { isLoggedStore, StoreRefusedError } from "../../runtime-types";
import { viewOf } from "../persistence/durable-log/format";

/** A failed durable mutation, carried to the engine edge with its original cause. */
export class LogWriteFailure {
  constructor(readonly cause: unknown) {}
}

/** Open the optional logged session without wrapping or altering snapshot stores. */
export function storeSession<S, M, C>(
  store: Store<S> | undefined,
  open: () => boolean,
) {
  if (store === undefined || !isLoggedStore<S, M, C>(store)) return undefined;
  const logged: LoggedStore<S, M, C> = store;
  let tail: Promise<unknown> = Promise.resolve();
  let failed: LogWriteFailure | undefined;
  const view = viewOf(logged);
  const refusing = async <T>(read: () => Promise<T>, what: string) => {
    try {
      return await read();
    } catch (cause) {
      throw new StoreRefusedError(what, { cause });
    }
  };
  return {
    owes: (id: DeliveryId) =>
      refusing(() => view.owes(id), "durable ledger could not be read"),
    recover: () =>
      refusing(() => view.recover(), "durable log could not be read"),
    answer: (id: DeliveryId, inputId: string) =>
      refusing(() => view.answer(id, inputId), "durable log could not be read"),
    // Behind every write already queued, so a read after an admission sees it.
    admitted: (inputId: string) =>
      refusing(
        () => tail.then(() => view.admitted(inputId)),
        "durable log could not be read",
      ),
    // Behind every write already queued, so a source folded just before is already settled.
    pending: (inputId: string) =>
      refusing(
        () => tail.then(() => view.pending(inputId)),
        "durable log could not be read",
      ),
    write<T>(use: (store: LoggedStore<S, M, C>) => Promise<T>): Promise<T> {
      const next = tail.then(async () => {
        if (failed) throw failed;
        if (!open()) throw new Error("Durable store session is closed");
        try {
          return await use(logged);
        } catch (cause) {
          failed = new LogWriteFailure(cause);
          throw failed;
        }
      });
      tail = next.catch(() => {});
      return next;
    },
    poisoned: () => failed,
  };
}

/** Invocation-local failure signal used by engine adapters for interrupted work. */
export const handlerFailed: unique symbol = Symbol("tea.handlerFailed");

/** Mark an interrupted handler without turning it into successful void. */
export function failHandler(ctx: unknown): void {
  if (typeof ctx === "object" && ctx !== null)
    (ctx as { [handlerFailed]?: () => void })[handlerFailed]?.();
}

/**
 * Read the answer this delivery already keeps under a caller-chosen part
 * (#1060): the Msg on the log, or `undefined` when the part holds none. Only a
 * logged delivery's ctx carries it.
 */
export type KeptAnswer<M> = (part: number) => Promise<M | undefined>;

/** Invocation-local key for a logged delivery's {@link KeptAnswer} read. */
export const keptAnswer: unique symbol = Symbol("tea.keptAnswer");

/** This invocation's {@link KeptAnswer} read, when it is a logged delivery. */
export function keptAnswerOf<M>(ctx: unknown): KeptAnswer<M> | undefined {
  return typeof ctx === "object" && ctx !== null
    ? (ctx as { [keptAnswer]?: KeptAnswer<M> })[keptAnswer]
    : undefined;
}
