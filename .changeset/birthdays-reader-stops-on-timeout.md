---
"agent-wiki-core": patch
---

The `birthdays` reader on `RelationshipSettings` now gets a fourth argument, `{ signal }`. When the reader's timeout fires, the signal aborts with a `TimeoutError`, the read is refused as timed out, and any later answer is dropped. A reader that ignores the argument keeps working.
