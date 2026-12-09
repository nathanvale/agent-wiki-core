---
"agent-wiki-core": minor
---

Add `"archetype"` to the `Check` union on `agent-wiki-core/family`, validate `archetypes.json` against the closed Spec L schema with a 1 MiB read cap and committed JSON Schema, report invalid and `strictest` archetype tables in `family check`, and refuse invalid or `strictest` tables with exit 3 on `chapter plan` and `weekly-log plan`.
