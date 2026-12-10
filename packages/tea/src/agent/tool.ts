/**
 * @demlik/tea/agent — `tool()` + `toolRouter()`: declare a tool once and derive
 * what a consumer used to hand-write twice — the `toolOf` mapping from a
 * model's `ToolCall` to an effect Cmd, and the interpret handler that runs it
 * and settles it.
 *
 * A tool is a `Cmd.define`d effect whose input is the model's call —
 * `{ callId, args }` — with the handler colocated on the constructor. The
 * router folds a set of them into one `toolOf` and one interpret table; the
 * handlers settle through the minted `<name>_ok` / `<name>_err` Msgs, errors as
 * `{ _tag }` data (ADR 0011). The agent folds those settles into the
 * conversation, so a consumer names nothing twice.
 */

import type { StandardSchemaV1 } from "@standard-schema/spec";
import { describeError } from "../describe-error";
import {
  type AnyCmdDef,
  Cmd,
  type CmdDef,
  type CmdOf,
  type CmdValue,
  type ErrOf,
  type Interpret,
  type MalformedResult,
  type OkOf,
  Outcome,
  type Settled,
  type Tagged,
  type TaggedError,
} from "../index";
import { rejectAll, unchecked } from "../internal/schema";
import { MsgType, type MsgTypeValue } from "../protocol";
import {
  assertDistinctCmdNames,
  type HandlerCtx,
  malformedResult,
  validateSync,
} from "../pure/core";
import type { ContentPart } from "./content";
import type { TaggedFailure, ToolCall, ToolOutcome } from "./types";

// ===========================================================================
// Reserved names — the agent's own Msg vocabulary a tool may not mint over.
// ===========================================================================

/**
 * The prefix a protocol discriminant was minted from: `resilient_run_ok` →
 * `resilient_run`, `compact_run` → `compact`. A tool named by that prefix would
 * mint the same `<name>_ok` / `<name>_err` the agent's reducer already owns.
 */
type SettlePrefixOf<T extends string> = T extends
  | `${infer P}_ok`
  | `${infer P}_err`
  | `${infer P}_run`
  ? P
  : never;

const REJECTED_TYPE = "tool_rejected";

/**
 * A tool name `tool()` refuses. A tool's name is its Cmd `_tag` — so
 * its interpret key — and the prefix of its settle Msgs, so every string
 * already spoken by the protocol is taken twice over: the settle prefixes
 * (`resilient_run`, `compact`) would overwrite the agent's own reducer
 * handlers through `toMachine`'s last-wins spread, and the discriminants
 * themselves (`compact_run`, `resilient_run`, …) would shadow the interpret
 * handler of that name. `resilient` is reserved as a Cmd prefix — the part
 * before `_run` in the brain Cmd `resilient_run` — not as a settle prefix: its
 * `resilient_ok` / `resilient_err` name nothing the agent settles. Both halves
 * derive from `MsgType`: a new entry there
 * reserves its name and its prefix with no second edit. The one name outside
 * the protocol is the router's own `tool_rejected`.
 */
export type ReservedToolName =
  | MsgTypeValue
  | SettlePrefixOf<MsgTypeValue>
  | typeof REJECTED_TYPE;

const SETTLE_SUFFIX = /_(?:ok|err|run)$/;

/** The runtime mirror of `ReservedToolName`, read off the same `MsgType`. */
const reservedToolNames: ReadonlySet<string> = new Set<string>([
  ...Object.values(MsgType),
  ...Object.values(MsgType).flatMap((t) => {
    const suffix = SETTLE_SUFFIX.exec(t);
    return suffix === null ? [] : [t.slice(0, suffix.index)];
  }),
  REJECTED_TYPE,
]);

/** Whether `name` is one a tool constructor refuses — the set `ReservedToolName` types. */
export function isReservedToolName(name: string): name is ReservedToolName {
  return reservedToolNames.has(name);
}

/**
 * Widens to `unknown` for a name outside the reserved set and to `never`
 * inside it, so `Name & NotReserved<Name>` is the name itself or
 * unconstructible. A widened `string` passes here — the runtime check in
 * `definedTool` is what catches a reserved name built from one.
 */
type NotReserved<Name extends string> = Name extends ReservedToolName
  ? never
  : unknown;

