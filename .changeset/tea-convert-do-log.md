---
"@demlik/tea": minor
---

`convertDoLog(storage, machine, options)` on `@demlik/tea/do` moves a run kept by `doEventSourcedStore` into the log `eventSourcedStore(doJournal(storage), options)` reads, inside the same Durable Object, then deletes the old cells. Call it before `run`: with no old log it reads one cell and answers `none`. Each step is written through the new store's own calls and passes its schemas, so a schema that upgrades an old shape upgrades the converted run too. A recording keeps its provenance and each step's Msg, State and Cmds; a log of bare Msgs is folded again with the machine. Converted Cmds are confirmed, so no handler runs them again. A conversion that stops part way carries on from its last step at the next call, and a log holding an oversized marker is refused and left as it is.
