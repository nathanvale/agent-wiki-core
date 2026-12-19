---
"agent-wiki-core": minor
---

Remove the `asWritten` export from `agent-wiki-core/notes` and add `Note.recordIdReading` so every `record_id` reader uses one YAML-backed reading (`absent`, `blank`, `id`, or `unclear` with candidates) instead of a line pattern (#497).

Action: remove any import of `asWritten` from `agent-wiki-core/notes` and read `note.recordId` or `note.recordIdReading` from `parseNote`.

Tests removed: tests/weekly-log-family-check.test.ts 2: moved unchanged to tests/weekly-log-record-check.test.ts (the record ID and contact value checks), so the file fits the 500-line health limit; the hyphenated record ID test is retitled to say what it asserts.
