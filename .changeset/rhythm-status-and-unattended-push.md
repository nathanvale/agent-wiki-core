---
"agent-wiki-core": minor
---

feat(rhythms): rhythm status and unattended mode on the push (#438). Add the `rhythm status --wiki <root>` command, mounted with the chapter commands: it reads, without changing anything, today's records, the number of briefs rebuilt today, uncited item counts per record and every rhythm problem (store conditions, unfinished cases, and any read it could not make), and always exits 0 once the clock and the wiki root are readable. `ingestion-batch push` gains `--unattended` and reads the `WIKI_UNATTENDED` environment variable: in unattended mode `--erase`, `--resume-erase` and a batch from the declared own-words source are refused with `DOMAIN_OWNER_REQUIRED` and change nothing. A store left with a rollback journal by a killed push is now named `interrupted-write` with a repair that says to run the same push again, and `family check` reads it without rolling the journal back.
