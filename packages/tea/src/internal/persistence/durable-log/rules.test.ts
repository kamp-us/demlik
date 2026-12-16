import fc from "fast-check";
import { describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { deepFreeze } from "../../../pure/core";
import type { LogMessage, Schema } from "../../../runtime-types";
import {
  copyStorage,
  createStorage,
  durableLog,
  durableStore,
  seedFrame,
  storageOf,
  storedLog,
  withoutView,
} from "../durable-store.fixture";
import { op, optionsFor, program } from "../durable-wake.fixture";
import { stateOf } from "../state-of.fixture";
import { checkpointState } from "./codec";
import { durableView, viewOf } from "./format";
import * as operations from "./operations";
import * as projection from "./projection";

function checkPure<P, O, R>(verb: (p: P, op: O) => R, p: P, op: O): R {
  deepFreeze(p);
  deepFreeze(op);
  const first = verb(p, op);
  expect(verb(p, op)).toEqual(first);
  return first;
}

// A property over 200 generated runs: about 4s alone, and past 30s when the whole workspace
// shares the CPU.
describe("durable-log recovery properties", { timeout: 120_000 }, () => {
  test("purity, whole projection replay, and cold cache equals incremental cache after every generated action", async () => {
    const decide = operations.decide;
    const fold = projection.fold;
    let decisions = 0;
    let folds = 0;
    const pureDecide: typeof decide = (p, op, policy) => {
      decisions += 1;
      return checkPure((p, input) => decide(p, input.op, input.policy), p, {
        op,
        policy,
      });
    };
    const pureFold: typeof fold = (p, input, boundary) => {
      folds += 1;
      const entries = [...input];
      return checkPure((p, entries) => fold(p, entries, boundary), p, entries);
    };
    const decisionSpy = vi
      .spyOn(operations, "decide")
      .mockImplementation(pureDecide);
    const foldSpy = vi.spyOn(projection, "fold").mockImplementation(pureFold);
    try {
      await fc.assert(
        fc.asyncProperty(
          fc.constantFrom<Parameters<typeof optionsFor>[0]>(
            "identity",
            "trim",
            "notIdempotent",
          ),
          fc.constantFrom(1, 2, 100),
          fc.array(op, { minLength: 1, maxLength: 30 }),
          async (decoder, every, actions) => {
            const options = optionsFor(decoder, every);
            const disk = createStorage();
            let live = durableLog(disk, options);
            type Msg = Parameters<typeof live.store.appendMessage>[0]["msg"];
            let last: LogMessage<Msg> | undefined;
            let n = 0;
            let count = 0;
            await live.store.commitStep({
              _tag: "birth",
              at: 0,
              state: { value: null, count: 0 },
              cmds: [],
              timers: [],
            });
            const verify = async () => {
              const current = live.inspect();
              const cold = durableLog(copyStorage(disk), options).inspect();
              expect(current.projection).toEqual(cold.projection);
              expect(current.readModel).toEqual(cold.readModel);
              // The bounded store and the whole log, folded by the same rules, agree on all
              // that recovery needs. The checkpoint's own fields (`snapshot`, `baseline`) and the
              // stored form of State are what a fold of the log alone cannot know, and so is
              // where its State point is: the store starts from its checkpoint, the whole log
              // from birth (ADR 0049). Both stand for one State when the State schema gives
              // back what it stored; a decoder that changes it changes it at each checkpoint.
              const whole = projection.projectLog(await live.store.readLog());
              if ("_tag" in whole) throw new Error("the whole log must fold");
              const recovered = ({
                snapshot: _s,
                baseline: _b,
                bytes: _bytes,
                storedState: _t,
                state: _state,
                replay: _replay,
                ...rest
              }: typeof whole) => rest;
              expect(recovered(current.projection)).toEqual(recovered(whole));
              const own = live.store[durableView];
              const folded = viewOf(withoutView(live.store));
              const [ownWake, foldedWake] = [
                await own.recover(),
                await folded.recover(),
              ];
              if (!ownWake.birth || !foldedWake.birth)
                throw new Error("the log has a birth");
              const { state: _o, replay: _or, ...ownRest } = ownWake;
              const { state: _f, replay: _fr, ...foldedRest } = foldedWake;
              expect(ownRest).toEqual(foldedRest);
              if (decoder === "identity") {
                expect(stateOf(program, current.projection)).toEqual(
                  stateOf(program, whole),
                );
                expect(stateOf(program, ownWake)).toEqual(
                  stateOf(program, foldedWake),
                );
              }
              const retained = new Set(
                current.readModel.records.flatMap(({ record }) =>
                  record._tag === "message" ? [record.id] : [],
                ),
              );
              const full = await live.store.readLog();
              const everAdmitted = new Set(
                full.records.flatMap(({ record }) =>
                  record._tag === "message" ? [record.id] : [],
                ),
              );
              for (const id of [1, 2, 3, 4, 99]) {
                expect(await own.owes(id)).toEqual(await folded.owes(id));
                for (const inputId of ["1", "2", "3", String(n), "absent"])
                  expect(await own.answer(id, inputId)).toEqual(
                    everAdmitted.has(inputId) && !retained.has(inputId)
                      ? operations.decideAnswer(
                          current.projection.owed,
                          id,
                          null,
                          current.projection.high,
                        )
                      : await folded.answer(id, inputId),
                  );
              }
            };
            await verify();
            type Action = (typeof actions)[number];
            const admitted = async (
              action: Extract<Action, { op: "set" | "ignored" | "rejected" }>,
            ) => {
              const msg: Msg =
                action.op === "rejected"
                  ? { _tag: "boom" }
                  : {
                      _tag: "set",
                      value: "make" in action ? action.make() : action.value,
                      ...(action.op === "ignored"
                        ? { to: "someone-else" }
                        : {}),
                    };
              last = { _tag: "message", id: String(++n), at: n, msg };
              const appended = await live.store.appendMessage(last);
              if (action.op === "set") {
                count += 1;
                const value =
                  appended.entry.record.msg._tag === "set"
                    ? appended.entry.record.msg.value
                    : undefined;
                const committed = await live.store.commitStep({
                  _tag: "applied",
                  sourceId: last.id,
                  state: { value, count },
                  cmds: [{ _tag: "see", n: count, value }],
                  timers: [],
                });
                // Every third delivery stays owed, so work owed across checkpoints is observed.
                for (const owed of committed.owed)
                  if (count % 3 !== 0) await live.store.confirmEffect(owed.id);
              } else
                await live.store.commitStep({
                  _tag: "receipt",
                  sourceId: last.id,
                  disposition: action.op === "ignored" ? "ignored" : "rejected",
                });
            };
            const perform = {
              set: admitted,
              ignored: admitted,
              rejected: admitted,
              repeat: async () => {
                if (last) await live.store.appendMessage(last);
              },
              checkpoint: async () => {
                await live.store.checkpoint();
              },
              wake: async () => {
                live = durableLog(disk, options);
              },
            } satisfies {
              [K in Action["op"]]: (
                action: Extract<Action, { op: K }>,
              ) => Promise<void>;
            };
            for (const action of actions) {
              await perform[action.op](action as never);
              await verify();
            }
          },
        ),
        { seed: 954, numRuns: 200 },
      );
      expect(decisions).toBeGreaterThan(0);
      expect(folds).toBeGreaterThan(0);
    } finally {
      decisionSpy.mockRestore();
      foldSpy.mockRestore();
    }

    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom("state", "message", "command"),
        fc.integer({ min: 1, max: 12 }),
        fc.constantFrom(1, 2, 100),
        fc.array(op, { minLength: 1, maxLength: 30 }),
        async (target, kthDecode, snapshotEvery, actions) => {
          const base = { ...options, snapshotEvery };
          const counts = { state: 0, message: 0, command: 0 };
          let armed = false;
          let faultDecodes = 0;
          const fault = new Error(`injected ${target} decode ${kthDecode}`);
          const schema = <T>(
            name: keyof typeof counts,
            delegate: Schema<T>,
          ): Schema<T> => ({
            safeParse(raw) {
              counts[name] += 1;
              if (armed && name === target && ++faultDecodes === kthDecode)
                throw fault;
              return delegate.safeParse(raw);
            },
          });
          const faultOptions = {
            ...base,
            state: schema("state", base.state),
            message: schema("message", base.message),
            command: schema("command", base.command),
          };
          const disk = createStorage();
          let live = durableLog(disk, faultOptions);
          const verify = () => {
            const current = live.inspect();
            const cold = durableLog(copyStorage(disk), base).inspect();
            expect(current).toEqual(cold);
            return current;
          };
          const attempt = async (operation: () => Promise<unknown>) => {
            const before = verify();
            const stored = storedLog(disk);
            armed = true;
            try {
              await operation();
            } catch (error) {
              if (error !== fault)
                expect(error).toMatchObject({
                  message:
                    "Commit source is outside the retained window or was never admitted",
                });
            } finally {
              armed = false;
            }
            const decoded = { ...counts };
            const after = verify();
            if (JSON.stringify(storedLog(disk)) === JSON.stringify(stored)) {
              expect(after).toEqual(before);
              expect(counts).toEqual(decoded);
            }
          };
          const boot = () =>
            live.store.commitStep({
              _tag: "birth",
              at: 0,
              state: { n: 0 },
              cmds: [],
              timers: [],
            });
          await attempt(boot);
          if (!live.inspect().projection.birth) await attempt(boot);
          await attempt(() =>
            live.store.commitStep({
              _tag: "applied",
              sourceId: "not-admitted",
              state: { n: 0 },
              cmds: [],
              timers: [],
            }),
          );
          let sequence = 0;
          let last: LogMessage<z.infer<typeof options.message>> | undefined;
          type Action = (typeof actions)[number];
          const admitted = async (
            action: Extract<Action, { op: "set" | "ignored" | "rejected" }>,
          ) => {
            last = {
              _tag: "message",
              id: String(++sequence),
              at: sequence,
              msg: { _tag: "go", n: 1 },
            };
            const message = last;
            await attempt(() => live.store.appendMessage(message));
            const source = live.inspect().projection.pending[0];
            if (source !== undefined) {
              await attempt(() =>
                action.op === "set"
                  ? live.store.commitStep({
                      _tag: "applied",
                      sourceId: source.record.id,
                      state: { n: 1 },
                      cmds: [{ _tag: "work", n: 1 }],
                      timers: [],
                    })
                  : live.store.commitStep({
                      _tag: "receipt",
                      sourceId: source.record.id,
                      disposition:
                        action.op === "ignored" ? "ignored" : "rejected",
                    }),
              );
            }
            for (const owed of live.inspect().projection.owed)
              await attempt(() => live.store.confirmEffect(owed.id));
          };
          const perform = {
            set: admitted,
            ignored: admitted,
            rejected: admitted,
            repeat: async () => {
              const message = last;
              if (message)
                await attempt(() => live.store.appendMessage(message));
            },
            checkpoint: async () => {
              await attempt(() => live.store.checkpoint());
            },
            wake: async () => {
              live = durableLog(disk, faultOptions);
              verify();
            },
          } satisfies {
            [K in Action["op"]]: (
              action: Extract<Action, { op: K }>,
            ) => Promise<void>;
          };
          for (const action of actions)
            await perform[action.op](action as never);
        },
      ),
      {
        seed: 954,
        numRuns: 200,
        examples: [["state", 3, 1, [{ op: "set", value: 1 }]]],
      },
    );
  });
});

