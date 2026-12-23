---
"agent-wiki-core": major
---

`planNoteEdit` now requires `day: LocalDay` on `NoteEditPlanInput` (with `LocalDay` exported from `agent-wiki-core/notes` beside `localDayOf`), and `note edit plan` and `note edit apply` now set the `updated` header field to the wiki calendar's local day as a double-quoted `"YYYY-MM-DD"` string when an edit changes the note and the note's family declares an owner-writable `updated` field, unless the edit file writes `updated` itself. `note record-id apply` continues to leave `updated` unchanged (agent-wiki-cli#320).

The automatic `updated` write is skipped, never refused, when the note's header or the family's `updated` declaration cannot take it.

Action: a consumer save command that re-plans with `planNoteEdit` must pass the same wiki-calendar day its plan used (for example from `localDayOf`), or its re-plan will not match the plan's after-fingerprint.

Tests removed: tests/note-edit-header.test.ts 1: the lone-surrogate header test moved unchanged to tests/note-edit-header-text.test.ts, to keep both files under 500 lines.
