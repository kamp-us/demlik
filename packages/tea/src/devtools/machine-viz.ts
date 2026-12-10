/**
 * `toMermaid` — turn a `Machine` into a Mermaid diagram string.
 *
 * PURE. No deps, no AST parsing, no file I/O. The function reads only the
 * `Machine` value it is handed plus optional sample states/msgs/ctx.
 *
 * The trick: TEA update cells are PURE (invariant 2 — they return
 * `[nextState, cmds]` as data, no effects). So we can SAFELY EXECUTE a cell to
 * discover its target state — exactly what `replay` does. That gives us REAL
 * edges (`red --> green : go`) without parsing source. When no sample is
 * provided for a `(state, msg)` pair we cannot resolve the target, so we fall
 * back to a STRUCTURAL self-edge annotated with `?` — visually distinct from a
 * resolved edge and documented in the diagram's legend.
 *
 * Form detection is `formOf(machine)` — the same reader `run`/`replay` use,
 * honoring the authoritative `__form` tag `defineMachine` stamps (falling back
 * to the structural heuristic for machines built without it; #275).
 *
 * What we MUST NOT do (these are the effectful paths, off-limits here):
 *   - call `interpret[*]` handlers (perform I/O)
 *   - call `subscribe[*]` runners (install listeners)
 *   - call `run` / the runtime
 * We MAY call `init`, `update[*]` cells, and each `subs` entry's `deps(state)`
 * — all pure by the invariants (same set `replay` is allowed to touch).
 */

import { type Cmd, formOf, type Machine, type Sub } from "../index";
import { diagramIds, safeLabel } from "./mermaid-id";

// The sanitizers live in a dependency-free module and are re-exported here,
// because a consumer post-processing this drawing needs the same escaping.
export { safeId, safeLabel } from "./mermaid-id";

// === Public options ===

/**
 * Options controlling diagram emission.
 *
 * `samples` is the lever that turns STRUCTURAL edges into RESOLVED edges. For a
 * Transitions machine, providing a sample state for `stateType` AND a sample
 * msg for `msgType` lets us execute `update[stateType][msgType](state, msg)` and
 * read the real target `next._tag`. Sample maps are keyed by the discriminant
 * string (`state._tag` / `msg._tag`).
 *
 * `samples.ctx` is the argument to `init(null, ctx)` — provide it to draw the
 * `[*] -->` initial-state edge. Omitted ⇒ no init edge (annotated as such),
 * because `init`'s signature requires a ctx and we will not invent one.
 */
export interface MachineVizOptions<S, M> {
  samples?: {
    /** Sample state per `state._tag` — unlocks RESOLVED edges + sub annotations. */
    states?: Partial<Record<string, S>>;
    /** Sample msg per `msg._tag` — unlocks RESOLVED edges. */
    msgs?: Partial<Record<string, M>>;
    /** Ctx for `init(null, ctx)` — unlocks the `[*] -->` initial-state edge. */
    ctx?: unknown;
  };
  /** Mermaid layout direction. Default `"TB"` (top-to-bottom). */
  direction?: "TB" | "LR";
  /** Optional diagram title, emitted as a Mermaid front-matter `title:` block. */
  title?: string;
}

// === Edge model ===

type Edge =
  // Resolved: we executed the cell with samples and read the real target.
  | { kind: "resolved"; from: string; to: string; msg: string }
  // Structural: no samples for the pair → target unknown, drawn as a self-loop.
  | { kind: "structural"; from: string; msg: string };

// === toMermaid ===

/**
 * Render a `Machine` as a Mermaid `stateDiagram-v2` string.
 *
 * - **Transitions form** (`update` is a record-of-records): nodes are the
 *   `state._tag` keys; each `(stateType × msgType)` cell becomes an edge. With
 *   samples for both, the edge is RESOLVED by executing the (pure) cell. Without
 *   samples it is STRUCTURAL — a `from --> from : msg?` self-loop (the `?`
 *   suffix marks "target unresolved"). A legend note documents the distinction.
 *   The `[*] -->` init edge is drawn only when `samples.ctx` is provided.
 *
 * - **Reducer form** (`update` values are functions): there is no static phase
 *   graph (state is not a discriminated union over phases). We emit a single
 *   node listing the handled `msg._tag`s and an honest note saying so. No edges
 *   are invented.
 *
 * Output is deterministic for the same input (keys iterated in insertion order,
 * no clocks, no randomness).
 */
