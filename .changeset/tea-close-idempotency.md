---
"@demlik/tea": minor
---

**Breaking:** removed the `@demlik/tea/idempotency` subpath (`createIntake`, `seen`, `remember` and
the idempotency store).

Keep the IDs you have applied in State or in your database, and check the ID before you do the work.
