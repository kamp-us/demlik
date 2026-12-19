/**
 * @kampus/tea/agent — the model call.
 *
 * What the agent sends the model (`LlmCall`), what it takes back (`LlmOk` /
 * `LlmErr`), and the run Cmd the brain handler answers. The slice that tracks a
 * call from `running` through its retries to `succeeded` or `failed` is
 * `internal/call-slice`, shared with the Jev ask. The agent keeps two of them,
 * each on its own field of the Model so one's backoff never touches the other's:
 * the brain call (key `act`) and the summarize call (key `$compact`). Both are
 * keyed by their `purpose`.
 *
 * Everything here is pure data in, pure data out. The slice's verbs emit no Cmd:
 * the caller builds the one it wants (`brainRun` for the brain, `compact_run`
 * for the summarize call) from the `key` and `input` the verb hands back. The
 * retry's jitter is drawn from the run id, the call's key and the attempt
 * number, never from `Math.random`, so replaying a log computes the same
 * `retryAtMs` the run did.
 */

import { describeError } from "../describe-error";
import {
  Cmd,
  type CmdOf,
  type MalformedResult,
  type TaggedError,
} from "../index";
import { unchecked } from "../internal/schema";
import { MsgType } from "../protocol";
import type { AgentTurn } from "./types";

// ===========================================================================
// The structured-output schema contract.
// ===========================================================================

/**
 * The minimal structured-output schema contract: `parse(unknown) => T`, the
 * zod-style call the brain handler uses to validate the model's output before it
 * settles `resilient_run_ok`. A throwing `parse` (the zod contract on invalid
 * input) becomes a `port_rejected` outcome — a parse failure is a failure,
 * never a silent pass. Structural so a real `z.ZodType<T>` satisfies it
 * without an import.
 */
export interface Schema<T> {
  /** Validate + narrow `value` to `T`, or throw on mismatch (the zod contract). */
  parse(value: unknown): T;
}

// ===========================================================================
// The request / response shapes the call speaks.
// ===========================================================================

/**
 * One model call request, carried on the run Cmd as plain data — no closures,
 * so it survives persistence and replay. Purpose-discriminated: a `purpose`
 * naming what the call is for, and the opaque per-purpose `payload` the
 * handler's model reads.
 *
 * `key` is the `purpose`, so one in-flight call per purpose is tracked on the
 * slice.
 */
export interface LlmCall<P extends string> {
  /** What the call is for, such as `act` or `$compact` — also the call's key on the slice. */
  readonly purpose: P;
  /** The per-purpose prompt payload the model reads. Opaque to the agent. */
  readonly payload: unknown;
}

/** The parsed, typed success carried on `resilient_run_ok`, tagged with its purpose. */
export interface LlmOk<P extends string, O extends Record<P, unknown>> {
  readonly key: string;
  readonly purpose: P;
  readonly output: O[P];
}

/** The typed failure variant — every failure path surfaces this, tagged by purpose. */
export interface LlmErr<P extends string> {
  readonly key: string;
  readonly purpose: P;
  /** A human-readable cause (model throw, retry-exhaustion, or schema parse). */
  readonly reason: string;
  /** The original error, carried untouched for the consumer to inspect. */
  readonly error: unknown;
  /**
   * A low-cardinality class of the failure — what a trace writes as
   * `error.type`: `deadline_exceeded`, `malformed_result` (the model answered
   * something that is not a turn or a summary), the provider's HTTP status or
   * error code when the thrown error carries one (`529`, `ECONNRESET`), the
   * thrown error's class name when it is not a bare `Error`, and `_OTHER`
   * otherwise. Written where the failure is caught, because the cause does not
   * survive the log. Absent on a failure logged before it existed; read it as
   * `_OTHER`.
   */
  readonly type?: string;
}

/**
 * The {@link LlmErr.type} of a thrown `cause`: its HTTP `status`, else its
 * string `code`, else its class name when that says more than `Error`, else
 * `_OTHER` — the OpenTelemetry fallback value. PURE.
 */
export function errorTypeOf(cause: unknown): string {
  if (cause !== null && typeof cause === "object") {
    const c = cause as { status?: unknown; code?: unknown; name?: unknown };
    if (typeof c.status === "number" && Number.isInteger(c.status)) {
      return String(c.status);
    }
    if (typeof c.code === "string" && c.code !== "") return c.code;
    if (
      cause instanceof Error &&
      typeof c.name === "string" &&
      c.name !== "" &&
      c.name !== "Error"
    ) {
      return c.name;
    }
  }
  return OTHER_ERROR;
}

/** The `error.type` a failure gets when nothing names its class. */
export const OTHER_ERROR = "_OTHER";

/**
 * The identity of one model call: the run, the conversation turn the call is
 * for, the call's `key` and how many failures of it came before this attempt.
 * The agent writes it on the run Cmd, and the settle Msg carries that Cmd back,
 * so the Msg says which call it answers. Two calls of a run never share one: a
 * turn is answered once, and a retry is a new attempt.
 */
export function callIdOf(
  runId: string,
  turn: number,
  key: string,
  attempt: number,
): string {
  return `${runId}:${turn}:${key}:${attempt}`;
}

/**
 * The identity of one turn's batch of tool calls: the run and the turn the model
 * asked for them in. The agent writes it on every tool Cmd it issues, and the
 * settle Msg carries the Cmd back. A model may reuse a call id from one turn to
 * the next, so the id a model names a call by cannot tell this turn's call from
 * an earlier turn's of the same name; the batch can. Distinct from every
 * {@link callIdOf}, whose fourth part is an attempt number.
 */
