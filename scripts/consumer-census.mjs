// How much of tea's public surface a set of codebases use, as numbers. ADR 0047's census.
//
//   node scripts/consumer-census.mjs <repo-path> <ref> <label> [<repo-path> <ref> <label>]...
//
// Each triple names a git repository, the ref to read it at, and a label for the output. The
// repository is read through git (`git grep` and `git show`), so no checkout and no working tree
// is needed, and nothing is written. It hard-codes no repository, and it prints only numbers and
// the labels you gave it: no path, no file name and no imported name.
//
// What it counts, from tea's own `docs/reference/` (the export list) and its guides (the
// tutorial, how-to and explanation pages, `README.md` and `AGENTS.md`):
//   - per label: the files that import tea, the imports, the distinct (subpath, name) pairs, and
//     the namespace imports (`import * as X`), in scope and out of scope;
//   - overall: the exports, the export rows a consumer imports, and the export rows that no
//     consumer imports and no guide names.
//
// It gates nothing and no CI step runs it. Run it again after a slice lands and the numbers move.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const tea = fileURLToPath(new URL("../packages/tea/", import.meta.url));
const table = JSON.parse(
  readFileSync(
    new URL("../packages/tea-codemod/renames.json", import.meta.url),
    "utf8",
  ),
);
// The subpaths ADR 0047 leaves alone: the codemod's table owns the list.
const outOfScope = new Set(table.outOfScope);

const args = process.argv.slice(2);
if (args.length === 0 || args.length % 3 !== 0) {
  console.error(
    "usage: consumer-census.mjs <repo-path> <ref> <label> [<repo-path> <ref> <label>]...",
  );
  process.exit(2);
}

const git = (repo, ...rest) =>
  execFileSync("git", ["-C", repo, ...rest], { maxBuffer: 1 << 28 }).toString();

/** The text of each `ref:file`, read by one `git cat-file --batch` instead of one process per file. */
function blobs(repo, ref, files) {
  const out = execFileSync("git", ["-C", repo, "cat-file", "--batch"], {
    input: files.map((file) => `${ref}:${file}\n`).join(""),
    maxBuffer: 1 << 30,
  });
  const texts = [];
  let at = 0;
  for (const _ of files) {
    const end = out.indexOf(10, at);
    const [, , size] = out.subarray(at, end).toString().split(" ");
    texts.push(out.subarray(end + 1, end + 1 + Number(size)).toString());
    at = end + 1 + Number(size) + 1;
  }
  return texts;
}

const IMPORT =
  /(?:import|export)\s+(type\s+)?(\{[^}]*\}|\*\s+as\s+\w+|\w+)?(?:\s*,\s*(\{[^}]*\}))?\s*from\s*["'](@demlik\/tea(?:\/[\w\-/]+)?)["']/g;

/** Every tea import of one repository at one ref: `{ subpath, name, file }`, `name` is `*` for a namespace. */
function importsOf(repo, ref) {
  let files = [];
  try {
    files = git(repo, "grep", "-l", "@demlik/tea", ref, "--", "*.ts", "*.tsx", "*.mts", "*.js", "*.mjs")
      .split("\n")
      .filter(Boolean);
  } catch {
    // `git grep` exits 1 when nothing matches.
  }
  const found = [];
  const consumers = files
    .map((entry) => entry.slice(ref.length + 1))
    // Installed code, build output, other checkouts, and tea's own package are not consumers.
    .filter(
      (file) =>
        !/node_modules|\/dist\/|\.worktrees|\.claude\/worktrees|\.fabrika-plan/.test(file) &&
        !file.startsWith("packages/tea/"),
    );
  const texts = blobs(repo, ref, consumers);
  consumers.forEach((file, index) => {
    for (const match of (texts[index] ?? "").matchAll(IMPORT)) {
      const subpath = match[4].replace("@demlik/tea", ".") || ".";
      const names = [match[2], match[3]].filter(Boolean).join(",");
      if (names.startsWith("*")) {
        found.push({ subpath, name: "*", file });
        continue;
      }
      for (const raw of names.replace(/[{}]/g, "").split(",")) {
        const name = raw.trim().replace(/^type\s+/, "").split(/\s+as\s+/)[0].trim();
        if (name) found.push({ subpath, name, file });
      }
    }
  });
  return found;
}

/** The export rows of `docs/reference/`: one `{ subpath, name }` per row of a module page's table. */
function exportRows() {
  const exportMap = JSON.parse(readFileSync(join(tea, "package.json"), "utf8")).exports;
  const rows = [];
  for (const subpath of Object.keys(exportMap)) {
    if (subpath === "./package.json") continue;
    const page = subpath === "." ? "tea" : subpath.slice(2).replaceAll("/", "-");
    let text;
    try {
      text = readFileSync(join(tea, "docs", "reference", `${page}.md`), "utf8");
    } catch {
      continue;
    }
    for (const line of text.split("\n")) {
      const row = line.match(/^\| \[`([^`]+)`\]\(#[^)]*\) \| (\w[\w ]*) \| (\w+) \| /);
      if (row) rows.push({ subpath, name: row[1] });
    }
  }
  return rows;
}

/** The identifier words of the guides: the tutorial, how-to and explanation pages, README.md and AGENTS.md. */
function guideWords() {
  const words = new Set();
  const read = (file) => {
    for (const word of readFileSync(file, "utf8").matchAll(/[A-Za-z_$][\w$]*/g)) {
      words.add(word[0]);
    }
  };
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith(".md")) read(path);
    }
  };
  for (const quadrant of ["tutorial", "how-to", "explanation"]) {
    walk(join(tea, "docs", quadrant));
  }
  read(join(tea, "README.md"));
  read(join(tea, "AGENTS.md"));
  return words;
}

const key = (subpath, name) => `${subpath} ${name}`;
const inScope = (subpath) => !outOfScope.has(subpath);

const labels = [];
const imported = new Set();
for (let at = 0; at < args.length; at += 3) {
  const [repo, ref, label] = args.slice(at, at + 3);
  const found = importsOf(repo, ref);
  const named = found.filter((one) => one.name !== "*");
  const pairs = new Set(named.map((one) => key(one.subpath, one.name)));
  for (const pair of pairs) imported.add(pair);
  const scoped = named.filter((one) => inScope(one.subpath));
  labels.push({
    label,
    files: new Set(scoped.map((one) => one.file)).size,
    imports: scoped.length,
    pairs: new Set(scoped.map((one) => key(one.subpath, one.name))).size,
    namespaces: found.filter((one) => one.name === "*").length,
    outOfScope: named.length - scoped.length,
  });
}

const rows = exportRows();
const words = guideWords();
const used = rows.filter((row) => imported.has(key(row.subpath, row.name)));
const idle = rows.filter(
  (row) => !imported.has(key(row.subpath, row.name)) && !words.has(row.name),
);
const count = (list) => ({
  all: list.length,
  inScope: list.filter((row) => inScope(row.subpath)).length,
});

const line = (...cells) => cells.map(String).join("\t");
console.log(line("label", "files", "imports", "pairs", "namespace", "out of scope"));
for (const one of labels) {
  console.log(line(one.label, one.files, one.imports, one.pairs, one.namespaces, one.outOfScope));
}
console.log("");
console.log(line("", "all", "in scope"));
console.log(line("exports", count(rows).all, count(rows).inScope));
console.log(line("export rows a consumer imports", count(used).all, count(used).inScope));
console.log(
  line("export rows no consumer imports and no guide names", count(idle).all, count(idle).inScope),
);
