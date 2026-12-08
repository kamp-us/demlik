/// <reference types="@cloudflare/workers-types" />
/**
 * Move a run kept by the removed `doEventSourcedStore` into the log `eventSourcedStore`
 * keeps over `doJournal`, inside the same Durable Object.
 *
 * Every step is written through the new store's own calls, the ones a live run
 * makes, so the new log is built by the code that builds every log, and each
 * record passes the store's schemas on the way in: a schema that upgrades an
 * old shape upgrades the converted run too.
 *
 * Safe to call on every activation, before `run`. With no old log it reads one
 * cell and returns `none`. A conversion that stops part way leaves the old cells
 * in place, and the next call carries on from the last step written. The old
 * cells are deleted only once every step is in the new log.
 */
import {
  applyCell,
  type CellTable,
  type Cmd,
  type Machine,
  type Sub,
} from "../index";
import { viewOf } from "../internal/persistence/durable-log/format";
import { eventSourcedStore } from "../internal/persistence/log-store";
import { deepEqual } from "../internal/persistence/trace-replay";
import type {
  EventSourcedOptions,
  LoggedStore,
  Schema,
} from "../runtime-types";
import { type DoJournalStorage, doJournal } from "./do-journal";
import {
  doEventLogReader,
  type EventLogReaderOptions,
  type StoredFrame,
} from "./old-log-reader";

/**
 * The storage `convertDoLog` reads the old log from and writes the new one to: `ctx.storage`.
 * @experimental
 */
export type ConvertDoLogStorage = DurableObjectStorage & DoJournalStorage;

/**
 * Options for `convertDoLog`: the new store's options, and where the old log lives.
 * @experimental
 */
export interface ConvertDoLogOptions<S, M, C, Ctx>
  extends EventSourcedOptions<S, M, C> {
  /** The `ctx` the machine's `init` takes. Read only for a log of bare Msgs, whose States are folded again. */
  readonly ctx: Ctx;
  /** The old log's cell keys, when `doEventSourcedStore` was given `keys`. */
  readonly oldKeys?: EventLogReaderOptions<M>["keys"] & {
    readonly restoreAttempt?: string;
  };
}

/**
 * What `convertDoLog` did: there was no old log (`none`), every step of it is
 * now in the new log and the old cells are gone (`converted`), or a step could
 * not be read and the old log is left as it is (`refused`).
 * @experimental
 */
export type DoLogConversion =
  | { readonly _tag: "none" }
  | { readonly _tag: "converted"; readonly steps: number }
  | {
      readonly _tag: "refused";
      /** The old cell that could not be read, when one is to blame. */
      readonly seq: number | null;
      readonly reason: string;
    };

const META = "@@es/meta";

/**
 * Move the run `doEventSourcedStore` kept in this Durable Object into the log
 * `eventSourcedStore(doJournal(storage), options)` reads, then delete the old
 * cells. Call it before `run`, with the options you open the new store with.
 *
 * - A recording's provenance becomes the new log's `provenance`, its first
 *   State the birth State, and each step its Msg and the Cmds after it. The new
 *   log keeps Msgs, not a State per step (ADR 0049): a wake runs them through
 *   `machine`'s `update`. Where today's `update` does not give the State the
 *   recording holds for a step, or throws on its Msg, that step's frame stores
 *   the recorded State as a checkpoint, so a wake starts from it and the run
 *   goes on from the State the old store had. `logUpdates` folds from birth
 *   with today's `update`, so it shows what today's code makes of those steps.
 *   A log of bare Msgs is folded again with `machine`.
 * - Every converted Cmd is confirmed as it is written: it ran under the old
 *   store, so the new one does not hand it to a handler again.
 * - A restored boot's frame writes nothing: the new log records one birth.
 * - A step written as an oversized marker has lost its Msg, so the log is
 *   `refused` and left as it is, as the old store refuses to load it.
 *
 * The converted records are stamped with the time of the conversion: the old
 * log kept none.
 * @experimental
 */
export async function convertDoLog<
  S,
  M extends { _tag: string },
  C extends Cmd,
  U extends Sub,
  Ctx,
