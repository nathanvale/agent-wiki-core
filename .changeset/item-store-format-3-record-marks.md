---
"agent-wiki-core": minor
---

Add store format version 3 so `record_marks` accepts `unfiled` beside `filed` with a database check constraint, add the format 3 layout entry, and add `readRecordMarks` to read each record ID's mark and current item revision count without modifying the store.
