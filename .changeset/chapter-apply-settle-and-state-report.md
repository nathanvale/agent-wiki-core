---
"agent-wiki-core": patch
---

Expose pending publications on `SectionRead.pending` and settle them on unchanged `chapter apply` reruns (`--draft` and `--repair`), narrow `chapter apply` to wiki-root lock scope with structured `StoreWriteOutcome` handling for `SQLITE_BUSY`, and branch `state report` on command identity so unfinished `chapter apply` cases report the wiki root without opening an item store.
