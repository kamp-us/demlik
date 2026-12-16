/**
 * @demlik/tea — pure-core leaf (ADR 0006).
 *
 * This is the runtime-free pure core of the substrate. It holds the
 * client-prediction fold seam (`foldMsgs`), the form reader
 * (`formOf`/`detectUpdateForm`), and the pure type vocabulary (`Machine`,
 * `Reducer`, `Transitions`, `Cmd`, `Sub`, `Port`, …).
 *
 * **Dependency direction (the actual decoupling):** this module imports
 * NOTHING from the runtime — no `run`/host/`Store`. The
 * runtime (`run`, the host, interpret, `Store`, subscribe — all in
 * `../index.ts`) imports *from* here; never the reverse. The root entry
 * re-exports this surface through `./index.ts`, and
 * `pure/import-graph.test.ts` is the regression fence asserting the pure
 * entrypoint's import graph never reaches `run`.
 *
 * The one external name it reaches for is the Standard Schema TYPE surface
 * (`import type` from `@standard-schema/spec`), erased at compile time —
 * `Cmd.define` accepts any Standard Schema (zod, Effect Schema through
 * `Schema.toStandardSchemaV1`, …), and it imports no schema library.
 */

import type { StandardSchemaV1 } from "@standard-schema/spec";

// === Dev-mode invariant enforcement ===
//
// Three runtime guards that catch TEA invariant violations during development.
// Dead-code-eliminated in production by any bundler that replaces
// `import.meta.env.DEV` (Vite) or `process.env.NODE_ENV` (webpack/esbuild).
//
// 1. deepFreeze(state) before passing to update — catches mutation
// 2. Thenable check on return value — catches async update
// 3. Walk cmd fields for function types — catches closures-as-data
//
// These enforce invariants 1 and 2 at runtime where the type system cannot.
export const __DEV__: boolean = (() => {
  try {
    const meta = import.meta as unknown as { env?: { DEV?: boolean } };
    if (meta.env?.DEV !== undefined) {
      return meta.env.DEV;
    }
  } catch {
    // import.meta not available (Node CJS, service workers)
  }
  try {
    return (
      typeof process !== "undefined" && process.env?.NODE_ENV !== "production"
    );
  } catch {
    return false;
  }
})();

export function deepFreeze<T>(obj: T, seen?: WeakSet<object>): T {
  if (obj === null || typeof obj !== "object") return obj;
  if (Object.isFrozen(obj)) return obj;
  const proto = Object.getPrototypeOf(obj);
  if (proto !== Object.prototype && proto !== Array.prototype && proto !== null)
    return obj;
  const visited = seen ?? new WeakSet();
  if (visited.has(obj as object)) return obj;
  visited.add(obj as object);
  Object.freeze(obj);
  for (const v of Object.values(obj as Record<string, unknown>))
    deepFreeze(v, visited);
  return obj;
}

export function hasFunctionValues(obj: unknown): string | null {
  if (obj === null || typeof obj !== "object") return null;
  for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
    if (typeof value === "function") return key;
  }
  return null;
}

export function assertPureResult(result: unknown, msgType: string): void {
  if (result && typeof (result as { then?: unknown }).then === "function") {
    throw new Error(
      `@demlik/tea: update cell "${msgType}" returned a Promise. ` +
        `update must be synchronous. Move async work to interpret.`,
    );
  }
  if (
    !Array.isArray(result) ||
    result.length < 2 ||
    !Array.isArray(result[1])
  ) {
    throw new Error(
      `@demlik/tea: update cell "${msgType}" returned a non-tuple. ` +
        `Expected [State, Cmd[]], got ${typeof result}.`,
    );
  }
  const cmds = result[1] as readonly { _tag: string }[];
  for (const cmd of cmds) {
    const fnField = hasFunctionValues(cmd);
    if (fnField !== null) {
      throw new Error(
        `@demlik/tea: Cmd "${cmd._tag}" has function field "${fnField}". ` +
          `Cmds must be plain data, not closures.`,
      );
    }
  }
}

/**
 * Drop one `key` from a `Record` immutably — returns a new record with `key`
 * omitted, leaving the input untouched. The immutable-record-key-drop the L2
 * resilience bricks reach for whenever a settled/restarted call must forget its
 * per-key bookkeeping (a retry counter, a parked input). A plain
 * object-rest spread, lifted here so its callers share one definition instead
 * of open-coding `const { [key]: _drop, ...rest } = rec` at each site.
 */
export function without<V>(
  rec: Readonly<Record<string, V>>,
  key: string,
): Readonly<Record<string, V>> {
  const { [key]: _dropped, ...rest } = rec;
  return rest;
}

// === Cmd: tagged-union, one-shot effect ===
//
// `Ok` and `E` are carried as PHANTOM type parameters (ADR 0014): the runtime
// value stays `{ readonly _tag: T }` — JSON-plain, hashable, replayable — and
// the two channels ride on optional fields that are never assigned, exactly as
// `Port.__t` carries its `T`.
//
//   - `Ok` — the value this Cmd settles with on success. Defaults to `unknown`.
//   - `E` — the `_tag` union this Cmd can settle with (`{ _tag: "timeout" } |
//     …`). A reducer's `_err` cell reads it, so a new failure mode is a compile
//     error at the cell, not a runtime surprise. Defaults to `unknown`, the
//     "untyped" reading every hand-written battery Cmd has today.
//
// A Cmd names no requirements (ADR 0020): which services run it is a fact
// about the handler that interprets it, not about the journaled Cmd.
//
// Both channels are named by `Cmd.define`; a Cmd literal never spells them.
// The phantoms are optional, so a `{ _tag }` literal still satisfies `Cmd`.
/**
 * A tagged-union, one-shot effect — JSON-plain, hashable, replayable.
 *
 * `T` is the tag. `Ok` and `E` are phantom type parameters (ADR 0014): `Ok` is
 * the value this Cmd settles with, and `E` is the `_tag` union it can fail
 * with. A Cmd carries no requirements (ADR 0020) — its handler gets its
 * services from the plain `ctx` handed to `run`.
 */
export type Cmd<T extends string = string, Ok = unknown, E = unknown> = {
  readonly _tag: T;
  /** Phantom — the value this Cmd settles with. Never assigned. */
  readonly __ok?: Ok;
  /** Phantom — the `_tag` union this Cmd can settle with. Never assigned. */
  readonly __e?: E;
};

/** The `E` union one Cmd can settle with; `unknown` for an untyped Cmd. */
export type ErrorsOf<C> = C extends { readonly __e?: infer E } ? E : unknown;

// === Outcome: what a `Cmd.define`d handler returns (ADR 0021) ===
//
// A handler reports whether the work succeeded and with what; the ENGINE turns
// that into the Cmd's `<name>_ok` / `<name>_err` Msg. The record is plain and
// tagged, so the core names no `Result` library and each engine converts its own
// native result into it at its edge.

/** The result a `Cmd.define`d handler returns: its value, or a declared failure. */
export type Outcome<Ok, E> =
  | { readonly _tag: "Ok"; readonly value: Ok }
  | { readonly _tag: "Err"; readonly error: E };

const owedBrand: unique symbol = Symbol("tea.owed");

/** A logged Cmd handed to an external owner without completing its delivery. */
export type Owed = { readonly _tag: "Owed"; readonly [owedBrand]: true };

const owedReturn: Owed = Object.freeze({
  _tag: "Owed",
  [owedBrand]: true as const,
});

/** End this logged invocation without a Msg or automatic delivery confirmation. */
export function owed(): Owed {
  return owedReturn;
}

/**
 * The two builders the Promise engine hands a `Cmd.define`d handler on its
 * ctx: `ok(value)` and `err({ _tag })`, with `err` typed to the def's declared
 * tags.
 */
export interface OutcomeHelpers<Ok, E> {
  readonly ok: (value: Ok) => Outcome<Ok, never>;
  readonly err: (error: E) => Outcome<never, E>;
}

/**
 * Build an {@link Outcome} outside a handler's helpers — in a test that calls a
 * handler directly, or in an adapter converting another result type.
 */
export const Outcome = {
  ok: <Ok>(value: Ok): Outcome<Ok, never> => ({ _tag: "Ok", value }),
  err: <E>(error: E): Outcome<never, E> => ({ _tag: "Err", error }),
} as const;

function isOutcome(value: unknown): value is Outcome<unknown, unknown> {
  if (typeof value !== "object" || value === null) return false;
  const tag = (value as { _tag?: unknown })._tag;
  return (
    (tag === "Ok" && "value" in value) || (tag === "Err" && "error" in value)
  );
}

// === Cmd.define: the typed Cmd constructor (ADR 0014 §1, 0015 §1, 0021) ===
//
// "Types on the constructor, data in the record." A Cmd built by hand carries
// no `Ok` and no `E`; one built by `Cmd.define` carries both, and the minted
// settled Msgs (`<name>_ok` / `<name>_err`) are derived from the same
// declaration — so the reducer, the interpret handler and the runtime edge all
// read ONE source for what this effect can produce.
//
// Everything a constructor names is a TYPE or a SCHEMA; the value it returns is
// still the dead record `{ _tag, ...input }`. `input` and `ok` are Standard
// Schemas (https://standardschema.dev) — zod passes straight in, Effect Schema
// through `Schema.toStandardSchemaV1` — and `err` is the `_tag` list a handler
// may fail with.
//
// The failure union always carries one kernel tag beside the declared ones:
// `MalformedResult`, minted at the interpret edge when a handler's `Ok` value
// fails the `ok` schema. Invariant 8 (the boundary parses, the core trusts): a
// corrupt result becomes a typed `_err` the reducer already has a cell for, and
// never reaches Model.

/** The shape every settled failure has (ADR 0011): a plain `_tag` record. */
export type Tagged = { readonly _tag: string };

/**
 * One declared failure per tag. Distributive, so `TaggedError<"a" | "b">` is
 * the two-arm union a `switch (error._tag)` narrows; the index signature lets a
 * settle site carry detail beside the tag (`{ _tag: "timeout", afterMs }`).
 */
export type TaggedError<Tag extends string> = Tag extends string
  ? { readonly _tag: Tag; readonly [detail: string]: unknown }
  : never;

/**
 * The kernel-minted failure: a handler returned an `Ok` value the Cmd's `ok`
 * schema rejects. Plain data, so it folds into Model like any settled error;
 * `issues` is the schema's issue list flattened to `path` + `message` strings.
 */
export type MalformedResult = {
  readonly _tag: "malformed_result";
  readonly issues: ReadonlyArray<{
    readonly path: string;
    readonly message: string;
  }>;
};

/** Render a Standard Schema issue list into the JSON-plain `MalformedResult`. */
export function malformedResult(
  issues: ReadonlyArray<StandardSchemaV1.Issue>,
): MalformedResult {
  return {
    _tag: "malformed_result",
    issues: issues.map((issue) => ({
      path: (issue.path ?? [])
        .map((segment) =>
          String(typeof segment === "object" ? segment.key : segment),
        )
        .join("."),
      message: issue.message,
    })),
  };
}

/**
 * A schema whose `validate` returned a Promise where the kernel needs an answer
 * now — the `ok` check at the interpret edge, the `args` check in a reducer.
 * A contract breach (ADR 0021 §5): it goes to the error sink.
 */
export class AsyncSchemaError extends Error {
  override readonly name = "AsyncSchemaError";
  readonly _tag = "AsyncSchemaError" as const;
  constructor(
    /** What the schema was checking, e.g. `the "fetch" Cmd's ok schema`. */
    public readonly where: string,
  ) {
    super(
      `@demlik/tea: ${where} validated asynchronously. tea checks schemas ` +
        `synchronously, so a schema whose \`~standard.validate\` returns a ` +
        `Promise cannot be used here.`,
    );
  }
}

/**
 * Run a Standard Schema synchronously. Throws {@link AsyncSchemaError} when the
 * schema answers with a Promise; `where` names the check for that message.
 */
export function validateSync<T>(
  schema: StandardSchemaV1<unknown, T>,
  value: unknown,
  where: string,
): StandardSchemaV1.Result<T> {
  const result = schema["~standard"].validate(value);
  if (result instanceof Promise) {
    // Nobody awaits it; keep a late rejection from surfacing as unhandled.
    result.catch(() => {});
    throw new AsyncSchemaError(where);
  }
  return result;
}

/**
 * A `Cmd.define`d handler failed outside its declared channel: its `Err` carried
 * no `_tag`, or a tag the def does not declare. A contract breach (ADR 0011,
 * 0021 §4): it goes to the error sink, never to `<name>_err`.
 */
export class UndeclaredFailureError extends Error {
  override readonly name = "UndeclaredFailureError";
  readonly _tag = "UndeclaredFailureError" as const;
  constructor(
    public readonly cmdType: string,
    /** The `error` the handler's `Err` carried, verbatim. */
    public readonly failure: unknown,
    /** The tags the def declares. */
    public readonly declared: readonly string[],
  ) {
    super(
      `@demlik/tea: the "${cmdType}" handler failed with ${describeTag(failure)}, ` +
        `which its Cmd.define does not declare (declared: ` +
        `${declared.length === 0 ? "none" : declared.map((t) => `"${t}"`).join(", ")}). ` +
        `An undeclared failure goes to the error sink, never to "${cmdType}_err".`,
    );
  }
}

function describeTag(failure: unknown): string {
  const tag =
    typeof failure === "object" && failure !== null
      ? (failure as { _tag?: unknown })._tag
      : undefined;
  return typeof tag === "string" ? `_tag "${tag}"` : "a value with no _tag";
}

/**
 * A `Cmd.define`d handler returned something the engine cannot settle: any Msg
 * (the engine mints the Cmd's `<name>_ok` / `<name>_err`, never the handler —
 * ADR 0021), or any other value that is neither an {@link Outcome}, the
 * {@link owed} marker, nor nothing.
 * Also thrown when such a handler dispatches its own `_ok` / `_err` Msg.
 */
