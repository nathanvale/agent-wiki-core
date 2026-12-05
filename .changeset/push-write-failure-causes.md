---
"agent-wiki-core": patch
---

Classified item-store write failures inside `ingestion-batch push` by their real cause and repair instead of collapsing them to `DOMAIN_INGESTION_UNCONFIRMED`, and locked the `item-store` resource in section writers so concurrent pushes end as `DOMAIN_INGESTION_HELD`.