test("mutation control: purity rejects a verb that pushes into its projection", () => {
  const broken = (p: { pending: unknown[] }, operation: unknown) => {
    p.pending.push(operation);
    return [p, []] as const;
  };
  expect(() => checkPure(broken, { pending: [] }, { _tag: "probe" })).toThrow(
    TypeError,
  );
});

const options = {
  state: z.object({ n: z.number() }),
  message: z.object({ _tag: z.literal("go"), n: z.number() }),
  command: z.object({ _tag: z.literal("work"), n: z.number() }),
  snapshotEvery: 1,
};
async function projectionAfter(n: number) {
  const live = durableLog(createStorage(), { ...options, snapshotEvery: 8 });
  await live.store.commitStep({
    _tag: "birth",
    at: 0,
    state: { n: 0 },
    cmds: [],
    timers: [],
  });
  for (let i = 0; i < n; i += 1) {
    const id = String(i);
    await live.store.appendMessage({
      _tag: "message",
      id,
      at: 1,
      msg: { _tag: "go", n: 0 },
    });
    const commit = await live.store.commitStep({
      _tag: "applied",
      sourceId: id,
      state: { n: 0 },
      cmds: [{ _tag: "work", n: 0 }],
      timers: [],
    });
    for (const owed of commit.owed) await live.store.confirmEffect(owed.id);
  }
  return live.inspect().projection;
}

