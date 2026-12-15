---
"agent-wiki-core": patch
---

Removed unmounted `note-name plan` and `note-name apply` commands from the shipped wiki skill references (`skills/wiki/references/obsidian-and-views.md` and `skills/wiki/references/table-settings.md`), clarified `skills/wiki/references/notes-and-families.md` that `note edit plan` and `note edit apply` refuse `replaced_by` as an identity field so it is set by hand in the file for now, and added pattern-list gates checking wiki skill flags, cause codes, finding codes, and exit codes against `recorded-surface.json` and `src/`.
