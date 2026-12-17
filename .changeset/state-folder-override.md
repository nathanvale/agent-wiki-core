---
"agent-wiki-core": minor
---

Add a per-CLI `<CLI>_STATE_DIR` environment variable override to `wikiStateFolders` (`AGENT_WIKI_CORE_STATE_DIR` for `agent-wiki-core`), refusing empty, relative, or inside-wiki-root overrides without falling back and leaving default paths and messages unchanged when absent.
