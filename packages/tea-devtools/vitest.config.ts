import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const source = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  // The same source mapping tsconfig.json's `paths` makes: CI tests before it builds.
  resolve: {
    alias: [
      {
        find: /^@demlik\/tea\/(.+)$/,
        replacement: `${source("../tea/src")}/$1/index.ts`,
      },
      { find: /^@demlik\/tea$/, replacement: source("../tea/src/index.ts") },
    ],
  },
  test: {
    globals: false,
    include: ["test/**/*.test.ts", "test/**/*.test.tsx"],
  },
});
