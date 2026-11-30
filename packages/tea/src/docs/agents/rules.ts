interface Rule {
  readonly when: string;
  readonly use: string;
  readonly from: string;
  readonly page: string;
  readonly instead?: string;
}

export const rules: readonly Rule[] = [
  {
    when: "Existing code keeps a lifecycle in a status field or booleans, and each writer guards its own moves",
    use: "defineMachine, tryApplyCell",
    from: "@demlik/tea",
    page: "docs/how-to/turn-a-lifecycle-into-a-machine.md",
    instead:
      "per-writer guards and states hidden as column combinations; write one transitions table and send every writer through it",
  },
  {
    when: "Replies arrive out of order and an older answer overwrites newer state; ignore late answers",
    use: "defineMachine, Identity",
    from: "@demlik/tea",
    page: "docs/how-to/ignore-a-late-answer.md",
    instead:
      "a request id kept in State and compared in every update cell; give defineMachine an identity: { ofState, ofMsg }",
  },
  {
    when: "You step the machine yourself and must ignore late answers",
    use: "applyCell",
    from: "@demlik/tea",
    page: "docs/how-to/ignore-a-late-answer.md#3-step-the-machine-in-your-own-host",
    instead:
      "a custom filter in front of applyCell; applyCell drops the Msgs the machine's identity drops",
  },
  {
    when: "Save to your own database or ledger that can append atomically and read in order",
    use: "Journal, eventSourcedStore",
    from: "@demlik/tea/persistence",
    page: "docs/how-to/make-durable.md",
    instead:
      "a Store that keeps only the latest State and no log; eventSourcedStore retains owed work (one writer per stream)",
  },
  {
    when: "Save the latest State in one SQL row with compare-and-set",
    use: "rowStore",
    from: "@demlik/tea/persistence",
    page: "docs/reference/persistence.md#rowStore",
    instead:
      "hand-written revision fencing; use a RowPort and { fenced: true }",
  },
  {
    when: "Two processes may write the same machine's log",
    use: "FencedJournal, eventSourcedStore",
    from: "@demlik/tea/persistence",
    page: "docs/reference/persistence.md#eventSourcedStore",
    instead: "unchecked appends; supply a FencedJournal and { fenced: true }",
  },
  {
    when: "Check whether your storage driver preserves order and atomic batches",
    use: "journalConformance",
    from: "@demlik/tea/pbt",
    page: "docs/reference/persistence.md#check-a-host-written-journal",
    instead: "a home-grown driver test suite; inspect failed and skipped cases",
  },
  {
    when: "Work takes longer than one call or the platform's request limit",
    use: "owed",
    from: "@demlik/tea",
    page: "docs/how-to/make-durable.md#6-hand-long-work-to-an-external-owner",
    instead:
      "awaiting the whole job; durably hand off, return owed(), then dispatch(msg, { answerTo }) on a later call (logged store required)",
  },
  {
    when: "List what is still waiting for an answer",
    use: "logLedger",
    from: "@demlik/tea",
    page: "docs/how-to/make-durable.md#6-hand-long-work-to-an-external-owner",
    instead:
      "a second pending-work list; read logLedger(await store.readLog()).surviving()",
  },
  {
    when: "The host must wake the machine at its next deadline after the call ends",
    use: "deadline.subs, deadline.exceeded",
    from: "@demlik/tea/resilience",
    page: "docs/how-to/make-durable.md#5-end-each-call-and-return-the-next-alarm",
    instead:
      "an in-process timer after stop; share the State deadline selector and set the platform alarm in the host",
  },
  {
    when: "An effect needs typed success and error results",
    use: "Cmd.define",
    from: "@demlik/tea",
    page: "docs/how-to/run-on-the-promise-engine.md",
    instead:
      "hand-written outcome Msgs; declare input and ok schemas and err tags",
  },
  {
    when: "The saved State shape changed and old saves must still load",
    use: "schemaMigrate",
    from: "@demlik/tea",
    page: "docs/reference/tea.md#schemaMigrate",
    instead:
      "repeated boundary parsing; give Store.migrate a schemaMigrate(schema, upcast)",
  },
  {
    when: "The same request or job can arrive twice (a retry, a redelivery after a crash); do its work once per id",
    use: "createIntake, seen, remember",
    from: "@demlik/tea/idempotency",
    page: "docs/reference/idempotency.md",
    instead:
      "a hand-kept Set of processed ids in State; keep an IdempotencyStore in the Model and check seen before the work",
  },
  {
    when: "A failing backend should stop getting calls for a cooldown, then be probed before it is trusted again",
    use: "circuitBreaker.canPass, circuitBreaker.onFailure",
    from: "@demlik/tea/resilience",
    page: "docs/reference/resilience.md",
    instead:
      "a hand-counted failure streak and cooldown timestamp in State; keep circuitBreaker.init() in the Model, ask canPass before each call and fold onSuccess or onFailure after it",
  },
  {
    when: "Calls to one target must stay under a rate: a burst up to a size, or at most N per window",
    use: "rateLimit.tryConsume, rateLimit.record",
    from: "@demlik/tea/resilience",
    page: "docs/reference/resilience.md",
    instead:
      "a hand-rolled counter and timestamp in State; keep rateLimit.initBucket(...) or rateLimit.initWindow(...) in the Model and fold tryConsume or record at each call",
  },
  {
    when: "Serve a recent answer instead of calling again, and let old answers expire",
    use: "ttlCache.get, ttlCache.set",
    from: "@demlik/tea/resilience",
    page: "docs/reference/resilience.md",
    instead:
      "a Map of values and timestamps in State; keep ttlCache.init() in the Model, set each value with its ttlMs, get it at the current time and sweep with evictExpired",
  },
  {
    when: "A request carries a bearer token that expires, and a 401 must get a fresh one",
    use: "tokenRefresh, tokenRefresh.cmd",
    from: "@demlik/tea/resilience",
    page: "docs/reference/resilience.md",
    instead:
      "a hand-kept expiry time and refresh flag in State; keep tokenRefresh.init() in the Model, ask needsRefresh before each call and fold on401 and refreshed",
  },
  {
    when: "One call needs a cache, a circuit breaker, a rate limit, retry with backoff and a time budget together",
    use: "resilientCall, resilientCall.cmd",
    from: "@demlik/tea/resilience",
    page: "docs/how-to/hand-wire-a-resilient-call.md",
    instead:
      "four hand-wired bricks threaded through one update; resilientCall({ cache, circuit, rateLimit, retry, deadline }) returns the verbs and the Cmd",
  },
  {
    when: "A call carries a credential that must be minted before it goes out and minted again when the server answers 401",
    use: "authedCall",
    from: "@demlik/tea/resilience",
    page: "docs/reference/resilience.md",
    instead:
      "a resilient call and a hand-wired token refresh in one reducer; authedCall(config) composes both and replays a call once after its 401",
  },
] satisfies readonly Rule[];