// A wake replays the messages since the last checkpoint (ADR 0049), so the cadence bounds them.
// It commits 16,000 messages: about 4s alone, and past the 5s default when the workspace shares
// the CPU, so its suite takes the budget on its `describe` (#575).
describe("the projection's size", { timeout: 120_000 }, () => {
  test("is bounded by unfinished work and the messages since the last checkpoint", async () => {
    const small = JSON.stringify(await projectionAfter(16)).length;
    const large = JSON.stringify(await projectionAfter(16_000)).length;
    expect(large).toBeLessThan(small + 64);
  });
});

const frame = (seq: number, record: unknown, snapshot: unknown = null) =>
  JSON.stringify({ protocol: 2, seq, record, snapshot });
const birth = {
  _tag: "birth",
  at: 0,
  state: { n: 0 },
  owed: [],
  timers: [],
} as const;
const message = (id: string) =>
  ({ _tag: "message", id, at: 1, msg: { _tag: "go", n: 0 } }) as const;

test("a duplicate storage ID is refused while its first admission is pending, without overwriting, and a failed partial rebuild is discarded", async () => {
  const disk = storageOf({
    frames: [frame(1, birth), frame(2, message("a")), frame(3, message("a"))],
  });
  const before = copyStorage(disk);
  const live = durableLog(disk, options);
  await expect(live.store.readLog()).rejects.toThrow("Duplicate log source");
  expect(disk).toEqual(before);
  seedFrame(disk, 3, frame(3, message("b")));
  const copied = copyStorage(disk);
  expect(live.inspect()).toEqual(durableLog(copied, options).inspect());
});