/** The spec fields every tool constructor shares. */
interface ToolSpec<Args, Ok> {
  readonly description: string;
  readonly input: StandardSchemaV1<unknown, Args>;
  readonly ok: StandardSchemaV1<unknown, Ok>;
  readonly content?: (result: Ok) => readonly ContentPart[];
}

/**
 * Build one tool definition from its spec, its declared tags and the cell that
 * runs a call. `E` is the WHOLE failure union the Cmd settles with, `thrown`
 * included: a cell that throws something other than a declared `{ _tag }`
 * settles `{ _tag: "thrown", message }`, never a rejection out of interpret.
 */
function definedTool<Name extends string, Args, Ok, E extends Tagged, Ctx>(
  name: Name,
  spec: ToolSpec<Args, Ok>,
  declaredTags: readonly string[],
  cell: (
    cmd: CmdValue<Name, ToolInput<Args>, Ok, E>,
    ctx: HandlerCtx<Ctx>,
  ) => Promise<Outcome<Ok, E>>,
): ToolDef<Name, Args, Ok, E, Ctx> {
  if (isReservedToolName(name)) {
    throw new Error(
      `tool: "${name}" is reserved — it is an agent-owned Msg prefix`,
    );
  }
  // The router parses `args` against `spec.input` before it builds the Cmd,
  // so the Cmd's own input schema only names the type. `Cmd.define` types its
  // failures off the tag list alone; `E` is the richer union the constructor declared
  // over those same tags, so the def is read at that type.
  const def = Cmd.define(name, {
    input: unchecked<ToolInput<Args>>(),
    ok: spec.ok,
    err: [...declaredTags, "thrown"],
  }) as unknown as CmdDef<Name, ToolInput<Args>, Ok, E>;
  const declared = new Set<string>(declaredTags);
  const asDeclared = (thrown: unknown): E =>
    (isTagged(thrown) && declared.has(thrown._tag)
      ? thrown
      : { _tag: "thrown", message: describeError(thrown) }) as E;
  // A throw is data here, not a contract breach: `thrown` is one of the tool's
  // declared tags, so the engine mints it into `<name>_err` like any other.
  const interpret = async (
    cmd: CmdValue<Name, ToolInput<Args>, Ok, E>,
    ctx: HandlerCtx<Ctx>,
  ): Promise<Outcome<Ok, E>> => {
    try {
      return await cell(cmd, ctx);
    } catch (thrown) {
      return Outcome.err(asDeclared(thrown));
    }
  };
  return Object.assign(def, {
    description: spec.description,
    args: spec.input,
    content: spec.content ?? null,
    interpret,
  });
}

function isTagged(value: unknown): value is Tagged {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { _tag?: unknown })._tag === "string"
  );
}

// ===========================================================================
// tool() — one declaration: the Cmd, its channels, and the handler.
// ===========================================================================

/**
 * The input a tool Cmd carries: the model's `callId` (the ledger's identity the
 * settle folds back on) and the `args` already parsed against the tool's
 * `input` schema — the boundary parses, the handler trusts.
 *
 * `id` names the turn the call was asked in, by run and turn. The agent writes
 * it on every Cmd it issues and the settle Msg carries the Cmd back, so the
 * agent can tell an answer to this turn's call from an answer to an earlier
 * turn's call that has the same `callId`. A model may reuse a `callId` across
 * turns, so `callId` alone does not say which. The agent always sets it, and an
 * agent run takes no tool answer whose Cmd carries none: it is addressed to no
 * turn, so it is dropped as an answer for another run is. The type leaves it
 * optional because a router can be used without an agent, and its Cmds then
 * name no turn.
 */
export type ToolInput<Args> = {
  readonly callId: string;
  readonly id?: string;
  readonly args: Args;
};

/**
 * The typed success constructor a handler receives: `ok(value)` with `Ok`
 * fixed to what the `ok` schema parses, so a value of the wrong shape is
 * refused where it is written.
 */
export type ToolOk<Ok, E extends Tagged> = (value: Ok) => Outcome<Ok, E>;

/**
 * The typed failure constructor a handler receives: `fail({ _tag })` with `E`
 * fixed to the declared tags, so the literal is checked against them where it
 * is written. (A bare `{ _tag: "x" }` built elsewhere infers `_tag: string`
 * and cannot be — the parameter type is what keeps it literal.)
 */
