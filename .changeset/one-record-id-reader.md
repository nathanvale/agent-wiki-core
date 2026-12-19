---
"agent-wiki-core": major
---

Remove the `asWritten` export from `agent-wiki-core/notes` and add `Note.recordIdReading` so every `record_id` reader uses one YAML-backed reading (`absent`, `blank`, `id`, or `unclear` with candidates) instead of a line pattern (#497).

Action: remove any import of `asWritten` from `agent-wiki-core/notes` and read `note.recordId` or `note.recordIdReading` from `parseNote`.