export function toolBatchIdOf(runId: string, turn: number): string {
  return `${runId}:${turn}:tools`;
}

/**
 * The Cmd with its prompt left out: the Cmd a settled Msg carries and the Cmd a
 * durable log keeps while the call is owed. Both hold the request once, as the
 * run's State, and never again.
 */
function withoutPayload<C extends { readonly input: LlmCall<string> }>(
  cmd: C,
): C {
  return { ...cmd, input: { ...cmd.input, payload: null } };
}

/**
 * The run Cmd's definition: "run the model call for `key` with `input`". It is
 * `Cmd.define`d, so the handler returns an outcome and the engine mints
 * `resilient_run_ok` / `resilient_run_err` from it (ADR 0021). Its `settledCmd`
 * drops the prompt from the Cmd the settle Msg carries: the request is already
 * built from the State, and a log holds it once (#354).
 *
 * `requestOf` makes the log hold the owed Cmd the same way (ADR 0050): the log
 * keeps the Cmd without its prompt, and a run hands the handler the Cmd with the
 * request `requestOf` builds from the State, or no Cmd at all when `requestOf`
 * answers `null` because the State is no longer waiting on that call. A Cmd
 * written with its prompt (an older log) is handed out as written. Without
 * `requestOf` the log keeps the Cmd whole.
 *
 * `id` is the call's {@link callIdOf}. The agent always sets it and the settle
 * keeps it. The machine drops a settle whose Cmd lacks an id, which can occur
 * in hand-built Msgs or older logs.
 */
function runCmdDef<P extends string, R>(
  requestOf?: (state: unknown, id: string | undefined) => LlmCall<P> | null,
) {
  return Cmd.define(MsgType.ResilientRun, {
    input: unchecked<{
      readonly key: string;
      readonly id?: string;
      readonly input: LlmCall<P>;
    }>(),
    ok: unchecked<R>(),
    err: ["port_rejected", "deadline_exceeded"],
    settledCmd: (cmd) => withoutPayload(cmd),
    loggedCmd: {
      keep: (cmd) => (requestOf === undefined ? cmd : withoutPayload(cmd)),
      restore: (kept, state) => {
        if (requestOf === undefined || kept.input.payload !== null) return kept;
        const input = requestOf(state, kept.id);
        return input === null ? null : { ...kept, input };
      },
    },
  });
}

/** The effect Cmd the agent emits for a model call: run it for `key` with `input`. */
export type LlmRunCmd<P extends string> = CmdOf<
  ReturnType<typeof runCmdDef<P, unknown>>
>;

/** The success Msg the engine mints, with the parsed `LlmOk`. */
export type LlmSucceedMsg<P extends string, O extends Record<P, unknown>> = {
  readonly _tag: typeof MsgType.ResilientOk;
  readonly cmd: LlmRunCmd<P>;
  readonly value: LlmOk<P, O>;
  readonly at: number;
};

/**
 * The failure Msg the engine mints. Its `error` is the handler's `port_rejected`
 * with the raw failure on `cause`; read it as the typed {@link LlmErr} with
 * {@link errOf}.
 */
export type LlmFailMsg<P extends string> = {
  readonly _tag: typeof MsgType.ResilientErr;
  readonly cmd: LlmRunCmd<P>;
  readonly error:
    | TaggedError<"port_rejected" | "deadline_exceeded">
    | MalformedResult;
  readonly at: number;
};

/** The one brain call's output, keyed by its purpose. */
export type BrainOutputs = { readonly act: AgentTurn };

/** The brain call's run Cmd definition — list it in the machine's `cmds`. */
export const brainRun = runCmdDef<"act", LlmOk<"act", BrainOutputs>>();

/**
 * {@link brainRun} for an agent whose State holds what the prompt is built from:
 * a durable log keeps its owed brain Cmds without the prompt, and `requestOf`
 * builds the request again from the State when the run hands the Cmd out.
 * `requestOf(state, id)` answers `null` unless the State is waiting on the call
 * `id`.
 */
export const brainRunFrom = (
  requestOf: (state: unknown, id: string | undefined) => LlmCall<"act"> | null,
) => runCmdDef<"act", LlmOk<"act", BrainOutputs>>(requestOf);

/**
 * Read a settled failure as the typed {@link LlmErr}: the call's key and purpose
 * off the run Cmd, and the handler's `cause` (or the whole error, when the
 * handler returned no `cause`).
 *
 * The `reason` is the text the handler wrote beside the cause when it caught the
 * failure. The cause itself is only as good as the log it travels in: an `Error`
 * is `{}` once it has been through JSON, and describing that would read
 * "[object Object]" on replay. A Msg logged before the handler wrote a reason
 * has none, and its reason is described from the cause as before. PURE.
 */
export function errOf<P extends string>(msg: LlmFailMsg<P>): LlmErr<P> {
  const error = msg.error;
  const cause = "cause" in error ? error.cause : error;
  const written = "reason" in error ? error.reason : undefined;
  const type =
    error._tag === "port_rejected"
      ? typeof error.type === "string"
        ? error.type
        : OTHER_ERROR
      : error._tag;
  return {
    key: msg.cmd.key,
    purpose: msg.cmd.input.purpose,
    reason: typeof written === "string" ? written : describeError(cause),
    error: cause,
    type,
  };
}
