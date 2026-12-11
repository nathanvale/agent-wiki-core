---
"agent-wiki-core": patch
---

`parseArchetypeVersions` and `parseLogRowsProvenance` now return a result union that names the guard that refused a value (`refused` with `refusal`), and each guard has a test case that reaches it alone. Guards no value could reach are gone: the archetype version `< 1` and round-trip checks (the entry pattern admits only `[1-9]\d*`), the empty-list check, and the log rows count safe-integer check, which the `LogRowCount` brand parse already makes.
