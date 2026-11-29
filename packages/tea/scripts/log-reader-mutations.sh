#!/bin/bash
# The fail cases of the log reader, as code. Run with WT=<worktree root> from anywhere; it works in packages/tea.
# Each mutation is one edit to one source file; the script runs the tests that must catch it, prints which test
# files fail (a mutant that fails none SURVIVED), and restores the file.
# Usage from the repo root: WT="$PWD" packages/tea/scripts/log-reader-mutations.sh M1 M2 ... M21
#   M1  an oldest-first page starts reading at position 0       M8  the reader never sends a limit (a `ranged` journal's win is lost)
#   M2  a newest-first page starts reading at position 1        M9  the reader keeps every entry the journal hands back
#   M3  oldest-first `next` repeats the last row                M10 the memory journal ignores its limit inside a batch
#   M4  newest-first `next` repeats the oldest row              M11 the DO journal reports the page's last position as the head
#   M5  no look back for an admission before the window         M12 the file journal scans to the end behind its cache
#   M6  an id reused after its commit takes the first admission M13 the lookback budget is not applied to an admission the window holds
#   M7  the window is ten times the records a row takes
#   M14 uncapped growth from accumulated density   M17 an invalid limit is accepted
#   M15 a store boots once per reader              M18 a schema exception is swallowed
#   M16 a store boots once per page
#   M19 the public store factory loads            M21 full recovery reads the log
#   M20 the store reads the whole log
set -eu
cd "${WT:?set WT to the worktree root}/packages/tea"
U=src/internal/persistence/durable-log/updates.ts
R=src/internal/persistence/log-reader.ts
J=src/internal/journal/index.ts
D=src/do/do-journal.ts
N=src/node/index.ts
ARTIFACTS="$WT/.fabrika/log-reader-mutants"
mkdir -p "$ARTIFACTS"
BACKUP="$(mktemp -d)"
SURVIVED=0
for f in $U $R $J $D $N; do cp "$f" "$BACKUP/$(echo "$f" | tr / _)"; done
restore() { for f in $U $R $J $D $N; do cp "$BACKUP/$(echo "$f" | tr / _)" "$f"; done; }
cleanup() { restore; rm -rf "$BACKUP"; }
trap cleanup EXIT
trap 'exit 130' INT TERM
edit() { # file, old, new: exactly one occurrence, or the mutant is stale
  python3 -I -c "
import sys
p,old,new=sys.argv[1:4]; s=open(p).read(); assert s.count(old)==1,(p,old,s.count(old))
open(p,'w').write(s.replace(old,new))" "$1" "$2" "$3"
}
READER="src/internal/persistence/durable-log/updates.test.ts src/internal/persistence/log-reader.acceptance.test.ts"
# A reader that reads the log behind a page fails the walk at its first deep page; without this filter it
# would also run every other test of the file against a reader that is quadratic, for minutes.
WALK=(-t "memory journal: 10,000 transitions read 50 at a time > (newest|oldest)_first")
for M in "$@"; do
  T="$READER"; ARGS=(-t "rangeOf:|join:|plan:|journal: 10,000 transitions|journal: the reader")
  case $M in
    M1) ARGS=("${WALK[@]}"); edit $U 'after: up ? range.from - 1 : range.to - limit,' 'after: up ? 0 : range.to - limit,'; WHAT="an oldest-first page starts reading at position 0";;
    M2) ARGS=("${WALK[@]}"); edit $U 'after: up ? range.from - 1 : range.to - limit,' 'after: up ? range.from - 1 : 0,'; WHAT="a newest-first page starts reading at position 1";;
    M3) edit $U 'fromPosition: edge.seq + 1,' 'fromPosition: edge.seq,'; WHAT="oldest-first next repeats the last row";;
    M4) edit $U 'toPosition: edge.seq - 1,' 'toPosition: edge.seq,'; WHAT="newest-first next repeats the oldest row";;
    M5) edit $U 'if (missing.length > 0 && lo > target) {' 'if (false) {'; WHAT="no look back for an admission before the window";;
    M6) edit $U 'admitted.set(record.id, {' 'if (!admitted.has(record.id)) admitted.set(record.id, {'; WHAT="an id reused after its commit takes the first admission";;
    M7) ARGS=("${WALK[@]}"); edit $U 'const MIN_RECORDS_PER_ROW = 2;' 'const MIN_RECORDS_PER_ROW = 20;'; WHAT="the window is ten times the records a row takes";;
    M8) ARGS=("${WALK[@]}"); edit $R 'journal.ranged === true' 'false'; WHAT="the reader never sends a limit";;
    M9) ARGS=(-t "a journal that does not set"); edit $R 'entry.seq > after && entry.seq <= after + limit' 'entry.seq > after'; WHAT="the reader keeps every entry the journal hands back (a driver that is not ranged returns the tail, and a window grown below would repeat rows)";;
    M10) ARGS=(); edit $J 'j < batch.length && entries.length < limit' 'j < batch.length'; T="src/internal/journal/journal.test.ts"; WHAT="the memory journal ignores its limit inside a batch";;
    M11) ARGS=(); edit $D 'last !== undefined && limit === Number.POSITIVE_INFINITY' 'last !== undefined'; T="src/do/do-journal.test.ts"; WHAT="the DO journal reports the page's last position as the head";;
    M12) ARGS=(-t "file journal: 10,000 transitions read 50 at a time > (newest|oldest)_first"); edit $N 'scan(stream, from?.byte ?? 0, to?.byte ?? info.end, (records) => {' 'scan(stream, from?.byte ?? 0, info.end, (records) => {'; T="src/internal/persistence/log-reader.acceptance.test.ts"; WHAT="the file journal scans to the end behind its cache";;
    M13) edit $U 'message === undefined || scanned.seq - message.seq > lookback' 'message === undefined'; WHAT="the lookback budget is not applied to an admission the window holds";;
    M14) ARGS=(-t "memory journal: heterogeneous history"); edit $U 'const growth = Math.min(estimate, 2 * last.length);' 'const growth = Math.ceil(rows * Math.max(MIN_RECORDS_PER_ROW, inRange.length === 0 ? 0 : window.length / inRange.length)) + 2;'; T="src/internal/persistence/log-reader.acceptance.test.ts"; WHAT="uncapped growth estimated from the accumulated window";;
    M15) ARGS=(-t "never boots a store"); edit $R 'const head = async () => (await window(Number.MAX_SAFE_INTEGER, 1)).head;' 'const loaded = import("./log-store").then(({ createLogStore }) => createLogStore(journal, { ...options, command: decoding.command }).store.load()); const head = async () => { await loaded; return (await window(Number.MAX_SAFE_INTEGER, 1)).head; };'; T="src/internal/persistence/log-reader.acceptance.test.ts"; WHAT="boot a store once per reader";;
    M16) ARGS=(-t "never boots a store"); edit $R 'async updates(query) {' 'async updates(query) { await (await import("./log-store")).createLogStore(journal, { ...options, command: decoding.command }).store.load();'; T="src/internal/persistence/log-reader.acceptance.test.ts"; WHAT="boot a store once per page";;
    M17) ARGS=(); edit $J 'return limit === Number.POSITIVE_INFINITY ||' 'return true ||'; T="src/internal/journal/journal.test.ts"; WHAT="accept an invalid read limit";;
    M18) ARGS=(-t "reports schema issues"); edit $R 'const rows = read.entries.map(scan);' 'const rows = read.entries.map((entry) => { try { return scan(entry); } catch { return { _tag: "unreadable", seq: entry.seq, reason: "invalid_object" }; } });'; T="src/internal/persistence/log-reader.acceptance.test.ts"; WHAT="hide a thrown user schema exception as unreadable";;
    M19) ARGS=(-t "never boots a store|no boot:"); edit $R 'async updates(query) {' 'async updates(query) { await (await import("../../persistence")).eventSourcedStore(journal, { ...options, command: decoding.command }).load();'; T="src/internal/persistence/log-reader.acceptance.test.ts src/internal/persistence/log-reader.architecture.test.ts"; WHAT="boot through the public eventSourcedStore factory";;
    M20) ARGS=(-t "never boots a store|no boot:"); edit $R 'async updates(query) {' 'async updates(query) { await (await import("./log-store")).createLogStore(journal, { ...options, command: decoding.command }).store.readLog();'; T="src/internal/persistence/log-reader.acceptance.test.ts src/internal/persistence/log-reader.architecture.test.ts"; WHAT="boot through the store whole-log reader";;
    M21) ARGS=(-t "never boots a store|no boot:"); edit $R 'async updates(query) {' 'async updates(query) { await (await import("./log-store")).createLogStore(journal, { ...options, command: decoding.command }, "full").readFull();'; T="src/internal/persistence/log-reader.acceptance.test.ts src/internal/persistence/log-reader.architecture.test.ts"; WHAT="boot through full recovery";;
    *) echo "Unknown mutant: $M" >&2; exit 2;;
  esac
  echo "== $M: $WHAT"
  rm -f "$ARTIFACTS/$M.json"
  result=0
  pnpm exec vitest run $T ${ARGS[@]+"${ARGS[@]}"} --maxWorkers=2 \
    --reporter=default --reporter=json --outputFile.json="$ARTIFACTS/$M.json" \
    >"$ARTIFACTS/$M.log" 2>&1 || result=$?
  tail -n 8 "$ARTIFACTS/$M.log"
  if python3 -I - "$ARTIFACTS/$M.json" "$M" "$result" <<'PYREPORT'
