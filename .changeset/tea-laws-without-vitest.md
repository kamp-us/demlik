---
"@demlik/tea": minor
---

- **Additive (declaration only): the fold and the laws are exported from `./testing/effect` and `./testing/pbt`.** Effect and fast-check users can import `foldEvents`, `Fold`, `Step`, `lawTrace`, `lawInvariant`, `lawTerminates` and `LawBreak` from their own testing entry with only their respective optional peer. The Effect law guide uses the Effect entry for the whole check.
