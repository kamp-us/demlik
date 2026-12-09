---
"@demlik/tea": minor
---

**Breaking:** the client-prediction helpers are removed from `@demlik/tea`: `ack`, `initAck`, `NO_ACK`, `nextSeq`, `partitionByAck`, `reconcile`, `tagSeq`, and the types `Ack`, `AckPartition`, `Seq` and `SeqTagged`. They served optimistic client loops, not a durable run, and nothing in the repository used them. `foldMsgs`, the fold they were built on, stays: a client that predicts folds its unacknowledged Msgs over the server's last State with `foldMsgs(machine, state, pending)`, and keeps its own sequence numbers.
