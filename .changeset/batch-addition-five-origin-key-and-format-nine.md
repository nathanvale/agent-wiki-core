---
"agent-wiki-core": minor
---

Add Batch Contract Addition 5, the keyed `originKey` helper on `agent-wiki-core/ingestion`, and Store Format Version 9.

- `IngestionDeclarations` kinds accept optional `undated: true` so record-bound items of declared undated kinds may omit `occurred` (party-keyed items still require `occurred`, emitting `undated-party` when omitted).
- `IngestedItemV1.occurred` on `agent-wiki-core/ingestion` is now `string | undefined`; optional `createdAt`, `due` (`day` or `instant`), `completion` (`open` or `completed` with optional `at`), and `originKey` join Addition 5 while preserving bit-identical fingerprints for Addition 0 through 4 items.
- Export `originKey`, `parseOriginKey`, `OriginKey`, `OriginKeyOptions`, and `OriginKeyOutcome` on `agent-wiki-core/ingestion`.
- Upgrade the item store to Store Format Version 9 (`revisions_v9`) with nullable event time and state columns, atomic Format 1 through 8 upgrades on write, and type-safe `ItemEventTime` isolation across SQLite read boundaries and relationship readers.
