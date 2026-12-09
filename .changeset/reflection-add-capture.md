---
"agent-wiki-core": minor
---

Add `reflectionKind` to `RelationshipSettings`, mount the `reflection add` capture command when both `ingestion` and `relationship` are enabled, and integrate unfinished reflection capture reporting into `state report`.

Migration: consumer wikis that enable both `ingestion` and `relationship` in `wikiCoreFor` must now set `relationship.reflectionKind` to a declared item kind in `ingestion.kinds` whose `text` rule allows text (`maxCharacters`), matching the wiki's own-words kind (for example `"own-words"`).
