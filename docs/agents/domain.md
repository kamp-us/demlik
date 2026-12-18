# Domain docs

Demlik uses a single context for Tea and code-graph. Both packages share vocabulary and architecture decisions.

## Before exploring

- Read [Architecture vocabulary](../../.glossary/LANGUAGE.md) and [Domain vocabulary](../../.glossary/TERMS.md). Together they serve as the repository glossary.
- Use the [decision index](../../.decisions/index.md) to find and read the relevant architecture decision records (ADRs). Demlik keeps these in `.decisions/`.
- For Tea, read the relevant [patterns](../../.patterns/index.md) before changing code.

## Use the glossary’s vocabulary

Use the same term in issues, specs, tests and code. If a term is missing, first check for an existing name for the concept. Raise genuine gaps when using `domain-modeling`. Keep each definition and decision in its existing home.

## Flag conflicts

If a proposal conflicts with an accepted ADR, identify the decision and explain the conflict before changing the rule. See [ADR 0027](../../.decisions/0027-one-impure-kind-and-one-word-per-concept.md) for the shared naming convention.
