---
"agent-wiki-core": minor
---

Added store format 4 so every push receipt records its UTC arrival time from ingestion.clock, read item-store summary latest push time from receipts only, shared the clock reader across ingestion and relationship, and added the store upgrade step order test.
