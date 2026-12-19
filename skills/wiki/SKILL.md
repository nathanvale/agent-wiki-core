---
name: wiki
description: Work in a consumer wiki through its command-line tool. Use when creating, importing, moving, reading, changing, filing, or checking notes or records.
---

# Wiki

Work in a consumer wiki through its command-line tool so every note meets the note contract.

1. **Discover with `--help`.** Run the consumer wiki's command-line tool with `--help` to list the mounted routes, then run the chosen route with `--help` to read its options and wiki root option. Done when you have the exact command route and options for the task, or have confirmed from `--help` that no mounted route fits.
2. **Act through the route.** Start a new record with `note create`, file an unfiled note with `note file`, and import, move, read, and change notes through the matching mounted route using the options from `--help`. When `--help` lists no mounted route for the task, stop and report the missing route instead of writing, copying, or moving note files by hand. Never edit a note directly, even to fix a finding. Run the repair the finding names instead. A refusal from the agent guard is final; writing the file through a shell or any other tool is the same breach. Done when the route completes and its command result confirms the outcome, or you have stopped and reported the missing route.
3. **Check before filing.** Run `note check` (Markdown) and `family check` (the note contract) against the wiki root before treating any new or changed note as filed, and apply each finding's repair until both pass with zero findings. Done when `note check` and `family check` both pass on the current wiki root with zero findings.

## References

- **Creating, editing, or checking a record, or looking up a wiki's families with `family list --wiki`**: read [notes and families](references/notes-and-families.md) for base fields, note edits (`--edit-file`), required headings, family table ownership, tag limit, and a worked example.
- **Configuring a wiki's family table, turning a policy rule on or off, or checking which rules are hard**: read [table settings](references/table-settings.md) for every setting key, its default, how to turn it off, and every hard rule.
- **Setting up Obsidian (1.15.0 or later), working with saved views, linking or moving notes, or browsing a large family**: read [Obsidian and saved views](references/obsidian-and-views.md) for the minimum Obsidian version (1.15.0), Obsidian terms, Obsidian settings, Properties output, relative Markdown links, moves, family templates, saved views, and large families.
- **Drafting or changing a relationship section, or answering a question about one**: read [relationships](references/relationships.md) for the relational angles, voice rules, five-step drafting flow, memo discipline, flow table, and plain-form format reference.
- **Writing, checking or running a connector, or opening an original**: read [ingestion and connectors](references/ingestion-and-connectors.md) for batches, connector rules, locator schemes, opaque codes, the conformance kit, and original resolvers.
- **Running or scheduling the nightly run, running the weekly check-in, closing a chapter, or capturing something on the spot**: read [rhythms](references/rhythms.md) for the nightly order, what unattended mode refuses, the weekly check-in, the chapter's monthly or quarterly close, and ad hoc capture.
- **Handling broken seals, privacy levels, locked storage, commit checks, installing the agent guard, or recovering unfinished writes with `state report`**: read [privacy and repair](references/privacy-and-repair.md) for note seals, weekly-log row seals, exact finding repairs, strictest-note placement, agent-guard setup and limits, and `state report` recovery steps.
