---
"@demlik/tea": minor
---

**Breaking:** removed the `@demlik/tea/idempotency` subpath (`createIntake`, `seen`, `remember` and
the idempotency store).

The intake stays inside the package only because the Durable Object step host is built on it. Keep
the ids you have applied in State or in your database, and check the id before you do the work.
