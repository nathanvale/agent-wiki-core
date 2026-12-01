---
"agent-wiki-core": minor
---

Add store format version 2 (`block_entries` and `pending_publications`) with automatic store upgrades at the start of any writing transaction, add `noteSurface` and `commandOwnedSections` to `WikiCoreOptions` with `sectionAccessFor` on `./commands`, add `SectionAccess`, `readSection`, `publishSection` and `intentKeyFor` on `./notes`, and bind `keep` entry keys to their handles in `memoryNoteSurface` and `noteSurfaceConformance`.