export class OutcomeContractError extends Error {
  override readonly name = "OutcomeContractError";
  readonly _tag = "OutcomeContractError" as const;
  constructor(
    public readonly cmdType: string,
    detail: string,
  ) {
    super(
      `@demlik/tea: the "${cmdType}" handler ${detail}. A Cmd.define'd ` +
        `handler returns an outcome — \`ok(value)\` or \`err({ _tag })\` — and ` +
        `the engine mints "${cmdType}_ok" / "${cmdType}_err" from it.`,
    );
  }
}

/**
 * A list of Cmd defs names one Cmd more than once: two defs built under one
 * name, or one def listed twice. A name keys the def's `ok` parse and the
 * `<name>_ok` / `<name>_err` Msgs minted from it, so a repeat would leave one
 * def answering for both. A contract breach (ADR 0011, invariant 7): it is
 * thrown by `defineMachine` when a machine is built and again when a machine
 * built by hand starts, never folded into Model.
 */
export class CmdNameCollisionError extends Error {
  override readonly name = "CmdNameCollisionError";
  readonly _tag = "CmdNameCollisionError" as const;
  constructor(public readonly cmdType: string) {
    super(
      `@demlik/tea: two Cmds share the name "${cmdType}". A name builds one ` +
        `Cmd: it keys that Cmd's \`ok\` schema and the "${cmdType}_ok" / ` +
        `"${cmdType}_err" Msgs minted from it. Give each Cmd its own name, ` +
        `and list a def once.`,
    );
  }
}

/**
 * The one rule behind a def list's names: each `cmdType` appears once. Throws
 * {@link CmdNameCollisionError} on the first repeat. `defineMachine` calls it
 * over `cmds` when a machine is built; {@link cmdContractOver} calls it when an
 * engine or a `drive` starts a machine that never went through it.
 */
export function assertDistinctCmdNames(
  defs: Iterable<{ readonly cmdType: string }>,
): void {
  const seen = new Set<string>();
  for (const { cmdType } of defs) {
    if (seen.has(cmdType)) throw new CmdNameCollisionError(cmdType);
    seen.add(cmdType);
  }
}

/**
 * The payload a constructor accepts: a plain record spread beside `_tag`. A
 * `_tag` key is refused at the type level — it would overwrite the discriminant.
 */
export type CmdInput = { readonly _tag?: never } & Record<string, unknown>;

/** The value `Cmd.define("fetch", …)` builds: `{ _tag: "fetch", ...input }`. */
export type CmdValue<
  Name extends string,
  Input extends CmdInput,
  Ok,
  E extends Tagged,
> = Cmd<Name, Ok, E | MalformedResult> & Readonly<Input>;

/**
 * The Msg the engine mints when a `Cmd.define`d Cmd's handler succeeds:
 * `<name>_ok`, carrying the Cmd and its value. Handle it in `update` to fold
 * the result into state.
 */
export type SettledOk<Name extends string, C, Ok> = {
  readonly _tag: `${Name}_ok`;
  readonly cmd: C;
  readonly value: Ok;
  /** Stamped by the runtime at the interpret edge (`run`'s `clock`). */
  readonly at: number;
};

/**
 * The Msg the engine mints when a `Cmd.define`d Cmd's handler fails:
 * `<name>_err`, carrying the Cmd and the tagged error. Handle it in `update` to
 * decide what a failure means.
 */
export type SettledErr<Name extends string, C, E extends Tagged> = {
  readonly _tag: `${Name}_err`;
  readonly cmd: C;
  readonly error: E | MalformedResult;
  /** Stamped by the runtime at the interpret edge (`run`'s `clock`). */
  readonly at: number;
};

/**
 * What `Cmd.define` returns: the Cmd builder itself (`fetch({ url })`), with
 * the minted Msg builders and the declaration hung on it. `E` here is the
 * DECLARED tag union; the settled `_err` arm widens it by `MalformedResult`.
 *
 * `ok` / `err` build a settled Msg for a later `dispatch` with `answerTo`, a
 * `replay` log, or a unit test, and take an optional `at`. A handler returns an
 * {@link Outcome}, and inside `run` the interpret edge mints and stamps.
 */
export interface CmdDef<
  Name extends string,
  Input extends CmdInput,
  Ok,
  E extends Tagged,
> {
  (input: Input): CmdValue<Name, Input, Ok, E>;
  /** The `_tag` discriminant of every Cmd this builds. */
  readonly cmdType: Name;
  readonly okType: `${Name}_ok`;
  readonly errType: `${Name}_err`;
  readonly ok: (
    cmd: CmdValue<Name, Input, Ok, E>,
    value: Ok,
    at?: number,
  ) => SettledOk<Name, CmdValue<Name, Input, Ok, E>, Ok>;
  readonly err: (
    cmd: CmdValue<Name, Input, Ok, E>,
    error: E,
    at?: number,
  ) => SettledErr<Name, CmdValue<Name, Input, Ok, E>, E>;
  readonly schema: {
    readonly input: StandardSchemaV1<unknown, Input>;
    readonly ok: StandardSchemaV1<unknown, Ok>;
  };
  /** The declared `_tag` list, verbatim. */
  readonly errTags: ReadonlyArray<E["_tag"]>;
  /** The Cmd the settled Msgs carry in place of the one issued. See {@link Cmd.define}. */
  readonly settledCmd?: (
    cmd: CmdValue<Name, Input, Ok, E>,
  ) => CmdValue<Name, Input, Ok, E>;
  /** What a durable log keeps of the Cmd while it is owed. See {@link LoggedCmd}. */
  readonly loggedCmd?: LoggedCmd<CmdValue<Name, Input, Ok, E>>;
}

/**
 * What a durable log keeps of a Cmd while it is owed, and how a run gets the
 * whole Cmd back (ADR 0050). A Cmd whose bulk the run's State already holds
 * keeps the rest, and a wake rebuilds it from that State.
 *
 * Both are pure. `restore` must be the inverse of `keep` over the State the Cmd
 * was issued from: `restore(keep(cmd), state)` equals `cmd` there. A log written
 * before the def had this hook holds whole Cmds, and `restore` hands them back
 * as they are.
 *
 * @experimental A durable log (`eventSourcedStore`) is the only reader of it.
 */
export interface LoggedCmd<C> {
  /**
   * The Cmd the log writes in place of the issued one: the same Cmd with what
   * `restore` can rebuild left out. Applying it twice changes nothing more.
   */
  readonly keep: (cmd: C) => C;
  /**
   * The Cmd to run, from the one the log kept and the State the run holds when
   * it hands the Cmd out: right after the step that issued it, or on a wake.
   * Returns `null` when that State no longer asks for the Cmd, and the engine
   * then confirms the delivery without running it. A Cmd that was written whole
   * comes back as it is.
   */
  readonly restore: (kept: C, state: unknown) => C | null;
}

/**
 * The declaration-erased view the runtime reads: which `_tag` a def builds,
 * which two Msg types it settles with, the `ok` schema the edge parses against
 * and the tags an `Err` may carry. Every `CmdDef<…>` is one of these
 * structurally.
 */
export type AnyCmdDef = {
  readonly cmdType: string;
  readonly okType: string;
  readonly errType: string;
  readonly schema: { readonly ok: StandardSchemaV1 };
  readonly errTags: ReadonlyArray<string>;
  settledCmd?(cmd: unknown): unknown;
  readonly loggedCmd?: {
    keep(cmd: unknown): unknown;
    restore(kept: unknown, state: unknown): unknown;
  };
};

// === The interpret edge — the boundary a `Cmd.define`d result crosses ===
//
// `run` builds ONE edge over `machine.cmds` and its clock, applies it to every
// interpret handler's return, and hands the same edge to the handlers under
// `cmdEdge` on ctx (beside `emit`). The hand-off is for a handler that invokes
// another def's handler INSIDE its own — the agent's fanned tool cells — where
// `run`'s edge sees the carrier's `_tag`,
// never the def's, so the base outcome would cross unminted (#66). Settling
// through `cmdEdgeOf(ctx)` at the site the def's handler is actually invoked
// keeps one mint, one parse and one clock for the bare and the wrapped machine
// alike.

/**
 * Settle one handler's return: mint a def's outcome into its `_ok` / `_err`
 * Msg, or pass a hand-written Cmd's return through. Throws on a contract breach.
 */
export type CmdEdge = (
  cmd: { readonly _tag: string },
  returned: unknown,
) => unknown;

/** The ctx key `run` hands its edge under. A symbol, so no Ctx port can collide. */
export const cmdEdge: unique symbol = Symbol("tea.cmdEdge");

/**
 * The edge over a def list (ADR 0021; invariant 8: the boundary parses, the
 * core trusts). For a Cmd one of `defs` builds, the handler's return is:
 *
 *   - `Ok` — parsed against the `ok` schema: a pass mints `<name>_ok` carrying
 *     the PARSED value (the schema's strip / transform applied), a fail mints
 *     `<name>_err` carrying `malformed_result`, so a corrupt result never
 *     reaches a reducer cell that would fold it into Model;
 *   - `Err` — minted into `<name>_err` when its `_tag` is declared, and thrown
 *     as {@link UndeclaredFailureError} when it is not;
 *   - nothing — nothing is dispatched;
 *   - anything else, a Msg included — thrown as {@link OutcomeContractError}.
 *     The engine mints a defined Cmd's Msg, never the handler.
 *
 * Minted Msgs are stamped with `at` from the clock. A Cmd no def builds — a
 * hand-written Cmd's follow-up — passes through untouched.
 */
export function cmdEdgeOver(
  defs: Iterable<AnyCmdDef>,
  clock: () => number,
): CmdEdge {
  return cmdContractOver(defs, clock).settle;
}

/**
 * Check one Msg a handler dispatches for the Cmd it was handed. Throws on a
 * contract breach; returns when the Msg may be delivered.
 */
export type DispatchCheck = (
  cmd: { readonly _tag: string },
  msg: { readonly _tag: string },
) => void;

/** Both halves of ADR 0021 over one def list: the return edge and the dispatch check. */
export interface CmdContract {
  /** Parse a later builder answer against the exact persisted Cmd. */
  readonly answer: (cmd: { readonly _tag: string }, raw: unknown) => unknown;
  /** The edge a handler's return crosses — see {@link cmdEdgeOver}. */
  readonly settle: CmdEdge;
  /**
   * What a durable log keeps of an owed Cmd, and the Cmd it gives back: each def's
   * {@link LoggedCmd}, and the Cmd itself for a def without one and for a Cmd no def
   * builds.
   */
  readonly logged: {
    readonly keep: <C extends { readonly _tag: string }>(cmd: C) => C;
    readonly restore: <C extends { readonly _tag: string }>(
      kept: C,
      state: unknown,
    ) => C | null;
  };
  /**
   * The dispatch half of the ban. A `Cmd.define`d handler may dispatch other
   * Msgs (progress, say), and may dispatch a `<name>_ok` / `<name>_err` that
   * `settle` minted — a detached handler settling through `cmdEdgeOf(ctx)`
   * (ADR 0018's fan-out). It may never dispatch one it built itself: that Msg
   * skipped the `ok` parse and the `at` stamp, and throws
   * {@link OutcomeContractError}. A Cmd no def builds may dispatch anything.
   */
  readonly checkDispatch: DispatchCheck;
}

/**
 * The edge and the dispatch check over one def list. They share one record of
 * the Msgs this edge minted, which is how the check tells an engine-minted
 * settle from one the handler built by hand. Throws
 * {@link CmdNameCollisionError} when the list names a Cmd twice.
 */
export function cmdContractOver(
  defs: Iterable<AnyCmdDef>,
  clock: () => number,
): CmdContract {
  const list = [...defs];
  assertDistinctCmdNames(list);
  const byType = new Map(list.map((def) => [def.cmdType, def]));
  const minted = new WeakSet<object>();
  return {
    answer: (cmd, raw) => {
      if (typeof raw !== "object" || raw === null)
        throw new Error("Invalid answer");
      const msg = raw as Record<string, unknown>;
      const def = byType.get(cmd._tag);
      if (def === undefined) throw new Error("Answer Cmd must be defined");
      // The log holds a def's Cmd in the form it was written: kept, or whole when an older
      // log wrote it. The answer's Cmd is the one the caller was handed, whole or kept.
      // Both are compared in the kept form, so any pair of them that is one Cmd matches.
      if (
        structuralHash(keepOf(def, msg.cmd)) !==
        structuralHash(keepOf(def, cmd))
      )
        throw new Error("Answer Cmd mismatch");
      if (typeof msg.at !== "number" || !Number.isFinite(msg.at))
        throw new Error("Answer timestamp rejected");
      const kinds = new Map([
        [def.okType, "Ok" as const],
        [def.errType, "Err" as const],
      ]);
      const tag =
        typeof msg._tag === "string" ? kinds.get(msg._tag) : undefined;
      if (tag === undefined) throw new Error("Answer tag mismatch");
      const outcomes = {
        Ok: () => Outcome.ok(msg.value),
        Err: () => Outcome.err(msg.error),
      } satisfies Record<
        Outcome<unknown, unknown>["_tag"],
        () => Outcome<unknown, unknown>
      >;
      const answer = mint(def, msg.cmd, outcomes[tag](), msg.at);
      if (answer._tag !== msg._tag) throw new Error("Answer value rejected");
      return answer;
    },
    logged: {
      keep: (cmd) => {
        const def = byType.get(cmd._tag);
        return def === undefined ? cmd : (keepOf(def, cmd) as typeof cmd);
      },
      restore: (kept, state) => {
        const hook = byType.get(kept._tag)?.loggedCmd;
        return hook === undefined
          ? kept
          : (hook.restore(kept, state) as typeof kept | null);
      },
    },
    settle: (cmd, returned) => {
      const def = byType.get(cmd._tag);
      if (def === undefined) return returned;
      if (returned === undefined || returned === null) return undefined;
      if (!isOutcome(returned)) {
        throw new OutcomeContractError(
          def.cmdType,
          describeReturn(def, returned),
        );
      }
      const msg = mint(def, cmd, returned, clock());
      minted.add(msg);
      return msg;
    },
    checkDispatch: (cmd, msg) => {
      const def = byType.get(cmd._tag);
      if (def === undefined) return;
      if (msg._tag !== def.okType && msg._tag !== def.errType) return;
      if (minted.has(msg)) return;
      throw new OutcomeContractError(
        def.cmdType,
        `dispatched its own "${msg._tag}" Msg`,
      );
    },
  };
}

