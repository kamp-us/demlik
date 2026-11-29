import { defineConfig } from "tsup";

// The bin runs the transform in this process. The transform also ships as CommonJS, because
// jscodeshift's own runner `require`s a transform: `jscodeshift -t dist/one-export.cjs <path>`.
// Neither entry cleans `dist`: the two builds run side by side, and `dist` is gitignored.
export default defineConfig([
  {
    entry: { bin: "src/bin.ts" },
    format: ["esm"],
    sourcemap: true,
  },
  {
    entry: { "one-export": "src/one-export.ts" },
    format: ["cjs"],
    sourcemap: true,
  },
]);
