---
"agent-wiki-core": minor
---

`note edit plan` and `note edit apply` now set the `updated` header field to the wiki calendar's local day when an edit changes the note and the note's family declares an owner-writable `updated` field, unless the edit file writes `updated` itself. `NoteEditPlanInput` gains an optional `day?: LocalDay` field. `note record-id apply` continues to leave `updated` unchanged (agent-wiki-cli#320).

Action: consumer save commands that call `planNoteEdit` directly must pass `day` (a `LocalDay`, such as from `localDayOf(now, timeZone)` on `agent-wiki-core/notes`) to receive the automatic `updated` date write.
