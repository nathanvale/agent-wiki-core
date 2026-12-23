---
"agent-wiki-core": minor
---

Keep an unfiled note's own date when `note file` runs (`created`, then `date`, then a leading `YYYY-MM-DD` in the file name, then today), report `created` and `createdFrom` in JSON and plain output, key later-day re-run matching on the resolved date source, and treat a blank or whitespace-only `summary` as missing so freshly rendered family templates file cleanly (#517, #518).

`note file` now refuses an unfiled note whose `date` header is not a real `YYYY-MM-DD` day or is later than today, unless a valid `created` header takes precedence. Fix or remove `date`, then run `note file` again.