function describeReturn(def: AnyCmdDef, returned: unknown): string {
  const type =
    typeof returned === "object"
      ? (returned as { _tag?: unknown })._tag
      : undefined;
  if (typeof type !== "string") {
    return "returned a value that is not an outcome";
  }
  if (type === def.okType || type === def.errType) {
    return `returned its own "${type}" Msg`;
  }
  return `returned the "${type}" Msg`;
}

function mint(
  def: AnyCmdDef,
  cmd: unknown,
  outcome: Outcome<unknown, unknown>,
  at: number,
): { readonly _tag: string; readonly cmd: unknown; readonly at: number } & (
  | { readonly value: unknown }
  | { readonly error: unknown }
) {
  if (outcome._tag === "Err") {
    const tag =
      typeof outcome.error === "object" && outcome.error !== null
        ? (outcome.error as { _tag?: unknown })._tag
        : undefined;
    if (typeof tag !== "string" || !def.errTags.includes(tag)) {
      throw new UndeclaredFailureError(def.cmdType, outcome.error, def.errTags);
    }
    return {
      _tag: def.errType,
      cmd: settledCmdOf(def, cmd),
      error: outcome.error,
      at,
    };
  }
  const parsed = validateSync(
    def.schema.ok,
    outcome.value,
    `the "${def.cmdType}" Cmd's ok schema`,
  );
  if (parsed.issues !== undefined) {
    return {
      _tag: def.errType,
      cmd: settledCmdOf(def, cmd),
      error: malformedResult(parsed.issues),
      at,
    };
  }
  return {
    _tag: def.okType,
    cmd: settledCmdOf(def, cmd),
    value: parsed.value,
    at,
  };
}

function settledCmdOf(def: AnyCmdDef, cmd: unknown): unknown {
  return def.settledCmd === undefined ? cmd : def.settledCmd(cmd);
}

function keepOf(def: AnyCmdDef, cmd: unknown): unknown {
  return def.loggedCmd === undefined ? cmd : def.loggedCmd.keep(cmd);
}

/**
 * The edge `run` put on this ctx, or the pass-through when the handler runs
 * outside `run` (a unit test calling it directly).
 */
export function cmdEdgeOf(ctx: unknown): CmdEdge {
  const edge =
    typeof ctx === "object" && ctx !== null
      ? (ctx as { [cmdEdge]?: CmdEdge })[cmdEdge]
      : undefined;
  return edge ?? ((_, returned) => returned);
}

/**
 * The Msgs a handler's settled return dispatches, in order (#324). A plain
 * Cmd's handler returns one Msg, a list of them, or nothing; by the time the
 * return reaches here a `Cmd.define`d one has already been minted into its
 * single `_ok` / `_err` Msg by the edge above. Both engines' loop and `drive`
 * read a return through this one function, so they agree on what it sends.
 */
export function followUps<M>(returned: unknown): readonly M[] {
  if (returned === undefined || returned === null) return [];
  return Array.isArray(returned) ? (returned as readonly M[]) : [returned as M];
}

// === The detached-work edge — work a handler outlives ===
//
// A handler that returns BEFORE its effect finishes (so the serial interpret
// loop can reach the next Cmd — ADR 0018's fan-out-inside-the-Cmd shape) leaves
// the runtime with no promise to count. Handing that promise to `detachWorkOf`
// puts it back on the two accountings a returned promise would have been on:
// `inFlightCmds`, which `stop()` reports as discarded work, and the work
// `idle()` drains to quiescence. Detached work can run while the message queue
// advances.

/** Positive safe-integer delivery identity, increasing monotonically with optional gaps. */
export type DeliveryId = number;

/** Internal invocation context key for the store-assigned delivery identity. */
export const deliveryId: unique symbol = Symbol("tea.deliveryId");

/** Read this handler invocation's durable delivery identity, when present. */
export function deliveryIdOf(ctx: unknown): DeliveryId | undefined {
  return typeof ctx === "object" && ctx !== null
    ? (ctx as { [deliveryId]?: DeliveryId })[deliveryId]
    : undefined;
}

/** Enlist a promise the handler will not return in the runtime's accounting. */
export type DetachWork = (work: Promise<unknown>) => void;

/** The ctx key `run` hands its detach seam under — a symbol, like `cmdEdge`. */
export const detachWork: unique symbol = Symbol("tea.detachWork");

/**
 * The detach seam `run` put on this ctx, or a no-op when the handler runs
 * outside `run` (a unit test calling it directly), where there is no tail to
 * extend and no count to hold.
 */
export function detachWorkOf(ctx: unknown): DetachWork {
  const detach =
    typeof ctx === "object" && ctx !== null
      ? (ctx as { [detachWork]?: DetachWork })[detachWork]
      : undefined;
  return detach ?? (() => undefined);
}

/** The Cmd value a def (or a union of defs) builds. */
// (`infer C extends Cmd` keeps the derived union inside `Machine`'s `C extends
// Cmd` constraint — without it the inference site is unconstrained.)
export type CmdOf<D extends AnyCmdDef> = D extends ((
  input: never,
) => infer C extends Cmd)
  ? C
  : never;

/**
 * The settled-Msg union a def (or a union of defs) mints: `<name>_ok` carrying
 * `value`, `<name>_err` carrying `error`. `defineMachine({ cmds })` folds this
 * into the machine's `M` so the user never spells the effect half of it.
 */
export type Settled<D extends AnyCmdDef> =
  D extends CmdDef<infer Name, infer Input, infer Ok, infer E>
    ?
        | SettledOk<Name, CmdValue<Name, Input, Ok, E>, Ok>
        | SettledErr<Name, CmdValue<Name, Input, Ok, E>, E>
    : never;

// Both read one slot of a `CmdDef`; every OTHER slot is `infer`red too, because
// a fixed `string` / `CmdInput` there would sit in a contravariant position (the
// call signature's `input`) and refuse every concrete def.

/** The `Ok` a def's handler must produce. */
export type OkOf<D extends AnyCmdDef> =
  D extends CmdDef<infer _Name, infer _Input, infer Ok, infer _E> ? Ok : never;

/** The DECLARED failure union a def's handler may settle with. */
export type ErrOf<D extends AnyCmdDef> =
  D extends CmdDef<infer _Name, infer _Input, infer _Ok, infer E> ? E : never;

function defineCmd<
  const Name extends string,
  Input extends CmdInput,
  Ok,
  const Tags extends readonly string[],
>(
  name: Name,
  spec: {
    readonly input: StandardSchemaV1<unknown, Input>;
    readonly ok: StandardSchemaV1<unknown, Ok>;
    readonly err: Tags;
    readonly settledCmd?: (
      cmd: CmdValue<Name, Input, Ok, TaggedError<Tags[number]>>,
    ) => CmdValue<Name, Input, Ok, TaggedError<Tags[number]>>;
    readonly loggedCmd?: LoggedCmd<
      CmdValue<Name, Input, Ok, TaggedError<Tags[number]>>
    >;
  },
): CmdDef<Name, Input, Ok, TaggedError<Tags[number]>> {
  type E = TaggedError<Tags[number]>;
  type C = CmdValue<Name, Input, Ok, E>;
  const okType = `${name}_ok` as const;
  const errType = `${name}_err` as const;
  const build = (input: Input): C => ({ ...input, _tag: name });
  return Object.assign(build, {
    cmdType: name,
    okType,
    errType,
    ok: (cmd: C, value: Ok, at?: number) =>
      stamp({ _tag: okType, cmd, value }, at),
    err: (cmd: C, error: E, at?: number) =>
      stamp({ _tag: errType, cmd, error }, at),
    schema: { input: spec.input, ok: spec.ok },
    errTags: spec.err,
    ...(spec.settledCmd === undefined ? {} : { settledCmd: spec.settledCmd }),
    ...(spec.loggedCmd === undefined ? {} : { loggedCmd: spec.loggedCmd }),
  });
}

// The builders leave `at` ABSENT unless given one; the runtime fills it at the
// interpret edge. The return type carries `at: number` because that is what
// every reducer sees — no Msg reaches `update` unstamped.
function stamp<T extends object>(
  msg: T,
  at: number | undefined,
): T & { at: number } {
  return (at === undefined ? msg : { ...msg, at }) as T & { at: number };
}

// === SyncReturn<S, C>: the compile-time reentrancy guard (ADR 0003 #5) ===
//
// The canon rule (`.patterns/tea-do/reentrancy.md`,
// `.patterns/tea-do/reentrancy-deadlock.md`): a reducer must never
// inline-`await` a re-entrant result. "Non-reentrant by default" ≡ "the reducer
// is pure AND synchronous": a reducer that returns a `Promise` (because it is
// `async`, or inline-`await`s) is the suspended-but-still-blocking turn Orleans
// serializes against — it occupies the single-writer slot across a suspension
// point and can be re-entered mid-flight → deadlock.
//
// So the guard is purely type-level: every reducer/transition cell returns
// `SyncReturn<S, C>` — the synchronous result tuple, intersected with `{ then?:
// never }` to make it *non-thenable*. A `Promise<readonly [S, readonly C[]]>`
// is an object with a `then` method, so it fails to satisfy `then?: never`; an
// `async (s, m) => [...]` (or one that inline-`await`s) is therefore
// unrepresentable at compile time — `tsc` rejects it *at the cell*, not at a
// runtime hang. A plain synchronous tuple `[next, cmds]` has no `then` property,
// so the optional-absent `then?: never` is satisfied and existing pure reducers
// compile unchanged. `SyncReturn<S, C>` is also assignable *to* `readonly [S,
// readonly C[]]` (the intersection is narrower), so the runtime dispatch in
// `run`/`replay` consumes a cell result exactly as before.
//
// This mirrors `retry-backoff`'s `Rng` brand (#63): the obligation lives in the
// type at the construction boundary ("parse, don't validate"), not in a comment.
/**
 * What an update cell returns: the `[nextState, cmds]` tuple, typed so that a
 * Promise cannot stand in for it. An `async` cell fails to compile against it.
 */
export type SyncReturn<S, C extends Cmd> = readonly [S, readonly C[]] & {
  // A thenable carries a callable `then`; forbidding it rejects every Promise.
  // Optional + `never` means "absent on a sync tuple, impossible on a Promise".
  readonly then?: never;
};

// === update form: Reducer vs Transitions, tagged once ===
//
// Which form a given machine is (see the `Machine.update` union and the
// `defineMachine` overloads) must be known at runtime by `run`, `replay`, and
// the `withX` wrappers (their dispatch / key-enumeration / reserved-namespace
// scans differ per form). Rather than re-derive it structurally at every reader
// — a `typeof update[firstKey] === "function"` heuristic that breaks the day a
// reducer cell is itself an object-with-a-call — `defineMachine` computes the
// form ONCE at construction and stamps it on the machine as a non-enumerable
// `__form` (so it never serializes, never collides with a Msg._tag key, never
// shows up in `Object.keys(machine)`). Every reader calls `formOf(machine)`.
/**
 * Which of the two shapes a machine's `update` takes: a flat `reducer` keyed by
 * Msg type, or a `transitions` table keyed by state type and then Msg type.
 */
export type UpdateForm = "reducer" | "transitions";

// The single structural heuristic, defined ONCE: only `defineMachine` calls it,
// plus `formOf`'s fallback for a machine built without it (e.g. a plain object
// literal annotated as `Machine`).
/**
 * Work out an `update` record's `UpdateForm` from its shape. For a machine, use
 * `formOf`, which prefers the form `defineMachine` already recorded.
 *
 * A reducer's first own value is a function; a transitions table's is a record
 * of functions. An empty record can never dispatch a Msg, so it reads as
 * `reducer`.
 */
export function detectUpdateForm(update: object): UpdateForm {
  const firstKey = Object.keys(update)[0];
  if (firstKey === undefined) return "reducer";
  const firstValue = (update as Record<string, unknown>)[firstKey];
  return typeof firstValue === "function" ? "reducer" : "transitions";
}

// The single reader every form-sensitive site goes through: no reader
// re-implements the heuristic. The `__form` tag is authoritative because
// `defineMachine` computes it once, at the typed construction boundary.
/**
 * Read a machine's `UpdateForm`. Reach for it when code has to treat reducer
 * and transitions machines differently. It prefers the form `defineMachine`
 * recorded, and works the form out from the shape only for a machine that
 * never went through `defineMachine`.
 */
export function formOf(machine: {
  update: object;
  __form?: UpdateForm;
}): UpdateForm {
  return machine.__form ?? detectUpdateForm(machine.update);
}

// === NoCellError: the named cell-lookup failure (#276) ===
//
// An unknown `msg._tag` (wire data reaching dispatch) or a type-bypassed
// missing cell used to surface as a bare `TypeError: ... is not a function`
// deep inside dispatch — no msg._tag, no state name, nothing actionable. The
// guard lives in `applyCell` because it is the single dispatch primitive
// every stepping site goes through (#275), so one guard covers `run`,
// replay/foldMsgs, the PBT fold runner, and the withX wrappers.
//
// It also carries `acceptedTypes` — what the refusing state WOULD have taken
// (#14). Without it a caller learns "not this one" and nothing else, so
// discovering that a state accepts nothing at all took one refusal per Msg
// type: N probe dispatches to establish one fact. The empty set is the
// load-bearing case, so the message states it in words rather than rendering an
// empty list — a caller skimming `accepts: []` reads a formatting artefact,
// not a dead end.
/**
 * Thrown when a Msg is dispatched to a state that has no update cell for it. It
 * names the Msg type, the state, and the Msg types that state does accept.
 */
