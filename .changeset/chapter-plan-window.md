---
"agent-wiki-core": minor
---

Add the read-only `chapter plan --wiki <root> --record <ID>` command (mounted by `wikiCoreFor` when both `ingestion` and `relationship` are enabled) to compute the chapter window, key, due state, closing date, skipped span, current summary, and cutoff in the wiki's time zone; and validate the optional `skipped <date> to <date>` provenance field right after `window` in the relationship section parser.
