---
"agent-wiki-core": patch
---

Move the agent-cli-kernel Pin to efcd611, which brings readable multi-line plain output for commands that declare it, no empty Diagnostics line on a clean success, and state.history() returning each resource's declared path or key and the case's facts.
