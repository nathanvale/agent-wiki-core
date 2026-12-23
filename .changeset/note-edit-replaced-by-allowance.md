---
"agent-wiki-core": minor
---

Allow `note edit plan` and `note edit apply` to accept a `replaced_by`-only header edit on a filed note after validating the later note against the wiki's filed records with `replacedByFinding`, leaving `updated` unchanged and refusing mixed edits, `null` clears, unresolved `replaced_by` values, and apply-time drift. Add optional `filedRecords` opt-in on `NoteEditPlanInput` so callers of `planNoteEdit` that do not opt in keep today's refusal. Update `skills/wiki/references/notes-and-families.md` to direct agents to mark earlier notes through `note edit` instead of editing `replaced_by` by hand.
