---
"agent-wiki-core": minor
---

Add shared `projectLogRowsByPrivacy` projection for weekly log rows, filter `weekly-log plan` (`comingUp`, `counts`, `uncited`, `danglingRows`) and `chapter plan` (`uncitedFactRows`, `fact-retention`, fold retention) through it while preserving `log rows` provenance totals, output `withheldRows` (ID, date, and kind only) and `draftLevel` in both JSON and plain output, emit `row-withheld` when drafted chapter claims cite withheld log rows without duplicating `fact-privacy-exceeds-note` on fact tables, document the `draftLevel` flow rule in `skills/wiki/references/relationships.md`, and update `docs/relationship/links/GLOSSARY.md`.
