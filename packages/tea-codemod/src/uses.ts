import type { ASTNode, ASTPath, Collection, JSCodeshift } from "jscodeshift";
import type { Edit } from "./edits.js";
import { isReference, type Loose, type Position } from "./references.js";
import type { Kind, Row } from "./rows.js";

/** A node with the offsets the parser gave it in the original text. */
export type Ranged = { readonly start: number; readonly end: number };

export const rangeOf = (node: unknown): Ranged => node as Ranged;

/** One reference to an old import, and what the row says to do with it. */
export interface Use {
  readonly j: JSCodeshift;
  readonly source: string;
  /** Read a snippet of source into a tree: a verb row's new call is one. */
  readonly read: (code: string) => Collection;
  readonly path: ASTPath;
  readonly position: Position;
  readonly row: Row;
  /** The name the file uses for the old import. */
  readonly from: string;
  /** The name the file uses for the row's new export, when the row has one. */
  readonly to: string | undefined;
}

/** A use is rewritten (`edit`), already right (`unchanged`) or left for a hand edit (`blocked`). */
export type Outcome =
  | { readonly edit: Edit }
  | { readonly unchanged: true }
  | { readonly blocked: string };

const blocked = (use: Use, why: string): Outcome => ({
  blocked: `\`${use.row.from.name}\` ${why}`,
});

const REEXPORTED = "is re-exported: change the export by hand";

/** The new export's local name. A row whose kind has a target always gets one. */
const target = (use: Use): string => use.to ?? use.row.to.export ?? use.from;

/** Replace the reference with `text`. A shorthand property keeps its key: `{ x }` is `{ x: text }`. */
function replaceReference(use: Use, text: string): Outcome {
  const node = use.path.node;
  const parent = use.path.parent.node as Loose;
  if (parent.type === "ObjectProperty" && parent.shorthand === true) {
    const { start, end } = rangeOf(parent);
    return { edit: { start, end, text: () => `${use.from}: ${text}` } };
  }
  const { start, end } = rangeOf(node);
  return { edit: { start, end, text: () => text } };
}

/** same name, renamed export: the import path or the name changes, and the uses follow the name. */
function rename(use: Use): Outcome {
  const to = target(use);
  if (to === use.from) return { unchanged: true };
  if (use.position === "export") return blocked(use, REEXPORTED);
  return replaceReference(use, to);
}

/** member, type member, error member: `fromTimeout` is `Sub.timeout`, in a value or a type. */
function member(use: Use): Outcome {
  const { path, position, row } = use;
  const head = target(use);
  if (position === "export") return blocked(use, REEXPORTED);
  const valueMembers = row.to.valueMembers;
  if (
    valueMembers !== undefined &&
    (position === "value" || position === "callee")
  ) {
    const parent = path.parent.node as Loose;
    const key =
      parent.type === "MemberExpression" &&
      parent.object === path.node &&
      parent.computed !== true
        ? (parent.property as { name?: string }).name
        : undefined;
    const moved = key === undefined ? undefined : valueMembers[key];
    if (moved === undefined) {
      const names = Object.keys(valueMembers)
        .map((name) => `\`.${name}\``)
        .join(" or ");
      return blocked(use, `is used as a value other than ${names}`);
    }
    const { start, end } = rangeOf(parent);
    return { edit: { start, end, text: () => `${head}.${moved}` } };
  }
  return replaceReference(use, `${head}.${row.to.member}`);
}

/** The node types a `.verb(...)` can hang on without parentheses. */
const RECEIVERS = new Set([
  "Identifier",
  "MemberExpression",
  "OptionalMemberExpression",
  "CallExpression",
  "OptionalCallExpression",
  "NewExpression",
  "ThisExpression",
  "TSNonNullExpression",
  "ArrayExpression",
  "StringLiteral",
  "TemplateLiteral",
]);

/** The reference identifiers of a verb row's new call, in a tree of their own. */
function templateRefs(use: Use): ASTPath[] {
  return use
    .read(`${use.row.to.call};`)
    .find(use.j.Identifier)
    .paths()
    .filter(isReference);
}

/**
 * Why a verb row's `call` cannot be filled from the old call's arguments, or undefined when it can:
 * it uses each parameter once and names nothing but the parameters and its own export.
 */
