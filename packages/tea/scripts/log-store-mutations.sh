#!/bin/bash
# The fail cases of the bounded log store (ADR 0046), as code. Run with WT=<worktree root> from anywhere; it works in packages/tea.
# Each mutation is one edit; the script runs the tests that must catch it, prints which test files fail
# (a mutant that fails none SURVIVED), and restores every file it touched.
# Usage from the repo root: WT="$PWD" packages/tea/scripts/log-store-mutations.sh M1 M2 ... M17
#   M1  trim() does nothing                          M9  the anchor drops the high-water
#   M2  a wake never starts at a checkpoint          M10 a failed log append is swallowed (reply, no throw)
#   M3  the anchor drops owed                        M11 a checkpoint frame also appends a second stream
#   M4  the anchor drops pending                     M12 a failed append does not drop the cache
#   M5  the settled window is empty                  M13 frames never name the newest checkpoint
#   M6  the engine folds when the store did not append  M14 a wake that cannot use its checkpoint throws instead of reading the log
#   M7  the answer rule ignores the high-water       M15 checkpoint() appends to a stream
#   M8  the file driver answers from its cache alone M16 a checkpoint frame carries no snapshot/anchor
#   M17 a wake takes its expected head from the initial probe instead of its recovered window
set -u
cd "${WT:?set WT to the worktree root}/packages/tea"
BACKUP="$(mktemp -d)"
FILES="src/internal/persistence/log-store.ts src/internal/persistence/durable-log/projection.ts src/internal/persistence/durable-log/operations.ts src/internal/persistence/durable-log/codec.ts src/internal/engine/loop.ts src/node/index.ts"
for f in $FILES; do mkdir -p "$BACKUP/$(dirname "$f")"; cp "$f" "$BACKUP/$f"; done
restore() { for f in $FILES; do cp "$BACKUP/$f" "$f"; done; }
trap restore EXIT
P=src/internal/persistence
INTERLEAVE="$P/writer-interleaving.test.ts"
WAKE="$P/wake.test.ts"
BOUNDED="$P/bounded-log.test.ts"
BOOTRACE="$P/boot-race.test.ts"
DL="$P/durable-log"
for M in "$@"; do
  T="$INTERLEAVE $WAKE $DL/window.test.ts $DL/rules.test.ts $DL/legacy-log.test.ts $DL/anchor.test.ts $DL/answers.test.ts $P/log-store.test.ts src/mem/durable-wake.test.ts"
  case $M in
    M1) python3 -I -c "
p='$P/log-store.ts'; s=open(p).read()
n='    settled: StoredAnchor[\"settled\"],\n  ): void => {\n'; assert s.count(n)==1
s=s.replace(n,n+'    return;\n'); open(p,'w').write(s)"; T="$T $BOUNDED"; D="trim() does nothing";;
    M2) python3 -I -c "
p='$P/log-store.ts'; s=open(p).read()
n='if (adopt(from.entries)) window = from;'; assert s.count(n)==1
s=s.replace(n,'if (false) window = from;'); open(p,'w').write(s)"; T="$T $BOUNDED"; D="a wake never starts at a checkpoint";;
    M3) sed -i.bak 's/    owed: p.owed.map(({ id }) => id),/    owed: [],/' $DL/projection.ts; rm -f $DL/projection.ts.bak; D="the anchor drops owed";;
    M4) sed -i.bak 's/    pending: p.pending.map(({ seq }) => seq),/    pending: [],/' $DL/projection.ts; rm -f $DL/projection.ts.bak; D="the anchor drops pending";;
    M9) sed -i.bak 's/    high: p.high,/    high: 0,/' $DL/projection.ts; rm -f $DL/projection.ts.bak; D="the anchor drops the high-water";;
    M5) sed -i.bak 's/    return \[...readModel.settled, ...closed\].slice(/    return [].slice(/' $P/log-store.ts; rm -f $P/log-store.ts.bak; D="the settled window is empty";;
    M6) python3 -I -c "
p='src/internal/engine/loop.ts'; s=open(p).read()
n='if (ack.appended) await stepLogged(ack.entry.record);'; assert s.count(n)==1
s=s.replace(n,'await stepLogged(ack.entry.record);'); open(p,'w').write(s)"; D="the engine folds even when the store did not append";;
    M7) sed -i.bak 's/        : id <= high/        : false/' $DL/operations.ts; rm -f $DL/operations.ts.bak; D="the answer rule ignores the high-water";;
    M8) python3 -I -c "
