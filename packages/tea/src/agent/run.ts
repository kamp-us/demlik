/**
 * The agent's run: its lifecycle phase plus a no-progress safety deadline.
 *
 * While `running`, a no-progress deadline is armed at `lastProgressAt +
 * deadlineMs` and keyed on `progressSeq`. Every `progress` / `finish` bumps the
 * seq, so the substrate retires the old alarm and arms a new one — a
 * self-rearming watchdog. If the alarm fires (`onDeadline`) the run goes
 * `failed` with a deadline reason. Omit `deadlineMs` → no watchdog.
 *
 * The slice is plain data and every verb is pure: time arrives as an `at` /
 * `atMs` parameter, nothing reads the clock or RNG, and nothing here does I/O.
 */

import { type deadline, deadlineSub } from "../internal/resilience/deadline";

// ===========================================================================
// Config
// ===========================================================================

/** The run's config. Omit `deadlineMs` → no no-progress watchdog. */
export interface MonitoredRunConfig {
  /**
   * No-progress watchdog budget, in ms. The safety deadline is armed at
   * `lastProgressAt + deadlineMs` and re-armed on every progress event. Omit
   * for no watchdog.
   */
  readonly deadlineMs?: number;
}

// ===========================================================================
// Slice — `state.run`.
// ===========================================================================

/**
 * Why a run terminated as `failed`: the no-progress watchdog fired
 * (`onDeadline`).
 */
export type RunFailure = { readonly reason: "deadline"; readonly at: number };

/**
 * The run bookkeeping every phase carries in common, split out so each arm of
 * the `MonitoredRunState` discriminated union names only the data it ADDS:
 *
 *   - `startedAt`      — `at` of `start`. The wall-clock guard's base.
 *   - `lastProgressAt` — `at` of the most recent progress event; the watchdog
 *                        base. Re-armed by `progress` / `finish`.
 *   - `progressSeq`    — monotonic progress counter; keys the safety alarm Sub
 *                        id so every bump retires the old alarm and arms a new
 *                        one.
 */
interface RunCore {
  readonly startedAt: number;
  readonly lastProgressAt: number;
  readonly progressSeq: number;
}

/**
 * The slice — a discriminated union on `phase` so each phase carries ONLY its
 * own data and impossible combinations are unrepresentable:
 *
 *   - `idle`    — created but never started. Carries no `runId` (identity is
 *                 host-minted at `start`). `start` is the only transition out.
 *   - `running` — the run is live. Carries the host-minted `runId`.
 *   - `done`    — `finish` landed.
 *   - `failed`  — terminal failure; the typed `failure` reason rides ONLY this
 *                 arm.
 *   - `cancelled` — the consumer stopped the run from outside (`cancel`). Its own
 *                 phase rather than a `RunFailure` reason: a caller who asked for
 *                 the stop did not suffer a failure. Its `runId` is `null` when
 *                 the run was cancelled before it ever started.
 */
export type MonitoredRunState =
  | (RunCore & { readonly phase: "idle" })
  | (RunCore & { readonly phase: "running"; readonly runId: string })
  | (RunCore & { readonly phase: "done"; readonly runId: string })
  | (RunCore & {
      readonly phase: "failed";
      readonly runId: string;
      readonly failure: RunFailure;
    })
  | (RunCore & {
      readonly phase: "cancelled";
      readonly runId: string | null;
      readonly at: number;
    });

/** The live (still-timed) phase. */
type LiveRun = Extract<MonitoredRunState, { readonly phase: "running" }>;

/**
 * The ENDED phases — a run that finished (`done`) or was stopped from outside
 * (`cancelled`). `idle` is out, so `runId` is present on the whole union (#155).
 * `cancelled` keeps its `string | null` `runId`.
 */
export type EndedRun = Extract<
  MonitoredRunState,
  { readonly phase: "done" | "cancelled" }
>;

/** The deadline Msg the safety alarm dispatches when the watchdog fires. */
export type MonitoredRunTimerMsg = deadline.Exceeded;

function safetyTimerId(runId: string, progressSeq: number): string {
  return `monitored:safety:${runId}:${progressSeq}`;
}

// ===========================================================================
// The verbs.
// ===========================================================================

