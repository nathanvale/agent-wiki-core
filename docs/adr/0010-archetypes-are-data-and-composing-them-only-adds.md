---
status: accepted
---

# Archetypes are data, and composing them only adds

Recorded from [spec L](https://github.com/nathanvale/agent-wiki-core/issues/112) of the ingestion and relationship series.

The relationship capability drafts, counts and checks every record the same
way. An archetype is data only: the archetype sections, brief cues, log
kinds, chapter questions, interview prompts, lens and privacy level it adds,
and how long its chapters usually run. A record names one or more archetypes,
and they act as one composed archetype: the union of their parts in the order
named, at the strictest privacy level and the shortest chapter length among
them. No archetype removes or overrides another's part, and one name with two
meanings refuses the composition.

A cue is one labelled line of the brief, and every cue points forward (30
November 2026, 14:16). Every record's brief opens with Next and ends with Open
loop; the cues of the named archetypes take turns between them, in the order
named, up to five lines. A cue, like a log kind, means the same under every
archetype, so a cue two archetypes declare is one line. An archetype's lens is
the book its chapters are read through: a book, its author and an optional
grounding line (15:16 to 15:39). The one lens wording is held once, as data in
the archetype table, and asks the drafter to state the book's three core ideas
before applying them. The drafting flow (the Template Method pattern) owns its
steps; an archetype fills in only its questions and its lens. Cues, boxes and
lenses never change the parts every note shares. The core ships the archetype
format and one fictional example with a fictional book; real archetypes and
their lenses live in consumer wikis.

## Considered options

- **Archetypes as code.** Each archetype brings its own drafting logic.
  Rejected because archetypes would then count and check evidence differently,
  and nothing could promise that every draft passes the fact-retention check.
- **Later archetypes override earlier ones.** Rejected for the reason in ADR
  0003: an override can silently drop a section that a check depends on.
- **Union with duplicates dropped by order.** The first draft. Rejected because
  one name can mean different things to two archetypes, and the order named
  would choose between them without anyone seeing it.
- **Each archetype writes its own lens prompt.** Rejected after a measured
  test of four wordings on two books (30 November, 15:39): asking for chapter
  citations made the model invent chapter numbers, and the book's name alone
  drifted and invented a finding. One wording grounded itself, so the table
  holds it once and an archetype supplies only the book, its author and a
  grounding line.
- **Fixed brief lines in code.** The brief's earlier lines were the same for
  every record. Rejected because a manager's cues are not a partner's (14:16
  to 14:18); cues are archetype data.

## Consequences

- A new archetype needs no change to the core.
- Naming an archetype twice equals naming it once, and composing only ever
  raises the privacy level.
- One log kind means the same under every archetype, so counts and the
  fact-retention check read every record alike.
- The brief has a fixed frame, Next first and Open loop last, and at most five
  lines however many archetypes a record names.
- A wrong lens is visible: the drafter's recalled ideas are kept with each
  draft chapter, where the owner can read them.
