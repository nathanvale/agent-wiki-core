---
"agent-wiki-core": patch
---

Allow `installFindings` in `agent-wiki-core/consumer-guard` to read hard-linked installed package files under `node_modules/agent-wiki-core/` (`.bun-tag`, `skills/wiki/SKILL.md`, and `skills/wiki/pointer/SKILL.md`), while still refusing hard-linked consumer repository files and symbolic links at any folder or file level.
