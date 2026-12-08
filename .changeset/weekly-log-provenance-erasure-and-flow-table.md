---
"agent-wiki-core": minor
---

Add the optional `log rows` chapter provenance field (`log rows <N> through <row id>` and `log rows 0`) across the relationship section parser, `chapter plan`, and `chapter apply`, report optional sibling `logRows` in `ingestion-batch push --erase` replies and plain output without touching weekly log files or echoing the erased record ID, update `Flow table` in `docs/relationship/GLOSSARY.md`, and add the `Weekly log` column plus `log rows` and `log <row id>` format reference lines to `skills/wiki/references/relationships.md`. `chapter plan` and `chapter apply --draft` now refuse during preparation on invalid or unreadable weekly logs, and `family check` now enforces the `0` or `<n> through L<m>` grammar for `log rows`.
