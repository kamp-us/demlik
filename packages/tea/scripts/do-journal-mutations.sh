#!/bin/bash
# The fail cases of the Durable Object journal driver (do-journal.ts), as code. Run with WT=<worktree root> from anywhere; it works in packages/tea.
# Each mutation is one edit to `src/do/do-journal.ts`; the script runs the tests that must catch it, prints which
# test files fail (a mutant that fails none SURVIVED), and restores the file.
# Usage from the repo root: WT="$PWD" packages/tea/scripts/do-journal-mutations.sh M1 M2 ... M8
#   M1 the expected head is not compared           M5 the head is a count of rows, not the highest seq
#   M2 the transaction is not used (no rollback)   M6 parts are read in no order
#   M3 a head row is written per append            M7 the part bound is the DO store's 1,000,000 bytes
#   M4 the decoder strips a byte order mark        M8 a conflict reports the expected head as the real one
set -u
cd "${WT:?set WT to the worktree root}/packages/tea"
F=src/do/do-journal.ts
BACKUP="$(mktemp)"
cp "$F" "$BACKUP"
restore() { cp "$BACKUP" "$F"; }
trap restore EXIT
DO=src/do/do-journal.test.ts
ACCEPT=src/internal/persistence/do-journal.acceptance.test.ts
MATRIX=src/internal/persistence/writer-interleaving.test.ts
for M in "$@"; do
  T="$DO $MATRIX"
  case $M in
    M1) python3 -I -c "
p='$F'; s=open(p).read()
n='expected !== undefined && expected !== head'; assert s.count(n)==1
open(p,'w').write(s.replace(n,'false'))"; D="the expected head is not compared";;
    M2) python3 -I -c "
p='$F'; s=open(p).read()
n='return storage.transactionSync(() => {'; assert s.count(n)==1
s=s.replace(n,'return ((f: () => unknown) => f())(() => {')
open(p,'w').write(s)"; D="the append does not use transactionSync";;
    M3) python3 -I -c "
p='$F'; s=open(p).read()
n='      return {\n        _tag: \"appended\",'; assert s.count(n)==1
s=s.replace(n,'      sql.exec(\"CREATE TABLE IF NOT EXISTS head (stream TEXT PRIMARY KEY, head INTEGER) WITHOUT ROWID\");\n      sql.exec(\"INSERT OR REPLACE INTO head (stream, head) VALUES (?, ?)\", stream, head + records.length);\n'+n)
open(p,'w').write(s)"; T="$DO $ACCEPT"; D="a head row is written per append";;
    M4) python3 -I -c "
p='$F'; s=open(p).read()
n='{ fatal: true, ignoreBOM: true }'; assert s.count(n)==1
open(p,'w').write(s.replace(n,'{ fatal: true }'))"; D="the decoder strips a byte order mark";;
    M5) python3 -I -c "
p='$F'; s=open(p).read()
n='SELECT MAX(seq) AS head FROM tea_journal WHERE stream = ?'; assert s.count(n)==1
open(p,'w').write(s.replace(n,'SELECT COUNT(*) AS head FROM tea_journal WHERE stream = ?'))"; D="the head is a count of rows, not the highest seq";;
    M6) python3 -I -c "
p='$F'; s=open(p).read()
n='ORDER BY seq, part'; assert s.count(n)==1
open(p,'w').write(s.replace(n,'ORDER BY seq DESC, part DESC'))"; D="rows are read in descending order";;
    M7) python3 -I -c "
p='$F'; s=open(p).read()
n='const DEFAULT_PART_BYTES = 2_000_000;'; assert s.count(n)==1
open(p,'w').write(s.replace(n,'const DEFAULT_PART_BYTES = 1_000_000;'))"; T="$DO $ACCEPT"; D="the part bound is the DO store's 1,000,000 bytes";;
    M8) python3 -I -c "
p='$F'; s=open(p).read()
n='return { _tag: \"journal_conflict\", expected, head } as const;'; assert s.count(n)==1
open(p,'w').write(s.replace(n,'return { _tag: \"journal_conflict\", expected, head: expected } as const;'))"; D="a conflict reports the expected head as the real one";;
  esac
  echo "== $M: $D"
  pnpm exec vitest run $T --testTimeout=300000 2>&1 | grep -E "^ FAIL|^ +Tests " | sed -E 's/ > .*//' | sort | uniq -c
  restore
done
