---
"agent-wiki-core": patch
---

Shared `noEffects`, `stationWords`, and `noInput` from `src/shared/wiki-command.ts` across all commands, and moved `chapter plan` onto `wikiReadCommand` without changing any command's contract.
