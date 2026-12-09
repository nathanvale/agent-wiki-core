---
"agent-wiki-core": minor
---

Add optional `briefHeadings` on `RelationshipSettings` to configure per-family brief block headings (defaulting to `"The story so far"`), validate keys and built-in heading collisions in `wikiCoreFor`, reserve configured brief headings against archetype section titles (`section-title-conflict`), report `brief-heading-unknown-family` in `family check` when a configured family is absent from `family-table.json`, and wire `BriefHeadingContext` across `family check`, `chapter plan`, `chapter apply`, and `evidence show`.