export class NoCellError extends Error {
  override readonly name = "NoCellError";
  readonly _tag = "NoCellError" as const;
  constructor(
    public readonly msgType: string,
    public readonly stateName: string,
    /** The Msg types the refusing state has cells for; empty when it has none. */
    public readonly acceptedTypes: readonly string[],
  ) {
    super(
      // The pre-#14 text is kept VERBATIM as a prefix: a caller matching on it
      // keeps matching, and the new clause only ever appends.
      `@demlik/tea: no update cell for msg._tag "${msgType}" in state ` +
        `"${stateName}" — the machine's update does not handle this Msg ` +
        `(an unknown wire msg._tag, or a missing cell reached by bypassing ` +
        `the mapped types).` +
        (acceptedTypes.length === 0
          ? ` This state accepts no Msg at all.`
          : ` This state accepts: ${acceptedTypes
              .map((t) => `"${t}"`)
              .join(", ")}.`),
    );
  }
}

// Reducer-form State carries no mandatory discriminant; best-effort read of a
// string `state._tag` for the error, else a placeholder.
function stateNameOf(state: unknown): string {
  if (state === undefined || state === null) return "(no state)";
  if (typeof state === "object" && "_tag" in state) {
    const t = (state as { _tag: unknown })._tag;
    if (typeof t === "string") return t;
  }
  return "(untagged state)";
}

// === acceptedTypes: what a state WOULD take, asked before the refusal ===
//
// The refusal's `acceptedTypes` and this helper are ONE reading, not two that
// agree by inspection: `lookupCell`'s miss arm calls this function, so a caller
// that asks first and a caller that dispatches and catches can never be told
// different things about the same `(machine, state)` pair (#14, folded #21).
//
// It takes a STATE, not a `state._tag`, which is what separates it from
// `acceptsOf` next to it: `acceptsOf` answers about a state NAME a tool already
// has in hand, and this answers about the state value a caller is actually
// holding — including a reducer-form state that carries no discriminant at all.
// That untagged case is handled exactly as the refusal path handles it: the
// reducer form never consults the state, so the flat table's keys ARE the
// answer and nothing throws.
//
// A NULLISH state is not an untagged state — it is no state at all, so it
// accepts nothing in either form (#196). Reading `._tag` off it would have
// thrown under the transitions form, which the doc below promises never
// happens, and answering the flat table's keys under the reducer form would
// name a set for a machine that has not booted.
//
// Returns a fresh array, empty when the state has no cells — never `undefined`,
// so a caller can `.includes` the result without a null check.
/**
 * The Msg types this machine would accept in this state — the same set a
 * `NoCellError` reports, asked before anything is dispatched. Returns the
 * state's own row keys in transitions form and the flat table's keys in
 * reducer form, counting only keys whose cell is a function, and an empty
 * array (never `undefined`, never a throw) for a state with no cells, no row
 * at all, or no state value at all.
 */
export function acceptedTypes<S>(
  machine: { update: object; __form?: UpdateForm },
  state: S,
): readonly string[] {
  if (state === undefined || state === null) return [];
  if (formOf(machine) === "reducer") {
    // Dispatch here never consults the state, so the flat table's own keys are
    // the whole accepted set — the same reading `msgKeysOf` gives this form,
    // and it is well-defined for an untagged state.
    return cellKeysOf(machine.update);
  }
  const table = machine.update as Record<
    string,
    Record<string, unknown> | undefined
  >;
  const row = table[(state as unknown as { _tag: string })._tag];
  // A state with no row at all — a type-bypassed or absent `state._tag` —
  // accepts nothing, which is true of it.
  return row === undefined || row === null ? [] : cellKeysOf(row);
}

// `lookupCell` admits a cell only on `typeof cell === "function"`, so the
// accept-set reading applies the SAME admission (#196). A non-function row
// value is unreachable through the mapped `Transitions`/`Reducer` types and
// reachable through a cast or wire-shaped data, and reporting one as accepted
// promises a dispatch the refusal path would then refuse.
function cellKeysOf(row: object): readonly string[] {
  return Object.keys(row).filter(
    (key) => typeof (row as Record<string, unknown>)[key] === "function",
  );
}

/**
 * What a step reads of a machine: its update table, the form stamp and, when it
 * declares one, its `identity`. A whole `Machine` is one; so is a bare
 * `{ update }` record.
 */
export type CellTable<S, M> = {
  readonly update: object;
  readonly __form?: UpdateForm;
  readonly identity?: Identity<S, M>;
};

/** The cell a dropped Msg runs: the State it arrived in, no Cmds. */
function keepState<S>(state: S): readonly [S, readonly never[]] {
  return [state, []];
}

// === lookupCell: THE single cell SELECTION, split from the invocation ===
//
// The form-branching (`reducer` → flat `update[msg._tag]`; `transitions` →
// `update[state._tag][msg._tag]`) lives here and NOWHERE else. `applyCell`
// (throwing) and `tryApplyCell` (`Result`-returning, in `../runtime-types`)
// are both thin skins over this one selection, so the two error disciplines
// can never disagree about WHICH cell a `(machine, state, msg)` triple picks
// — the failure mode a second hand-written copy of the branching would have.
//
// Returns the selected cell (or `undefined` when there is none) together with
// the `stateName` the `NoCellError` message needs — the caller decides whether
// that absence becomes a throw or an `Err`.
//
// The MISS arm additionally carries `acceptedTypes`, and it is a union rather
// than one optional field because the accepted set is only ever a fact about a
// refusal: on a hit there is no set to state, and a field holding `[]` there
// would read as "accepts nothing" to anyone who looked (#14).
//
// Pure and allocation-light: one small record per lookup, never a closure. The
// keys array is allocated on the miss arm only, so the dispatch hot path is
// unchanged.
export type CellLookup<S, M, C extends Cmd> =
  | {
      readonly cell: (state: S, msg: M) => readonly [S, readonly C[]];
      readonly stateName: string;
      readonly drop?: true | typeof missingAnswerIdentity;
    }
  | {
      readonly cell: undefined;
      readonly stateName: string;
      readonly acceptedTypes: readonly string[];
    };

export function lookupCell<S, M extends { _tag: string }, C extends Cmd>(
  machine: CellTable<S, M>,
  state: S,
  msg: M,
): CellLookup<S, M, C> {
  type CellFn = (state: S, msg: M) => readonly [S, readonly C[]];
  // A nullish state is no state at all, and it refuses BEFORE the form branch
  // in both forms (#199). Under transitions, reading `._tag` off it threw a
  // `TypeError` where the whole path otherwise raises `NoCellError`; under
  // reducer, dispatch never consults the state, so a cell would have RUN on a
  // machine that has not booted — and `acceptedTypes` already answers `[]`
  // there (#196), which this arm is what makes true.
  if (state === undefined || state === null) {
    return {
      cell: undefined,
      stateName: stateNameOf(state),
      acceptedTypes: acceptedTypes(machine, state),
    };
  }
  // A Msg addressed to another instance selects the keep-State sentinel.
  // Check before the table so a dropped Msg cannot raise NoCellError.
  const drop = identityDrop(machine.identity, state, msg);
  if (drop) return { cell: keepState, stateName: stateNameOf(state), drop };
  if (formOf(machine) === "reducer") {
    const record = machine.update as Record<string, CellFn | undefined>;
    const cell = record[msg._tag];
    const stateName = stateNameOf(state);
    return typeof cell === "function"
      ? { cell, stateName }
      : {
          cell: undefined,
          stateName,
          acceptedTypes: acceptedTypes(machine, state),
        };
  }
  const table = machine.update as Record<
    string,
    Record<string, CellFn | undefined> | undefined
  >;
  // The ONE sanctioned `state as unknown as { _tag }` read: the Transitions
  // overload constrains S to `{ _tag: string }` at the `defineMachine`
  // boundary, but that constraint is erased on the runtime-facing `object`
  // here — every former per-site copy of this double-cast collapsed into
  // this line (#275).
  const stateKey = (state as unknown as { _tag: string })._tag;
  const cell = table[stateKey]?.[msg._tag];
  const stateName = String(stateKey);
  return typeof cell === "function"
    ? { cell, stateName }
    : {
        cell: undefined,
        stateName,
        acceptedTypes: acceptedTypes(machine, state),
      };
}

// === applyCell: THE single reducer-vs-transitions dispatch primitive ===
//
// Every site that steps a machine — `run`'s applyUpdate, `foldUpdates`
// (replay/foldMsgs), the PBT fold runner, and the withX wrappers — dispatches
// through THIS function, so production and the verification tools agree on the
// update form by construction (#275), and on the machine's `identity` the same
// way: the selection it reads (`lookupCell`) drops a Msg addressed elsewhere.
// The runtime distinguishes identity drops from applied no-op cells so it can
// report the drop and skip the commit. Pure and dev-check-free:
// `deepFreeze`/`assertPureResult` stay at the call sites that want them. The
// missing-cell throw is the named `NoCellError` (#276), never a bare TypeError.
//
// The `Outcome`-returning twin is `tryApplyCell` (in `../runtime-types`).
// Both read the SAME `lookupCell`, so "which cell" is decided once.
/**
 * Run the one update cell that matches `state` and `msg` and return its
 * `[nextState, cmds]`. Use it to step a machine by hand; it throws
 * `NoCellError` when no cell matches. A Msg the machine's `identity` would
 * drop under `run` runs no cell: you get `[state, []]`, the State it arrived in.
 */
export function applyCell<S, M extends { _tag: string }, C extends Cmd>(
  machine: CellTable<S, M>,
  state: S,
  msg: M,
): readonly [S, readonly C[]] {
  const step = applyCellOrIgnore<S, M, C>(machine, state, msg);
  return step === null || step === missingAnswerIdentity ? [state, []] : step;
}

export type CellResult<S, C> =
  | readonly [S, readonly C[]]
  | null
  | typeof missingAnswerIdentity;

/** Internal reducer for live dispatch and wake, where an identity drop matters. */
export function applyCellOrIgnore<S, M extends { _tag: string }, C extends Cmd>(
  machine: CellTable<S, M>,
  state: S,
  msg: M,
): CellResult<S, C> {
  const found = lookupCell<S, M, C>(machine, state, msg);
  if (found.cell === undefined) {
    throw new NoCellError(msg._tag, found.stateName, found.acceptedTypes);
  }
  if (found.drop === missingAnswerIdentity) return missingAnswerIdentity;
  return found.drop ? null : found.cell(state, msg);
}

// === checkedStep: one fold step wrapped in the DEV pre/post invariant pair ===
//
// The dev-mode discipline every fold site shares: `deepFreeze` the input `state`
// so a reducer that mutates it in place trips synchronously, then
// `assertPureResult` the returned `[state, cmds]` shape (a `null` — a fold that
// chose no transition — has no shape to check). Both guards compile out of
// production (`__DEV__`). `run`'s dev-check extension and `foldUpdates` both
// step through THIS function so the invariant enforcement lives in exactly one
// place and cannot drift between the runtime and the pure fold.
export function checkedStep<S, M extends { _tag: string }, R>(
  state: S,
  msg: M,
  step: (state: S, msg: M) => R,
): R {
  if (__DEV__) deepFreeze(state);
  const result = step(state, msg);
  if (__DEV__ && result !== null) assertPureResult(result, msg._tag);
  return result;
}

/**
 * `applyCell` with the development-mode checks that catch an impure cell: the
 * input state is frozen and the result is asserted to be plain data.
 */
export function applyCellChecked<S, M extends { _tag: string }, C extends Cmd>(
  machine: CellTable<S, M>,
  state: S,
  msg: M,
): readonly [S, readonly C[]] {
  return checkedStep(state, msg, (s: S, m: M) =>
    applyCell<S, M, C>(machine, s, m),
  );
}

// === msgKeysOf: recover the Msg._tag set from either update form ===
//
// A Reducer's own keys ARE the Msg._tag set. A Transitions table's keys are
// state._tag; its INNER keys are the Msg._tag set, so the UNION of every row's
// inner keys is read — first-seen order, deduped. An empty update (`M` is
// `never`) yields `[]`. Keyed on `formOf` — the withX wrappers and the PBT
// `msgTypeKeys` all read through this one helper (#275).
//
// Why the union and not the first row's keys (the former reading): the
// mapped-type `Transitions<S, M, C>` contract makes the Msg key set uniform
// across phases, so for a hand-written TOTAL table the first row already IS
// the union and this is a no-op. But the contract only binds where the types
// bind. A table assembled DYNAMICALLY — the discriminants widened to plain
// `string`, rows pushed in a loop — is structurally ragged, and reading row
// zero then under-reports the Msg union. That under-report is not cosmetic:
// the `withX` wrappers (since removed, ADR 0022) built their flat merged
// Reducer by iterating `msgKeysOf(base)`, so a Msg missing from row zero got
// NO cell in the wrapped machine and threw `NoCellError` at dispatch for a Msg
// the base handles perfectly well.
//
// The widening is pure: for any total table the returned array is identical
// (same keys, same order). Cost goes from O(msgs) to O(states × msgs), paid
// ONCE per wrapper construction — never inside the dispatch loop.
/**
 * List every Msg type a machine has an update cell for, across all of its
 * states.
 */
export function msgKeysOf(machine: {
  update: object;
  __form?: UpdateForm;
}): readonly string[] {
  const keys = Object.keys(machine.update);
  if (keys.length === 0) return [];
  if (formOf(machine) === "reducer") return keys;
  const table = machine.update as Record<string, object | undefined>;
  const seen = new Set<string>();
  const union: string[] = [];
  for (const stateKey of keys) {
    const row = table[stateKey];
    if (row === null || row === undefined) continue;
    for (const msgKey of Object.keys(row)) {
      if (seen.has(msgKey)) continue;
      seen.add(msgKey);
      union.push(msgKey);
    }
  }
  return union;
}