export type ToolFail<Ok, E extends Tagged> = (error: E) => Outcome<Ok, E>;

/**
 * The two constructors a handler is handed, one per channel — `ok` for the
 * value the `ok` schema parses, `fail` for a declared `{ _tag }`. Both build
 * the core's `Outcome` record (ADR 0021).
 */
export type ToolConstructors<Ok, E extends Tagged> = {
  readonly ok: ToolOk<Ok, E>;
  readonly fail: ToolFail<Ok, E>;
};

/**
 * A tool's handler: the parsed `args`, the plain `ctx` the host handed `run`,
 * and the typed `{ ok, fail }`, to an outcome over the declared channels — `Ok`
 * is what the `ok` schema parses, `E` the declared `_tag` union. An undeclared
 * tag does not compile. `Ctx` is whatever the handler annotates its `ctx`
 * parameter with; tea does no dependency injection (ADR 0020).
 */
export type ToolHandler<Args, Ok, E extends Tagged, Ctx> = (
  args: Args,
  ctx: HandlerCtx<Ctx>,
  settle: ToolConstructors<Ok, E>,
) => Promise<Outcome<Ok, E>>;

/**
 * What `tool()` returns: the `Cmd.define`d constructor (so `Settled<typeof t>`
 * / `CmdOf<typeof t>` read it like any def) plus the colocated `interpret` handler,
 * the bare `args` schema the router parses a call against, and the
 * `description` a provider adapter declares to the model beside that schema.
 * `E` is the full failure union the Cmd settles with — the declared tags plus
 * `thrown`. `Ctx` is the ctx the colocated handler reads — a fact about the
 * handler, never about the Cmd it builds (ADR 0020).
 */
export type ToolDef<
  Name extends string,
  Args,
  Ok,
  E extends Tagged,
  Ctx,
> = CmdDef<Name, ToolInput<Args>, Ok, E> & {
  readonly description: string;
  readonly args: StandardSchemaV1<unknown, Args>;
  /**
   * The parts the model reads for an `ok` result, or `null` when the tool
   * declared no `content` and the model reads the result as data.
   */
  readonly content: ((result: Ok) => readonly ContentPart[]) | null;
  /**
   * The colocated handler, as an interpret cell: it returns the tool's
   * outcome, and the engine mints `<name>_ok` / `<name>_err` from it.
   */
  readonly interpret: (
    cmd: CmdValue<Name, ToolInput<Args>, Ok, E>,
    ctx: HandlerCtx<Ctx>,
  ) => Promise<Outcome<Ok, E>>;
  /** Phantom — the ctx the handler reads. Never assigned. */
  readonly __ctx?: Ctx;
};

/** The declaration-erased view the router reads. */
export type AnyToolDef = AnyCmdDef & {
  readonly description: string;
  readonly args: StandardSchemaV1;
  readonly content: ((result: never) => readonly ContentPart[]) | null;
  readonly interpret: (cmd: never, ctx: never) => Promise<unknown>;
};

/**
 * Declare one tool the model may call — its name, the schemas for its arguments
 * and result, the failures it may return and the handler that runs it — and get
 * back a `Cmd<T, Ok, E>` definition, whose `Ok` is what `ok` parses and whose `E`
 * is the `err` tag union, that you pass to `toolRouter` or `defineAgent`.
 *
 * So a tool's two declared channels ARE the kernel's two typed effect channels
 * (ADR 0014), spelled in schemas rather than in type parameters: a settled
 * failure keeps its `_tag` into the conversation, so a reducer switching over
 * `err`'s tags is exhaustive and an unhandled one is a compile error.
 *
 * `name` is the name the model calls it
 * by; `description` is the model-facing sentence — the one place it lives — a
 * provider adapter declares to the model beside the schema (Anthropic
 * `description`, OpenAI `function.description`) so the model can tell when to
 * call the tool, read off `def.description`, never off the `input` schema;
 * `input` parses the model's `args`; `ok` parses the handler's value at the
 * edge; `err` is the `_tag` list the handler may fail with. The handler reads
 * its services off the plain `ctx` `run` was handed — annotate its `ctx`
 * parameter and `defineAgent` asks for that ctx at `run`. The handler returns
 * one of the two constructors it is handed — `ok(value)` or the typed `fail({ _tag })`; a
 * throw settles `<name>_err` — with the thrown `_tag` when it is a declared
 * one, else as `{ _tag: "thrown", message }`.
 *
 * A `ReservedToolName` does not compile as `name`, and one that reaches here
 * as a widened `string` throws — the same declaration-bug refusal
 * `toolRouter` gives a name declared twice.
 *
 * To hand a job to another agent, call its `run(input)` inside the handler.
 */
