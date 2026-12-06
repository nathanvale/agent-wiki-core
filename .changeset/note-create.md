---
"agent-wiki-core": minor
---

Add the `note create` changing command (`note create --wiki <root> --family <name> [--variant <name>] --title <text>`), which renders one family template, fills `title`, `summary`, `created`, `updated` and required `record_id`, places the note at `expectedNotePath`, writes it once through the rooted write helpers, and refuses existing paths, held record IDs, unknown families or variants, invalid titles and path-safety violations with repairs. Mount `note create` and `state report` on the core CLI and on consumers that provide `state` or `ingestion`, and document `note create` in the wiki skill.
