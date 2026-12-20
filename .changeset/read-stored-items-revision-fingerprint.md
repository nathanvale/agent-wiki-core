---
"agent-wiki-core": minor
---

Expose each stored item revision's `fingerprint` on `StoredItemRevisionView` (and therefore on `StoredItemView` for the current item revision) in `readStoredItems`, mapped directly from the stored `revisions.fingerprint` value without recomputation (#514).
