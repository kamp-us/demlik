---
"@demlik/tea": minor
---

`createClassifyBatch` (`@demlik/tea/jev`) now tells a launch from the relaunch of the same keys, and a window's timer from the next window's. This is the same unreleased release as the batch classifier's move to plain State (see the changeset of that rewrite, which already breaks its saved State), so a State saved before that release does not resume with this change either.

The State kept no identity for either, and two things went wrong. A batch's id is its keys, so asking again for the keys of a refused batch made a batch with the same id. A late copy of the first launch's settle was taken for the relaunch's own: it took the relaunch out of `running` (a refusal also freed its slot, so more calls were out than `concurrency`), and the relaunch's real settle was then dropped as a repeat. A good answer was lost and the host had to ask again. And `onWindow` ignored its second argument, so any timer that reached it flushed the buffer, including the timer of a window that had already flushed on size. The next window's items went out early, in an extra Jev call.

**Breaking:** the State and the Cmd now carry an identity, and `onWindow` takes the timer's Msg.

- Changed in `@demlik/tea/jev`: `ClassifyBatchState` has two more fields, `launches` (how many batches have been flushed) and `window.number` (the number of the open window, or of the last one while none is open). `Batch` has a `launch` number. A batch is numbered when it flushes, and a Cmd's `key` is now `<launch>:<keys>` where it was `<keys>`, so a relaunch of the same keys is a different Cmd. A settle is taken only for the running launch its Cmd names.
- Changed in `@demlik/tea/jev`: `onWindow(state, fired)` takes the Msg the window's timer sent (anything with an `id`), not an `at` number. A window's deadline `id` is now `<id>:window:<number>` where it was `<id>`, both from `subs` and from `subEntries`, and `onWindow` flushes only the window that `id` names. Change `onWindow(s.classify, m.atMs)` to `onWindow(s.classify, m)`. A host that still passes a number does not compile.
- A log written before this release does not replay: its settles name a batch by its keys alone and its timers name no window, so neither is taken. That release's plain-State rewrite already stops an old run from resuming.
- No export is removed. The verbs, the settle Msgs, the eviction tick and `answerFor` are the same.
