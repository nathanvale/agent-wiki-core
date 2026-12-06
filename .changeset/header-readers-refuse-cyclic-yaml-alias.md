---
"agent-wiki-core": patch
---

Refuse note headers containing cyclic YAML aliases in both header readers (`headerParseRefusal` and `parseHeaderOutcome`) through one shared cycle check, while continuing to accept non-cyclic reused YAML aliases.
