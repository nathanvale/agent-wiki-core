---
"agent-wiki-core": minor
---

Add optional `holds: "strictest"` to item kind declarations in `IngestionDeclarations` with validation in `assertIngestionDeclarations`, enforce at `wikiCoreFor` startup that strictest-only item kinds require `relationship` with `relationship.highestLevel: "strictest"` without echoing item kind names in error messages, and document the rule in `skills/wiki/references/ingestion-and-connectors.md`.
