---
status: accepted
---

# Only commands write notes

Recorded from [spec O](https://github.com/nathanvale/agent-wiki-core/issues/116) of the ingestion and relationship series.

Amended by [ADR 0018](0018-obsidian-marks-sealed-blocks-with-block-markers.md): the seal covers the block's text as its note surface holds it, and keeps the `v1` prefix.

No agent or model edits a note, wherever it lives. In a wiki built on the wiki
core, a machine creates or changes a note only by running a mounted route,
which applies the family's template and rules and writes through the note
surface (ADR 0016). This holds for every family and for the weekly log. The
owner may still edit by hand. Each block a command writes has a block entry
in the item store that carries a seal, the SHA-256 of the block's own text
(ADR 0017), so a change made outside a command shows as a finding. A broken
seal and a broken template are errors, not warnings, and each finding names
the one command that repairs it. Where notes are files in a repository they
fail the `wiki check` gate, and with it the consumer's commit hook and hosted
check; on a surface with no commit, the next command and the nightly run
report them. The repair never throws the owner's words away: a hand edit to a
generated block is kept as the owner's own note and the block rebuilt, and a
hand edit to an approved chapter is kept as a proposed chapter revision and the sealed
text put back (ADR 0015). An agent guard refuses a direct write before it
happens; the seal and the gate are what make the rule hold.

## Considered options

- **Agents edit Markdown, and checks warn.** The common design, and the
  earlier one here. Rejected because it was tried: agents add headings the
  template does not have, drop lines and restate facts, and a warning nobody
  must act on lets the damage grow.
- **A rule in the skill alone.** Rejected because a skill is advice, and
  nothing shows when it was skipped.
- **Refuse every hand edit, the owner's included.** Rejected because the wiki
  is the owner's notebook. The owner edits freely, then records the change
  through the command or restores the block.
- **Sign each block with a key.** Stronger against forgery. Rejected because
  the threat is an unrecorded change, not an adversary, and a key is one more
  secret to keep on every machine.

## Consequences

- Every change an agent may make to a note needs a route. Where none fits, the
  agent stops and reports the missing route.
- A consumer's own writing routes seal by writing through the note surface, or
  their blocks are held by the template rules alone.
- Where notes are files, a hand edit to a sealed block cannot be committed
  until its repair command has run. Where they are not, nothing holds the edit
  back, and it is reported by the next morning at the latest. Free text the
  owner wants to keep by hand goes under a heading no command writes.
- The seal's method is public and has no key. It shows a change nobody
  recorded; it does not stop a writer who recomputes it on purpose.
- The spelling of the seal is permanent once the first block is sealed. A new
  method takes a new version prefix.
