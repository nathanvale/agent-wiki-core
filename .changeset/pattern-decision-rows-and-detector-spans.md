---
"agent-wiki-core": minor
---

Registered `pattern-confirmed` and `pattern-dismissed` as reserved core weekly log kinds requiring `refs`, added pure pattern decision and detector span rules, and wired `pattern-kind-mixed`, `pattern-refs-one-window`, and `row-withheld` checks into `weekly-log plan --draft`, `weekly-log apply`, and `family check`. Wikis without custom declarations of `pattern-confirmed` or `pattern-dismissed` are unaffected; any pre-existing custom archetype declaration of those names in `archetypes.json` now receives `kind-conflict` and must be removed before adopting this minor release.
