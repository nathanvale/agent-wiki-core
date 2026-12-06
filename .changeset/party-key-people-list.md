---
"agent-wiki-core": minor
---

Add `partyKey` and `PartyKey` on `./ingestion`, raise the version 1 ingestion batch contract to addition 2 with optional `parties` and item `party` fields, upgrade the item store to format 5, read `people-list.json` in `chapter plan` for record resolution and per-record coverage union, and make `IngestedItemV1.record` optional beside `IngestedItemV1.party` (a TypeScript change for callers that read `item.record`).
