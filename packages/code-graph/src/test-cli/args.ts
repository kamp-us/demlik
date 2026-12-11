import { inject } from "vitest";

/**
 * The arguments that run the CLI under `process.execPath`: its entry file as `global-setup.ts`
 * built it for this run, then `rest`. A test that spawns the CLI spells its command with this and
 * never `--import tsx src/index.ts`.
 */
export const cliArgs = (...rest: readonly string[]): string[] => [inject("codeGraphCli"), ...rest];
