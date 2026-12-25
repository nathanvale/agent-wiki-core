---
"agent-wiki-core": patch
---

Drive the committed verify-cli scenarios in two hosted jobs. `VERIFY_PART=1/2 bun run verify` drives one half; without it, every scenario runs as before.
