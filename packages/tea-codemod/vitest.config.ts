import { defineConfig } from "vitest/config";

const tea = new URL("../tea/src/", import.meta.url).pathname;

export default defineConfig({
  resolve: {
    // A test may run a rewritten consumer file against tea's source, which the
    // codemod's own package does not depend on.
    alias: [
      { find: /^@demlik\/tea$/, replacement: `${tea}index.ts` },
      { find: /^@demlik\/tea\/(.+)$/, replacement: `${tea}$1/index.ts` },
    ],
  },
  test: {
    globals: false,
    include: ["test/**/*.test.ts"],
  },
});