export function toMermaid<
  S,
  M extends { _tag: string },
  C extends Cmd,
  U extends Sub,
  Ctx,
>(
  machine: Machine<S, M, C, U, Ctx>,
  // `NoInfer` pins S/M to the `machine` argument so sample object literals in
  // `opts` are CHECKED against the machine's State/Msg unions rather than
  // driving inference (which would widen `{ _tag: "open" }` to `{ _tag: string }`
  // and collide with the machine's discriminated union).
  opts: MachineVizOptions<NoInfer<S>, NoInfer<M>> = {},
): string {
  const direction = opts.direction ?? "TB";
  const stateSamples = opts.samples?.states ?? {};
  const msgSamples = opts.samples?.msgs ?? {};
  const hasCtx = opts.samples !== undefined && "ctx" in opts.samples;

  const mode = formOf(machine);
  const idOf = diagramIds();
  const lines: string[] = [];

  // Front matter — Mermaid reads a YAML `title:` block before the diagram.
  if (opts.title !== undefined) {
    lines.push("---", `title: ${opts.title}`, "---");
  }
  lines.push("stateDiagram-v2");
  lines.push(`  direction ${direction}`);

  if (mode === "reducer") {
    emitReducer(machine, lines);
  } else {
    emitTransitions(machine, lines, idOf, {
      stateSamples,
      msgSamples,
      hasCtx,
      ctx: opts.samples?.ctx,
    });
  }

  // Subscriptions annotation — pure call to each `subs` entry's `deps` per
  // sampled state. Skipped entirely when no state samples are provided (we
  // refuse to invent a state to feed it).
  emitSubscriptions(machine, lines, stateSamples, idOf);

  return lines.join("\n");
}

// === Reducer-form emission ===

/**
 * Reducer form has no phase graph. Emit one node listing the handled msg types
 * plus an honest note. The msg set is the `update` record's keys (the Reducer
 * mapped type guarantees one cell per Msg variant).
 */
function emitReducer(machine: { update: unknown }, lines: string[]): void {
  const msgTypes = Object.keys(machine.update as object);
  const idOf = diagramIds();
  lines.push("  state ReducerMachine {");
  if (msgTypes.length === 0) {
    lines.push("    [*] --> NoMsgs");
    lines.push('    NoMsgs : "(no msg variants — M is never)"');
  } else {
    for (const m of msgTypes) {
      lines.push(`    ${idOf(m)} : ${safeLabel(m)}`);
    }
  }
  lines.push("  }");
  // The note IS the design honesty: no edges, because reducer-form state is not
  // a discriminated union over phases — there is no static target to draw.
  lines.push("  note right of ReducerMachine");
  lines.push("    Reducer-form machine: flat dispatch keyed by msg._tag.");
  lines.push(
    "    No phase graph — state is not a discriminated union over phases.",
  );
  lines.push(`    Handled msg types: ${msgTypes.length}`);
  lines.push("  end note");
}

// === Transitions-form emission ===

interface TransitionsCtx<S, M> {
  stateSamples: Partial<Record<string, S>>;
  msgSamples: Partial<Record<string, M>>;
  hasCtx: boolean;
  ctx: unknown;
}

/**
 * Transitions form: walk the `update[stateType][msgType]` table. Execute the
 * (pure) cell when both samples exist → RESOLVED edge; otherwise → STRUCTURAL
 * self-loop. Draw the `[*] -->` init edge only when a ctx sample is given.
 */
function emitTransitions<
  S,
  M extends { _tag: string },
  C extends Cmd,
  U extends Sub,
  Ctx,
