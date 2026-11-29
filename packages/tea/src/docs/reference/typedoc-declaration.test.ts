/**
 * Unit tests for the declaration printer. The drift gate cannot own these: it
 * compares committed output to freshly generated output, so a printer that
 * drops parentheses or an optional mark changes both sides and passes. These
 * assert the printed TypeScript against hand-built type nodes instead.
 */

import { describe, expect, it } from "vitest";
import { printDeclaration, printType } from "./typedoc-declaration";

const KIND_NAMESPACE = 4;
const KIND_FUNCTION = 64;
const KIND_INTERFACE = 256;
const KIND_PROPERTY = 1024;
const KIND_TYPE_ALIAS = 2097152;
const KIND_REFERENCE = 4194304;

const intrinsic = (name: string) => ({ type: "intrinsic", name });
const ref = (name: string, ...typeArguments: unknown[]) => ({
  type: "reference",
  name,
  typeArguments,
});
const param = (name: string, type: unknown, flags = {}) => ({
  name,
  type,
  flags,
});
/** A function type: a type literal that is one call signature. */
const fn = (parameters: unknown[], returns: unknown) => ({
  type: "reflection",
  declaration: { signatures: [{ parameters, type: returns }] },
});

describe("printType — where precedence needs parentheses", () => {
  it.each([
    [
      "an array of a union",
      {
        type: "array",
        elementType: {
          type: "union",
          types: [intrinsic("string"), intrinsic("number")],
        },
      },
      "(string | number)[]",
    ],
    [
      "a function type inside a union",
      {
        type: "union",
        types: [fn([], intrinsic("void")), intrinsic("undefined")],
      },
      "(() => void) | undefined",
    ],
    [
      "a union inside an intersection",
      {
        type: "intersection",
        types: [ref("A"), { type: "union", types: [ref("B"), ref("C")] }],
      },
      "A & (B | C)",
    ],
    [
      "a readonly array of a plain reference",
      {
        type: "typeOperator",
        operator: "readonly",
        target: { type: "array", elementType: ref("Cmd") },
      },
      "readonly Cmd[]",
    ],
  ])("%s", (_case, type, printed) => {
    expect(printType(type)).toBe(printed);
  });

  it("refuses a node kind it has no printer for", () => {
    expect(() => printType({ type: "somethingNew" })).toThrowError(
      /no printer for a 'somethingNew' node/,
    );
  });

  it("prints a type typedoc gave up on, unless the compiler cut it off", () => {
    expect(printType({ type: "unknown", name: "Foo" })).toBe("Foo");
    expect(() =>
      printType({ type: "unknown", name: "{ a?: number | undefin..." }),
    ).toThrowError(/cut off/);
  });
});

describe("printDeclaration — union ordering", () => {
  it.each([
    {
      name: "inline literals",
      values: ["save", "load"],
      expected: 'type Operation = "load" | "save"',
    },
    {
      name: "wrapped literals",
      values: [
        "waiting-for-the-restored-operation-to-complete",
        "resuming-the-operation-from-the-saved-state",
        "completed-the-operation-and-saved-the-result",
      ],
      expected: [
        "type Operation =",
        '  | "completed-the-operation-and-saved-the-result"',
        '  | "resuming-the-operation-from-the-saved-state"',
        '  | "waiting-for-the-restored-operation-to-complete"',
      ].join("\n"),
    },
  ])("stabilizes $name across input order", ({ values, expected }) => {
    for (const order of [values, [...values].reverse()]) {
      expect(
        printDeclaration("Operation", {
          kind: KIND_TYPE_ALIAS,
          type: {
            type: "union",
            types: order.map((value) => ({ type: "literal", value })),
          },
        }),
      ).toBe(expected);
    }
  });

  it.each([
    {
      name: "named members",
      types: [ref("Working"), ref("Pending"), ref("Done")],
      expected: "type Operation = Working | Pending | Done",
    },
    {
      name: "mixed members",
      types: [
        { type: "literal", value: "save" },
        ref("Failure"),
        { type: "literal", value: "load" },
      ],
      expected: 'type Operation = "save" | Failure | "load"',
    },
    {
      name: "wrapped named members",
      types: [
        ref("WaitingForTheRestoredOperationToComplete"),
        ref("ResumingTheOperationFromTheSavedState"),
        ref("CompletedTheOperationAndSavedTheResult"),
      ],
      expected: [
        "type Operation =",
        "  | WaitingForTheRestoredOperationToComplete",
        "  | ResumingTheOperationFromTheSavedState",
        "  | CompletedTheOperationAndSavedTheResult",
      ].join("\n"),
    },
  ])("preserves the order of $name", ({ types, expected }) => {
    expect(
      printDeclaration("Operation", {
        kind: KIND_TYPE_ALIAS,
        type: { type: "union", types },
      }),
    ).toBe(expected);
  });
});

