---
"agent-wiki-core": patch
---

Archetype version and log rows provenance parsing now records which check refused a value, and every check has a test that reaches it alone. Checks no value could reach are removed: the archetype version `< 1` and round-trip checks, the empty-list check, and the log rows count safe-integer and round-trip checks, which the log row count parse already makes. The through id pattern is left to the log row id parse. Every value the parsers accepted or refused before is accepted or refused the same way.
