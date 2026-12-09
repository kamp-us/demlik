---
"@demlik/tea": minor
---

`createClassifyBatch` (`@demlik/tea/jev`) now tells a launch from the relaunch of the same keys, and a window's timer from the next window's. This is the same unreleased release as the batch classifier's move to plain State (see the changeset of that rewrite, which already breaks its saved State), so a State saved before that release does not resume with this change either.

The State kept no identity for either, and two things went wrong. A batch's id is its keys, so asking again for the keys of a refused batch made a batch with the same id. A late copy of the first launch's settle was taken for the relaunch's own: it took the relaunch out of `running` (a refusal also freed its slot, so more calls were out than `concurrency`), and the relaunch's real settle was then dropped as a repeat. A good answer was lost and the host had to ask again. And `onWindow` ignored its second argument, so any timer that reached it flushed the buffer, including the timer of a window that had already flushed on size. The next window's items went out early, in an extra Jev call.

**Breaking:** the State and the Cmd now carry an identity, and `onWindow` takes the timer's Msg.

- Changed in `@demlik/tea/jev`: `ClassifyBatchState` has two more fields, `launches` (how many batches have been flushed) and `window.number` (the number of the open window, or of the last one while none is open). `Batch` has a `launch` number. A batch is numbered when it flushes, and a Cmd's `key` is now `<launch>:<keys>` where it was `<keys>`, so a relaunch of the same keys is a different Cmd. A settle is taken only for the running launch its Cmd names.
- Changed in `@demlik/tea/jev`: `onWindow(state, fired)` takes the Msg the window's timer sent (anything with an `id`), not an `at` number. A window's deadline `id` is now `<id>:window:<number>` where it was `<id>`, both from `subs` and from `subEntries`, and `onWindow` flushes only the window that `id` names. Change `onWindow(s.classify, m.atMs)` to `onWindow(s.classify, m)`. A host that still passes a number does not compile.
- A settle whose Cmd has the keys alone as its `key`, and a timer whose `id` has no window, are what a log from before this release holds. They are not addressed, so they are taken as they were: the settle for the running batch of those keys (a `key` that begins `<number>:` is always read as a launch's, so a settle for one launch is never taken for a batch whose own keys look like it), the timer as a flush. A run replayed from such a log folds as it did, but the Cmds it issues carry the new `key`, so a replay that compares Cmds reports a difference at the first batch.
- No export is removed. The verbs, the settle Msgs, the eviction tick and `answerFor` are the same.
