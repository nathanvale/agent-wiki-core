---
"agent-wiki-core": minor
---

Add `relationship.highestLevel` (default `"high"`) with startup validation against `SurfaceProfile.highestLevel`, widen `SurfaceProfile.highestLevel`, `privacyLevelExceeds`, and relationship `noteLevel` types to `PrivacyLevel`, generalise `archetype-strictest` to `level-above-wiki` for both notes and weekly log rows in `family check`, enforce zero-leak `privacy-refused` refusals across `chapter plan`, `weekly-log plan`, `chapter show`, `chapter apply`, and `weekly-log apply`, split `docs/relationship/links/GLOSSARY.md` out of `docs/relationship/archetypes/GLOSSARY.md`, and amend ADR 0011's locked-storage wording.
