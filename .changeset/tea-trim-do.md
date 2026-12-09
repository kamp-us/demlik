---
"@demlik/tea": minor
---

**Breaking:** `@demlik/tea/do` drops two groups of exports.

- **Duplicates of the root.** The effect ledger (`applyEffectEvent`, `emptyLedger`, `foldLedger`, `isOwed`, `pendingEffectsLedger`, `survivingEffects` and their types `DeliveryId`, `EffectConfirmed`, `EffectLedgerEvent`, `EffectOwed`, `OwedEffect`, `PendingEffectsLedger`, `PendingEffectsRecorder`) and idempotent effects (`appliedEffects`, `applyAppliedEvent`, `emptyApplied`, `foldApplied`, `idempotentEffect`, `isApplied` and their types `AppliedEffects`, `AppliedEffectsEvent`, `AppliedEffectsGuard`, `EffectApplied`, `EffectForgotten`, `EffectKey`, `IdempotentEffect`, `IdempotentOutcome`) were exported from both `@demlik/tea` and `@demlik/tea/do`. Import them from `@demlik/tea`.
- **Presence.** `acceptPresenceSocket`, `broadcastFrame`, `presenceCount`, `registerHibernatableSocket`, `WS_READY_STATE_OPEN` and the types `AttachableSocket`, `BroadcastOptions`, `BroadcastReport`, `PresenceCtx`, `PresenceSocket`, `PresenceUpgrade` and `RegisterOptions` are removed. They were a socket helper for game rooms and shared documents, not for a durable run, and nothing in the repository used them. `broadcast` and `broadcastHibernatable` are unchanged.
