/**
 * The doc-mirror gate (#357): a page shows compiled source verbatim.
 *
 * A how-to or tutorial page reproduces an `examples/` file or a test file's
 * `#region` in a ```ts block, and a test asserts the block is that source, so
 * the page cannot drift from what compiles and runs. Pass/fail is exact
 * containment. What this module adds is the failure: it names the page and
 * the source, diffs the source against the closest block on the page, and says
 * which side to copy.
 */

import { readFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

/** packages/tea — this file lives at src/docs/, two levels down. */
const PKG_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** A fenced ```ts or ```tsx block, group 1 its body. */
const TS_BLOCK = /```tsx?\n([\s\S]*?)```/g;

/** Every fenced ```ts or ```tsx block's body on the page, in page order, untrimmed. */
export function tsBlocksOf(markdown: string): string[] {
  return blocksOf(markdown).map((block) => block.body);
}

/** One ```ts or ```tsx block and the page line its body starts on. */
export interface Block {
  readonly body: string;
  readonly line: number;
}

/** Every fenced ```ts or ```tsx block on the page, with the line its body starts on. */
export function blocksOf(markdown: string): Block[] {
  return [...markdown.matchAll(TS_BLOCK)].map((m) => ({
    body: m[1] ?? "",
    line: markdown.slice(0, m.index).split("\n").length + 1,
  }));
}

/**
 * Source text a page must show.
 *
 * `block` is a source that IS one ```ts block, compared with both sides'
 * trailing whitespace trimmed. `within` is a source that sits inside a larger
 * block, such as one function of a tutorial file; it must appear in one block
 * as a substring, exactly as written.
 */
export interface Mirror {
  /** Where the text came from, as a failure names it. */
  readonly source: string;
  readonly text: string;
  readonly fit: "block" | "within";
}

type Path = string | URL;

const pathOf = (path: Path) =>
  typeof path === "string" ? path : fileURLToPath(path);

/** A path as a failure names it: package-relative. */
const label = (path: Path) => relative(PKG_ROOT, pathOf(path));

/** A whole file the page shows as one block, such as an `examples/` file. */
export async function fileMirror(path: Path): Promise<Mirror> {
  return {
    source: label(path),
    text: (await readFile(pathOf(path), "utf8")).trimEnd(),
    fit: "block",
  };
}

/** `text` with the indentation every non-blank line shares removed. */
function dedent(text: string): string {
  const lines = text.split("\n");
  const depth = Math.min(
    ...lines
      .filter((line) => line.trim() !== "")
      .map((line) => line.length - line.trimStart().length),
  );
  return lines.map((line) => line.slice(depth)).join("\n");
}

/**
 * The text between a file's `// #region <name>` and `// #endregion <name>`
 * lines. By default the page shows it as one block, exactly as written.
 * `flush` is one block too, without the indentation its lines share, for a
 * region inside a function body or an object literal. `within` finds the text
 * inside a larger block, exactly as written.
 */
export async function regionMirror(
  path: Path,
  name: string,
  shown: Mirror["fit"] | "flush" = "block",
): Promise<Mirror> {
  const file = await readFile(pathOf(path), "utf8");
  const body = file
    .split(`// #region ${name}\n`)[1]
    ?.split(`// #endregion ${name}\n`)[0];
  if (body === undefined)
    throw new Error(`the ${name} region markers are gone from ${label(path)}`);
  const source = `${label(path)} #region ${name}`;
  if (shown === "within") return { source, text: body, fit: "within" };
  return {
    source,
    text: (shown === "flush" ? dedent(body) : body).trimEnd(),
    fit: "block",
  };
}

/** Whether `block` shows the mirror, by the exact containment rule. */
function shows(block: Block, mirror: Mirror): boolean {
  return mirror.fit === "block"
    ? block.body.trimEnd() === mirror.text
    : block.body.includes(mirror.text);
}

/** One line of a line diff: kept on both sides, only on the page, or only in the source. */
type DiffLine =
  | { readonly op: "same"; readonly text: string }
  | { readonly op: "page"; readonly text: string; readonly line: number }
  | { readonly op: "source"; readonly text: string; readonly line: number };

/** A longest-common-subsequence line diff of the page's lines against the source's. */
function diffLines(page: readonly string[], source: readonly string[]) {
  const rows = page.length + 1;
  const cols = source.length + 1;
  const lcs = new Array<number>(rows * cols).fill(0);
  const at = (i: number, j: number) => lcs[i * cols + j] ?? 0;
  for (let i = page.length - 1; i >= 0; i--)
    for (let j = source.length - 1; j >= 0; j--)
      lcs[i * cols + j] =
        page[i] === source[j]
          ? at(i + 1, j + 1) + 1
          : Math.max(at(i + 1, j), at(i, j + 1));
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < page.length || j < source.length) {
    if (i < page.length && j < source.length && page[i] === source[j]) {
      out.push({ op: "same", text: page[i] ?? "" });
      i++;
      j++;
    } else if (
      i < page.length &&
      (j === source.length || at(i + 1, j) >= at(i, j + 1))
    ) {
      out.push({ op: "page", text: page[i] ?? "", line: i + 1 });
      i++;
    } else {
      out.push({ op: "source", text: source[j] ?? "", line: j + 1 });
      j++;
    }
  }
  return out;
}

