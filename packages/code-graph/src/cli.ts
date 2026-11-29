import fs from "node:fs";
import { Command, Option } from "commander";
import { ENTRIES, oneGateRule } from "./modes/decide.js";

export function cleanExit(message: string): void {
  process.stderr.write(`code-graph: ${message}\n`);
  process.exitCode = 2;
}

export function outputTo(destination: string | undefined): (payload: string) => void {
  return (payload) => {
    if (destination !== undefined) {
      fs.writeFileSync(destination, payload);
      process.stderr.write(
        `code-graph: wrote ${Buffer.byteLength(payload)} bytes to ${destination}\n`,
      );
      return;
    }
    process.stdout.write(payload);
  };
}

// Sets the process exit code a run resolved to; 0 leaves whatever is already set.
export function exitWith(code: number): void {
  if (code !== 0) process.exitCode = code;
}

// The help of a row: the one-gate rule is written where the --ci line says it, from the rows.
const helpOf = (help: string): string => help.replace("{one-gate rule}", oneGateRule());

const collect = (name: string, previous: string[]): string[] => [...previous, name];

// The program Commander parses: one option per row of the table, in the table's order.
export function defineProgram(): Command {
  const command = new Command()
    .name("code-graph")
    .description("Agent-native TypeScript code-graph tool (SPEC.md)")
    .argument("<path>", "folder to analyze");
  for (const { row } of ENTRIES) {
    const option = new Option(row.flag, helpOf(row.help));
    if (row.default !== undefined) option.default(row.default);
    if (row.collect === true) option.argParser(collect).default([]);
    command.addOption(option);
  }
  return command;
}
