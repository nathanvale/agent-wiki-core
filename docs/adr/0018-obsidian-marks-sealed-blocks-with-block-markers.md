---
status: accepted
---

# Obsidian marks sealed blocks with block markers

Recorded from [spec #183](https://github.com/nathanvale/agent-wiki-core/issues/183) of the ingestion and relationship series. It amends ADRs 0012, 0013, 0016 and 0017.

On the Obsidian note surface every sealed block sits between two block
markers, HTML comment lines Obsidian hides in reading view:

```markdown
<!-- BEGIN:agent-wiki-core-block Standing facts -->
> [!info] Standing facts · written 1 Dec 2026
>
> - Likes coffee
<!-- END:agent-wiki-core-block Standing facts -->
```

The bytes between a block's markers belong to the command; every other byte
belongs to the owner. A write replaces only those bytes, or adds a marked
block where the caller's edit order puts it, and never moves a block or splits
a paragraph. The callout is presentation only. A marker holds only the block
key the heading shows, verbatim, so a key with a line break, `--` or `>`, or a
space at either end, is refused. The marker form follows Turborepo's managed
`AGENTS.md` block (`<!-- BEGIN:<name> -->` and `<!-- END:<name> -->`): capital
`BEGIN` and `END`, a colon, the repository name `agent-wiki-core`, `-block`,
one space and the block key verbatim, the same text on both ends, each a whole
line matched exactly after one trailing `\r` is removed. Any other comment is
the owner's text. A broken marker (a start with no end, an end
with no start or before its start, a marker between another key's markers, or
a key marked twice in one section) is reported
once in the section that holds it; that key is not a block and its writes are
refused until the owner puts back or removes the marker, while every other key
still writes. A section whose read ends inside an open code fence refuses every
write, and a new block whose place is inside one is refused. Markers pair in order:
a start pairs with the next marker only when that is its own end, so when one
block's markers hold another's, the outer key is the fault and the inner pair
is still a block. A section heading the note repeats reads as one section, so
a key marked under both copies is marked twice. A write to that section is
refused while a copy after the first holds a marked block, because a new block
is placed only in the first copy; the owner merges or renames the repeated
heading.

The seal is the SHA-256 of the block's sealed text: on Obsidian the lines
strictly between its markers with line endings removed, so any change there,
the fold sign and the title note included, breaks it, and line endings alone do
not. The in-memory surface's sealed text is the normalised plain form, so its
seals are unchanged. The spelling stays `v1:sha256:`, because no seal has been
released. Title notes show the local time of the machine that runs the command,
and the stored instant stays UTC; no title-note comparison runs on Obsidian,
whose seal covers the title note.

## Considered options

- **Guess where a callout ends.** The merged design. Rejected because the note
  never says where a block ends, and each guess (a callout edge, a near miss, a
  retyped title) became a class of review faults.
- **A hidden comment line at the end of each block** (ADR 0017) and **a hidden
  comment line under each chapter** (ADR 0012). Rejected there because it works
  in one notes app only, puts machine values where a hand edit breaks them, and
  makes a moved claim carry a map nobody sees. Brought back here in a narrower
  form that answers each reason: markers are the Obsidian adapter's own way of
  showing which blocks a command owns (ADR 0016), and no rule reads one; a
  marker holds no machine value, only the key the heading already shows; a hand
  edit to it is a clean refusal of that one key, never a guess; and it carries
  no provenance, which stays in the block entry.
- **A slug of the key in the marker.** Rejected because the owner must be able
  to read which block a marker closes, and a slug would need its own rule.
- **A format version in the marker** (`<!-- agent:start v1 KEY -->`, the
  first settled form). Rejected for one pattern shared with Turborepo and the
  template toolkit; the version already lives where it is read, in the seal's
  `v1:sha256:` prefix and the store format version.

## Consequences

- ADR 0012: each chapter callout, with its block ID line, sits between its
  block markers.
- ADR 0013: the seal covers the block's text as its note surface holds it, not
  its plain form, and keeps the `v1` prefix because nothing is released.
- ADR 0016: an adapter shows which blocks a command owns with its app's own
  features; on Obsidian those are block markers. A stopped write on
  `atomic-file` is settled as landed or never started from one recorded fact
  (ticket #185 builds it).
- ADR 0017: a note now carries hidden lines, but they hold only a block key the
  heading shows; provenance stays in the store.
- Notes written before markers are not migrated: their callouts read as the
  owner's text, and a command that writes the same key adds a marked block.
- The marker grammar is permanent once released; a new grammar takes a new
  name after the owner prefix, and its reader reports the old name as a
  migration finding.
