---
"agent-wiki-core": minor
---

Add a single record archetype selection boundary (`selectRecordArchetypes` and `selectRecordChapterLength`), validate fixed family-table descriptors for `archetypes` (`list`, optional, `writer: "owner"`) and `chapter_length` (`enum: ["monthly", "quarterly"]`, optional, `writer: "owner"`), report undeclared `archetypes` or `chapter_length` even on families without typed descriptors, name owning archetypes on orphaned archetype fields under `header-field-invalid`, refuse malformed or undeclared selections with exit 3 on `chapter plan` and `weekly-log plan`, and emit `archetypes` and `archetypesFrom` (`"note" | "relationship_types" | "none"`) in `chapter plan` JSON and `--plain` output.
