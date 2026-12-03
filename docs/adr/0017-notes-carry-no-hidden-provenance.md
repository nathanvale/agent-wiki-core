---
status: accepted
---

# Notes carry no hidden provenance; the store keeps block entries

Recorded from [spec X](https://github.com/nathanvale/agent-wiki-core/issues/125) of the ingestion and relationship series.

Amended by [ADR 0018](0018-obsidian-marks-sealed-blocks-with-block-markers.md): an Obsidian note carries block markers, which hold only the block key the heading shows. The seal is now the SHA-256 of the block's sealed text, not of its plain form: on Obsidian the lines between its markers, and on the in-memory surface the normalised plain form, so its seals are unchanged.

A note holds only what a person reads. For each block a command writes, the
item store holds a block entry: the record ID, the block key
(the heading text before its first ` · `; an adapter may keep its app's own
block ID beside it), the
seal (the SHA-256 of the block's plain form), the provenance fields with
each claim's evidence list, the time written and the route that wrote it. An
approved chapter's block entry also keeps its full text, and every earlier version
of it. The seal check compares the note's block with its block entry; a block that
differs, and a recorded block the note no longer holds, are findings. A
drafter hands a block's fields to the writing command as one `provenance:`
line in the draft file, which is stored and never written to a note. This is
deliberately not full CQRS: one store, one process, no events and no second
database. The note is generated output of the store and the log. Only the
core's commands reach the store; a note surface's adapter never does (ADR
0016). ADR 0012 records the layout a person reads, and ADR 0013 the rule that
only commands write.


## Considered options

- **A hidden comment line at the end of each block.** The earlier design.
  Rejected because it works in one notes app only, puts machine values where a
  hand edit breaks them, and makes a claim moved by hand carry a map nobody
  sees.
- **Hidden properties in the notes app.** Considered for Notion. Rejected
  because hidden is not secret, a property is per page and not per block, and
  each app would then hold provenance its own way.
- **A companion file or page beside each note.** Rejected because it is a
  second thing to save with every write, with no transaction across the two.
- **Events and a separate read database.** Rejected as more than the problem
  needs: one writer, one machine, one store.

## Consequences

- The store and its backup are the only record of evidence. A note copied
  elsewhere carries none, and a wiki opened on a machine with no store shows
  every block as kept by hand.
- A section kept wholly by hand cannot carry evidence, so the rules that read
  evidence run only on blocks a command wrote.
- Where notes are files, renaming a command-written block's title by hand
  reads as one missing block and one hand-kept block. A surface that gives a
  block its own lasting identifier reads it as a broken seal.
- The store holds the owner's approved words as well as reflections, never
  anyone else's. Erasing a person removes their block entries and that text.
- The hidden comment line first chosen for this, its grammar, its parser and
  its placement rules are deleted before anything was built on them.
