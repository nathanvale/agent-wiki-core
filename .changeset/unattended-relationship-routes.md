---
"agent-wiki-core": minor
---

Unattended mode now reaches the relationship routes. `chapter apply`, `reflection add`, `brief refresh`, `weekly-log apply` and `weekly-log plan` take `--unattended` (on `weekly-log plan` it needs `--draft`) and read `WIKI_UNATTENDED`. In unattended mode `chapter apply --draft`, `reflection add` and `brief refresh --rescue` refuse on the new `DOMAIN_OWNER_REQUIRED` cause (exit 3, no data, a handoff to a person, repair "Run this with the owner present.") before any input, lock, store or note is opened; `chapter apply --repair` and `brief refresh` without `--rescue` run as before. `weekly-log apply` refuses a draft holding an owner-kind row, a row accepting a suggestion, a `next-time` row or a row citing no pushed evidence that is not the owner's own words, on `DOMAIN_WIKI_WRITE_REFUSED` with findings `owner-kind-unattended`, `next-time-unattended` and `pushed-evidence-missing`; `weekly-log plan --draft --unattended` lists the same findings.
