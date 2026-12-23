---
"agent-wiki-core": major
---

Report body wikilinks and embeds whose target leads to no file in the wiki root during `note check` (grouped under `DOMAIN_NOTES_BROKEN_LINKS` with `MD057` broken relative links). A wiki passing `note check` today can fail it after this change if any checked note or family template contains a dead wikilink in its body.