>(
  machine: Machine<S, M, C, U, Ctx>,
  lines: string[],
  idOf: (raw: string) => string,
  ctx: TransitionsCtx<S, M>,
): void {
  type CellFn = (state: S, msg: M) => readonly [S, readonly C[]];
  type Table = Record<string, Record<string, CellFn>>;
  const table = machine.update as unknown as Table;
  const stateTypes = Object.keys(table);

  // Declare every node up front so even unreachable phases render.
  for (const st of stateTypes) {
    lines.push(`  ${idOf(st)}`);
  }

  // Init edge — only resolvable with a ctx sample. `init(null, ctx)` is pure
  // (invariant 2: fresh-boot branch returns a starting state). Read `next._tag`.
  if (ctx.hasCtx) {
    const [initState] = machine.init(null, ctx.ctx as Ctx);
    const initType = (initState as unknown as { _tag: string })._tag;
    lines.push(`  [*] --> ${idOf(initType)}`);
  } else {
    lines.push(
      "  %% init edge omitted: no samples.ctx provided to run init(null, ctx)",
    );
  }

  let anyStructural = false;
  for (const st of stateTypes) {
    const row = table[st];
    if (row === undefined) continue;
    const msgTypes = Object.keys(row);
    for (const mt of msgTypes) {
      const edge = resolveEdge(row, st, mt, ctx);
      if (edge.kind === "resolved") {
        lines.push(
          `  ${idOf(edge.from)} --> ${idOf(edge.to)} : ${safeLabel(edge.msg)}`,
        );
      } else {
        anyStructural = true;
        // Structural self-loop with a `?` suffix — target unresolved. Visually
        // distinct from a resolved edge (self-loop + trailing `?`).
        lines.push(
          `  ${idOf(edge.from)} --> ${idOf(edge.from)} : ${safeLabel(edge.msg)}?`,
        );
      }
    }
  }

  // Legend — document the resolved-vs-structural distinction in the output.
  lines.push(`  note right of ${idOf(stateTypes[0] ?? "_empty")}`);
  lines.push("    Transitions-form machine.");
  lines.push("    Edge a --> b : msg = RESOLVED (cell executed with samples).");
  if (anyStructural) {
    lines.push(
      "    Self-loop a --> a : msg? = STRUCTURAL (no sample; target unresolved).",
    );
  }
  lines.push("  end note");
}

/**
 * Resolve a single `(stateType, msgType)` cell into an Edge. With both a sample
 * state and a sample msg, EXECUTE the pure cell to read the real target. Any
 * missing sample → structural. A thrown cell (e.g. a sample shaped wrong for
 * the cell) degrades to structural rather than crashing the whole diagram —
 * the diagram is a best-effort visualization, not a correctness gate.
 */
function resolveEdge<S, M extends { _tag: string }, C extends Cmd>(
  row: Record<string, (state: S, msg: M) => readonly [S, readonly C[]]>,
  stateType: string,
  msgType: string,
  ctx: {
    stateSamples: Partial<Record<string, S>>;
    msgSamples: Partial<Record<string, M>>;
  },
): Edge {
  const sampleState = ctx.stateSamples[stateType];
  const sampleMsg = ctx.msgSamples[msgType];
  const cell = row[msgType];
  if (
    sampleState === undefined ||
    sampleMsg === undefined ||
    cell === undefined
  ) {
    return { kind: "structural", from: stateType, msg: msgType };
  }
  try {
    const [next] = cell(sampleState, sampleMsg);
    const to = (next as unknown as { _tag: string })._tag;
    return { kind: "resolved", from: stateType, to, msg: msgType };
  } catch {
    // Mismatched sample → cannot resolve. Fall back to structural.
    return { kind: "structural", from: stateType, msg: msgType };
  }
}

// === Subscriptions annotation ===

/**
 * For each sampled state, read which `subs` entries are on there (their pure
 * `deps`) and annotate those Sub types as a Mermaid note. We read `deps` (the
 * description) but NEVER a `subscribe[*]` runner (the effectful installer) —
 * same boundary `replay` honors. Skipped when no state samples are provided or
 * the machine declares no `subs`.
 */
function emitSubscriptions<
  S,
  M extends { _tag: string },
  C extends Cmd,
  U extends Sub,
  Ctx,
>(
  machine: Machine<S, M, C, U, Ctx>,
  lines: string[],
  stateSamples: Partial<Record<string, S>>,
  idOf: (raw: string) => string,
): void {
  const entries = machine.subs ?? [];
  if (entries.length === 0) return;
  const stateTypes = Object.keys(stateSamples);
  if (stateTypes.length === 0) return;

  for (const st of stateTypes) {
    const sample = stateSamples[st];
    if (sample === undefined) continue;
    // A Sub is on where its `deps` is neither null nor undefined.
    const subTypes = entries.flatMap((entry) =>
      entry.deps(sample) == null ? [] : [entry._tag],
    );
    const body =
      subTypes.length === 0
        ? "(no active subs)"
        : `subs: ${subTypes.map(safeLabel).join(", ")}`;
    lines.push(`  note left of ${idOf(st)}`);
    lines.push(`    ${body}`);
    lines.push("  end note");
  }
}