// === describeMachine / acceptsOf: the per-state accept-sets, as a reading ===
//
// "Which Msgs does this machine accept, and in which state?" — the question a
// tool asks when it drives a machine ITSELF instead of through `run`: a CLI
// rendering the legal next moves, a doc generator, a log validator. Before
// this the only answer was to cast `machine.update as Record<string,
// Record<string, unknown>>` at the call site and hand-branch the form — one
// private copy of the form-branching per consumer, drifting from the kernel's.
//
// This is a DERIVED READING over the table, deliberately NOT a property on the
// machine. It has to be: every `withX` wrapper builds a fresh flat
// `Record<string, Cell>`, casts it to `Reducer`, and returns a NEW object
// literal carrying `init`/`update`/`subs` plus the
// base's `cmds` — the one property a wrapper forwards on purpose,
// because `run`'s interpret edge reads it (#66). Any OTHER property hung on a
// machine is destroyed by the first wrap, and the wrapped table is
// reducer-form regardless of the base's. A function over `(update, formOf)`
// survives wrapping and tells the truth about the machine it is actually
// handed.
//
// The return type is a DISCRIMINATED union on `form` because the two forms
// genuinely answer different questions, and faking the missing one would be a
// lie the type system would then propagate:
//   - `transitions` — carries `states` and `accepts` (state._tag → Msg.types).
//   - `reducer`     — has NO per-state accept-sets AT ALL. Its dispatch does
//     not consult the state, so `msgs` is the whole answer and there is no
//     `accepts` field to read. Reaching for one is a compile error, not an
//     empty object.
/**
 * What `describeMachine` returns: the Msg types a machine handles and, for a
 * transitions machine, its states and the Msg types each one accepts.
 */
export type MachineShape =
  | {
      readonly form: "reducer";
      /** Every `Msg._tag` the flat reducer has a cell for. */
      readonly msgs: readonly string[];
    }
  | {
      readonly form: "transitions";
      /** The union of every row's `Msg._tag` keys (see `msgKeysOf`). */
      readonly msgs: readonly string[];
      /** Every `state._tag` the table has a row for, in table order. */
      readonly states: readonly string[];
      /** `state._tag` → the `Msg._tag`s that state has a cell for. */
      readonly accepts: Readonly<Record<string, readonly string[]>>;
    };

/**
 * Describe a machine's update table as data: its form, its Msg types, and the
 * per-state accept sets of a transitions machine. Use it to build tooling, or
 * to ask what a machine handles without dispatching to it.
 */
export function describeMachine(machine: {
  update: object;
  __form?: UpdateForm;
}): MachineShape {
  const msgs = msgKeysOf(machine);
  if (formOf(machine) === "reducer") return { form: "reducer", msgs };
  const table = machine.update as Record<string, object | undefined>;
  const states = Object.keys(table);
  const accepts: Record<string, readonly string[]> = {};
  for (const stateKey of states) {
    const row = table[stateKey];
    accepts[stateKey] =
      row === null || row === undefined ? [] : Object.keys(row);
  }
  return { form: "transitions", msgs, states, accepts };
}

// The one-state shorthand over `describeMachine`. Reducer-form is not a
// special case being papered over: a flat reducer's dispatch never reads the
// state, so the full Msg set is the true answer, not a stand-in.
/**
 * List the Msg types a machine accepts in the state named `stateType`. A
 * reducer machine accepts every one of its Msg types in every state, and a
 * `stateType` with no row in a transitions table accepts none.
 */
export function acceptsOf(
  machine: { update: object; __form?: UpdateForm },
  stateType: string,
): readonly string[] {
  const shape = describeMachine(machine);
  if (shape.form === "reducer") return shape.msgs;
  return shape.accepts[stateType] ?? [];
}

// === Reducer<S, M, C>: record-of-handlers form of `update` ===
//
// Each cell is narrowed to its Msg variant via `Extract<M, { _tag: K }>`. The
// mapped type is *load-bearing*: it is what rejects a missing key, so there is
// no `absurd()` helper at call sites, no silent fall-through, no default branch
// hiding impurity.
//
// Strengthens invariant 2 (pure transitions — the record form has no
// fall-through default to hide impurity behind) and invariant 7 (identity is
// explicit — the Msg variant set is load-bearing at the type level).
//
// `defineMachine` accepts the Reducer record form via overload. The runtime
// dispatches via `update[msg._tag](state, msg)`.
/**
 * The flat form of `update`: a record with one handler per Msg type, each
 * returning `[nextState, cmds]`. Leaving a Msg type out is a compile error.
 */
export type Reducer<S, M extends { _tag: string }, C extends Cmd> = {
  [K in M["_tag"]]: (
    state: S,
    msg: Extract<M, { _tag: K }>,
    // `SyncReturn<S, C>` (not `readonly [S, readonly C[]]`) is the reentrancy
    // guard: a non-thenable return type, so an `async`/inline-`await`ing cell —
    // which returns `Promise<...>` — fails to compile at the cell. See the
    // `SyncReturn` doc above.
  ) => SyncReturn<S, C>;
};

// === Transitions<S, M, C>: table form of `update` for state-machine-shaped machines ===
//
// When `State` is itself a discriminated union (`State._tag` is the active
// phase), the table form keys every cell by (state._tag × msg._tag). Each cell
// receives the narrowed `State` for its phase and the narrowed `Msg` for its
// variant via two `Extract` lookups. Phantom-narrow at the type level; pure
// data at runtime.
//
// The ROW is required and the CELL is optional, and that asymmetry is the whole
// declaration (#203). A state must appear — adding a phase to `S` is a
// compile-time obligation to say what it does, and a state that accepts nothing
// writes the empty row `{}` rather than being silently absent. A cell is
// optional because a MISSING cell is a declared refusal, not an omission: it
// says this state does not accept that message, exactly as a statechart's `on`
// lists the events a state handles and XState treats an unlisted event as no
// transition. What tea does differently is stay loud (ADR 0011) — `lookupCell`
// misses, and the dispatch raises `NoCellError` naming `acceptedTypes`, or
// `tryApplyCell` returns it as data. Nothing is silently absorbed.
//
// Required cells made every phase check an `if (msg.phase !== …) return [s, []]`
// inside a cell that had to exist, which both cost a 6×9 machine 54 cells and
// made `acceptedTypes` report every message type for every state — truthfully,
// and uselessly, for anything asking which buttons to light.
//
// `defineMachine` accepts a third `update` form for `Transitions<S, M, C>` —
// the runtime dispatches via `update[state._tag]?.[msg._tag]`.
//
// Authors who want the old floor back take it per machine with
// `ExhaustiveTransitions<S, M, C>` below; it is opt-in, never the default.
//
// Strengthens invariant 2 (table form has no fall-through default — an absent
// cell refuses, it does not fall through), invariant 6 (runtime walks the table
// predictably, no hidden dispatch fallback), and invariant 7 (both state._tag
// and msg._tag are load-bearing at the type level).
/**
 * The state × message table form of `update`. Every state of `S` needs a row;
 * a cell inside a row is optional, and leaving one out DECLARES that the state
 * does not accept that message — the runtime refuses it with `NoCellError`
 * naming `acceptedTypes`. `ExhaustiveTransitions` requires every cell instead.
 */
export type Transitions<
  S extends { _tag: string },
  M extends { _tag: string },
  C extends Cmd,
> = {
  [P in S["_tag"]]: Partial<ExhaustiveTransitions<S, M, C>[P]>;
};

// === ExhaustiveTransitions: the opt-in "every cell must exist" floor ===
//
// The same table with every cell REQUIRED — what `Transitions` was before
// optional cells landed (#203). It is one definition, not a second copy:
// `Transitions` is this type with each row made `Partial`, so the cell
// signature can never drift between the two.
//
// Reach for it when a machine genuinely wants the compiler to force a decision
// per (state, message) pair — a protocol where every pair is meaningful, or a
// table under review. The cost is the one that made it a bad default: every
// refusal has to be spelled as a cell that returns `[state, []]`, and every
// state then reports every message type from `acceptedTypes`.
//
// Use it as an annotation on the table, then hand the table to `defineMachine`:
//
//   const update: ExhaustiveTransitions<State, Msg, Cmds> = { … };
//   export const machine = defineMachine({ init, update });
//
// `satisfies` works the same way and keeps the literal's own type.
/**
 * `Transitions<S, M, C>` with every cell REQUIRED — the opt-in floor for a
 * machine that wants the compiler to force a decision on every (state,
 * message) pair. An annotation on your own table, not a third update form:
 * `defineMachine` takes the annotated table unchanged.
 */
export type ExhaustiveTransitions<
  S extends { _tag: string },
  M extends { _tag: string },
  C extends Cmd,
> = {
  [P in S["_tag"]]: {
    [K in M["_tag"]]: (
      state: Extract<S, { _tag: P }>,
      msg: Extract<M, { _tag: K }>,
      // Same reentrancy guard as `Reducer`: a transition cell that returns a
      // Promise (async / inline-await) is the suspended-blocking turn the canon
      // forbids, so its return is the non-thenable `SyncReturn<S, C>`.
    ) => SyncReturn<S, C>;
  };
};

// === Cmd: namespace for conditional Cmd emission ===
//
// Two recurring frictions in reducer cells:
//
//   1. "Emit cmd X only when condition Y holds."
//      Hand-rolled: `cond ? [{ _tag: "x", ... }] : []`
//      With Cmd:    `Cmd.when(cond, { _tag: "x", ... })`
//
//   2. "Emit cmd X carrying a value that may be undefined; if undefined,
//      emit nothing."
//      Hand-rolled: `value !== undefined ? [{ _tag: "x", value }] : []`
//      With Cmd:    `Cmd.whenDefined(value, (v) => ({ _tag: "x", value: v }))`
//
// Both forms return `readonly C[]` so they spread cleanly into the cmds
// array returned by a Transitions cell:
//
//   return [next, [
//     ...Cmd.when(state.tabId !== undefined, { _tag: "detach_debugger", tabId: state.tabId }),
//     ...Cmd.whenDefined(state.queueItemId, (id) => ({
//       _tag: "queue:complete", queueItemId: id, status: "done",
//     })),
//   ]];
//
// `Cmd` as a value namespace coexists with `Cmd<T>` as a type — TypeScript's
// declaration merging puts them in different name spaces (type vs. value).
// The reader sees `Cmd<...>` in type position and `Cmd.when(...)` in
// expression position; no ambiguity at use sites.
//
// Why a namespace and not top-level `when` / `whenDefined`: `when` at module
// scope reads as a generic conditional, but these helpers are specifically
// for *Cmd emission* (return `readonly C[]`, the cmds-array contract of
// every Transitions cell). The namespace pins that intent at the call site.
/**
 * The helpers for building Cmds: `Cmd.define` declares a typed Cmd constructor,
 * and `Cmd.none`, `Cmd.batch`, `Cmd.when` and `Cmd.whenDefined` build the Cmd
 * list an update cell returns.
 */
export const Cmd = {
  /**
   * Declare a typed Cmd constructor (ADR 0014, 0021). Returns the builder —
   * `fetch({ url })` yields `{ _tag: "fetch", url }` — carrying the minted Msg
   * builders `fetch.ok(cmd, value)` / `fetch.err(cmd, error)` (for replay
   * logs and tests) and the declaration the runtime edge parses against.
   * `Settled<typeof fetch>` is the two-arm Msg union it settles with;
   * `defineMachine({ cmds: [fetch] })` folds that union into the machine's `M`.
   *
   *   const fetch = Cmd.define("fetch", {
   *     input: z.object({ url: z.string() }),
   *     ok: z.object({ status: z.number(), body: z.string() }),
   *     err: ["not_found", "timeout"],
   *   });
   *
   * `input` and `ok` take any Standard Schema whose `validate` is synchronous:
   * zod directly, Effect Schema through `Schema.toStandardSchemaV1(...)`. `err`
   * is the `_tag` list the handler may fail with; the runtime adds
   * `malformed_result` for an `Ok` value the `ok` schema rejects.
   *
   * The handler returns an outcome and the engine mints the Msg:
   *
   *   fetch: async (cmd, { ok, err }) =>
   *     res.status === 404 ? err({ _tag: "not_found" }) : ok(await res.json()),
   *
   * A throw or an undeclared tag goes to the error sink, never to `fetch_err`.
   * The handler reads its services off the plain `ctx` handed to `run` (ADR
   * 0020).
   *
   * A Cmd must not wait; see `DepKeyedSub` for anything that watches.
   */
  define: defineCmd,

  /**
   * The empty Cmd array. Typed `readonly never[]` so it's assignable to any
   * `readonly C[]` for any `C extends Cmd`. Use in `init` returns and
   * Transitions cells that emit zero effects:
   *
   *   init: (loaded) => [loaded ?? initial, Cmd.none],
   *   tick: (state) => [state, Cmd.none],
   *
   * Elm's `Cmd.none` analogue. Cultural signal alongside the runtime help:
   * `[state, Cmd.none]` reads as intent ("this transition emits nothing"),
   * `[state, []]` reads as "empty array of what".
   *
   * Frozen at runtime so a downstream consumer can't `.push()` into the
   * shared reference.
   */
  none: Object.freeze([]) as readonly never[],

  /**
   * Flat concat of cmd arrays. Use when a cell composes effects from
   * multiple conditional sources:
   *
   *   return [next, Cmd.batch(
   *     Cmd.whenDefined(state.queueItemId, (id) => ({ _tag: "complete", id })),
   *     Cmd.when(state.windowId !== undefined, { _tag: "close_window", windowId }),
   *     [{ _tag: "detach_debugger", tabId: state.tabId }],
   *   )];
   *
   * `<const C>` keeps inline cmd literals' discriminants narrow (same
   * rationale as `when` / `whenDefined` above).
   */
  batch: <const C extends Cmd>(
    ...arrs: readonly (readonly C[])[]
  ): readonly C[] => {
    const out: C[] = [];
    for (const arr of arrs) out.push(...arr);
    return out;
  },

  /**
   * Emit `cmd` wrapped in a single-element array iff `cond` is true.
   * Otherwise return the empty array. Spreads cleanly into the cmds array
   * returned by a Transitions cell.
   *
   * `const C` (TypeScript 5.0+) keeps the inferred `_tag:` discriminator
   * literal narrow when called with an object literal — so `Cmd.when(b,
   * { _tag: "x", ... })` infers as `{ _tag: "x", ... }`, not `{ _tag:
   * string, ... }`, and stays assignable to a discriminated-union arm
   * without `as const` at the call site.
   */
  when: <const C extends Cmd>(cond: boolean, cmd: C): readonly C[] =>
    cond ? [cmd] : [],

  /**
   * If `value` is defined, call `build(value)` and emit the resulting cmd
   * wrapped in a single-element array. If `value` is `undefined`, return
   * the empty array. `value` is narrowed to `T` inside `build`.
   *
   * `const C` on the return type keeps the callback's object-literal
   * `_tag:` field narrow (see `when` above for the full rationale).
   */
  whenDefined: <T, const C extends Cmd>(
    value: T | undefined,
    build: (value: T) => C,
  ): readonly C[] => (value !== undefined ? [build(value)] : []),
} as const;

