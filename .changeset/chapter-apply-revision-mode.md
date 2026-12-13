---
"agent-wiki-core": minor
---

Add `--revise <yyyy-mm>` (requiring `--draft`) on `chapter apply` to complete Spec W chapter revisions: writes version `N+1` while keeping every earlier approved version whole in `block_entries`, updates `summary` and `updated` while preserving `last_chapter`, rebuilds generated blocks, closes `reopen_requests` atomically with locked `revised_after_log_row`, recovers cleanly across `to-write`, `published-open`, `landed`, and mid-publication crashes, and updates `skills/wiki/references/relationships.md` with the four chapter revision rules and revision grammar.
