---
"agent-wiki-core": minor
---

Add optional item `consent` (`from`, `recorded`, optional contact-safe `reference`) to the ingestion batch contract (raising contract addition from 3 to 4), opt-in `consent: "required"` kind declarations with `consent-missing` findings, and SQLite item-store upgrade to format 7 with consent storage, CHECK constraint, retraction, and erasure support.