test("an ID consumed behind a checkpoint can be admitted again, and the whole log still folds", async () => {
  const consumed = {
    _tag: "receipt",
    sourceId: "a",
    disposition: "ignored",
  } as const;
  const frames = [
    frame(1, birth),
    frame(2, message("a")),
    frame(3, consumed),
    frame(4, message("a")),
  ];
  const log = await durableLog(storageOf({ frames }), options).store.readLog();
  expect(log.records.map(({ record }) => record._tag)).toEqual([
    "birth",
    "message",
    "receipt",
    "message",
  ]);
});

test("receipt commitment at applied count zero is a valid checkpoint boundary", async () => {
  const disk = storageOf({
    frames: [
      frame(1, birth),
      frame(2, message("a")),
      frame(3, { _tag: "receipt", sourceId: "a", disposition: "ignored" }),
    ],
    checkpoint: JSON.stringify({
      protocol: 2,
      snapshot: { through: 2, state: { n: 0 } },
    }),
  });
  expect((await durableLog(disk, options).store.readLog()).snapshot).toEqual({
    through: 2,
    state: { n: 0 },
  });
});

test("stored original commitments win across requested dispositions at the current version", async () => {
  const { store } = durableLog(createStorage(), options);
  await store.commitStep({
    _tag: "birth",
    at: 0,
    state: { n: 0 },
    cmds: [],
    timers: [],
  });
  await store.appendMessage(message("a"));
  await store.commitStep({
    _tag: "receipt",
    sourceId: "a",
    disposition: "ignored",
  });
  await store.appendMessage(message("b"));
  const applied = await store.commitStep({
    _tag: "applied",
    sourceId: "b",
    state: { n: 2 },
    cmds: [{ _tag: "work", n: 0 }],
    timers: [],
  });
  expect(
    await store.commitStep({
      _tag: "applied",
      sourceId: "a",
      state: { n: 99 },
      cmds: [],
      timers: [],
    }),
  ).toEqual({ version: applied.version, owed: [] });
  expect(
    await store.commitStep({
      _tag: "receipt",
      sourceId: "b",
      disposition: "rejected",
    }),
  ).toEqual(applied);
});

test("delivery gaps preserve high-water allocation and invalid stored confirmations refuse", async () => {
  const owed = [3, 8].map((id) => ({
    _tag: "effect_owed",
    id,
    effect: { _tag: "work", n: 0 },
  }));
  const { store } = durableLog(
    storageOf({ frames: [frame(1, { ...birth, owed })] }),
    options,
  );
  expect(await store.confirmEffect(5)).toEqual({
    version: 1,
    confirmed: false,
  });
  await store.appendMessage(message("a"));
  const next = await store.commitStep({
    _tag: "applied",
    sourceId: "a",
    state: { n: 0 },
    cmds: [{ _tag: "work", n: 0 }],
    timers: [],
  });
  expect(next.owed[0]?.id).toBe(9);
  const invalid = storageOf({
    frames: [
      frame(1, { ...birth, owed }),
      frame(2, {
        _tag: "confirmed",
        event: { _tag: "effect_confirmed", id: 5 },
      }),
    ],
  });
  await expect(durableLog(invalid, options).store.readLog()).rejects.toThrow(
    "Invalid delivery receipt",
  );
});

