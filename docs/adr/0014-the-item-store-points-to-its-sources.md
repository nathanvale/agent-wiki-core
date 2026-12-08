---
status: accepted
---

# The item store points to its sources and never copies them

Recorded from [spec R](https://github.com/nathanvale/agent-wiki-core/issues/119) of the ingestion and relationship series.

The item store keeps no text from a source: no message, no mail and no
transcript. Each ingested item carries a source locator, and the original stays
where it is. A locator is built from the source's own lasting identity for the
record, or, where the source has none, from a fingerprint of the original's
bytes; it is never a row number, a position or a path. Byte-identical originals
under a `content` identity are one record with one locator, because a content
locator names the bytes and not the file; the resolver answers `found` while any
copy remains and `not-found` once none does. It is written under a
scheme that carries a version, and a version never changes its meaning. Every
connector also provides an original resolver: a read-only function, kept in the
consumer's private wiki, that opens the original a locator points to and
returns it to the owner, or one of three fixed failures. The wiki core ships
the locator grammar and a conformance kit that every connector runs, and it
never runs a connector or a resolver. A recorded conversation is accepted only
when every participant's consent is recorded on its item. The one text the
store keeps is the owner's own: reflections, and the full text of every
approved chapter, the version in force and each earlier one (ADR
0015).

## Considered options

- **Store the text.** Simplest to search and to show. Rejected because the
  text is other people's words: a copied store file would reveal them, erasure
  would have to find every copy, and a message unsent at its source would live
  on here.
- **Locators from whatever the connector has**, such as a row number in a
  local database. Rejected because a re-export or a second machine changes it,
  and a locator is written into chapters that are never edited.
- **A resolver inside the core.** One place to guard. Rejected because the
  core is public and would then hold code that reads private sources.
- **Recordings without recorded consent, or none at all.** Rejected both ways:
  the owner wants recorded conversations as evidence, and only with every
  participant's agreement on record.

## Consequences

- Seeing an original needs its source to be reachable. A record deleted at its
  source reads as not found; nothing here keeps it alive.
- A new connector passes the conformance kit before its first push, because a
  locator is permanent once a chapter cites it.
- A source with no identity of its own says so in its declaration, so the
  weaker locator is visible.
- A missing consent refuses the batch. Withdrawn consent is a retraction.
- Old scheme versions stay readable for as long as any chapter cites one.
