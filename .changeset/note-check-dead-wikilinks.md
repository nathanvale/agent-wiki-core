---
"agent-wiki-core": major
---

Report body wikilinks and embeds whose target leads to no file in the wiki root during `note check` (grouped under `DOMAIN_NOTES_BROKEN_LINKS` with `MD057` broken relative links). A wiki passing `note check` today can fail it after this change.

Action: Run `note check` after upgrading and replace any reported dead body wikilink or embed with a relative Markdown link to an existing note or file (ADR 0005), or add the missing note or file.
