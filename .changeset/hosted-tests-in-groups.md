---
"agent-wiki-core": patch
---

Run the hosted tests in six groups on three jobs. The `check` job waits for them, and refuses a run in which a test file ran in no group or in two.
