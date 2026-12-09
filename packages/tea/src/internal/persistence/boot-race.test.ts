/**
 * B boots (reads head, newest record, checkpoint window) while A is mid-run and appends between B's reads.
 * B's learned expected head must be consistent with the state it folded (a torn view would lose or reuse transitions),
 * B must be accepted iff what it learned is the current head, and A must be refused exactly when B advanced.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { defineMachine } from "../../index";
import { memoryJournal } from "../../mem";
import { fileJournal } from "../../node";
import { eventSourcedStore } from "../../persistence";
import { run } from "../../promise";
import type { FencedJournal, Journal } from "../journal";
import { durableView, messageId } from "./durable-log/format";
import { type Projection, projectLog } from "./durable-log/projection";
import { createLogStore } from "./log-store";
import { stateOf as replayed } from "./state-of.fixture";

const logKey = JSON.stringify(["default", "log"]);
const options = {
  state: z.object({ a: z.number(), b: z.number() }),
  message: z.object({ _tag: z.literal("tick"), by: z.enum(["a", "b"]) }),
  command: z.never(),
  snapshotEvery: 2,
  fenced: true as const,
};
const machine = () =>
  defineMachine({
    types: {
      model: {} as { a: number; b: number },
      msg: {} as { _tag: "tick"; by: "a" | "b" },
    },
    init: (loaded) => [loaded ?? { a: 0, b: 0 }, []],
    update: { tick: (s, m) => [{ ...s, [m.by]: s[m.by] + 1 }, []] },
  });
const stateOf = (
  p: Projection<
    { a: number; b: number },
    { _tag: "tick"; by: "a" | "b" },
    never
  >,
) => replayed(machine(), p);
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

for (const kind of ["memory", "file"] as const)
  describe(
    `${kind}: B boots while A appends between B's reads`,
    { timeout: 300_000 },
    () => {
      for (const warm of [1, 2, 3, 4, 5])
        for (const hookAt of [1, 2, 3, 4])
          for (const nA of [1, 2, 3, 4, 5])
            it(`A warm=${warm}, A does ${nA} dispatch(es) before B's read #${hookAt}`, async () => {
              let shared: FencedJournal | undefined;
              let dir = "";
              if (kind === "memory") shared = memoryJournal({ fenced: true });
              else {
                dir = mkdtempSync(join(tmpdir(), "tea-boot-"));
                dirs.push(dir);
              }
              const handle = (): FencedJournal =>
                shared ?? (fileJournal(dir, { fenced: true }) as FencedJournal);
              const cold = (): Journal => shared ?? fileJournal(dir);
              const headNow = async () => {
                const r = await cold().read(logKey, Number.MAX_SAFE_INTEGER);
                if (r._tag !== "read") throw new Error("head");
                return r.head;
              };
              const live = await run(machine(), {
                store: eventSourcedStore(handle(), options),
                onError: () => {},
              }).ready;
              const aTick = async () => {
                try {
                  await live.dispatch({ _tag: "tick", by: "a" });
                  return true;
                } catch {
                  return false;
                }
              };
              for (let i = 0; i < warm; i++) await aTick();

              const innerB = handle();
              let reads = 0;
              let hooked = false;
              const wrapB: FencedJournal = {
                ...innerB,
                fenced: true,
                async read(stream, after, limit) {
                  reads += 1;
                  if (reads === hookAt && !hooked) {
                    hooked = true;
                    for (let i = 0; i < nA; i++) await aTick();
                  }
                  return innerB.read(stream, after, limit);
                },
              };
              const B = createLogStore(wrapB, options);
              await B.store[durableView].recover();
              const learned = B.inspect().projection.version;
              const current = await headNow();

              // Consistency: what B folded is exactly the whole-log fold of the first `learned` records.
              const raw = await cold().read(logKey, 0);
              if (raw._tag !== "read") throw new Error("read");
              const prefix = memoryJournal();
              if (learned > 0)
                await prefix.append(
                  logKey,
                  raw.entries.slice(0, learned).map((e) => e.record) as [
                    string,
                    ...string[],
                  ],
                );
              const folded = projectLog(
                await createLogStore(prefix, options, "full").store.readLog(),
              );
              if ("_tag" in folded) throw new Error("prefix must fold");
              const seen = B.inspect().projection;
              for (const f of [
                "version",
                "pending",
                "owed",
                "high",
                "applied",
                "through",
              ] as const)
                expect(seen[f], `B.${f} vs fold of first ${learned}`).toEqual(
                  folded[f],
                );
              if (learned > 0) expect(stateOf(seen)).toEqual(stateOf(folded));

              // B is accepted iff it learned the current head.
              const bAccepted = await B.store
                .appendMessage({
                  _tag: "message",
                  id: messageId("caller", "b1"),
                  at: 1,
                  msg: { _tag: "tick", by: "b" },
                })
                .then(
                  () => true,
                  () => false,
                );
              expect(bAccepted, `learned=${learned} current=${current}`).toBe(
                learned === current,
              );
              // A is refused exactly when B advanced.
              const aAfter = await aTick();
              expect(aAfter, "A after B").toBe(!bAccepted);
              // The log still folds and a wake equals the fold.
              const wholeNow = projectLog(
                await createLogStore(cold(), options, "full").store.readLog(),
              );
              if ("_tag" in wholeNow) throw new Error("log must fold");
              const wake = createLogStore(cold(), options);
              await wake.store[durableView].recover();
              const w = wake.inspect().projection;
              for (const f of [
                "version",
                "pending",
                "owed",
                "high",
                "applied",
                "through",
              ] as const)
                expect(w[f], `wake.${f}`).toEqual(wholeNow[f]);
              expect(stateOf(w)).toEqual(stateOf(wholeNow));
              await live.stop();
            });
    },
  );
