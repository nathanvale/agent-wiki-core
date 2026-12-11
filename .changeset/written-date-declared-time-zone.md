---
"agent-wiki-core": patch
---

A command block's `written` date in an Obsidian callout now uses the wiki's declared time zone, as the `rebuilt nightly` time already does. Before, it always showed the UTC date, so a block written late in the evening UTC on a Melbourne wiki showed the previous day (#406).
