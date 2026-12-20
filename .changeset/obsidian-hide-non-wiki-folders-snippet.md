---
"agent-wiki-core": minor
---

Ship the Obsidian CSS snippet (`examples/obsidian/snippets/hide-non-wiki-folders.css`) to hide root code folders in Obsidian's file list while keeping nested note folders such as `wiki/src` visible, and ship `examples/obsidian/appearance.json` (pinned to Obsidian 1.15.1 bytes) to enable the snippet at first open.

This reverses the part of PR 89 (#88) that added `appearance.json` to `.gitignore`: `appearance.json` is now shipped and tracked with the other Obsidian settings files, and the wiki skill's Obsidian setup steps copy both `appearance.json` and the snippet instead of ignoring `appearance.json`. A theme or font change made in Obsidian now appears as a change in the wiki.
