---
"agent-wiki-core": patch
---

Strip single-line, multi-line, and unclosed HTML comments outside fenced code blocks and inline code spans in `sectionsOf` and `sectionBodies` so commented-out links cannot bypass section link checks.
