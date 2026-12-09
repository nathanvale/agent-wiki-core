---
"agent-wiki-core": minor
---

Registered `pattern-confirmed` and `pattern-dismissed` as core weekly log kinds requiring `refs`, added pure pattern decision and detector span rules, and wired `pattern-kind-mixed`, `pattern-refs-one-window`, and `row-withheld` checks into `weekly-log plan --draft`, `weekly-log apply`, and `family check`. Note: any consumer wiki whose `archetypes.json` already declared `pattern-confirmed` or `pattern-dismissed` will now receive `kind-conflict` until those archetype-local declarations are removed.
