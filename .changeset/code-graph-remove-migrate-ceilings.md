---
"@demlik/code-graph": minor
---

`code-graph --boundaries --migrate-ceilings` is removed, and with it the one-time move off `boundary-ceilings.json` that it did. The flag is now an unknown option: commander prints `error: unknown option '--migrate-ceilings'` and the run exits 1, where before it measured every declared scope, seeded `boundary-ledger.json` and deleted the count file.

**What changes for a repo:** nothing, if it has a `boundary-ledger.json`. `boundary-ceilings.json` is no longer read or named. A repo that still holds one and has no ledger used to exit 2 on `--ci` and `--accept-crossings`, naming `--migrate-ceilings`; it now reads as a repo with an empty ledger, so `--ci` exits 1 on every crossing it measures. To move off the count file, run `code-graph . --boundaries --accept-crossings --reason "<why>"` once (it records every crossing, with no check against the old counts, so read the list first), commit `boundary-ledger.json` and delete `boundary-ceilings.json`. Every other `--boundaries` run prints the same bytes as before.

`--migrate-ceilings` also no longer arms the one-gate check, so `--boundaries --comments --migrate-ceilings` now fails as an unknown option instead of with the one-gate refusal.
