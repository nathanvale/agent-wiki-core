---
"agent-wiki-core": patch
---

Remove the staged temporary file and return `unconfirmed` with cause and `Repair:` when a publish checkpoint fails, and remove any uncheckpointed leftover temporary file when the next write settles its pending publication row.
