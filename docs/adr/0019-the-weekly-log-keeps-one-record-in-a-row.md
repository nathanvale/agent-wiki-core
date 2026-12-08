---
status: accepted
---

# The weekly log keeps one record in each row

Recorded from [spec #110](https://github.com/nathanvale/agent-wiki-core/issues/110) of the ingestion and relationship series.

Each wiki that keeps a weekly log stores it at the wiki root outside `wiki/`, as one git-tracked tab-separated file per ISO week-year of appending: `weekly-log/<year>.tsv`. Each file is read through a fixed 4 MiB bounded read, with a 256-file folder cap. The weekly log adds zero new `$XDG_*` environment reads or writes: it is the owner's own version-controlled history, while the item store stays in `$XDG_STATE_HOME` through the existing state add-on.

Every log row names exactly one record ID. A shared event that concerns two records (such as a dinner with two people) is recorded as one row per record. Each row carries its own privacy level, its own single-record `refs` to earlier rows of the same record, and its own evidence list.

## Considered options

- **Store the weekly log in `$XDG_STATE_HOME` or in the SQLite item store.** Rejected because the weekly log is the owner's authored, git-tracked index of discrete events, not derived cache or ingested state. Keeping it in plain UTF-8 TSV files at the wiki root lets owners keep and review a log by hand without ingestion configured, and preserves history in version control.
- **Keep one forever file (`weekly-log.tsv`).** Rejected because an append-only log across all records outgrows the 4 MiB bounded read cap within a few years. Splitting by the ISO week-year of appending keeps each file bounded and lets rows about earlier evidence append to the end of the current year's file without rewriting older files.
- **Allow several record IDs in one row's `record` cell.** Rejected because a multi-record row tangles per-record privacy levels (two people may sit at different levels), complicates erasure counts when one record is erased, and blurs single-record `refs` chains. One row per record keeps privacy levels, erasure reporting, and `refs` validation exact.

## Consequences

- Wikis without a `weekly-log/` folder behave identically under `family check`.
- Owners can maintain a weekly log by hand with `relationship` enabled alone, without configuring `ingestion`.
- Rows append only to the end of their year file; mistakes are corrected by appending a `correction` row whose `refs` names the earlier row of the same record.
- Every reader bounds each year file at 4 MiB and the folder at 256 files, refusing symlinks, nested directories, invalid UTF-8, BOM prefixes, and stray non-year files.
