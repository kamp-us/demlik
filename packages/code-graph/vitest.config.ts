import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: false,
    // Builds the CLI once, for every test that spawns it (see the file).
    globalSetup: ["./src/test-cli/global-setup.ts"],
    testTimeout: 45_000,
    hookTimeout: 45_000,
    // The parity fixture is source code the CLI reads, not tests to run.
    exclude: [...configDefaults.exclude, "test/parity/fixture/**"],
  },
});
