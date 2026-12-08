import { copyFileSync } from "node:fs";
import { defineConfig } from "tsup";

export default defineConfig({
  entry: { index: "src/index.ts", "react/index": "src/react/index.ts" },
  format: ["esm"],
  dts: true,
  clean: true,
  sourcemap: true,
  external: ["@demlik/tea", "react"],
  // The stylesheet is not a module: copy it beside the bundles.
  onSuccess: async () => copyFileSync("src/styles.css", "dist/styles.css"),
});
