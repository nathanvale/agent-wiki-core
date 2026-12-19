---
"agent-wiki-core": minor
---

Add an optional `suite` folder name on `wikiCoreFor`, `wikiStateFolders`, and `readStoredItems` so callers can nest state and item store under `$XDG_STATE_HOME/<suite>/<cli>/{state,item-store}` while keeping `<CLI>_STATE_DIR` precedence and existing default paths unchanged when `suite` is omitted.