export function tool<
  const Name extends string,
  Args,
  Ok,
  const Tags extends readonly string[],
  Ctx = unknown,
>(
  name: Name & NotReserved<Name>,
  spec: {
    readonly description: string;
    readonly input: StandardSchemaV1<unknown, Args>;
    readonly ok: StandardSchemaV1<unknown, Ok>;
    readonly err: Tags;
    /**
     * What the model SEES of an `ok` result, as content parts. A screenshot
     * tool whose result is `{ jpeg }` (base64) declares
     * `content: (r) => [{ type: "image", mediaType: "image/jpeg", source: { type: "base64", data: r.jpeg } }]`.
     * The parts ride on the `tool` message beside the outcome, so an adapter
     * sends them instead of stringifying the result. PURE: it runs on every
     * render, over the result as the `Store` hands it back, and never on a
     * failure. Omit → the model reads the outcome as data, as before.
     */
    readonly content?: (result: Ok) => readonly ContentPart[];
  },
  handler: ToolHandler<Args, Ok, TaggedError<Tags[number]>, Ctx>,
): ToolDef<Name, Args, Ok, TaggedError<Tags[number] | "thrown">, Ctx> {
  const settle: ToolConstructors<Ok, TaggedError<Tags[number]>> = {
    ok: Outcome.ok,
    fail: Outcome.err,
  };
  return definedTool<Name, Args, Ok, TaggedError<Tags[number] | "thrown">, Ctx>(
    name,
    spec,
    spec.err,
    (cmd, ctx) => handler(cmd.args, ctx, settle),
  );
}

// ===========================================================================
// toolRouter() — the set: one toolOf, one interpret table, one fold.
// ===========================================================================

/**
 * A call the router could not hand to a tool: the model named a tool nobody
 * declared, or its `args` failed the tool's `input` schema. `toolOf` is total —
 * it never throws inside the reducer — so the refusal rides its own Cmd and
 * settles `tool_rejected_err`, which the loop folds like any tool failure.
 */
export type ToolRejection =
  | { readonly _tag: "unknown_tool"; readonly name: string }
  | {
      readonly _tag: "malformed_args";
      readonly name: string;
      readonly issues: ReadonlyArray<{
        readonly path: string;
        readonly message: string;
      }>;
    };

const rejected = Cmd.define(REJECTED_TYPE, {
  input: unchecked<{
    readonly callId: string;
    readonly id?: string;
    readonly error: ToolRejection;
  }>(),
  ok: rejectAll,
  err: ["unknown_tool", "malformed_args"],
});

/** The Cmd `tool_rejected` builds — the router-owned variant of `ToolCmd`. */
export type ToolRejectedCmd = CmdOf<typeof rejected>;

/** The Cmd union a router's `toolOf` produces. */
export type ToolCmd<T extends AnyToolDef> = CmdOf<T> | ToolRejectedCmd;

/** The ctx one tool's handler reads; `unknown` for a handler that reads none. */
type ToolCtxOf<T> = T extends { readonly __ctx?: infer Ctx } ? Ctx : unknown;

type UnionToIntersection<U> = (
  U extends unknown
    ? (u: U) => void
    : never
) extends (u: infer I) => void
  ? I
  : never;

// `unknown` absorbs a union (`{ kb } | unknown` is `unknown`), so each tool's
// ctx is boxed first and the "reads nothing" arms dropped before intersecting.
type ToolCtxBoxed<T> = T extends unknown ? [ToolCtxOf<T>] : never;
type KnownToolCtx<B> = B extends [infer Ctx]
  ? unknown extends Ctx
    ? never
    : Ctx
  : never;

/**
 * The ctx a tool set's handlers read, intersected — what `run` asks the host
 * for once the tools are wired into a machine. A tool whose handler reads
 * nothing leaves its siblings' demand intact.
 */
