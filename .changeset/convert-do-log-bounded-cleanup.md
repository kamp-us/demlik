---
"@demlik/tea": patch
---

`convertDoLog` deletes the old log in pages of four cells instead of 128. A listing loads the values it lists, and an old part is up to about 1 MB, so the cleanup that follows a finished conversion could load about 128 MB at once. That is a Durable Object's whole memory, and the call reached it after every step was written and again on every retry. A page now holds under 4 MB whatever the size of the old log, and the cells are read without filling the object's cache. The order is unchanged: events, then parts, then the snapshot, and the meta cell last, so a call cut off while it deletes still leaves the meta cell to find and the next call finishes.

A call that carries on after a cut-off no longer validates again the steps of a recording that an earlier call already wrote. It reads past them, so a schema that changed between the calls is not asked about steps already in the new log. The converted log is the same.