/** The candidate a failure diffs against: which block, which of its lines, and the diff. */
interface Candidate {
  readonly index: number;
  readonly block: Block;
  /** The block line the compared span starts at, 0-based. */
  readonly offset: number;
  readonly diff: readonly DiffLine[];
  readonly differing: number;
  /** The tie-break between equally distant candidates: {@link charDrift}. */
  readonly drift: number;
}

/**
 * How many characters of the differing lines are not a shared prefix or
 * suffix — enough to tell a one-word edit of a line from a different line.
 */
function charDrift(diff: readonly DiffLine[]): number {
  const side = (op: DiffLine["op"]) =>
    diff
      .filter((d) => d.op === op)
      .map((d) => d.text)
      .join("\n");
  const page = side("page");
  const source = side("source");
  let prefix = 0;
  while (
    prefix < Math.min(page.length, source.length) &&
    page[prefix] === source[prefix]
  )
    prefix++;
  let suffix = 0;
  while (
    suffix < Math.min(page.length, source.length) - prefix &&
    page[page.length - 1 - suffix] === source[source.length - 1 - suffix]
  )
    suffix++;
  return page.length + source.length - 2 * (prefix + suffix);
}

/**
 * The block closest to the mirror: the one whose line diff against the source
 * has the fewest differing lines, then the fewest differing characters, then
 * the first in page order. A `within` mirror is compared against every
 * same-height span of each block.
 */
function closest(
  blocks: readonly Block[],
  mirror: Mirror,
): Candidate | undefined {
  const source = mirror.text.trimEnd().split("\n");
  let best: Candidate | undefined;
  blocks.forEach((block, index) => {
    const lines = block.body.trimEnd().split("\n");
    const spans =
      mirror.fit === "block" || lines.length <= source.length
        ? [0]
        : Array.from({ length: lines.length - source.length + 1 }, (_, k) => k);
    for (const offset of spans) {
      const page =
        mirror.fit === "block"
          ? lines
          : lines.slice(offset, offset + source.length);
      const diff = diffLines(page, source);
      const differing = diff.filter((d) => d.op !== "same").length;
      const drift = charDrift(diff);
      if (
        best === undefined ||
        differing < best.differing ||
        (differing === best.differing && drift < best.drift)
      )
        best = { index, block, offset, diff, differing, drift };
    }
  });
  return best;
}

/** 1st, 2nd, 3rd, 4th, …, 11th, 12th, 13th, 21st. */
const ordinal = (n: number) => {
  const suffixes = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return `${n}${suffixes[(v - 20) % 10] ?? suffixes[v] ?? "th"}`;
};