describe("printDeclaration", () => {
  it("prints a function's parameters and return type, one line per overload", () => {
    const printed = printDeclaration("store", {
      kind: KIND_FUNCTION,
      signatures: [
        {
          typeParameters: [{ name: "S" }],
          parameters: [
            param("path", intrinsic("string")),
            param("parse", fn([param("raw", intrinsic("unknown"))], ref("S"))),
          ],
          type: ref("Store", ref("S")),
        },
        {
          parameters: [
            param("options", ref("Options"), { isOptional: true }),
            param(
              "rest",
              { type: "array", elementType: intrinsic("string") },
              { isRest: true },
            ),
          ],
          type: intrinsic("void"),
        },
      ],
    });
    expect(printed).toBe(
      [
        "function store<S>(path: string, parse: (raw: unknown) => S): Store<S>",
        "function store(options?: Options, ...rest: string[]): void",
      ].join("\n"),
    );
  });

  it("refuses a function with no call signature", () => {
    expect(() =>
      printDeclaration("store", { kind: KIND_FUNCTION, signatures: [] }),
    ).toThrowError(/function 'store' has no call signature/);
  });

  it("prints an interface's own members and leaves inherited ones to `extends`", () => {
    const printed = printDeclaration("Options", {
      kind: KIND_INTERFACE,
      extendedTypes: [ref("Base")],
      children: [
        {
          name: "fenced",
          kind: KIND_PROPERTY,
          flags: { isOptional: true, isReadonly: true },
          type: { type: "literal", value: true },
        },
        {
          name: "inherited",
          kind: KIND_PROPERTY,
          type: intrinsic("string"),
          inheritedFrom: ref("Base.inherited"),
        },
      ],
    });
    expect(printed).toBe(
      "interface Options extends Base {\n  readonly fenced?: true;\n}",
    );
  });

  it("prints a member's TSDoc above it, read off the call signature for a function-typed one", () => {
    const comment = (...lines: string[]) => ({
      summary: [{ kind: "text", text: lines.join("\n") }],
    });
    const printed = printDeclaration("Options", {
      kind: KIND_INTERFACE,
      children: [
        {
          name: "maxTurns",
          kind: KIND_PROPERTY,
          flags: { isOptional: true },
          type: intrinsic("number"),
          comment: comment("Model round-trips the run may take."),
        },
        {
          name: "stopWhen",
          kind: KIND_PROPERTY,
          type: {
            type: "reflection",
            declaration: {
              signatures: [
                {
                  parameters: [],
                  type: intrinsic("boolean"),
                  comment: comment("Your own condition.", "", "Must be pure."),
                },
              ],
            },
          },
        },
        { name: "bare", kind: KIND_PROPERTY, type: intrinsic("string") },
      ],
    });
    expect(printed).toBe(
      [
        "interface Options {",
        "  /** Model round-trips the run may take. */",
        "  maxTurns?: number;",
        "  /**",
        "   * Your own condition.",
        "   *",
        "   * Must be pure.",
        "   */",
        "  stopWhen: () => boolean;",
        "  bare: string;",
        "}",
      ].join("\n"),
    );
  });

  it("prints a type alias under the name the module exports it as", () => {
    expect(
      printDeclaration("Exported", {
        name: "Declared",
        kind: KIND_TYPE_ALIAS,
        typeParameters: [{ name: "M", type: ref("Msg") }],
        type: { type: "array", elementType: ref("M") },
      }),
    ).toBe("type Exported<M extends Msg> = M[]");
  });

  it("has nothing to print for a re-export it could not resolve", () => {
    expect(printDeclaration("gone", { kind: KIND_REFERENCE })).toBeNull();
  });
});

describe("printDeclaration — a type-only namespace (ADR 0047, R3)", () => {
  const item = {
    name: "Item",
    kind: KIND_INTERFACE,
    sources: [{ line: 20 }],
    comment: { summary: [{ kind: "text", text: "One queue entry." }] },
    typeParameters: [{ name: "J" }],
    children: [
      {
        name: "input",
        kind: KIND_PROPERTY,
        flags: { isReadonly: true },
        type: { ...ref("J"), refersToTypeParameter: true },
      },
    ],
  };
  const status = {
    name: "ItemStatus",
    kind: KIND_TYPE_ALIAS,
    sources: [{ line: 10 }],
    type: { type: "literal", value: "pending" },
  };
  const namespace = {
    name: "workQueue",
    kind: KIND_NAMESPACE,
    // typedoc groups members by kind; the page reads them in source order.
    children: [item, status],
  };

  it("prints the members in source order, each under its own TSDoc", () => {
    expect(printDeclaration("workQueue", namespace)).toBe(
      [
        "namespace workQueue {",
        '  type ItemStatus = "pending"',
        "",
        "  /** One queue entry. */",
        "  interface Item<J> {",
        "    readonly input: J;",
        "  }",
        "}",
      ].join("\n"),
    );
  });

  it("prints an empty namespace as an empty block", () => {
    expect(
      printDeclaration("empty", { name: "empty", kind: KIND_NAMESPACE }),
    ).toBe("namespace empty {}");
  });

  it("writes a reference to tea's own namespace member with its dotted name", () => {
    const member = {
      type: "reference",
      name: "Item",
      qualifiedName: "workQueue.Item",
      package: "@demlik/tea",
      typeArguments: [{ ...ref("J"), refersToTypeParameter: true }],
    };
    expect(printType(member)).toBe("workQueue.Item<J>");
  });

  it("leaves a type parameter and another package's type as typedoc names them", () => {
    expect(
      printType({
        type: "reference",
        name: "J",
        qualifiedName: "workQueue.Item.J",
        package: "@demlik/tea",
        refersToTypeParameter: true,
      }),
    ).toBe("J");
    expect(
      printType({
        type: "reference",
        name: "Signals",
        qualifiedName: "__global.NodeJS.Signals",
        package: "@types/node",
      }),
    ).toBe("Signals");
  });
});