function templateProblem(use: Use): string | undefined {
  const { row } = use;
  const params = row.params ?? [];
  const seen = new Map<string, number>();
  for (const ref of templateRefs(use)) {
    const name = (ref.node as { name: string }).name;
    seen.set(name, (seen.get(name) ?? 0) + 1);
  }
  for (const [name, count] of seen) {
    if (params.includes(name)) {
      if (count > 1) return `uses \`${name}\` twice`;
    } else if (name !== row.to.export) {
      return `names \`${name}\`, which the old call does not pass`;
    }
  }
  const dropped = params.find((name) => !seen.has(name));
  return dropped === undefined
    ? undefined
    : `drops the old call's \`${dropped}\``;
}

/** A free function that becomes a method on its first argument: `applyCell(m, s, x)` is `m.apply(s, x)`. */
function verb(use: Use): Outcome {
  const { path, position, row, source } = use;
  const params = row.params ?? [];
  const call = row.to.call ?? "";
  if (position === "export") return blocked(use, REEXPORTED);
  if (position !== "callee") {
    return blocked(use, "is used as a value, not called");
  }
  const node = path.parent.node as { arguments: ASTNode[] };
  const args = node.arguments;
  if (args.length !== params.length) {
    return blocked(
      use,
      `is called with ${args.length} argument${args.length === 1 ? "" : "s"}, and its row reads ${params.length}`,
    );
  }
  if (args.some((arg) => arg.type === "SpreadElement")) {
    return blocked(use, "is called with a spread argument");
  }
  if (args[params.indexOf("machine")]?.type === "ObjectExpression") {
    return blocked(
      use,
      "is called on a bare object: wrap it in `defineMachine` first",
    );
  }
  const problem = templateProblem(use);
  if (problem !== undefined) {
    return blocked(
      use,
      `has no mechanical rewrite yet: its new form \`${call}\` ${problem}`,
    );
  }
  // What stands between the arguments is thrown away, so it must hold no comment.
  const { start, end } = rangeOf(node);
  const gaps = [
    source.slice(start, rangeOf(args[0]).start),
    ...args
      .slice(1)
      .map((arg, at) =>
        source.slice(rangeOf(args[at]).end, rangeOf(arg).start),
      ),
    source.slice(rangeOf(args[args.length - 1]).end, end),
  ];
  if (gaps.some((gap) => /\/[/*]/.test(gap))) {
    return blocked(use, "has a comment among its arguments");
  }

  return {
    edit: {
      start,
      end,
      text: (render) => {
        const pieces: { start: number; end: number; text: string }[] = [];
        for (const ref of templateRefs(use)) {
          const name = (ref.node as { name: string }).name;
          const at = params.indexOf(name);
          const where = rangeOf(ref.node);
          if (at < 0) {
            pieces.push({ ...where, text: target(use) });
            continue;
          }
          const arg = args[at] as ASTNode;
          const inner = render(rangeOf(arg).start, rangeOf(arg).end);
          const holder = ref.parent.node as Loose;
          const hangsOn =
            (holder.type === "MemberExpression" &&
              holder.object === ref.node) ||
            (holder.type === "CallExpression" && holder.callee === ref.node);
          const text =
            arg.type === "SequenceExpression" ||
            (hangsOn && !RECEIVERS.has(arg.type))
              ? `(${inner})`
              : inner;
          if (holder.type === "ObjectProperty" && holder.shorthand === true) {
            pieces.push({
              ...rangeOf(holder),
              text: text === name ? name : `${name}: ${text}`,
            });
          } else {
            pieces.push({ ...where, text });
          }
        }
        const code = `${call};`;
        let out = "";
        let from = 0;
        for (const piece of pieces.sort((a, b) => a.start - b.start)) {
          out += code.slice(from, piece.start) + piece.text;
          from = piece.end;
        }
        return out + code.slice(from, code.length - 1);
      },
    },
  };
}

/** manual: no mechanical rewrite; the row says what to write instead. */
function manual(use: Use): Outcome {
  return blocked(use, `has no mechanical rewrite: ${use.row.to.text}`);
}

/** What each kind does with a use. A new kind is a new entry, and the compiler asks for it. */
export const REWRITERS = {
  "same-name": rename,
  "renamed-export": rename,
  member,
  "type-member": member,
  "error-member": member,
  verb,
  manual,
} satisfies Record<Kind, (use: Use) => Outcome>;
