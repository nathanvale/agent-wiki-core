---
"agent-wiki-core": minor
---

Extend `RelationshipSettings` with optional `timeZone`, `reflectionSource`, `chapterLength` (`"monthly"` or `"quarterly"`), and `clock`; validate them at `wikiCoreFor` construction when both `ingestion` and `relationship` are enabled; narrow the relationship evidence rule to declared `ingestion.sources` while skipping verified approved chapters; and export `localDayOf` and `firstInstantOfLocalDay` on `./notes`.
