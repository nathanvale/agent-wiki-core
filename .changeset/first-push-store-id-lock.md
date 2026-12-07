---
"agent-wiki-core": patch
---

Locked `ingestion-batch push` on the item store's `storeId` key alongside its file path so two first pushes racing on a new item store share a coordination lock before the item-store folder exists and never report `DOMAIN_INGESTION_UNRESOLVED`.