import json, sys
from pathlib import Path
report = json.loads(Path(sys.argv[1]).read_text())
failed = [test for test in report['testResults']
          if any(row['status'] == 'failed' for row in test['assertionResults'])]
for test in failed:
    count = sum(row['status'] == 'failed' for row in test['assertionResults'])
    print(f"CAUGHT {sys.argv[2]}: {test['name']} ({count} failed tests)")
if sys.argv[2] in ('M15', 'M16'):
    failures = [row for test in failed for row in test['assertionResults'] if row['status'] == 'failed']
    assert failures and all('history reads must never boot a store' in str(row.get('failureMessages')) for row in failures), 'boot must fail its own assertion'
if sys.argv[2] in ('M19', 'M20', 'M21'):
    failures = [row for test in failed for row in test['assertionResults'] if row['status'] == 'failed']
    messages = [str(row.get('failureMessages')) for row in failures]
    assert any('history reads must never boot a store' in message for message in messages), 'runtime boot observer must catch the mutant'
    assert any('reader import closure must contain no store or engine' in message for message in messages), 'import closure must catch the mutant'
    assert all('history reads must never boot a store' in message or 'reader import closure must contain no store or engine' in message for message in messages), 'boot must fail only no-boot assertions'
if not failed or sys.argv[3] == '0':
    print(f"SURVIVED {sys.argv[2]}: no failing test caught the edit")
    sys.exit(1)
PYREPORT
  then :; else SURVIVED=$((SURVIVED + 1)); fi
  restore
done
echo "Mutation reports: $ARTIFACTS; $SURVIVED uncaught mutants"
test "$SURVIVED" -eq 0
