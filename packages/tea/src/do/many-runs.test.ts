/**
 * `stepHost` over many runs at once: the realistic case for the receive-once
 * ledger that settles a re-POSTed result.
 *
 * Twelve runs of six steps each share one host and take their turns at the
 * same time. Every result is posted one, two or three times at once, a poll
 * rides along with each, and four runs have their third resume refused once.
 * Whatever the ledger is built from, what a client sees must not change:
 *
 *   - `resume` runs once per (run, callId), and once more only where it was
 *     refused, so a refused post can be tried again;
 *   - every copy of a post is answered with the same next step, or the same
 *     terminal output;
 *   - a run's results land in order, and a late copy of an old post, after the
 *     run is done, resumes nothing and replays its original response;
 *   - a callId two runs share is settled in each.
 */

import { describe, expect, it } from "vitest";
import {
  type NextStep,
  type StepCtx,
  type StepEngine,
  type StepRequest,
  type StepResponse,
  stepHost,
} from "./step-host";

const RUNS = 12;
const STEPS = 6;
const REFUSED_STEP = 2;
const TOKEN = "t";

type Outcome = Awaited<
  ReturnType<ReturnType<typeof stepHost<string, string, string>>["handle"]>
>;

/** What an answer says, in a form two answers compare by. */
function answerOf(outcome: Outcome): string {
  if (outcome.status !== 200) return `status:${outcome.status}`;
  const body: StepResponse<string, string> = outcome.body;
  return body.done ? `done:${body.output}` : body.step.callId;
}

function rig() {
  const runs = new Map<string, { cursor: number; collected: string[] }>();
  const resumes = new Map<string, number>();
  const refusals = new Set<string>();
  const ctx: StepCtx = { storage: { setAlarm() {} } };
  const runOf = (runId: string) => {
    let run = runs.get(runId);
    if (run === undefined) {
      run = { cursor: 0, collected: [] };
      runs.set(runId, run);
    }
    return run;
  };
  const engine: StepEngine<string, string, string> = {
    tokenFor: () => TOKEN,
    async resume(runId, posted) {
      const key = `${runId}/${posted.callId}`;
      resumes.set(key, (resumes.get(key) ?? 0) + 1);
      await Promise.resolve();
      if (refusals.delete(key)) throw new Error(`refused ${key}`);
      const run = runOf(runId);
      run.collected.push(posted.result);
      run.cursor += 1;
    },
    nextStep(runId): NextStep<string> | null {
      const { cursor } = runOf(runId);
      if (cursor >= STEPS) return null;
      return { callId: `c${cursor}`, tool: `t${cursor}`, input: `i${cursor}` };
    },
    terminalOutput: (runId) => runOf(runId).collected.join("|"),
  };
  const host = stepHost<string, string, string>(ctx, engine);
  const request = (
    runId: string,
    posted: StepRequest<string>["posted"],
  ): StepRequest<string> => ({ token: TOKEN, runId, posted });
  return { host, runOf, resumes, refusals, request };
}

describe("stepHost — twelve runs of six steps, every post repeated", () => {
  it("settles each (run, callId) once, answers every copy alike, and leaves each run in order", async () => {
    const t = rig();
    const answers: Record<string, string[]> = {};
    for (let r = 0; r < RUNS; r++) {
      if (r % 3 === 0) t.refusals.add(`run${r}/c${REFUSED_STEP}`);
    }

    async function drive(r: number): Promise<void> {
      const runId = `run${r}`;
      for (let step = 0; step < STEPS; step++) {
        const callId = `c${step}`;
        const posted = { callId, result: `${runId}:${callId}` };
        const copies = 1 + ((r + step) % 3);
        const sent = Array.from({ length: copies }, (_, i) =>
          t.host.handle(t.request(runId, posted), 10 * step + i),
        );
        sent.push(t.host.handle(t.request(runId, null), 10 * step + 9));
        const settled = await Promise.allSettled(sent);

        const refused =
          t.refusals.size >= 0 && r % 3 === 0 && step === REFUSED_STEP;
        const rejected = settled.filter((s) => s.status === "rejected");
        expect(rejected).toHaveLength(refused ? 1 : 0);
        const seen = settled
          .filter((s) => s.status === "fulfilled")
          .map((s) => answerOf(s.value));
        answers[`${runId}/${callId}`] = seen;
      }
    }
    await Promise.all(Array.from({ length: RUNS }, (_, r) => drive(r)));

    // `resume` ran once per (run, callId), and twice only where it was refused.
    for (let r = 0; r < RUNS; r++) {
      for (let step = 0; step < STEPS; step++) {
        const refused = r % 3 === 0 && step === REFUSED_STEP;
        expect(t.resumes.get(`run${r}/c${step}`)).toBe(refused ? 2 : 1);
      }
    }

    // Every copy of one post, and its poll, was answered with the same step.
    for (const [key, seen] of Object.entries(answers)) {
      const step = Number(key.split("/c")[1]);
      const expected = step + 1 === STEPS ? `done:` : `c${step + 1}`;
      for (const answer of seen) {
        expect(answer.startsWith(expected), `${key} -> ${answer}`).toBe(true);
      }
    }

    // Each run's results landed in order, and the output reads them in order.
    for (let r = 0; r < RUNS; r++) {
      const expected = Array.from(
        { length: STEPS },
        (_, step) => `run${r}:c${step}`,
      );
      expect(t.runOf(`run${r}`).collected).toEqual(expected);
      expect(t.runOf(`run${r}`).cursor).toBe(STEPS);
    }
  });

  it("replays late copies after completion and serves the terminal output to a fresh poll", async () => {
    const t = rig();
    const original: Outcome[] = [];
    for (let step = 0; step < STEPS; step++) {
      original.push(
        await t.host.handle(
          t.request("r", { callId: `c${step}`, result: `r:c${step}` }),
          step,
        ),
      );
    }
    const resumed = [...t.resumes.entries()];
    expect(resumed).toHaveLength(STEPS);

    const done = `done:${Array.from({ length: STEPS }, (_, s) => `r:c${s}`).join("|")}`;
    for (const step of [0, 3, STEPS - 1]) {
      const late = await t.host.handle(
        t.request("r", { callId: `c${step}`, result: `r:c${step}` }),
        100 + step,
      );
      expect(late).toEqual(original[step]);
    }
    expect(answerOf(await t.host.handle(t.request("r", null), 200))).toBe(done);
    expect([...t.resumes.entries()]).toEqual(resumed);
    expect(t.runOf("r").collected).toHaveLength(STEPS);
  });
});