// === SubId: branded string for Sub identity ===
//
// Subs are reconciled by id on every transition (canon §2.5, invariant 7).
// Before branding, `Sub.id` was a raw `string` — a typo at one call site and a
// different typo at another would silently produce two distinct subs that
// looked identical to a human reader. The brand makes id construction explicit
// (`subId("...")`) and catches accidental string-where-SubId at the type
// level.
//
// The brand is structural: `string & { __brand: "SubId" }`. The `subId(s)`
// constructor is the ONE permitted cast in the substrate — every other call
// site must go through it.
/** The branded string that identifies a running Sub. Build one with `subId`. */
export type SubId = string & { readonly __brand: "SubId" };

/**
 * Construct a `SubId` from a string. Use this everywhere a Sub literal is
 * built — including ids derived from runtime data (`subId(\`ws:${auditId}\`)`).
 * The brand is structural, not nominal, so dynamic ids are permitted; the
 * constructor's job is to make the identity decision explicit at every call
 * site so the type system can catch accidental raw-string drift.
 *
 * Strengthens invariant 7 (identity is explicit).
 */
export function subId(s: string): SubId {
  return s as SubId;
}

/**
 * A running subscription as its runner sees it: its `_tag`, the `deps` value
 * the machine's `subs` entry returned, and an `id` derived from both. Use it to
 * declare a machine's Sub union and to type the `sub` argument of a runner.
 *
 * A machine never builds one. It declares `{ _tag, deps(state) }` in `subs`
 * (see `DepKeyedSub`) and the engine derives the rest. A runner reads its data
 * off `sub.deps`. `id` is `structuralHash({ _tag, deps })`, so it changes
 * exactly when the type or the deps value does, which is when the engine
 * restarts the runner.
 */
export type Sub<T extends string = string, D = unknown> = {
  readonly id: SubId;
  readonly _tag: T;
  readonly deps: D;
};

/**
 * The cleanup function a Sub runner returns. The runner opens a resource and
 * returns the function that closes it. The engine calls it when the Sub's
 * `deps` go null (turned off), when they change (restarted: the old `Dispose`,
 * then a fresh runner), and when the runtime stops. A returned Promise is
 * awaited by `stop()`, with a bound.
 */
export type Dispose = () => void | Promise<void>;

// === Built-in sub runners: names every engine ships ===
//
// Each engine ships a runner for these Sub types, so a machine declares one
// and passes no `subscribe` entry for it (#270 R1.1). A `subscribe` entry of
// the same name handed to `run` replaces the built-in (#270 R2.1) — a test
// swaps in a fake clock that way.
//
// `timer` dispatches `deps.msg` once, `deps.ms` after it starts. A changed
// `ms` or `msg` is a changed `deps`, so the engine restarts the countdown.
/** The `deps` a `timer` Sub declares: fire `msg` once, `ms` after it starts. */
export type TimerDeps<M> = { readonly ms: number; readonly msg: M };
/** The built-in `timer` Sub, as its runner sees it. */
export type TimerSub<M> = Sub<"timer", TimerDeps<M>>;
/** The Sub types every engine ships a runner for. */
export type BuiltinSubType = "timer";
/** The built-in Subs a machine over `M` may declare without declaring them. */
export type BuiltinSub<M> = TimerSub<M>;

/**
 * The one `id` of a Sub: a structural hash of its `_tag` and its `deps`
 * value. Same type and same deps → same id → the running Sub is left alone.
 */
export function subIdOf(type: string, deps: unknown): SubId {
  return subId(structuralHash({ _tag: type, deps }));
}

// === depsInactive: the dep-keyed gate, defined ONCE ===
//
// "This Sub has no slice in this state" is one fact every engine's reconcile
// and `replay`'s desired set read (all through `desiredSub`), so it gets one
// definition rather than a `deps === null` written at each.
//
// It reads NULLISH, not `null`. `(s) => s.runId` over an optional field is the
// natural projection an author writes, and it yields `undefined` on the states
// that mean "inactive"; a `=== null` gate armed the Sub there and hashed the
// slice to the string `"undefined"` — one shared key under which a resource
// was acquired for a state that had none. The typed alternative (`deps: (s) =>
// {} | null`) would reject that projection at compile time, but it also rejects
// every battery's `(state) => TKey | null` for an unconstrained `TKey`, so the
// gate is widened instead of the type narrowed.
export function depsInactive(deps: unknown): boolean {
  return deps === null || deps === undefined;
}

// === structuralHash: deterministic, order-independent id from a deps value ===
//
// The id of a dep-keyed Sub (invariant 7 — identity is explicit) is DERIVED
// from the slice of state the Sub depends on, never hand-authored. So adding a
// field to `deps` changes the id exactly when that field changes, and a
// churning id — the named #1 Sub bug (a Sub that remounts every tick, so its
// timer never fires) — becomes impossible by construction: the author cannot
// build the id wrong because the author does not build it.
//
// Determinism is load-bearing (invariant 2 — the reconcile pass runs inside
// the pure-transition path's reconcile step; the same `deps` must always hash
// to the same id). So: NO `Date`, NO random, NO insertion-order dependence.
// Object keys are sorted so `{ runId, phase }` and `{ phase, runId }` hash
// identically — the canonical "name the slice → stable key" adaptation FoldKit
// makes for TS (its `modelToDependencies`), which Elm gets free from its
// structural compare.
//
// The supported `deps` shape is plain JSON-compatible data (string / number /
// boolean / null / array / plain object). A function, class instance, symbol,
// or bigint in `deps` is a programming error — `deps` names a state SLICE, and
// state is a value (invariant 1); such a value would also break the
// determinism this hash promises. The walk throws on all of them to surface
// that loudly rather than silently producing an unstable — or, worse, a
// COLLIDING — id.
//
// The non-plain OBJECT case is the one that bites: `Object.keys` reports no own
// enumerable property on a `Date`, `Map`, `Set`, `Error`, or a typical class
// instance, so a walk that trusts it renders every one of them — and `{}` —
// as `"{}"`. That is not an unstable id, it is ONE id for every value, which
// defeats the identity filter (a foreign run's message compares equal), pins a
// dep-keyed Sub to its first slice forever, and makes a battery's handle table
// return the previous key's handle. The guard is therefore on the PROTOTYPE
// (`Object.prototype` or `null`), not on a list of known classes: a
// user-defined `RunKey` is refused by the same rule as `Date`, and no future
// exotic builtin slips through.
//
// Rendering `Date`/`Map`/`Set` structurally was the alternative. It was
// rejected: it buys a second rule to remember for a value the author can
// project in one call (`startedAt.toISOString()`), and `Map`/`Set` iteration is
// INSERTION-ordered, so any faithful rendering is order-sensitive — exactly the
// churn this hash exists to prevent. One rule, stated once: plain data only.
//
// It is also the ONE "turn this key value into a stable string" primitive the
// Sub factories in `src/subs/` address their interpret-local handle tables
// with, so a battery's key rendering and the kernel's Sub identity can never
// drift into two hashes for one fact.
/**
 * Turn a plain-data value into a stable string that does not depend on object
 * key order. Use it wherever two values must compare equal by content, as the
 * engine does for Sub ids.
 */
export function structuralHash(deps: unknown): string {
  return stableStringify(deps);
}

function stableStringify(value: unknown): string {
  if (value === null) return "null";
  const t = typeof value;
  if (t === "string") return JSON.stringify(value);
  if (t === "number" || t === "boolean") return String(value);
  if (t === "undefined") return "undefined";
  if (t === "function") {
    throw new Error(
      "@demlik/tea: structuralHash received a function in `deps`. " +
        "A dep-keyed Sub's `deps` must be a plain state slice (string / number / " +
        "boolean / null / array / object), not a closure — see invariant 1.",
    );
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  if (t === "object") {
    // Plain-object gate. `Object.keys` is only a faithful reading of a value
    // whose prototype is `Object.prototype` (or `null` — a bag built with
    // `Object.create(null)` is plain by every measure that matters here).
    // Anything else keeps its data somewhere `Object.keys` cannot see, and
    // would render as `"{}"` — one id for every such value.
    const proto = Object.getPrototypeOf(value) as object | null;
    if (proto !== Object.prototype && proto !== null) {
      const ctor = (value as { constructor?: { name?: string } }).constructor;
      const label = ctor?.name ?? "object";
      throw new Error(
        `@demlik/tea: structuralHash received a non-plain object (${label}) in \`deps\`. ` +
          "A `Date`, `Map`, `Set`, `Error` or class instance carries no own enumerable " +
          "properties, so every one of them would hash to the same id as `{}` — a silent " +
          "collision, not a wrong-looking key. Project it to plain data first " +
          "(e.g. `startedAt.toISOString()`, `[...set].sort()`) — see invariant 1.",
      );
    }
    const obj = value as Record<string, unknown>;
    // A key holding `undefined` is an absent key, as in JSON: `{ name:
    // undefined }` and `{}` are one slice, so they are one id.
    const keys = Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(",")}}`;
  }
  // bigint / symbol — not JSON-representable; same class of error as function.
  throw new Error(
    `@demlik/tea: structuralHash received an unsupported \`deps\` value of type "${t}". ` +
      "Use plain JSON-compatible data for a dep-keyed Sub's `deps`.",
  );
}

// === DepKeyedSub<S, U>: what a machine declares in `subs` ===
//
// The machine names a Sub's `_tag` and the slice of state it depends on
// (`deps`). That is all it says — a Sub is data (#251 R1.4, spike #252). The
// engine derives the rest:
//
//   - the **gate** = `deps(state)` nullish ⇒ off in this state (stopped if
//     running); anything else ⇒ on.
//   - the **id** = `structuralHash({ _tag, deps })` — changes exactly when the
//     slice changes (restart), stable otherwise (left alone). A constant `deps`
//     (`() => ({ name: "main" })`) is a Sub that runs for the machine's life.
//   - the **runner** = `subscribe[type]` handed to `run`, or the engine's
//     built-in of that name (`timer`). The runner gets `{ id, _tag, deps }`.
//
// This is the FoldKit `modelToDependencies` shape, and Elm's: a Sub names the
// state slice it depends on, the kernel keys on that slice, and the code that
// opens the resource lives with the host, never on the machine.
//
// `DepKeyedSub<S, U>` distributes over the Sub union `U`: each variant
// `Sub<T, D>` becomes `{ _tag: T; deps: (state: S) => D | null | undefined }`,
// so an entry's `deps` is checked against the data its runner will read.
//
// Strengthens invariant 4 (external lifecycle owned by the substrate) and
// invariant 7 (identity derived, never hand-authored).
/**
 * One entry of a machine's `subs`: a Sub `_tag` plus `deps(state)`, which
 * returns the data the runner needs, or `null` to keep the Sub off.
 */
export type DepKeyedSub<S, U extends Sub = Sub> =
  U extends Sub<infer T, infer D>
    ? {
        readonly _tag: T;
        /**
         * The slice of state this Sub depends on. `null` or `undefined` ⇒ off in
         * this state (see `depsInactive`), so `(s) => s.optionalRunId` gates
         * correctly. Pure (invariant 2). Plain JSON-compatible data only
         * (invariant 1): the structural hash THROWS on a `Date`, `Map`, `Set`,
         * `Error` or class instance rather than collapsing them onto one id.
         */
        readonly deps: (state: S) => D | null | undefined;
      }
    : never;

// === desiredSub: one entry's Sub at one state, derived ONCE ===
//
// The engines' reconcile and `replay`'s desired set both ask "what Sub does
// this entry want in this state?", so the answer has one definition: `null`
// when the entry is off, else `{ id, _tag, deps }` with the derived id. It may
// throw — `deps` is user code, and `structuralHash` refuses non-plain data —
// and each caller decides what a throw means for it.
/** An entry of `Machine.subs`, read structurally (its `U` erased). */
export type SubEntry<S> = {
  readonly _tag: string;
  readonly deps: (state: S) => unknown;
};

/** The Sub `entry` wants at `state`, or `null` when it is off there. */
export function desiredSub<S>(entry: SubEntry<S>, state: S): Sub | null {
  const deps = entry.deps(state);
  if (depsInactive(deps)) return null;
  return { id: subIdOf(entry._tag, deps), _tag: entry._tag, deps };
}

/**
 * Every Sub `machine` wants at `state`, keyed by id. Two entries that derive
 * one id are one Sub, with the last successful descriptor winning. The
 * engine can handle individual read errors and keep reconciling other entries.
 * Without an error handler, the first read error propagates.
 */
export function desiredSubs<S>(
  machine: { readonly subs?: ReadonlyArray<SubEntry<S>> },
  state: S,
  onReadError?: (error: unknown, entry: SubEntry<S>) => void,
): ReadonlyMap<string, Sub> {
  const desired = new Map<string, Sub>();
  for (const entry of machine.subs ?? []) {
    try {
      const sub = desiredSub(entry, state);
      if (sub !== null) desired.set(sub.id, sub);
    } catch (error) {
      if (onReadError === undefined) throw error;
      onReadError(error, entry);
    }
  }
  return desired;
}

