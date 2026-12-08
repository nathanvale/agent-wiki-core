---
"agent-wiki-core": minor
---

Add `ownWordsSource` to `IngestionDeclarations` and enforce a deliberate parser tightening in `checkBatch` that refuses item `text` from any source other than `ownWordsSource` with `text-not-own-words` (preserving `text-not-allowed` precedence over `text-not-own-words` over `text-too-long`). Validate `ownWordsSource` in `assertIngestionDeclarations` and require `ingestion.ownWordsSource === relationship.reflectionSource` in `wikiCoreFor` when both capabilities are enabled. Extend `item-store summary` (`StoreSummaryData` and plain output) with `nonOwnWordsTextRows` to report pre-existing eligible item revisions holding text from non-own-words sources for erasure.