function throwsOnSecondDecodeOf(expected: {
  readonly n: number;
}): Schema<{ n: number }> {
  let matching = 0;
  return {
    safeParse(raw) {
      const parsed = options.state.safeParse(raw);
      if (parsed.success && parsed.data.n === expected.n && ++matching === 2)
        throw new Error("State decode failed after the write");
      return parsed;
    },
  };
}

test("a commit that fails after its write leaves the next read equal to a cold open", async () => {
  const disk = createStorage();
  const store = durableStore(disk, {
    ...options,
    snapshotEvery: 1,
    state: throwsOnSecondDecodeOf({ n: 1 }),
  });
  await store.commitStep({
    _tag: "birth",
    at: 0,
    state: { n: 0 },
    cmds: [],
    timers: [],
  });
  await store.appendMessage({
    _tag: "message",
    id: "a",
    at: 1,
    msg: { _tag: "go", n: 1 },
  });
  await expect(
    store.commitStep({
      _tag: "applied",
      sourceId: "a",
      state: { n: 1 },
      cmds: [],
      timers: [],
    }),
  ).rejects.toThrow("State decode failed after the write");
  const live = await store.readLog();
  const cold = await durableStore(copyStorage(disk), {
    ...options,
    snapshotEvery: 1,
  }).readLog();
  expect(live).toEqual(cold);
  expect(live.records.map((r) => r.seq)).toEqual([1, 2, 3]);
});

function admittedProjection() {
  return {
    ...projection.emptyProjection<
      z.infer<typeof options.state>,
      z.infer<typeof options.message>,
      z.infer<typeof options.command>
    >(),
    version: 2,
    birth: true,
    state: { n: 0 },
    storedState: { n: 0 },
    pending: [{ seq: 2, record: message("a") }] as const,
  };
}

test("pure fold ignores a schema-rejected checkpoint after applying its record", () => {
  const before = admittedProjection();
  const record = {
    _tag: "applied",
    sourceId: "a",
    state: { n: 1 },
    owed: [],
    timers: [],
  } as const;
  const input = {
    row: { seq: 3, record },
    bytes: 0,
    storedState: { n: 1 },
    stored: null,
    snapshot: {
      through: 2,
      rawState: { n: 1 },
      source: {
        admission: before.pending[0],
        committed: record,
        appliedCount: 1,
      },
    },
  } as const;
  const boundary: projection.FoldBoundary<{ n: number }> = {
    decodeCheckpointState: () => ({ _tag: "state_rejected" }),
  };
  const expected = projection.fold(
    before,
    [{ ...input, snapshot: null }],
    boundary,
  );
  expect(
    checkPure((p, row) => projection.fold(p, [row], boundary), before, input),
  ).toEqual(expected);
  expect(
    projection.fold(
      before,
      [{ ...input, snapshot: { ...input.snapshot, source: null } }],
      boundary,
    ),
  ).toEqual({ _tag: "invalid_checkpoint_boundary" });
});

test("pure sibling installation ignores a schema-rejected checkpoint", () => {
  const before = { ...admittedProjection(), through: 2 };
  const rejected = {
    through: 2,
    rawState: { n: 1 },
    source: {
      admission: before.pending[0],
      committed: { _tag: "receipt", sourceId: "a", disposition: "ignored" },
      appliedCount: 0,
    },
  } as const;
  const boundary: projection.FoldBoundary<{ n: number }> = {
    decodeCheckpointState: () => ({ _tag: "state_rejected" }),
  };
  expect(
    checkPure(
      (p, checkpoint) => projection.installCheckpoint(p, checkpoint, boundary),
      before,
      rejected,
    ),
  ).toEqual(before);
  expect(
    projection.installCheckpoint(
      before,
      { ...rejected, source: null },
      boundary,
    ),
  ).toEqual({ _tag: "invalid_checkpoint_boundary" });
});

test("the checkpoint decoder reports schema rejection as a fact", () => {
  expect(checkpointState({ n: "invalid" }, options.state)).toEqual({
    _tag: "state_rejected",
  });
});