// === Identity<S, M>: declare the instance's identity once; the kernel drops
//     mis-addressed messages before they reach `update` ===
//
// Without this: the substrate dispatches EVERY message to `update`, so an
// author who needs "this message is for THIS run" must repeat
// `if (msg.runId !== state.runId) return [state, []]` in every reducer cell.
// Forget one cell and a stale or foreign run's message is applied → silent
// corruption. That per-cell check is a rung-4 runtime stand-in for invariant 7
// (identity is explicit): the identity invariant the host already holds (one
// instance per run — `idFromName(runId)`) is re-asserted, cell by cell, where
// it can be forgotten.
//
// `Identity<S, M>` lifts that to ONE declaration the kernel enforces. The
// machine names two projections:
//
//   - `ofState(state)`  → the identity THIS instance owns, derived from state.
//   - `ofMsg(msg)`       → the identity a message is ADDRESSED to, or
//                          `undefined` when the message carries no identity
//                          (lifecycle messages like `boot`, or `start_audit`
//                          before the run exists — those are never dropped).
//
// Per transition the kernel compares `ofMsg(msg)` to `ofState(state)` by
// `structuralHash` (so the identity can be any plain value, same machinery the
// dep-keyed Sub id uses). A message addressed to a DIFFERENT identity is
// dropped BEFORE `update` runs — the reducer never sees it, so no cell needs a
// guard. A message with `ofMsg === undefined` is identity-agnostic and always
// reaches `update`.
//
// Two projections rather than a single `(state) => state.runId`: the kernel
// needs BOTH the state's identity AND the message's to compare, and splitting
// them keeps the comparison `K`-to-`K` with no `as` cast (a message union
// carries its identity field on only SOME arms — `ofMsg` narrows per arm in
// author-land, returning `undefined` on the arms that have none, instead of
// the substrate reaching into `msg.runId` it cannot type).
//
// Opt-in (escape hatch): a machine that declares no `identity` skips the filter
// entirely — every message reaches `update`, exactly as before.
//
// Strengthens invariant 7 (identity is explicit — declared once, derived
// deterministically, kernel-enforced rather than re-checked per cell) and
// invariant 6 (the runtime is small and inspectable — a mis-addressed message
// is dropped at ONE observable point, not silently mishandled in N cells).
/**
 * A machine's optional message filter: `ofState` names the identity this
 * instance owns, and `ofMsg` the identity a Msg is addressed to. The engine
 * drops a Msg addressed to a different identity before `update` runs.
 */
export interface Identity<S, M> {
  /** The identity THIS instance owns. Pure (invariant 2); plain value. */
  readonly ofState: (state: S) => unknown;
  /**
   * The identity a message is addressed to, or `undefined` when the message
   * carries no identity (lifecycle / pre-identity messages — never dropped).
   * Pure (invariant 2); plain value when defined.
   */
  readonly ofMsg: (msg: M) => unknown;
}

/** An answer that requires an identity but carries none. */
export const missingAnswerIdentity = Symbol("tea.missingAnswerIdentity");

function identityDrop<S, M>(
  identity: Identity<S, M> | undefined,
  state: S,
  msg: M,
): boolean | typeof missingAnswerIdentity {
  if (identity === undefined) return false;
  const addressed = identity.ofMsg(msg);
  if (addressed === missingAnswerIdentity) return addressed;
  if (addressed === undefined) return false;
  const own = identity.ofState(state);
  return own !== undefined && structuralHash(addressed) !== structuralHash(own);
}

/**
 * Return `true` when the engine would let `msg` through the identity filter,
 * or `false` when it would drop it. `applyCell`, `tryApplyCell`, `foldMsgs` and
 * `replay` ask it for you and leave a dropped Msg out of the fold, as `run`
 * does. Call it yourself only to learn before stepping whether the Msg will
 * count, for example to record only the Msgs a transition applied.
 */
export function matchesIdentity<S, M>(
  identity: Identity<S, M> | undefined,
  state: S,
  msg: M,
): boolean {
  return identityDrop(identity, state, msg) === false;
}

// === Port<T>: typed escape hatch for "data leaving the runtime" ===
//
// Subscribers receive every emitted value synchronously (same fanout
// discipline as `runtime.observe`).
//
// Why Ports are a substrate primitive, distinct from State and Observe:
// - **State** is "the world as the program sees it." Folding outgoing
//   announcements into State turns ephemeral signals into persisted facts —
//   the classic anti-pattern that motivated this primitive.
// - **Observe** sees every transition `(msg, state)`. That's the right channel
//   for devtools and logging, but it forces every consumer to filter the
//   entire firehose for a single signal.
// - **Ports** are typed and selective: one channel per concept, subscribers
//   only see what the handler chose to emit. Mirrors Elm's outgoing-port
//   semantics — a typed declaration with `port` keyword whose values flow
//   out of the program to the host.
//
// Port identity is **by reference** — the returned object IS the identity.
// Name is metadata for debugging. To prevent the "two modules definePort the
// same name expecting to share a channel, silently get distinct ports" class
// of bug, `definePort` asserts the name has not been seen in this process —
// the symmetric runtime check to `SubId` (canon §2.12, invariant 7). Each
// definePort call must use a unique name; if two modules need the same port,
// one module exports it and the other imports it.
/**
 * A named, typed channel for values leaving the runtime. A Cmd handler sends on
 * it with `ctx.emit(port, value)` and a host listens with
 * `runtime.subscribePort`; create one with `definePort`.
 */
export interface Port<T> {
  readonly __brand: "port";
  readonly name: string;
  // Phantom field — never assigned, never read at runtime. Carries `T` for
  // inference at `ctx.emit` and `subscribePort` call sites. Using `?` so
  // `definePort` can produce a Port without constructing a value of `T`.
  readonly __t?: T;
}

/**
 * Augmentation injected onto `ctx` inside Cmd handlers. Handlers receive
 * `ctx & PortEmitter` so they can call `ctx.emit(port, value)` synchronously.
 * Subscribers registered via `runtime.subscribePort(port, listener)` receive
 * the value immediately.
 *
 * Emitting to a port with no subscribers is a no-op (does not throw).
 */
export interface PortEmitter {
  emit<T>(port: Port<T>, value: T): void;
}

// === NoCtx: the context-free marker ===
//
// A handler, Sub, or machine that reads NOTHING from `ctx` says so by using
// `NoCtx` for its Ctx slot. This is the DELIBERATE absence of context — not
// the accidental `unknown` looseness that erodes a boundary (see issue #64).
//
// `unknown` at a Ctx seam is ambiguous: it can mean "I intentionally need no
// context" OR "I gave up tightening this type." `NoCtx` resolves that
// ambiguity at the type level. A reader (and the next agent) sees `NoCtx` and
// knows the context-free-ness is a choice the author made, not a hole.
//
// Shape: an empty readonly record. A `Ctx & PortEmitter` is-a `NoCtx`, so a
// context-free handler still composes at a richer call site. It carries no
// own fields, so the name's claim ("reads nothing from ctx") is what callers
// read at the seam.
//
// Strengthens invariant 6 (no silent looseness — a context-free seam is named,
// not inferred) and invariant 8 (the boundary is legible; `unknown` stays
// reserved for genuine wire-edge erasure, not for "didn't bother").
/**
 * The `Ctx` of a machine whose handlers read nothing from context. Use it in
 * place of `unknown` to say so on purpose.
 */
export type NoCtx = Readonly<Record<never, never>>;

// === HandlerCtx<Ctx>: the ctx a Cmd handler is handed ===
//
// The machine's `Ctx` plus the kernel's `emit`. A machine that declares no
// context (`ctx: undefined`, or `void`) has no Ctx half to add, so that half
// becomes `unknown` before the intersection — `undefined & PortEmitter` would
// otherwise reduce to `never` and leave the handler unable to reach `emit`,
// `ok` or `err` at all (#296). The check is wrapped in a tuple so a `Ctx`
// that merely MAY be undefined (`Foo | undefined`) is left alone, and `any`
// is left as `any` rather than narrowed to the kernel's half.
//
// Every handler-ctx site builds on this one alias, so the rule lives here.
export type HandlerCtx<Ctx> = (0 extends 1 & Ctx
  ? Ctx
  : // biome-ignore lint/suspicious/noConfusingVoidType: `void` catches both a `ctx: undefined` and a `ctx: void` machine; `undefined` alone misses the second
    [Ctx] extends [void]
    ? unknown
    : Ctx) &
  PortEmitter;

// === Interpret<M, C, Ctx>: record-of-handlers form of `interpret` ===
//
// Each cell receives the narrowed Cmd and the runtime-augmented Ctx
// (`HandlerCtx<Ctx>`) and resolves to a follow-up Msg, a list of them, or
// `void` (fire-and-forget). A list is dispatched in order as follow-ups, the
// way Elm's `Cmd.batch` answers with several Msgs (#324).
//
// **The injected `dispatch` — the typed Cmd→Msg edge.** A leaf handler that
// resolves on its own returns its follow-ups — one Msg, a list of them, or
// nothing (`Promise<M | readonly M[] | void>`) — and IGNORES the third
// argument. A DETACHED handler (one that hands long-running work to
// `ctx.waitUntil` and CANNOT return its terminal Msg inline — awaiting
// it would deadlock the serial dispatch tail) fires its terminal Msg through
// this injected `dispatch` instead. Today such a handler reaches for a
// host-wired `ctx.dispatch` typed to the FULL Msg union — so a typo'd or wrong
// terminal Msg from a detached site compiles silently (rung 5: the allowed set
// lives only in a comment). `wrapDetached<C, Allowed>` (in `../runtime-types`)
// narrows THIS injected `dispatch` to the Cmd's declared result-Msg set, so a
// wrong terminal Msg fails to compile (rung 2).
//
// Additive: the third arg is OPTIONAL (`dispatch?: (msg: M, part?: number) => …`), so a
// handler declaring only `(cmd, ctx)` stays assignable, and a unit test that
// invokes a handler directly with two args still typechecks. The kernel ALWAYS
// passes the dispatch (see `callHandler` in `../internal/engine/loop.ts`); the
// optionality is purely a backward-compatibility affordance on the TYPE, not a
// runtime "maybe absent". A handler authored via `wrapDetached` receives a
// NARROWER view of this dispatch (only its declared result-Msg set).
//
// A named type so consumers can type the free-standing handler dictionary
// they hand `run` with `Interpret<MyMsg, MyCmd, MyCtx>` instead of
// re-declaring the mapped type at every effects module.
//
// A cell's `ctx` is the machine's plain `Ctx` plus the kernel's `emit`; tea
// does no dependency injection (ADR 0020), so every handler reads the same
// object `run` was handed.
//
// Strengthens invariant 2 (the record form has no fall-through default to
// hide impurity behind) and invariant 7 (identity is explicit — the Cmd
// variant set is load-bearing at the type level).
//
// **A `Cmd.define`d Cmd's cell returns an `Outcome` (ADR 0021).** Its ctx also
// carries the `ok` / `err` builders (`OutcomeHelpers`), `err` typed to the
// def's declared tags, and the engine mints `<name>_ok` / `<name>_err` from
// what it returns. Such a cell resolves to an outcome or nothing, never a Msg.
// A hand-written Cmd's cell returns a Msg, a list of Msgs, or nothing.
/**
 * The Cmd handler table an engine is handed: one async handler per Cmd type.
 * Leaving a Cmd type out is a compile error.
 */
export type Interpret<M extends { _tag: string }, C extends Cmd, Ctx> = {
  [K in C["_tag"]]: InterpretCell<M, Extract<C, { _tag: K }>, Ctx>;
};

/**
 * One cell of {@link Interpret}: the outcome-returning form for a
 * `Cmd.define`d Cmd, the form returning a Msg, a list of Msgs or nothing for a
 * hand-written one. A Cmd is `Cmd.define`d exactly when its `E` phantom is
 * declared (not `unknown`). A returned list is dispatched in order.
 *
 * `dispatch` (#1060): in a logged run it puts `msg` on the log as this
 * delivery's answer and returns a Promise that settles once the log keeps it,
 * so a handler can `await dispatch(msg, part)`. `part`, a whole number of 1 or
 * more, is the answer's own id: a rerun sends the same answer under the same
 * id, and a part the log already holds writes nothing. A refused Msg returns
 * nothing. Outside a logged run it dispatches and returns nothing, and `part`
 * means nothing. A handler that ignores the return value runs as before; the
 * `void` in its return type keeps a hand-written `(msg) => void` assignable.
 */
export type InterpretCell<M extends { _tag: string }, C extends Cmd, Ctx> =
  unknown extends ErrorsOf<C>
    ? (
        cmd: C,
        ctx: HandlerCtx<Ctx>,
        dispatch?: (msg: M, part?: number) => Promise<void> | void,
        // biome-ignore lint/suspicious/noConfusingVoidType: an interpret handler returns follow-up Msgs or nothing; `void` permits no-return bodies that `M | undefined` would reject
      ) => Promise<M | readonly M[] | void>
    : (
        cmd: C,
        ctx: HandlerCtx<Ctx> & OutcomeHelpers<OkOfCmd<C>, DeclaredErrorsOf<C>>,
        dispatch?: (msg: M, part?: number) => Promise<void> | void,
        // biome-ignore lint/suspicious/noConfusingVoidType: as above — a no-return body is legal
      ) => Promise<Outcome<OkOfCmd<C>, DeclaredErrorsOf<C>> | Owed | void>;

/** The value a Cmd settles with; `unknown` for a hand-written Cmd. */
export type OkOfCmd<C> = C extends { readonly __ok?: infer Ok } ? Ok : unknown;

/** The failures a `Cmd.define`d Cmd's handler may return: its declared tags. */
export type DeclaredErrorsOf<C> = Exclude<ErrorsOf<C>, MalformedResult>;

/**
 * A Cmd handler that reports back through a `dispatch` limited to the Msgs it
 * is allowed to send. Use it for work that outlives the handler call, and adapt
 * it into an `Interpret` cell with `wrapDetached`.
 *
 * Such a handler hands its long-running work to `ctx.waitUntil(...)` and cannot
 * return its terminal Msg inline, because awaiting it would deadlock the serial
 * dispatch tail. So it returns `Promise<void>` and dispatches instead.
 * `Allowed` is the Cmd's declared result-Msg set (e.g.
 * `GraphFinished | GraphFailed`), and `dispatch` takes only those, so a wrong
 * or mistyped terminal Msg fails to compile.
 */
