// ---------------------------------------------------------------------------
// state-walk — the structural-walk primitives `diffState` uses.
//
// A copy of tea's `src/internal/persistence/trace-replay/state-walk.ts`, which
// `replayTrace`'s first-divergence walk uses. The two walks must print one cell
// at one path, so a `divergence.path` from `replayTrace` indexes straight into
// a `StateChange[]`. tea does not export these helpers, so the agreement is held
// by a test (`test/state-diff.test.ts`, "agrees with replayTrace"), not by a
// shared import. Pure and zero-dep.
// ---------------------------------------------------------------------------

/** Coarse type tag both walkers use to decide how to recurse. */
export function typeOf(
  v: unknown,
): "null" | "undefined" | "array" | "object" | "primitive" {
  if (v === null) return "null";
  if (v === undefined) return "undefined";
  if (Array.isArray(v)) return "array";
  if (typeof v === "object") return "object";
  return "primitive";
}

/** Path to the `i`-th element of an array node, e.g. `state.queue[2]`. */
export function indexPath(path: string, i: number): string {
  return `${path}[${i}]`;
}

/** Path to a keyed child of an object node, e.g. `state.user.name`. */
export function keyPath(path: string, key: string): string {
  return `${path}.${key}`;
}

/**
 * Sorted union of both sides' own keys — the deterministic, insertion-order-
 * independent child order both walkers traverse. Shared so two states with the
 * same data in different key order compare equal in BOTH, and the reported path
 * for a real mismatch is reproducible run-to-run and identical across walkers.
 */
export function unionKeys(
  a: Record<string, unknown>,
  b: Record<string, unknown>,
): string[] {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
}
