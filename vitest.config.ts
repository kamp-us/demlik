import { defineConfig } from "vitest/config";
import { fastCheckPeerProjects } from "./packages/tea/fast-check-peers/projects.ts";
import { reactPeerProjects } from "./packages/tea/react-peers/projects.ts";
import LongestFirstSequencer from "./vitest.sequencer.ts";

// One run over every package, each under its own `vitest.config.ts`, so CI's
// JUnit report covers the whole workspace at once.
// `scripts` is the root's own tooling (publish-pending, #372), tested here so a
// release-path script is exercised on every PR rather than first on main. It also holds the
// tests of `.github/ci/`, the scripts that pick CI's test jobs and judge its verdict: those
// files live under .github/ so the control-plane owners review a change to them.
// CI runs this project as the leg named `scripts` (`.github/ci/changes.mjs`).
// `reactPeerProjects` runs tea's React hook on each React its peer range allows,
// and `fastCheckPeerProjects` runs its `src/testing/pbt` on each fast-check.
//
// `sequence` runs the slowest files first across every project, so the workspace does not end
// waiting on one project's slow file that vitest queued behind the others' (`vitest.sequencer.ts`).
export default defineConfig({
  test: {
    sequence: { sequencer: LongestFirstSequencer },
    projects: [
      "packages/*",
      {
        test: {
          name: "scripts",
          include: ["scripts/**/*.test.mjs", ".github/ci/**/*.test.mjs"],
        },
      },
      ...reactPeerProjects(),
      ...fastCheckPeerProjects(),
    ],
  },
});
