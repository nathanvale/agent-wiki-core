---
"agent-wiki-core": minor
---

Add `reflectionKind` to `RelationshipSettings`, mount the `reflection add` capture command when both `ingestion` and `relationship` are enabled, and integrate unfinished reflection capture reporting into `state report`.

Migration: consumer wikis that enable both `ingestion` and `relationship` in `wikiCoreFor` must now set `relationship.reflectionKind` to a declared text-enabled item kind (`maxCharacters`) in `ingestion.kinds` that does not set `consent: "required"` (for example `"own-words"`). If an existing text-enabled kind requires item consent, select or declare a separate text-enabled kind without `consent: "required"` for reflections rather than removing consent from the existing kind.
