---
"agent-wiki-core": minor
---

The `birthdays` reader on `RelationshipSettings` now gets a fourth argument, `{ signal }`. When the reader's timeout fires, the signal aborts with a `TimeoutError`, the read is refused as timed out, and any later answer is dropped. A consumer's reader written for three arguments keeps working. Minor, not patch: the exported `RelationshipSettings` reader type gains a required fourth parameter, so code that calls the reader itself must now pass `{ signal }`.