export type ToolsCtx<T extends AnyToolDef> = UnionToIntersection<
  KnownToolCtx<ToolCtxBoxed<T>>
>;

/** The settled Msg union a router's handlers return — folded by the agent. */
export type ToolMsg<T extends AnyToolDef> =
  | Settled<T>
  | Settled<typeof rejected>;

/** The union of every tool's `ok` value — what a conversation's tool records carry. */
export type ToolResult<T extends AnyToolDef> = OkOf<T>;

/**
 * Every failure a router over `T` can settle with — the union `outcomeOf`'s
 * error arm is typed from. Three sources, and a consumer branching on `_tag`
 * meets all of them: each tool's DECLARED tags plus the `thrown` `tool()`
 * appends (`ErrOf<T>`), the kernel's `malformed_result` (a handler returned a
 * value its own `ok` schema rejects), and the router's own `unknown_tool` /
 * `malformed_args` rejections.
 */
export type ToolError<T extends AnyToolDef> =
  | ErrOf<T>
  | MalformedResult
  | ToolRejection;

/**
 * The error outcome a router over `T` produces: `{ kind: "error", _tag,
 * …payload, reason }`, discriminable on `_tag` over {@link ToolError}. This is
 * what `defineAgent`'s `onToolError` hands the consumer.
 */
export type ToolFailureOf<T extends AnyToolDef> = TaggedFailure<ToolError<T>>;

/**
 * One settled tool, read back off a `ToolMsg` by `outcomeOf`. `id` is the turn
 * id the Cmd carried (see {@link ToolInput}), absent when the Cmd named none.
 */
export type ToolSettlement<R, E extends Tagged = Tagged> = {
  readonly callId: string;
  readonly id?: string;
  readonly outcome:
    | { readonly kind: "ok"; readonly result: R }
    | TaggedFailure<E>;
};

/**
 * What `toolRouter()` returns: the derived `toolOf` the agent maps a model's
 * call with, the interpret table it merges, the defs it puts on
 * `Machine.cmds`, and the one reader that turns a settled Msg back into the
 * conversation's `ToolOutcome`.
 */
export interface ToolRouter<T extends AnyToolDef> {
  /** Every def the router settles through — hand to `Machine.cmds`. */
  readonly defs: readonly AnyCmdDef[];
  /**
   * Maps a model's call to the tool's Cmd: total, pure, parses `args` at the
   * edge. `id`, when given, is written on the Cmd ({@link ToolInput}).
   */
  readonly toolOf: (call: ToolCall, id?: string) => ToolCmd<T>;
  /** One interpret handler per tool plus the `tool_rejected` handler. */
  readonly interpret: Interpret<ToolMsg<T>, ToolCmd<T>, ToolsCtx<T>>;
  /**
   * The parts the model reads for one settled call: the called tool's
   * `content` over an `ok` result. `null` for a failure, for a tool that
   * declared no `content`, and for a call no tool answers. PURE.
   */
  readonly partsOf: (
    call: ToolCall,
    outcome: ToolOutcome<unknown>,
  ) => readonly ContentPart[] | null;
  /**
   * Read a settled tool off a Msg: `null` when the Msg is not one of this
   * router's `<name>_ok` / `<name>_err`. The one place a `{ _tag }` failure is
   * rendered to the `reason` string the conversation carries — and the tag and
   * its payload ride beside that rendering, never instead of it (#115).
   */
  readonly outcomeOf: (msg: {
    readonly _tag: string;
  }) => ToolSettlement<ToolResult<T>, ToolError<T>> | null;
}

/**
 * Fold a set of `tool()`s into one router — pass it the tools, get back the
 * lookup the agent needs, the handlers it merges, and a reader that turns a
 * settled message back into a plain outcome.
 *
 * Two tools with one name is a declaration bug, refused here with
 * `CmdNameCollisionError` rather than by a silent last-wins map.
 */