export type InterpretDetached<
  C extends Cmd,
  Allowed extends { _tag: string },
  Ctx,
> = (
  cmd: C,
  ctx: HandlerCtx<Ctx>,
  dispatch: (msg: Allowed) => void,
) => Promise<void>;

// === Subscribe<M, U, Ctx>: the sub runners an engine is handed at run ===
//
// A returned Promise from the `Dispose` is AWAITED by `stop()` (bounded), so an
// async teardown a host relies on before evicting the isolate actually
// completes. Mid-run reconcile does not await it — the reconcile pass is
// synchronous by construction (invariant 2) — but the promise is tracked from
// the moment it exists, so `stop()` catches it either way.
//
// A runner's `dispatch` never runs a transition on the runner's own call
// stack (spike #260): the engine queues the Msg behind the step in progress.
//
// Strengthens invariant 7 (identity is explicit — the Sub variant set is
// load-bearing at the type level).
/**
 * The Sub runner table an engine is handed: one runner per Sub type. Leaving a
 * Sub type out is a compile error. Each runner receives the running Sub
 * (`{ id, _tag, deps }`), the Ctx and a `dispatch`. It opens its resource,
 * dispatches Msgs from it, and returns the `Dispose` the engine calls when the
 * Sub stops.
 */
export type Subscribe<M extends { _tag: string }, U extends Sub, Ctx> = {
  [K in U["_tag"]]: (
    sub: Extract<U, { _tag: K }>,
    ctx: Ctx,
    dispatch: (msg: M) => void,
  ) => Dispose;
};

// === InterpretArg / RunHandlers: the handlers an engine is handed at run ===
//
// The Cmd handlers live beside the machine, never on it (#251 R1.1): every
// engine's `run(machine, { interpret, subscribe })` and `/react`'s
// `useMachine(machine, { interpret, … })` take them in their options. So the
// requiredness `Machine.interpret` used to carry lives here instead: a machine
// that emits no Cmd (`C` is `Cmd<never>`) has nothing to interpret and may omit
// the map, and one that emits a real Cmd union must hand over a handler for
// every variant. The tuple-wrap (`[C] extends [Cmd<never>]`) disables the
// distributive conditional, so a real union never degrades to optional because
// one arm happens to be `Cmd<never>`.
/**
 * The `interpret` option of an engine's `run`: optional for a machine that
 * emits no Cmd, required — one handler per Cmd variant — for one that does.
 */
export type InterpretArg<M extends { _tag: string }, C extends Cmd, Ctx> = [
  C,
] extends [Cmd<never>]
  ? { interpret?: Interpret<M, C, Ctx> }
  : { interpret: Interpret<M, C, Ctx> };

/**
 * The `subscribe` option of an engine's `run`: one runner per Sub type the
 * machine declares, except the built-ins (`timer`) the engine already ships.
 * Optional when every declared type is a built-in. An entry named after a
 * built-in replaces it (#270 R2.1), which is how a test drives time.
 */
export type SubscribeArg<M extends { _tag: string }, U extends Sub, Ctx> = [
  Exclude<U["_tag"], BuiltinSubType>,
] extends [never]
  ? {
      readonly subscribe?: Partial<
        // `Exclude` drops the subless marker `Sub<never>`, whose `never` type
        // would otherwise match every key.
        Subscribe<M, Exclude<U, Sub<never>> | BuiltinSub<M>, Ctx>
      >;
    }
  : {
      readonly subscribe: Subscribe<
        M,
        Exclude<U, { readonly _tag: BuiltinSubType }>,
        Ctx
      > &
        Partial<Subscribe<M, BuiltinSub<M>, Ctx>>;
    };

/**
 * The handlers an engine is handed beside a machine: the {@link InterpretArg}
 * Cmd handlers and the {@link SubscribeArg} sub runners. A machine carries
 * neither — it is data, and one machine file runs under any engine.
 */
export type RunHandlers<
  M extends { _tag: string },
  C extends Cmd,
  U extends Sub,
  Ctx,
> = InterpretArg<M, C, Ctx> & SubscribeArg<M, U, Ctx>;

/**
 * A machine beside the handlers it runs under — what a wrapper, a battery's
 * `toMachine` or an agent host hands around, and what an engine takes apart:
 * `run(wired.machine, { ...wired, ctx })`.
 */
export type Wired<
  S,
  M extends { _tag: string },
  C extends Cmd,
  U extends Sub,
  Ctx,
> = { readonly machine: Machine<S, M, C, U, Ctx> } & RunHandlers<M, C, U, Ctx>;

// === Machine: pure data, host-agnostic ===
//
// `update` is stored as a union of the two record forms — the runtime branches
// on shape at dispatch time. The public `defineMachine` overloads enforce one
// shape per call so consumers never see the union themselves.
//
// - Reducer form: `Reducer<S, M, C>` — flat record keyed by Msg._tag;
//   exhaustiveness enforced by the mapped type.
// - Transitions form: `Transitions<S, M, C>` — 2D table keyed by
//   `state._tag` then `msg._tag`; only available when `S extends { _tag:
//   string }`. Conditional in the union so machines without a discriminated
//   State don't widen to include this branch.
//
// `M` is constrained to `{ _tag: string }` because both record forms require
// a string discriminant.
//
// A machine carries no handlers (#251 R1.1, R1.4). `interpret` and the sub
// runners are code, and the machine is data: they arrive where the machine is
// run — `run(machine, { interpret, subscribe })`, `useMachine(machine, { … })`
// — so one machine file runs unchanged under any engine. Their conditional
// requiredness lives on {@link RunHandlers}.
/**
 * A machine as plain data: `init`, `update`, and optionally `subs`, `cmds` and
 * `identity`. Build one with `defineMachine` and hand it to an engine's `run`.
 */
export type Machine<
  S,
  M extends { _tag: string },
  C extends Cmd,
  U extends Sub,
  Ctx,
> = {
  /**
   * Boot the runtime. Called once by `run(...)` with whatever `Store.load()`
   * returned: `null` on fresh boot, the persisted state on rehydrate.
   *
   * Both fresh and restored init may return a new State and Cmds. Init is
   * pure: it describes effects; handlers perform them. The engine saves the
   * returned State, reconciles its Subs, then runs its Cmds. Under `run`'s
   * `boot: "restored"` with a loaded State the Cmds are not run (ADR 0039).
   *
   * Put state-conditional resume work here, with the in-flight phase in the
   * returned State so a fast Sub cannot start it again. A host Msg sent after
   * `ready` runs after Subs have opened and supplies no such ordering.
   * Recorded replay starts from captured post-init State without calling init.
   */
  init: (loaded: S | null, ctx: Ctx) => readonly [S, readonly C[]];
  /**
   * The typed Cmd constructors this machine emits (`Cmd.define`). Declared
   * through `defineMachine({ cmds })`, which derives `C` and the settled half
   * of `M` from them; the runtime reads the list to parse each handler's
   * `_ok` value against its `ok` schema and stamp `at` at the interpret edge.
   * A machine of hand-written Cmds omits it and runs exactly as before.
   */
  readonly cmds?: readonly AnyCmdDef[];
  update:
    | Reducer<S, M, C>
    // Wrap in tuple to disable distributive conditional behavior. Without
    // `[S]`, TS distributes the conditional across `S`'s union members,
    // producing `Transitions<A,...> | Transitions<B,...>` instead of the
    // desired `Transitions<A|B,...>` — the table form needs a single
    // mapping over the full union of state types, not separate tables per
    // member.
    | ([S] extends [{ _tag: string }] ? Transitions<S, M, C> : never);
  /**
   * The machine's Subs, as data: each entry names a Sub `_tag` and the state
   * slice it depends on (`deps`). The engine derives the id
   * (`structuralHash({ _tag, deps })`) and the gate (`deps` non-null), starts
   * the runner for `_tag` when an entry turns on, leaves it alone while the id
   * holds, restarts it when the id changes, and stops it on `null` or `stop()`.
   *
   * `U` is the machine's own Sub union (`types.sub`); the built-in `timer`
   * (`{ _tag: "timer", deps: (s) => ({ ms, msg }) }`) is always available.
   *
   * Strengthens invariant 4 (lifecycle owned by the substrate) and invariant 7
   * (identity derived, not hand-authored).
   */
  readonly subs?: ReadonlyArray<DepKeyedSub<S, U | BuiltinSub<M>>>;
  /**
   * Phantom — never assigned, never read. `subs` reaches `U` only through a
   * conditional type, which is no inference site, so this is the slot a caller
   * like `run(machine, …)` infers the Sub union from (and so what types its
   * `subscribe` runners). Same device as `Cmd`'s `__ok`. Tuple-wrapped so an
   * empty union (`never`) is still a candidate rather than `undefined`.
   */
  readonly __sub?: readonly [U];
  /**
   * Instance-identity filter. Declares THIS instance's identity once; the
   * substrate drops any message addressed to a DIFFERENT identity before it
   * reaches `update`. Replaces the per-cell `if (msg.runId !== state.runId)`
   * guard entirely — the reducer never sees a foreign-instance message, so no
   * cell needs to check.
   * `applyCell`, `foldMsgs`, `replay` and `drive` drop it the same way, so a
   * test that steps the machine sees what `run` does.
   *
   * Opt-in: a machine that omits `identity` skips the filter (every message
   * reaches `update`, exactly as before). A message whose `ofMsg` returns
   * `undefined` is identity-agnostic and always reaches `update` (lifecycle /
   * pre-identity messages).
   *
   * Strengthens invariant 7 (identity is explicit — declared once, enforced by
   * the substrate) and invariant 6 (mis-addressed messages dropped at one
   * observable point, not per cell).
   */
  identity?: Identity<S, M>;
  /**
   * The update form ("reducer" | "transitions"), stamped non-enumerably by
   * `defineMachine` at construction (see `UpdateForm` / `formOf`). Optional in
   * the type so the structural `Machine` annotation form keeps accepting plain
   * object literals; readers go through `formOf`, which falls back to
   * `detectUpdateForm` when the tag is absent. Never written by hand.
   */
  readonly __form?: UpdateForm;
};

// === foldUpdates: the single internal fold `replay` and `foldMsgs` share ===
//
// Each Msg is dispatched through `applyCell` — the same primitive `run` uses —
// so every fold site agrees on the reducer-vs-transitions form by construction
// (no second copy of the dispatch to drift). `foldUpdates` collects Cmds for
// `replay`; `foldMsgs` consumes the steps without retaining historical Cmds.
//
// Touches no `Store`, no `interpret` handler, and starts no subscription — it
// only calls `update` cells. The two public folds differ only in how they
// enter and what they return: `replay` enters via `init` and returns
// `{ state, cmds, subs }`; `foldMsgs` enters from a base state and returns `S`.
function* updateSteps<S, M extends { _tag: string }, C extends Cmd>(
  machine: CellTable<S, M>,
  state: S,
  msgs: readonly M[],
): Generator<readonly [S, readonly C[]]> {
  for (const msg of msgs) {
    const step = applyCellChecked<S, M, C>(machine, state, msg);
    state = step[0];
    yield step;
  }
}

/**
 * Fold a machine's `update` over a list of Msgs from a starting state, and
 * return the final state with every Cmd the cells emitted. `replay` and
 * `foldMsgs` cover the common cases; use this when you need both the state and
 * the Cmds from a state of your choosing.
 */
export function foldUpdates<S, M extends { _tag: string }, C extends Cmd>(
  machine: CellTable<S, M>,
  initialState: S,
  msgs: readonly M[],
): { state: S; cmds: C[] } {
  let state: S = initialState;
  const cmds: C[] = [];

  for (const [next, emitted] of updateSteps<S, M, C>(machine, state, msgs)) {
    state = next;
    cmds.push(...emitted);
  }

  return { state, cmds };
}

// === foldMsgs: runtime-free client-prediction fold seam (ADR 0006, #211) ===
//
// The reconcile step of Gambetta/Valve authoritative-server prediction:
// `foldMsgs(machine, snapshot, pendingInputs)`.
//
// Distinct from `replay` (the test idiom), by design (ADR 0006):
// - Enters from a direct `base` parameter, NOT via `init`/`loaded` — so
//   reconciliation correctness never depends on the machine author's `init`
//   rehydrate discipline. Takes no `ctx` (the fold calls `update` only).
// - Returns just the final `S` — not `{ state, cmds, subs }`. During prediction
//   the inputs' effects were already sent to the server; re-emitting their Cmds
//   on the client would double-fire, and `subs` are a runtime concern. Returning
//   only `S` makes "replay fires no effects" structural, not caller discipline.
//   A caller that wants the emitted Cmds for assertions uses `replay`.
//
// Invokes no `Store`, no `interpret` handler, and starts no subscription — it
// shares `replay`'s `foldUpdates` fold, which only calls `update` cells, and
// reads the reducer-vs-transitions form via the same `formOf(machine)` reader
// `run`/`replay` use, so it agrees with them by construction.
//
// Per ADR 0006 the runtime-free *guarantee* lives in `src/pure/`, whose module
// graph never reaches `run`; that barrel + the import-graph guard are #213's
// scope. `foldMsgs` ships as a reachable public API from the root entry, which
// is where the whole runtime-free surface publishes since #51.
/**
 * Fold a machine's `update` over a list of Msgs from a base state and return
 * only the final state. Use it for client-side prediction: re-apply
 * unacknowledged inputs on top of a server snapshot without running any effect.
 * A Msg the machine's `identity` would drop under `run` is left out of the
 * fold, as it is there.
 */
export function foldMsgs<
  S,
  M extends { _tag: string },
  C extends Cmd,
  U extends Sub,
  Ctx,
>(machine: Machine<S, M, C, U, Ctx>, base: S, msgs: readonly M[]): S {
  let state = base;
  for (const [next] of updateSteps<S, M, C>(machine, base, msgs)) state = next;
  return state;
}
