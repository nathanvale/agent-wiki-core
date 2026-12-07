---
"agent-wiki-core": minor
---

Filter retracted items out of chapter plans and draft audits, report `danglingLocators` for earlier approved chapters, switch evidence basis to `v2:sha256:` with `storeEpoch`, add `storeEpoch` and `counts.retractions` to `item-store summary`, add the erase option to orphan repair text, collapse `ingestion-batch plan` to one store read with retraction and epoch previews, and enforce `DOMAIN_INGESTION_EPOCH_STALE` fencing on `ingestion-batch push`.
