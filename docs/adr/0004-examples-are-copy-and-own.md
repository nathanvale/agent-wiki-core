---
status: accepted
---

# Examples are copy-and-own

Recorded from [spec #22](https://github.com/nathanvale/agent-wiki-core/issues/22).

A consumer wiki copies a shipped example into its own `family-table.json` and
owns that copy. The wiki core prints a ready-to-paste family entry through
`family example` (carrying an `example` record with the example's name, chosen
variants and fingerprint) and never writes a consumer wiki's family table. On a
core pin move, `family drift` recomputes the recorded fingerprint against the
current example over the recorded variants and reports, for information only,
when a copied example changed.

## Considered options

- **Drop-in examples with overrides.** Reference a shipped example from
  `family-table.json` and override or add headings in the consumer wiki.
  Rejected after a throwaway experiment (`override-copy-vs-dropin.txt`) moved
  the research example through three versions while a consumer wiki added its
  own optional `Follow-up` heading: when the core added `Method` at v2, the
  change leaked into the consumer and triggered `template-differs` until
  re-rendered; when the core also added `Follow-up` at v3, the consumer ended
  up with two `Follow-up` headings and `note check` exited 3 (`MD024`), putting
  core policy back into the wiki. Under copy-and-own, `family drift` and
  `note check` stayed at 0 across all three versions, with only the
  informational fingerprint notice at v2.
- **A shared command that writes `family-table.json`.** Have the wiki core edit
  the consumer wiki's family table directly instead of printing the entry.
  Rejected because a changing command would require a state add-on, a status
  change, a transaction and nine stations for a step a consumer wiki takes once
  per family; printing the entry leaves the merge as the consumer wiki's own
  reviewed edit.

## Consequences

- `family example` is a read-only command with no `--wiki` option and no file
  writes; pasting its printed `data.entry` into `family-table.json` is the
  whole install.
- Consumer wikis can edit copied examples freely without breaking
  `family check`, `family drift` or `note check` on future core pin moves.
- `family drift` lists changed examples in `data.examplesChanged` and its
  one-line message with exit 0 and no finding, and ignores changes to variants
  the consumer wiki did not copy.
