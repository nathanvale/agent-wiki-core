---
"agent-wiki-core": minor
---

Extend the version 1 ingestion batch contract (addition 3) with optional `retractions` and branded `storeEpoch`, upgrade the item store to format 6 with monotonic `meta.highest_arrival` and nullable receipt counts, store retractions atomically under `ingestion-batch push` with in-transaction `retraction-subject` refusal, and expose item eligibility on `readItemStore`.
