---
status: accepted
---

# Strictest notes live outside the everyday wiki and are reached only through the link guard

Recorded from [spec M](https://github.com/nathanvale/agent-wiki-core/issues/114) of the ingestion and relationship series.

Notes at the strictest privacy level are never kept in an everyday wiki. They live
in locked storage: a place outside every wiki that may not hold them, which
that wiki's notes app, sync, search, backups and agents cannot open. A second
wiki in its own repository is valid locked storage only when everyday-wiki tools
cannot open its working copy and, in addition, its contents are encrypted before
they reach version control and no agent is started in it except on purpose. No
shipped note surface writes a strictest note. From an everyday wiki the link guard is the only way to a strictest
note. The wiki holds at most cross-note links, each written as an opaque link
reference that a notes app cannot resolve, and the guard never hands the cited
text to the wiki core: it answers with the link's released form, or with one
"unavailable" that is the same whether the cited note is private, erased, revoked
or missing. The core states only this contract; which form of locked storage a
consumer keeps is the consumer's choice.

## Considered options

- **Strictest notes in the everyday wiki, with a rule that agents must not
  read them.** Rejected because a guard that other readers can go around is
  not a guard: a rule in a prompt does not stop search, sync or a file tool.
- **A second wiki as plain Markdown, unencrypted.** Rejected for the same
  reason, and because its version history would hold the text in the clear.
- **Storage that is not a wiki at all, which only the guard reads.** The first
  draft of this decision. Not chosen because the owner must read and write
  these notes with the same notes app; an encrypted second wiki gives that
  and still keeps everyday tools out.
- **Copy the cited text into the citing note, tagged private.** Rejected
  because an erasure could not reach the copy.

## Consequences

- Inside locked storage strictest notes are ordinary notes to the owner. Nothing
  in an everyday wiki can list them.
- Erasing a strictest note leaves a dead cross-note link and no copy.
- Anything drawn from a strictest note, such as a draft, keeps the strictest
  level until the owner approves a released form; a paraphrase in a claim is a
  release too.
- Drafting receives opaque link references to strictest evidence, never its
  text.
- A cross-note link reveals nothing about the cited note's archetype, date or
  existence to a reader who may not see it.