test("an older checkpoint never calls the State decoder", () => {
  const before = {
    ...admittedProjection(),
    version: 6,
    through: 4,
    snapshot: { through: 4, state: { n: 0 } },
    pending: [{ seq: 6, record: message("b") }],
  };
  const decodeCheckpointState = vi.fn(() => ({
    _tag: "decoded" as const,
    state: { n: 1 },
  }));
  const checkpoint = {
    through: 2,
    rawState: { n: 1 },
    source: {
      admission: { seq: 2, record: message("a") },
      committed: { _tag: "receipt", sourceId: "a", disposition: "ignored" },
      appliedCount: 0,
    },
  } as const;
  expect(
    projection.installCheckpoint(before, checkpoint, { decodeCheckpointState }),
  ).toEqual(before);
  const input = {
    row: {
      seq: 7,
      record: {
        _tag: "applied",
        sourceId: "b",
        state: { n: 1 },
        owed: [],
        timers: [],
      },
    },
    bytes: 0,
    storedState: { n: 1 },
    stored: null,
    snapshot: checkpoint,
  } as const;
  expect(projection.fold(before, [input], { decodeCheckpointState })).toEqual(
    projection.fold(before, [{ ...input, snapshot: null }], {
      decodeCheckpointState,
    }),
  );
  expect(decodeCheckpointState).toHaveBeenCalledTimes(0);
});

test("checkpoint handling requires every outcome row", () => {
  const { skipped, decoded } = projection.checkpointCases;
  const incomplete = { skipped, decoded };
  // @ts-expect-error A schema rejection needs its own row.
  incomplete satisfies typeof projection.checkpointCases;
  expect(Object.keys(incomplete)).toEqual(["skipped", "decoded"]);
});
const trapReplacement = <T extends object>(base: T): T =>
  new Proxy(base, {
    get: (target, key, receiver) => {
      if (key === "_tag" || key === "sourceId")
        return Reflect.get(target, key, receiver);
      throw new Error(`read ${String(key)}`);
    },
  });

test("a repeated commit answers from storage and never reads the replacement", async () => {
  const store = durableStore(createStorage(), options);
  const born = await store.commitStep({
    _tag: "birth",
    at: 0,
    state: { n: 0 },
    cmds: [],
    timers: [],
  });
  expect(
    await store.commitStep(
      trapReplacement({
        _tag: "birth",
        at: 1,
        state: { n: 9 },
        cmds: [],
        timers: [],
      }),
    ),
  ).toEqual(born);
  await store.appendMessage(message("a"));
  const applied = await store.commitStep({
    _tag: "applied",
    sourceId: "a",
    state: { n: 1 },
    cmds: [],
    timers: [],
  });
  expect(
    await store.commitStep(
      trapReplacement({
        _tag: "applied",
        sourceId: "a",
        state: { n: 9 },
        cmds: [],
        timers: [],
      }),
    ),
  ).toEqual(applied);
});

test("a repeated receipt never reads the replacement", async () => {
  const store = durableStore(createStorage(), options);
  await store.commitStep({
    _tag: "birth",
    at: 0,
    state: { n: 0 },
    cmds: [],
    timers: [],
  });
  await store.appendMessage(message("a"));
  const receipt = await store.commitStep({
    _tag: "receipt",
    sourceId: "a",
    disposition: "ignored",
  });
  expect(
    await store.commitStep(
      trapReplacement({
        _tag: "receipt",
        sourceId: "a",
        disposition: "rejected",
      }),
    ),
  ).toEqual(receipt);
});

test("a repeated applied commitment never reads the replacement", async () => {
  const store = durableStore(createStorage(), options);
  await store.commitStep({
    _tag: "birth",
    at: 0,
    state: { n: 0 },
    cmds: [],
    timers: [],
  });
  await store.appendMessage(message("a"));
  const applied = await store.commitStep({
    _tag: "applied",
    sourceId: "a",
    state: { n: 1 },
    cmds: [],
    timers: [],
  });
  expect(
    await store.commitStep(
      trapReplacement({
        _tag: "applied",
        sourceId: "a",
        state: { n: 9 },
        cmds: [],
        timers: [],
      }),
    ),
  ).toEqual(applied);
});

test("record rules precede a structurally rejected checkpoint", async () => {
  const disk = storageOf({
    frames: [
      JSON.stringify({
        protocol: 2,
        seq: 1,
        record: message("a"),
        snapshot: true,
      }),
    ],
  });
  await expect(durableStore(disk, options).readLog()).rejects.toThrow(
    "Invalid durable log ordering",
  );
});
