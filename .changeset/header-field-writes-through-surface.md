---
"agent-wiki-core": minor
---

Validate and apply `headerFields` writes through `NoteSurface.prepare` and `publishSection` against the family table's typed descriptors and `headerKeyOrderFor` order, compare whole headers in `preflight`, add the `header-fields-read-back` check and `after-header` fault-point resume coverage to `noteSurfaceConformance` and `memoryNoteSurface`, and unify `readArchetypeExtras` in `src/shared/family-table.ts`.