p='src/node/index.ts'; s=open(p).read()
n='    return entries;\n  }\n  const base: Journal = {'; assert s.count(n)==1
s=s.replace(n,'    return [];\n  }\n  const base: Journal = {'); open(p,'w').write(s)"; T="src/node/journal.test.ts"; D="the file driver answers from its cache alone";;
    M10) python3 -I -c "
p='$P/log-store.ts'; s=open(p).read()
n='      if (writeStarted) loaded = false;\n      throw error;'; assert s.count(n)==1
s=s.replace(n,'      if (writeStarted) {\n        loaded = false;\n        return undefined as never;\n      }\n      throw error;'); open(p,'w').write(s)"; T="$INTERLEAVE $P/log-store.test.ts"; D="a failed log append is swallowed";;
    M11) python3 -I -c "
p='$P/log-store.ts'; s=open(p).read()
n='        checkpointAt = newest;\n'; assert s.count(n)==1
s=s.replace(n,n+'        await journal.append(legacyCheckpointKey, [\"{}\"]).catch(() => {});\n'); open(p,'w').write(s)"; T="$INTERLEAVE $P/log-store.test.ts"; D="a checkpoint frame also appends to a second stream";;
    M12) python3 -I -c "
p='$P/log-store.ts'; s=open(p).read()
n='      if (writeStarted) loaded = false;\n      throw error;'; assert s.count(n)==1
s=s.replace(n,'      throw error;'); open(p,'w').write(s)"; T="$P/log-store.test.ts $INTERLEAVE"; D="a failed append does not drop the cache";;
    M13) python3 -I -c "
p='$P/log-store.ts'; s=open(p).read()
n='newest === 0 ? null : newest,'; assert s.count(n)==1
s=s.replace(n,'null,'); open(p,'w').write(s)"; T="$WAKE $BOUNDED $DL/legacy-log.test.ts"; D="frames never name the newest checkpoint";;
    M14) python3 -I -c "
p='$P/log-store.ts'; s=open(p).read()
n='    } catch {}\n    resetModel();\n    return false;'; assert s.count(n)==1
s=s.replace(n,'    } catch (error) {\n      throw error;\n    }\n    resetModel();\n    return false;'); open(p,'w').write(s)"; T="$WAKE"; D="a wake that cannot use its checkpoint throws";;
    M15) python3 -I -c "
p='$P/log-store.ts'; s=open(p).read()
n='        const requested = await mutate({ _tag: \"checkpoint\" });'; assert s.count(n)==1
s=s.replace(n,n+'\n        await journal.append(legacyCheckpointKey, [\"{}\"]);'); open(p,'w').write(s)"; T="$P/log-store.test.ts $INTERLEAVE"; D="checkpoint() appends to a stream";;
    M16) python3 -I -c "
p='$DL/codec.ts'; s=open(p).read()
n='    if (checkpoint !== null) {\n      raw.snapshot'; assert s.count(n)==1
s=s.replace(n,'    if (false as boolean) {\n      raw.snapshot'); open(p,'w').write(s)"; T="$INTERLEAVE $WAKE $BOUNDED $P/log-store.test.ts"; D="a checkpoint frame carries no snapshot or anchor";;
    M17) python3 -I -c "
p='$P/log-store.ts'; s=open(p).read()
n='      let window: JournalRead | undefined;'; assert s.count(n)==1
s=s.replace(n,'      let probedHead = 0;\n'+n)
n='        const head = await readOf(key, Number.MAX_SAFE_INTEGER);'; assert s.count(n)==1
s=s.replace(n,n+'\n        probedHead = head.head;')
n='      expected = window.head;'; assert s.count(n)==1
s=s.replace(n,'      expected = probedHead;'); open(p,'w').write(s)"; T="$BOOTRACE"; D="a wake takes its expected head from the probe instead of its recovered window";;
  esac
  echo "== $M: $D"
  pnpm exec vitest run $T --testTimeout=300000 2>&1 | grep -E "^ FAIL|^ +Tests " | sed -E 's/ > .*//' | sort | uniq -c
  restore
done
