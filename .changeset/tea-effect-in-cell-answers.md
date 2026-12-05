---
"@demlik/tea": minor
---

An Effect cell in a logged run can now save an answer on the log before it returns, and read back what an earlier run kept. `Cmd.answers(ctx)` on `@demlik/tea/effect` gives the cell `save(msg, part)`, which puts `msg` on the log as this delivery's answer `part` and succeeds once the log keeps it, and `kept(part)`, which is the answer the log keeps under `part`, or `undefined`. So a cell that does outside work in steps saves each step's answer before it goes on, and after a stop its rerun skips every step it already kept. The part is the answer's own id: a whole number of 1 or more, picked by the cell, so a rerun that sends its answers in another order keeps the same ids. A part the log already holds writes nothing. A part that is not a whole number of 1 or more, and a refused or failed admission, fail the cell as a defect. Outside a logged run `Cmd.answers(ctx)` is `undefined`.

The Promise engine's handler gets the saving half through its third argument: `dispatch(msg, part)` puts the answer on the log under `part` and returns a Promise that settles once the log keeps it, so a handler can `await` it. A refused Msg returns nothing. The `Cmd.define` contract's check passes the part and the returned Promise through. A handler that never passes a part, or ignores what `dispatch` returns, runs as before.

**Additive (declaration only):** `InterpretCell`'s optional third argument (`@demlik/tea`), and so every handler table built on it, is now `dispatch?: (msg: M, part?: number) => Promise<void> | void`, up from `(msg: M) => void`. A handler that calls `dispatch(msg)` and ignores the result compiles as before, and a hand-written `(msg) => void` passed in its place, as a unit test does, still fits.
