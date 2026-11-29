import type { API, FileInfo, Options } from "jscodeshift";
import { rewrite } from "./rewrite.js";
import { loadTable } from "./rows.js";

const table = loadTable();

/**
 * The jscodeshift transform: `jscodeshift -t dist/one-export.cjs --parser=tsx <path>` runs it, and
 * so does `applyTransform`. It reads the source with jscodeshift's own `ts` or `tsx` parser, as
 * `--parser` says (`tsx` when it says nothing). A hand edit goes to `api.report`, a count to
 * `api.stats`.
 */
export default function oneExport(
  file: FileInfo,
  api: API,
  options: Options,
): string | undefined {
  const result = rewrite(
    file.source,
    table,
    options.parser === "ts" ? "ts" : "tsx",
  );
  for (const edit of result.handEdits) {
    api.report(`hand edit at line ${edit.line}: ${edit.reason}`);
  }
  api.stats("imports rewritten", result.imports);
  api.stats("uses rewritten", result.uses);
  return result.source === file.source ? undefined : result.source;
}

/** jscodeshift's own parser option: the one that reads TypeScript with JSX. */
export const parser = "tsx";
