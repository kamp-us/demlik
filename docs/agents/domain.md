# Domain docs

Tea and code-graph share one vocabulary and one decision history.

- Use the [architecture glossary](../../.glossary/LANGUAGE.md) and [domain glossary](../../.glossary/TERMS.md) for project terms. For the public Tea API, consult the [package glossary](../../packages/tea/docs/glossary.md) and exported types.
- Find relevant ADRs in the [decision index](../../.decisions/index.md). If a proposal changes an accepted decision, name the conflict and record what supersedes it. Update the index and the affected status together.
- Resolve unfamiliar behavior from the implementation and a focused test. For a dependency, check its pinned version, source and upstream documentation. Cite the relevant revision when it affects a decision.
- Keep a resolved term in its owning glossary. [ADR 0027](../../.decisions/0027-one-impure-kind-and-one-word-per-concept.md) records the naming convention.
