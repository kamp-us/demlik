export const BRANCH_FILES: Readonly<Record<string, string>> = {
  "tsconfig.json": '{"compilerOptions":{"strict":true}}',
  "model.ts": 'export type Shape = { kind: "a" } | { kind: "b" };',
  "a.ts": [
    'import type { Shape } from "./model";',
    'export const isA = (shape: Shape) => shape.kind === "a";',
  ].join("\n"),
  "b.ts": [
    'import type { Shape } from "./model";',
    'export function label(shape: Shape) { switch (shape.kind) { case "a": return 1; case "b": return 2; } }',
  ].join("\n"),
};

export const CLONE_FILES: Readonly<Record<string, string>> = {
  "a.ts": 'export function first(f) { return { kind: "Bad", text: f.text, list: f.list }; }',
  "b.ts": "export function second(f) { return {kind:'Bad',text:f.text,list:f.list}; }",
  "c.ts": 'export const third = (f) => ({ kind: "Bad", /* detail */ text: f.text, list: f.list });',
};

export const CLUMP_FILES: Readonly<Record<string, string>> = {
  "a.ts": 'run(x, schemaA, tableA, ctx, "A.b", { outage: O });',
  "b.ts": 'run(y, schemaA, tableA, other, "C.d", { outage: O });',
  "c.ts": 'run(z, schemaA, tableA, next, "E.f", { outage: O });',
};

export const POSITIONAL_CALLS = ["A", "B", "C"]
  .flatMap((tag) =>
    Array.from(
      { length: 3 },
      () => `run(c, s${tag}, t${tag}, ctx, "${tag}.a", { outage: O${tag} });`,
    ),
  )
  .join("\n");

export const COMPOSITION_ROOT_FILES: Readonly<Record<string, string>> = {
  "tsconfig.json": '{"compilerOptions":{"strict":true}}',
  "boundary-rules.json": JSON.stringify({
    compositionRoots: ["configurator.ts"],
    testFiles: ["**/*.test.ts"],
  }),
  "feature/ports.ts":
    "export interface StoragePort { read(): number; table: string; retries: number }",
  "feature/adapters/driven/postgres.ts": [
    'import type { StoragePort } from "../../ports";',
    'export const postgres = (): StoragePort => ({ read: () => 1, table: "records", retries: 3 });',
  ].join("\n"),
  "configurator.ts": [
    'import type { StoragePort } from "./feature/ports";',
    'import { postgres } from "./feature/adapters/driven/postgres";',
    "export const configure = (): StoragePort => { const adapter = postgres(); return { read: adapter.read, table: adapter.table, retries: adapter.retries }; };",
  ].join("\n"),
};

export const BUILDER_FILES: Readonly<Record<string, string>> = {
  "tsconfig.json": '{"compilerOptions":{"strict":true,"target":"ES2022"}}',
  "model.ts": [
    "export interface RecordValue { a: number; b: string; c: boolean }",
    'export type Message = { kind: "ready"; a: number; b: number } | { kind: "done"; a: number; b: number };',
    "export interface Local { a: number; b: number; c: number }",
    "export interface Port { read(): number; write(): number; count: number }",
    "export interface Row { a: number; b: number; c: number }",
    "export interface Ignored { a: number; b: number; c: number }",
  ].join("\n"),
  "a.ts": [
    'import type { RecordValue, Message, Local, Port, Row, Ignored } from "./model";',
    'export function first(n: number) { const u: RecordValue = { a: n, b: "first", c: true }; return u; }',
    'export const second = (): RecordValue => ({ a: 1, b: "second", c: false });',
    'export const message = (): Message => ({ kind: "ready", a: 1, b: 2 });',
    "export function local() { const a: Local = { a: 1, b: 2, c: 3 }; const b: Local = { a: 4, b: 5, c: 6 }; return [a, b]; }",
    "export const port = (): Port => ({ read() { return 1; }, write: () => 2, count: 3 });",
    'export const ROWS = { one: { a: 1, b: 2, c: 3 }, two: { a: 4, b: 5, c: 6 } } satisfies Record<"one" | "two", Row>;',
    "export const ignored = (): Ignored => ({ a: 1, b: 2, c: 3 });",
  ].join("\n"),
  "b.ts": [
    'import type { RecordValue, Message, Port, Row } from "./model";',
    'function consume(value: Pick<RecordValue, "a" | "b" | "c"> & { d?: string }) { return value; }',
    "export function build(n: number) { return consume({ a: n * 2, b: String(n), c: n > 0 }); }",
    'export const again = (): RecordValue => ({ a: 2, b: "again", c: true });',
    'export const message = (): Message => ({ kind: "done", a: 3, b: 4 });',
    "export const port = (): Port => ({ read: function () { return 1; }, get write() { return () => 2; }, count: 3 });",
    'export const ROWS = { one: { a: 7, b: 8, c: 9 }, two: { a: 0, b: 1, c: 2 } } satisfies Record<"one" | "two", Row>;',
  ].join("\n"),
  "c.ts": [
    'import type { RecordValue } from "./model";',
    'export const third = (): RecordValue => ({ a: 3, b: "third", c: true });',
    'export const fourth = (): RecordValue => ({ a: 4, b: "fourth", c: false });',
  ].join("\n"),
  "ignored.test.ts":
    'import type { Ignored } from "./model"; export const build = (): Ignored => ({ a: 1, b: 2, c: 3 });',
  "ignored.graphql.ts":
    'import type { Ignored } from "./model"; export const build = (): Ignored => ({ a: 1, b: 2, c: 3 });',
};

export const TWIN_FILES: Readonly<Record<string, string>> = {
  "tsconfig.json": '{"compilerOptions":{"strict":true}}',
  "a.ts": [
    "export interface P { x: number; y: number; z: string }",
    "export type Generic<T> = { value: T; count: number };",
    "export interface Optional { x?: number; y: number }",
    "export interface Extra { x: number; y: number; z: number }",
    "export interface FunctionMember { read(): string; count: number }",
    "export interface SingleFile { left: number; right: string }",
    "export type SameFile = { right: string; left: number };",
  ].join("\n"),
  "b.ts": [
    "export type Q = { z: string; y: number; readonly x: number };",
    "export type AnotherGeneric<T> = { value: T; count: number };",
    'import type { P } from "./a";',
    "export interface Extended extends P { x: number; y: number }",
    "export type FunctionMemberCopy = { read(): string; count: number };",
  ].join("\n"),
  "ignored.test.ts": "export interface OptionalCopy { x?: number; y: number }",
  "ignored.graphql.ts": "export type ExtraCopy = { x: number; y: number; z: number };",
};
