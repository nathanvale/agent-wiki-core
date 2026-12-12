---
status: accepted
---

# Rows a nightly run appends carry no mark

Recorded from [spec #123](https://github.com/nathanvale/agent-wiki-core/issues/123) of the rhythms series, accepted 11 December 2026 (the owner: "Yes, all four picks").

A nightly run works in unattended mode and never supplies the owner's approval. It may append only weekly-log rows that rest on pushed evidence that is not the owner's own words; owner-kind rows are refused. The rows it appends carry no mark: they are ordinary log rows, with no extra column and no "proposed" or "night" state. The weekly check-in is where the owner reads the week's rows, and the owner corrects one by appending a `correction` row.

This choice cannot be undone once logs mix. A row appended by a nightly run and a row the owner appended look the same in `weekly-log/<year>.tsv`, so a later wish to tell them apart could not be met for the rows already written.

## Limit

Unattended mode guards an honest script. It is not a boundary against the drafting agent or any other process the night starts: such a process can clear `WIKI_UNATTENDED` in its own environment and run a route attended. The consumer therefore runs the drafting agent with write access only to its draft file and without the wiki CLI on its `PATH`; the example's script, not the agent, runs every wiki command; and the example's start-of-run self-test stops the night when the mode does not reach the CLI. A lease that owner-only routes honour whatever the environment holds is not built; building one would be the owner's choice.

## Considered options

- **Mark each row a nightly run appends (a column or a "proposed" state the owner approves).** Rejected because every reader of the log would need to know the mark, the weekly check-in already shows the owner each week's rows, and an unapproved state would leave rows half-counted until the owner acts.
- **Keep nightly rows in a separate file until the owner approves them.** Rejected because it splits one record's history across two places and delays the evidence the next brief refresh should use.
- **Let the nightly run append owner-kind rows too.** Rejected because those rows speak for the owner, which only the owner can do.

## Consequences

- A nightly run's rows count, cite and correct exactly as the owner's rows do.
- The owner reviews them in the weekly check-in and corrects one with `correction`; nothing else changes in the log format.
- Routes that need the owner refuse in unattended mode with `DOMAIN_OWNER_REQUIRED` and change nothing.
- Because rows mix with no mark, this decision cannot be reversed for rows already written.
