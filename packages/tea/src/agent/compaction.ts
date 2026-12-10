/**
 * @demlik/tea/agent — the context-compaction seam.
 *
 * The opt-in transcript compaction policy: an agent without one never emits a
 * `compact_run` Cmd. This module owns the whole `$compact` vocabulary: the
 * reserved purpose, the summary schema, the consumer policy, and the dedicated
 * `compact_run` / `compact_ok` / `compact_err` Cmd + Msgs. The agent runs the
 * summarize call itself, with its own model.
 */

import type { Cmd } from "../index";
import type { MsgType } from "../protocol";
import type { LlmCall, LlmErr, LlmOk, Schema } from "./call";
import { schemaFromGuard } from "./schema";
import { isTurnUsage, type TurnUsage } from "./types";

/**
 * The reserved purpose the compaction round-trip runs under. Compaction
 * is a DEDICATED resilient LLM call (design B1), NOT one of the consumer's brain
 * purposes `P` — so it carries its own purpose literal, kept in the agent's
 * private `$`-namespace (the same reserved-namespace discipline `with-resilience`
 * uses) so it never collides with a consumer purpose. A consumer never names it.
 */
export type CompactionPurpose = "$compact";

/** The reserved compaction purpose's value — the single in-flight summarize call's key. */
export const COMPACTION_PURPOSE: CompactionPurpose = "$compact";

/**
 * The purpose→output map for the compaction LLM call — the single reserved
 * `$compact` purpose mapping to a {@link CompactionSummary}. Mirrors the brain
 * call's `O` map, scoped to the one compaction purpose, so the composed
 * `createLlmCall` parses the summarize output under the same structured-output
 * contract the brain call uses.
 */
export interface CompactionOutputs extends Record<CompactionPurpose, unknown> {
  readonly $compact: CompactionSummary;
}

/**
 * Narrow an unknown to a {@link CompactionSummary} — the runtime witness for the
 * compaction call's structured output. Checks the one load-bearing field
 * (`summary` is a string), and the reported `usage` and `model` when present.
 * PURE — allocates no Error.
 */
export function isCompactionSummary(
  value: unknown,
): value is CompactionSummary {
  if (value === null || typeof value !== "object") return false;
  const v = value as { summary?: unknown; usage?: unknown; model?: unknown };
  return (
    typeof v.summary === "string" &&
    (v.usage === undefined || isTurnUsage(v.usage)) &&
    (v.model === undefined || typeof v.model === "string")
  );
}

/**
 * The `Schema<CompactionSummary>` the compaction call binds — tea's own parse
 * target for the summarize round-trip (it OWNS the `$compact` purpose's output).
 * Throws on a non-summary (the zod-style `parse` contract the brain handler
 * relies on), so a malformed summary is a `compact_err` (errors are data), never
 * a corrupt fold-back.
 */
export const compactionSummarySchema: Schema<CompactionSummary> =
  schemaFromGuard(isCompactionSummary, "a CompactionSummary");

/**
 * The result a compaction round-trip produces — the model's summary of the
 * folded-away turns. Tea OWNS this shape (the `$compact` purpose's output): the
 * fold-back (`compact_ok`) writes `summary` into a synthetic head `AgentTurn`
 * (design A1), so a consumer's `loadMessages` reads it as a normal turn with no
 * watermark to learn. Generic-free — the summary is always plain text.
 */
export interface CompactionSummary {
  /** The model's summary of the folded-away (oldest) turns + their tool records. */
  readonly summary: string;
  /** The token usage the provider reported for the summarize call. Omit → none reported. */
  readonly usage?: TurnUsage;
  /** The model that wrote the summary, as the provider named it. Omit → not reported. */
  readonly model?: string;
}

/**
 * The "summarize the oldest N turns" effect Cmd — the compaction round-trip's
 * carrier. It mirrors the brain `resilient_run` Cmd's shape (a `key` + the
 * plain `LlmCall<CompactionPurpose>` input, no closures) but under the dedicated
 * `compact_run` discriminant so it routes to the agent's summarize cell, not the
 * brain one. The cell makes one attempt and returns `compact_ok` /
 * `compact_err`; the agent's reducer owns the retry.
 */
export type AgentCompactRunCmd = Cmd<typeof MsgType.CompactRun> & {
  readonly key: CompactionPurpose;
  /**
   * Which summarize call this is: the run, the turn it is for and the attempt.
   * The settle Msgs echo it, so a late summary is told from the one in flight.
   * Absent only in a run logged before calls had ids.
   */
  readonly id?: string;
  readonly input: LlmCall<CompactionPurpose>;
};

/** The compaction round-trip success settle Msg — carries the parsed {@link CompactionSummary}. */
export type AgentCompactOkMsg = {
  readonly _tag: typeof MsgType.CompactOk;
  readonly key: CompactionPurpose;
  /** The {@link AgentCompactRunCmd.id} of the call this settles. */
  readonly id?: string;
  readonly result: LlmOk<CompactionPurpose, CompactionOutputs>;
  readonly at: number;
};

/** The compaction round-trip failure settle Msg — carries the typed {@link LlmErr}. */
export type AgentCompactErrMsg = {
  readonly _tag: typeof MsgType.CompactErr;
  readonly key: CompactionPurpose;
  /** The {@link AgentCompactRunCmd.id} of the call this settles. */
  readonly id?: string;
  readonly error: LlmErr<CompactionPurpose>;
  readonly at: number;
};