>(
  storage: ConvertDoLogStorage,
  machine: Machine<S, M, C, U, Ctx>,
  options: ConvertDoLogOptions<S, M, C, Ctx>,
): Promise<DoLogConversion> {
  const metaKey = options.oldKeys?.meta ?? META;
  const metaText = await storage.get<string>(metaKey);
  if (metaText === undefined) return { _tag: "none" };
  const marked = (JSON.parse(metaText) as { marked?: number }).marked;
  if (marked !== undefined) {
    return {
      _tag: "refused",
      seq: marked,
      reason: "a step was stored as an oversized marker and has no Msg",
    };
  }

  const reader = doEventLogReader<M>(storage, { keys: options.oldKeys });
  const frames = () => reader.readFrames(undefined, { evidence: true });
  const at = Date.now();

  let first: StoredFrame<M> | undefined;
  for await (const frame of reader.readFrames(
    { limit: 1 },
    { evidence: true },
  )) {
    first = frame;
  }
  const store = eventSourcedStore(doJournal(storage), {
    ...options,
    fenced: true,
    ...(first?._tag === "init" ? { provenance: first.provenance } : {}),
  }) as LoggedStore<S, M, C>;

  // Where an earlier call stopped: its steps are written, and any Cmd it wrote
  // and did not confirm yet is confirmed now. Read as a wake reads, from the
  // newest checkpoint, not the whole log.
  const before = await viewOf(store).recover();
  const born = before.birth;
  const written = before.birth ? before.applied : 0;
  for (const owed of before.birth ? before.owed : []) {
    await store.confirmEffect(owed.id);
  }

  let state: S | undefined;
  let steps = 0;
  for await (const frame of frames()) {
    if (frame._tag === "refused") {
      if (frame.reason === "event") continue;
      return { _tag: "refused", seq: frame.seq, reason: frame.reason };
    }
    if (frame._tag === "init") {
      if (state !== undefined) continue;
      const parsed = parse(options.state, frame.evidence?.state);
      if (parsed === undefined) return rejected(frame.seq, "State");
      state = parsed;
      if (!born) {
        await store.commitStep({
          _tag: "birth",
          at,
          state,
          cmds: [],
          timers: [],
        });
      }
      continue;
    }

    const msg = parse(options.message, frame.event);
    if (msg === undefined) return rejected(frame.seq, "Msg");
    let next: S;
    let cmds: readonly C[];
    let stored = false;
    if (frame._tag === "step") {
      const parsedState = parse(options.state, frame.evidence?.state);
      if (parsedState === undefined) return rejected(frame.seq, "State");
      const parsedCmds = (frame.evidence?.cmds ?? []).map((c) =>
        parse(options.command, c),
      );
      if (parsedCmds.some((c) => c === undefined)) {
        return rejected(frame.seq, "Cmd");
      }
      next = parsedState;
      cmds = parsedCmds as C[];
      stored = !replays(machine, state, msg, next);
    } else {
      // A log of bare Msgs kept no State per step: fold it again.
      if (state === undefined) {
        state = machine.init(null, options.ctx)[0];
        if (!born) {
          await store.commitStep({
            _tag: "birth",
            at,
            state,
            cmds: [],
            timers: [],
          });
        }
      }
      [next, cmds] = applyCell<S, M, C>(machine, state, msg);
    }
    state = next;
    steps += 1;
    if (steps <= written) continue;

    const id = `converted:${frame.seq}`;
    await store.appendMessage({ _tag: "message", id, at, msg });
    // The next applied commit carries a checkpoint: its frame stores the recorded State.
    if (stored) await store.checkpoint();
    const commit = await store.commitStep({
      _tag: "applied",
      sourceId: id,
      state: next,
      cmds,
      timers: [],
    });
    for (const owed of commit.owed) await store.confirmEffect(owed.id);
  }

  await deleteOldLog(storage, metaKey, options.oldKeys);
  return { _tag: "converted", steps };
}

/** Whether a wake that runs `msg` through `update` from `before` gets the recorded `after`. */
function replays<S, M extends { _tag: string }, C extends Cmd>(
  machine: CellTable<S, M>,
  before: S | undefined,
  msg: M,
  after: S,
): boolean {
  if (before === undefined) return false;
  try {
    return deepEqual(applyCell<S, M, C>(machine, before, msg)[0], after);
  } catch {
    return false;
  }
}

function parse<T>(schema: Schema<T>, raw: unknown): T | undefined {
  const parsed = schema.safeParse(structuredClone(raw));
  return parsed.success ? parsed.data : undefined;
}

function rejected(seq: number, what: string): DoLogConversion {
  return {
    _tag: "refused",
    seq,
    reason: `the stored ${what} does not match the new store's schema`,
  };
}

/** Delete every cell of the old log; the meta cell last, so a stop part way leaves it to find. */
async function deleteOldLog(
  storage: DurableObjectStorage,
  metaKey: string,
  keys: ConvertDoLogOptions<never, never, never, never>["oldKeys"],
): Promise<void> {
  for (const prefix of [
    keys?.eventPrefix ?? "@@es/evt/",
    keys?.parts ?? "@@es/part/",
  ]) {
    for (;;) {
      const page = await storage.list({ prefix, limit: 128 });
      if (page.size === 0) break;
      await storage.delete([...page.keys()]);
    }
  }
  await storage.delete([
    keys?.snapshot ?? "@@es/snapshot",
    keys?.restoreAttempt ?? `${metaKey}/restore-attempt`,
  ]);
  await storage.delete(metaKey);
}
