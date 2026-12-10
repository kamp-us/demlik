// ═══════════════════════════════════════════════════════════════════════════
// MERMAID SANITIZING — helpers shared by the drawings.
//
// Mermaid state ids must be identifier-safe, and a transition label must not
// contain the characters that terminate it. A state name like
// `human:cp-approval` breaks the diagram on both counts.
//
// So it lives here, in a module with NO imports, rather than inside
// `machine-viz.ts`, which imports `formOf` from tea's core: a future drawing
// must not acquire that dependency merely to sanitize a string.
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Sanitize a discriminant string into a Mermaid-safe node identifier.
 *
 * Any run of non-identifier characters becomes `_`; a leading digit is
 * prefixed so the id is always a valid Mermaid token; the empty string gets a
 * stable placeholder. Deterministic and idempotent — `safeId(safeId(x))` is
 * `safeId(x)`, so a diagram may sanitize the same name at several sites.
 */
export function safeId(raw: string): string {
  const cleaned = raw.replace(/[^A-Za-z0-9_]/g, "_");
  if (cleaned === "") return "_empty";
  return /^[0-9]/.test(cleaned) ? `s_${cleaned}` : cleaned;
}

/** Assign distinct Mermaid IDs to the raw names in one diagram. */
export function diagramIds(): (raw: string) => string {
  const ids = new Map<string, string>();
  const used = new Set<string>();
  return (raw) => {
    const existing = ids.get(raw);
    if (existing !== undefined) return existing;

    const base = safeId(raw);
    let id = base;
    for (let suffix = 2; used.has(id); suffix++) {
      id = `${base}_${suffix}`;
    }
    ids.set(raw, id);
    used.add(id);
    return id;
  };
}

/**
 * Sanitize text used as a Mermaid edge/transition label (the part after `:`).
 *
 * Strips the characters that terminate or confuse a label: newlines, the `:`
 * that separates label from target, and Mermaid's `"`/`;` delimiters.
 */
export function safeLabel(raw: string): string {
  return raw.replace(/["\n\r;:]/g, " ").trim();
}
