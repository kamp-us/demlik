/// <reference types="@cloudflare/workers-types" />
/**
 * Move a run kept by the removed `doEventSourcedStore` into the log `eventSourcedStore`
 * keeps over `doJournal`, inside the same Durable Object.
 *
 * Temporary: it exists so a deploy can move every stored run once. A later
 * release removes it, with the old-format reader behind it.
 *
 * Every step is written through the new store's own calls, the ones a live run
 * makes, so the new log is built by the code that builds every log, and each
 * record passes the store's schemas on the way in: a schema that upgrades an
 * old shape upgrades the converted run too.
 *
 * It keeps what a resume needs and no more: every Msg, and the State the run
 * stopped at. It does not keep each step's State or Cmds (see `convertDoLog`).
 *
 * Safe to repeat, before `run`. With no old log it reads one cell and returns
 * `none`. A conversion that stops part way leaves the old cells
 * in place, and the next call carries on from the last step written. The old
 * cells are deleted only once every step is in the new log, newest first, so a
 * call that stops while it deletes leaves the start of the old log, which still
 * reads, and the next call finishes the deletion.
 */
import { applyCell, type Cmd, type Machine, type Sub } from "../index";
import { viewOf } from "../internal/persistence/durable-log/format";
import { eventSourcedStore } from "../internal/persistence/log-store";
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
  | {
      readonly _tag: "converted";
      /** Every step now in the new log, also when an earlier call moved some or all of them. */
      readonly steps: number;
    }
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
 * cells; temporary, a later release removes it. Call it before `run`, with the
 * options you open the new store with.
 *
 * Convert every stored run once, then upgrade past it: a later release removes
 * `convertDoLog` and everything that reads the old format. Export an old run's
 * step-by-step history first if you want to keep it, because the new log does
 * not (see the how-to, "Convert every stored run once").
 *
 * - **What it keeps.** Every step's Msg, a recording's `provenance`, its first
 *   State as the birth State, and the State the run stopped at, stored as the
 *   log's newest checkpoint. A recording that kept no `provenance` takes the
 *   `provenance` option; one that kept its own keeps it over the option. The last step's State is the recorded one, not
 *   today's `update` run over the Msgs: a wake and every read of the current
 *   State start from it and fold only the Msgs written after it, so no old Msg
 *   is run through `update` again. That holds where today's `update` refuses
 *   an old Msg or gives another State for it.
 * - **What it drops.** The State after every earlier step, and every step's
 *   Cmds. A converted run is a log of Msgs, one State at its end, and the
 *   checkpoints any log keeps every `snapshotEvery` steps; it is a few times
 *   the size of its Msgs, where one State per step grew a 428-step run from
 *   3 MB to 125 MB. `logUpdates` folds the Msgs from birth with today's
 *   `update`, so it shows what today's code makes of the old steps, never the
 *   States the old store recorded, and gives each converted step no Cmds.
 * - **Cmds.** Every converted Cmd ran under the old store, so none is owed:
 *   a run that stopped in a tool call or a model call resumes from its State,
 *   as a run on the new log does, and no handler is handed an old Cmd.
 * - **A log of bare Msgs** kept no State per step: it is folded again with
 *   `machine`, and the fold is the State.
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
  const open = (snapshotEvery?: number) =>
    eventSourcedStore(doJournal(storage), {
      ...options,
      ...(snapshotEvery === undefined ? {} : { snapshotEvery }),
      fenced: true,
      // The reader gives `null` for a recording that kept none.
      ...(first?._tag === "init" &&
      first.provenance !== undefined &&
      first.provenance !== null
        ? { provenance: first.provenance }
        : {}),
    }) as LoggedStore<S, M, C>;
  const store = open();

  // Where an earlier call stopped: its steps are written. Read as a wake reads,
  // from the newest checkpoint, not the whole log.
  const before = await viewOf(store).recover();
  const born = before.birth;
  const written = before.birth ? before.applied : 0;

  type Step = {
    readonly index: number;
    readonly seq: number;
    readonly msg: M;
    readonly state: S;
    /** The State is the one the old store recorded, which today's `update` is not asked to give. */
    readonly recorded: boolean;
  };
  // The newest checkpoint is the run's last step, so a step is written once the
  // next one is read: the one still held at the end is the last. A store asked
  // for a checkpoint straight after one it just wrote, or before any step,
  // answers no and writes none, so the last step is committed by a store whose
  // cadence is every step: its frame carries the State whatever came before it.
  const write = async (step: Step, last: boolean): Promise<void> => {
    if (step.index <= written) return;
    const id = `converted:${step.seq}`;
    const target = last && step.recorded ? open(1) : store;
    await target.appendMessage({ _tag: "message", id, at, msg: step.msg });
    await target.commitStep({
      _tag: "applied",
      sourceId: id,
      state: step.state,
      cmds: [],
      timers: [],
    });
  };

  let state: S | undefined;
  let steps = 0;
  let held: Step | undefined;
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
    if (frame._tag === "step") {
      const parsedState = parse(options.state, frame.evidence?.state);
      if (parsedState === undefined) return rejected(frame.seq, "State");
      next = parsedState;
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
      next = applyCell<S, M, C>(machine, state, msg)[0];
    }
    state = next;
    steps += 1;
    if (held !== undefined) await write(held, false);
    held = {
      index: steps,
      seq: frame.seq,
      msg,
      state: next,
      recorded: frame._tag === "step",
    };
  }
  if (held !== undefined) await write(held, true);

  await deleteOldLog(storage, metaKey, options.oldKeys);
  // A call that finds the old cells part deleted reads only those left, and every
  // step was written before the first cell was deleted: what `written` holds.
  return { _tag: "converted", steps: Math.max(steps, written) };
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

/**
 * Delete every cell of the old log, the newest first and the meta cell last, so a
 * stop part way leaves the meta cell to find and a start of the log that reads:
 * a recording's frames are deltas, and a frame whose earlier ones are gone
 * cannot be read.
 */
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
      const page = await storage.list({ prefix, limit: 128, reverse: true });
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
