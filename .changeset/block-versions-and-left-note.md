---
"agent-wiki-core": patch
---

Handle left-out blocks and `leftNote` in `publishSection` and `readSection`: remove textless block entries left out of an edit, mark text-holding entries `left-note` and list their latest entry in `SectionRead.leftNote`, update `adapterKey` on equal puts without bumping version, and keep a latest `left-note` entry with approved text when adapter-key reuse displaces an older text-holding block.
