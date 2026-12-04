---
status: accepted
---

# An approved chapter changes only through a recorded revision

Recorded from [spec W](https://github.com/nathanvale/agent-wiki-core/issues/124) of the ingestion and relationship series.

An approved chapter is never edited. When the owner comes to read a
chapter differently, it is reopened on purpose, with a reason; planned again
over its own dates from the evidence as it now stands; drafted, audited and
approved like any chapter; and written as a new sealed version. The note shows
only the current version, with the date it was revised and the reason. The
earlier version is kept whole in the item store and is removed only by
erasure. Confirmed patterns that rested on the revised chapter are listed
for the owner to confirm again, and the record's through-line is rewritten
when the revision is approved, as at any closing (30 November 2026, 15:05);
later chapters that cited it stay as they were approved. The revised chapter
keeps its chapter key and block ID; its claims, summary line and moment title
may change (14:24, 15:05). A hand edit to a sealed chapter is not
thrown away and is not accepted: it is kept as a proposed reopen, and the
sealed text is put back.

## Considered options

- **Never change an approved chapter.** The rule until this decision, and the
  simplest to check. Rejected because the owner will sometimes be wrong, and
  the only way left to say so was a hand edit that broke the seal.
- **Edit in place and seal again.** Rejected because any edit could then be
  made good, and nothing would show what was believed before.
- **A correction entry beside the chapter.** Keeps both readings in the note.
  Rejected because the owner would read two versions of one chapter, and the
  through-line would have to choose between them.
- **Keep earlier versions only in version history.** No text in the store.
  Rejected by the owner: the earlier version must survive without the wiki's
  history, and a hand-edited chapter must be restorable by a command.

## Consequences

- The item store holds the owner's approved claims as well as their
  reflections.
  It holds no text from a source other than the owner's own words from the reflection source (ADR 0014).
- Erasure removes a record's kept versions and reopen requests with the rest.
- A chapter revision is approved at a closing (14:43). It never happens in an
  unattended run.
- One chapter is open for revision at a time for a record, and a chapter folded
  into a volume summary is not reopened.
- The seal on a chapter says "this version is as approved", not "this chapter
  never changed". The revised date and the kept versions say the rest.
