---
"agent-wiki-core": major
---

Move the note-name check (`name-mismatch`, `note-in-subfolder`, `shared-note-name`, and `replaced-by-unresolved`) into the wiki core as `check: "note-name"` in `checkNote` and `family check`, and add the `agent-wiki-core/note-name` entry exporting `noteTitle`, `firstHeading`, `noteNameFromTitle`, and `expectedNotePath`.

Action: remove consumer-side `name-mismatch`, `shared-note-name`, and `replaced-by-unresolved` wiki rules, import note-name helpers from `agent-wiki-core/note-name`, and set `noteNames` / `uniqueNoteNames` in `family-table.json` if your wiki allows non-title names or duplicate file names.
