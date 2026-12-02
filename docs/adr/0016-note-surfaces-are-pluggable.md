---
status: accepted
---

# Note surfaces are pluggable

Recorded from [spec X](https://github.com/nathanvale/agent-wiki-core/issues/125) of the ingestion and relationship series.

Amended by [ADR 0018](0018-obsidian-marks-sealed-blocks-with-block-markers.md): on Obsidian block markers show which blocks a command owns, and a stopped write is settled from one recorded fact.

Where notes live is a seam, the note surface. The item store, the weekly log,
seals, rules, checks, connectors and commands sit in front of it and read one
plain form of a section: ordered blocks, each a heading and its lines. The
item store sits behind the commands, never behind the surface: a command reads
the surface and then the store, and no adapter opens the store. An
adapter behind it finds a record's note, turns plain blocks into its app's own
features and back, shows which blocks a command owns, saves, and says what it
cannot promise in a stated profile. Obsidian (Markdown files in a repository)
is the first adapter and Notion the second; an in-memory surface serves the
tests, and one conformance kit holds every adapter to the same contract.
Adapters need not look alike: each uses its app's native features, and a
weaker guarantee is stated, never hidden. Every write follows one flow: read,
check and prepare before the kernel's transaction, then a last check and the
write inside it, with a pending publication in the store so the same command
run again finishes an interrupted write. The weekly log stays a local file on
every surface. ADR 0012 records the layout a person reads, ADR 0013 the rule
that only commands write, and ADR 0017 where a block's entry is kept.


## Considered options

- **A Markdown dialect seam.** Keep files, and swap only how a line is hidden
  and a block wrapped. Rejected by the owner: a Notion page
  is not a file, so a dialect could never reach it.
- **Write Markdown files and sync them to other apps.** Rejected because a
  sync makes a second writer, and edits made in the other app come back as
  conflicts no command recorded.
- **One writer per app, with no shared interface.** Rejected because every
  rule, audit and check would then be written once for each app.
- **Two methods only, read and publish.** The smallest interface offered.
  Rejected because a refusal found after the kernel has started an effect can
  no longer end as unchanged, and because a retry could not tell its own
  half-finished write from someone else's.

## Consequences

- No rule, stem, audit or check may name a file, a callout or a block ID
  line. A change that needs one belongs in an adapter. A chapter link in a
  block's plain form (`[2026-07](#^c-2026-07)`) names a chapter key, and each
  adapter renders it as its app's own link.
- An adapter's profile is part of the product. On a surface with no commit, a
  hand edit is found by the next command or the nightly run, not refused.
- A note at the strictest level is refused before anything is sent to any
  shipped surface.
- A new adapter is proven by the kit, then by one trial on the real app.
- The interface is hard to change once two adapters and a consumer's own
  routes depend on it.