/**
 * Pure core: why the page does not show the mirror, or `undefined` when it
 * does. `page` is the page's name as the failure should print it.
 */
export function mirrorDrift(
  page: string,
  markdown: string,
  mirror: Mirror,
): string | undefined {
  const blocks = blocksOf(markdown);
  if (blocks.some((block) => shows(block, mirror))) return undefined;
  const head = `${page} does not show ${mirror.source} verbatim.`;
  const best = closest(blocks, mirror);
  if (best === undefined)
    return `${head}\nThe page has no \`\`\`ts block; add one holding ${mirror.source}.`;
  const body = best.diff.flatMap((d) => {
    if (d.op === "same") return [];
    if (d.op === "source") return [`  + source line ${d.line}: ${d.text}`];
    const line = best.block.line + best.offset + d.line - 1;
    return [`  - page   line ${line}: ${d.text}`];
  });
  const where = `the ${ordinal(best.index + 1)} \`\`\`ts block (page line ${best.block.line})`;
  return [
    head,
    `Closest is ${where}, and only these lines differ:`,
    ...(body.length > 0
      ? body
      : ["  (every line matches; the difference is trailing whitespace)"]),
    `The source compiles and runs, so it wins: copy ${mirror.source} into that block on the page.`,
  ].join("\n");
}

/**
 * Assert the page shows every mirror, throwing one error that carries every
 * drift. With `only`, the page's ```ts blocks must also be exactly these
 * mirrors, in this order, and nothing else.
 */
export async function expectPageMirrors(
  page: Path,
  mirrors: readonly (Mirror | Promise<Mirror>)[],
  options: { readonly only?: boolean } = {},
): Promise<void> {
  const markdown = await readFile(pathOf(page), "utf8");
  const resolved = await Promise.all(mirrors);
  const name = label(page);
  const drifts = resolved.flatMap((mirror) => {
    const drift = mirrorDrift(name, markdown, mirror);
    return drift === undefined ? [] : [drift];
  });
  if (drifts.length === 0 && options.only) {
    const blocks = blocksOf(markdown);
    const inOrder =
      blocks.length === resolved.length &&
      resolved.every((mirror, i) => {
        const block = blocks[i];
        return block !== undefined && shows(block, mirror);
      });
    if (!inOrder)
      drifts.push(
        `${name} must show exactly ${resolved.length} \`\`\`ts block(s), in this order: ` +
          `${resolved.map((m) => m.source).join(", ")}. It shows ${blocks.length}; ` +
          "remove or reorder the page's blocks to match.",
      );
  }
  if (drifts.length > 0) throw new Error(drifts.join("\n\n"));
}

/**
 * One source a page shows as a block of its own: a whole file, or one
 * `#region` of it, flush left. `file` is package-relative.
 */
export interface Shown {
  readonly file: string;
  readonly region?: string;
}

/**
 * A page whose code this gate holds, and the sources it shows. Each source is
 * one block on the page. `only` says the list is the page's every block, in
 * page order.
 */
export interface PageRow {
  /** The page, package-relative. */
  readonly page: string;
  readonly shows: readonly Shown[];
  readonly only?: boolean;
}

/** The named regions of one file, in the order given. */
const regions = (file: string, ...names: string[]): Shown[] =>
  names.map((region) => ({ file, region }));

/**
 * The pages checked from here, one row each; `page-mirrors.test.ts` runs every
 * row. A page whose own test file calls {@link expectPageMirrors} has no row.
 */
