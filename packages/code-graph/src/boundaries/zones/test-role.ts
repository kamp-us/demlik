import { KINDS } from "../boundary-kinds.js";
import { inScope } from "../rules.js";
import type { BoundaryViolation } from "../violation.js";

// A test file sits in no zone. Which kinds still judge it is the `judgesTestFiles` column of
// `boundary-kinds.ts`. Which files are tests is the rules file's `testFiles`.

// Whether a scope's file matches one of the globs, by its scope-relative path or by its repo-relative
// one. At scope `.` the two are one path.
export function matchesGlobs(globs: readonly RegExp[], scope: string, file: string): boolean {
  const repoRelative = inScope(scope, file);
  return globs.some((glob) => glob.test(file) || glob.test(repoRelative));
}

export function isTestFile(tests: readonly RegExp[], scope: string, file: string): boolean {
  return matchesGlobs(tests, scope, file);
}

// What a test file is left with once the kinds that do not judge it are dropped.
export function judgedInTestFile(violations: readonly BoundaryViolation[]): BoundaryViolation[] {
  return violations.filter((violation) => KINDS[violation.kind].judgesTestFiles);
}
