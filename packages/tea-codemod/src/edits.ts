/** Read the source between two offsets with every edit inside it applied. */
export type Render = (from: number, to: number) => string;

/**
 * Replace `source[start, end)` with a text. The text may read the source inside another range,
 * edits applied, with the `render` it is given: a call that moves its arguments carries along the
 * uses inside them.
 */
export interface Edit {
  readonly start: number;
  readonly end: number;
  readonly text: (render: Render) => string;
}

/**
 * Apply edits to the original text and leave every other byte as it was. The codemod edits text,
 * not trees: a printer that rewrites the tree rewrites the formatting of code it never meant to
 * touch, and a codemod over three hundred files cannot afford that.
 *
 * Edits are taken in order of position. One that begins inside another edit is part of that edit,
 * which reads it through `render` or drops it.
 */
export function applyEdits(source: string, edits: readonly Edit[]): string {
  const ordered = [...edits].sort((a, b) => a.start - b.start || b.end - a.end);
  const render: Render = (from, to) => {
    let out = "";
    let at = from;
    for (const edit of ordered) {
      if (edit.start < at || edit.start < from || edit.end > to) continue;
      out += source.slice(at, edit.start) + edit.text(render);
      at = edit.end;
    }
    return out + source.slice(at, to);
  };
  return render(0, source.length);
}