/** The run's verbs for `config`. */
export function createMonitoredRun(config: MonitoredRunConfig = {}) {
  /** The starting slice for a never-started run: the `idle` phase, no `runId`. */
  function init(): MonitoredRunState {
    return { phase: "idle", startedAt: 0, lastProgressAt: 0, progressSeq: 0 };
  }

  /**
   * Start (or restart) the run for `runId` at time `at`: enter `running` with
   * the watchdog clock primed. Built explicitly rather than spread, so a restart
   * from `failed` carries no old `failure`. PURE.
   */
  function start(
    _s: MonitoredRunState,
    runId: string,
    at: number,
  ): readonly [MonitoredRunState, readonly never[]] {
    return [
      {
        phase: "running",
        runId,
        startedAt: at,
        lastProgressAt: at,
        progressSeq: 0,
      },
      [],
    ];
  }

  /** Bump the watchdog clock so the safety alarm re-arms. PURE. */
  function bumpProgress(s: LiveRun, at: number): LiveRun {
    return { ...s, lastProgressAt: at, progressSeq: s.progressSeq + 1 };
  }

  /** Record forward progress: bump the watchdog. A no-op unless live. PURE. */
  function progress(
    s: MonitoredRunState,
    at: number,
  ): readonly [MonitoredRunState, readonly never[]] {
    if (s.phase !== "running") return [s, []];
    return [bumpProgress(s, at), []];
  }

  /**
   * Stop the run from outside and settle it `cancelled` at `at`. Legal from
   * `idle` too — a signal already aborted before `start` must end the run, with
   * a `null` `runId`. A no-op on a settled run, so an abort after a finish never
   * overwrites the outcome. PURE.
   */
  function cancel(
    s: MonitoredRunState,
    at: number,
  ): readonly [MonitoredRunState, readonly never[]] {
    if (s.phase !== "idle" && s.phase !== "running") return [s, []];
    return [
      {
        phase: "cancelled",
        runId: s.phase === "idle" ? null : s.runId,
        at,
        startedAt: s.startedAt,
        lastProgressAt: s.lastProgressAt,
        progressSeq: s.progressSeq,
      },
      [],
    ];
  }

  /**
   * Finish the run to `done`. Finishing is progress, so it bumps the watchdog.
   * A no-op on a settled or never-started run. PURE.
   */
  function finish(
    s: MonitoredRunState,
    at: number,
  ): readonly [MonitoredRunState, readonly never[]] {
    if (s.phase !== "running") return [s, []];
    return [{ ...bumpProgress(s, at), phase: "done" }, []];
  }

  /**
   * The safety alarm fired. The alarm armed against the CURRENT `progressSeq`
   * means no progress since → `failed { reason: "deadline" }`; an older seq is
   * a stale fire racing a re-arm → no-op. A no-op on a settled or `idle` run.
   * PURE — `msg.atMs` stamps the failure.
   */
  function onDeadline(
    s: MonitoredRunState,
    msg: MonitoredRunTimerMsg,
  ): readonly [MonitoredRunState, readonly never[]] {
    if (s.phase !== "running") return [s, []];
    if (msg.id !== safetyTimerId(s.runId, s.progressSeq)) return [s, []];
    return [
      { ...s, phase: "failed", failure: { reason: "deadline", at: msg.atMs } },
      [],
    ];
  }

  /**
   * Resume after a reload (cold wake). Re-seeds the watchdog clock to `at` — a
   * cold wake is not a no-progress wedge — and bumps `progressSeq` so the alarm
   * gets a fresh id. A no-op on a settled or never-started run. Emits no Cmd:
   * re-emitting the outstanding effect is the consumer's job. PURE.
   */
  function boot(
    s: MonitoredRunState,
    at: number,
  ): readonly [MonitoredRunState, readonly never[]] {
    if (s.phase !== "running") return [s, []];
    return [{ ...s, lastProgressAt: at, progressSeq: s.progressSeq + 1 }, []];
  }

  /**
   * The no-progress safety deadline, listed only while the run is live AND a
   * `deadlineMs` is configured. Keyed on `progressSeq`, so every progress event
   * retires the old alarm and arms a fresh one. An `idle` run arms nothing —
   * were it armed, it would fire at `0 + deadlineMs` and fail a run that never
   * began.
   */
  function deadlines(s: MonitoredRunState): readonly deadline.Sub[] {
    if (config.deadlineMs === undefined) return [];
    if (s.phase !== "running") return [];
    return [
      deadlineSub(
        safetyTimerId(s.runId, s.progressSeq),
        s.lastProgressAt + config.deadlineMs,
      ),
    ];
  }

  return {
    init,
    start,
    progress,
    cancel,
    finish,
    onDeadline,
    boot,
    deadlines,
  };
}