export const PAGE_MIRRORS: readonly PageRow[] = [
  {
    page: "docs/explanation/what-bounds-a-run.md",
    shows: regions(
      "examples/agent-stop-conditions.ts",
      "progressing",
      "capped",
    ),
  },
  {
    page: "docs/how-to/add-resilience.md",
    shows: regions(
      "src/docs/how-to/add-resilience.test.ts",
      "model",
      "cmd",
      "machine",
      "run",
      "outage-policy",
      "outage-machine",
    ),
  },
  {
    page: "docs/how-to/bound-a-run.md",
    shows: regions(
      "examples/agent-stop-conditions.ts",
      "bounded",
      "stalling",
      "capped",
      "until-five",
      "budgeted",
      "guarded",
      "continue-when",
    ),
  },
  {
    page: "docs/how-to/drive-from-react.md",
    shows: [
      { file: "examples/downloader.ts" },
      ...regions(
        "src/docs/how-to/drive-from-react.test.tsx",
        "component",
        "handlers",
        "subscribe",
        "store",
        "use-runtime",
        "select",
      ),
      // Step 8 imports `effect`, which only `src/effect/` may do.
      ...regions("src/effect/use-machine-how-to.test.tsx", "on-effect"),
    ],
    only: true,
  },
  {
    page: "docs/how-to/find-a-wrong-machine-with-a-law.md",
    shows: [
      { file: "examples/order-effect-schema.ts" },
      // Effect's `Arbitrary` is imported only by `src/effect/` and
      // `src/testing/effect/`, so the page's test file lives there.
      ...regions(
        "src/testing/effect/find-a-wrong-machine-how-to.test.ts",
        "lists",
        "law",
        "check",
        "passes",
        "wrong",
        "reached",
      ),
    ],
    only: true,
  },
  {
    page: "docs/how-to/handle-a-tool-failure.md",
    shows: regions(
      "examples/agent-tool-failure.ts",
      "lookup",
      "fetch-rate",
      "agent",
    ),
  },
  {
    page: "docs/how-to/keep-domain-state-in-the-model.md",
    shows: regions(
      "src/docs/how-to/keep-domain-state.test.ts",
      "slice",
      "agent",
      "run",
    ),
  },
  {
    page: "docs/how-to/ignore-a-late-answer.md",
    shows: regions(
      "src/docs/how-to/ignore-a-late-answer.test.ts",
      "search",
      "identity",
      "manual",
      "defined",
    ),
    only: true,
  },
  {
    page: "docs/how-to/make-durable.md",
    shows: [
      { file: "examples/downloader.ts" },
      ...regions(
        "src/docs/how-to/make-durable.test.ts",
        "store",
        "boot",
        "resume",
        "fence",
        "second-writer",
        "guard",
        "convert",
      ),
    ],
    only: true,
  },
  {
    page: "docs/how-to/replay-in-a-test.md",
    shows: regions(
      "src/docs/how-to/replay-in-a-test.test.ts",
      "replay",
      "assertions",
      "window",
    ),
    only: true,
  },
  {
    page: "docs/how-to/run-on-the-effect-engine.md",
    shows: [
      { file: "examples/profile-lookup-effect-main.ts" },
      { file: "examples/profile-lookup-effect-timer.ts" },
    ],
  },
  {
    page: "docs/how-to/test-a-machine-with-drive.md",
    // The Effect file's `success` and `failure` are the Promise file's, word
    // for word: the page shows them once and says they run on both engines.
    shows: [
      { file: "examples/order.ts" },
      ...regions(
        "src/docs/how-to/test-a-machine-with-drive.test.ts",
        "drive",
        "success",
        "failure",
      ),
      { file: "examples/order-effect.ts" },
      ...regions(
        "src/testing/effect/drive-how-to.test.ts",
        "drive",
        "success",
        "failure",
      ),
    ],
  },
  {
    page: "docs/how-to/wrap-one-tool-cell.md",
    shows: regions(
      "src/docs/how-to/wrap-one-tool-cell.test.ts",
      "queued",
      "in-turn",
      "traced",
    ),
  },
];

/** Assert one row: the page shows every source the row lists. */
export function expectPageRow(row: PageRow): Promise<void> {
  const at = (path: string) => join(PKG_ROOT, path);
  return expectPageMirrors(
    at(row.page),
    row.shows.map(({ file, region }) =>
      region === undefined
        ? fileMirror(at(file))
        : regionMirror(at(file), region, "flush"),
    ),
    { only: row.only ?? false },
  );
}