export function toolRouter<T extends AnyToolDef>(
  tools: readonly T[],
): ToolRouter<T> {
  assertDistinctCmdNames(tools);
  const byName = new Map(tools.map((t) => [t.cmdType, t]));
  const defs: readonly AnyCmdDef[] = [...tools, rejected];
  const okTypes = new Map(defs.map((d) => [d.okType, d]));
  const errTypes = new Map(defs.map((d) => [d.errType, d]));

  const toolOf = (call: ToolCall, id?: string): ToolCmd<T> => {
    const named = id === undefined ? {} : { id };
    const t = byName.get(call.name);
    if (t === undefined) {
      return rejected({
        callId: call.callId,
        ...named,
        error: { _tag: "unknown_tool", name: call.name },
      });
    }
    const parsed = validateSync(
      t.args,
      call.args,
      `the "${call.name}" tool's input schema`,
    );
    if (parsed.issues !== undefined) {
      return rejected({
        callId: call.callId,
        ...named,
        error: {
          _tag: "malformed_args",
          name: call.name,
          issues: malformedResult(parsed.issues).issues,
        },
      });
    }
    // `t` is the def the name resolved to, so its constructor builds exactly
    // the `CmdOf<T>` arm for that name; `AnyToolDef` erases the call signature.
    const build = t as unknown as (input: ToolInput<unknown>) => CmdOf<T>;
    return build({ callId: call.callId, ...named, args: parsed.value });
  };

  const handlers: Record<string, unknown> = {
    [rejected.cmdType]: async (cmd: ToolRejectedCmd) => Outcome.err(cmd.error),
  };
  for (const t of tools) handlers[t.cmdType] = t.interpret;
  // Each handler is the def's own typed `interpret`, keyed by the `_tag` it
  // builds; the record is assembled per name, which the mapped type cannot see.
  const interpret = handlers as unknown as Interpret<
    ToolMsg<T>,
    ToolCmd<T>,
    ToolsCtx<T>
  >;

  const outcomeOf = (msg: {
    readonly _tag: string;
  }): ToolSettlement<ToolResult<T>, ToolError<T>> | null => {
    if (okTypes.has(msg._tag)) {
      const ok = msg as unknown as SettledShape<ToolResult<T>>;
      return {
        callId: ok.cmd.callId,
        ...idOf(ok.cmd),
        outcome: { kind: "ok", result: ok.value },
      };
    }
    if (errTypes.has(msg._tag)) {
      const err = msg as unknown as SettledShape<ToolResult<T>>;
      return {
        callId: err.cmd.callId,
        ...idOf(err.cmd),
        // The tag and its payload spread FIRST, so `kind` and `reason` are
        // written over anything a payload field of those names carries: the
        // discriminant and the model's channel are the router's to state, and a
        // tool that fails with `{ _tag, kind: "ok" }` must not be able to say
        // otherwise.
        outcome: {
          ...err.error,
          reason: toolErrorReason(err.error),
          kind: "error",
        } as TaggedFailure<ToolError<T>>,
      };
    }
    return null;
  };

  const partsOf = (
    call: ToolCall,
    outcome: ToolOutcome<unknown>,
  ): readonly ContentPart[] | null => {
    const content = byName.get(call.name)?.content ?? null;
    if (content === null || outcome.kind !== "ok") return null;
    // The result settled through this tool's own `ok` schema, so it is the
    // `Ok` the projection was declared over; `AnyToolDef` erases it to `never`.
    return (content as (result: unknown) => readonly ContentPart[])(
      outcome.result,
    );
  };

  return { defs, toolOf, interpret, outcomeOf, partsOf };
}

// The two settled arms share one shape once the `_tag` has been matched
// against the router's own def; `value` / `error` are read per arm.
type SettledShape<R> = {
  readonly cmd: { readonly callId: string; readonly id?: string };
  readonly value: R;
  readonly error: Tagged;
};

/** The Cmd's turn id as a settlement field, left off when the Cmd has none. */
function idOf(cmd: { readonly id?: string }): { readonly id?: string } {
  return cmd.id === undefined ? {} : { id: cmd.id };
}

/**
 * Turn a tool failure into the human-readable reason string the conversation
 * carries — pass the `{ _tag, ...detail }` a tool failed with, get the tag
 * followed by any remaining detail as JSON.
 *
 * The
 * model reads this next turn, so the data survives the rendering intact.
 */
export function toolErrorReason(error: Tagged): string {
  const { _tag, ...detail } = error;
  return Object.keys(detail).length === 0
    ? _tag
    : `${_tag} ${JSON.stringify(detail)}`;
}
