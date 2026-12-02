---
status: accepted
---

# A chapter shows clean claims and one plain summary line

Recorded from [spec C](https://github.com/nathanvale/agent-wiki-core/issues/103) of the ingestion and relationship series.

Amended by [ADR 0018](0018-obsidian-marks-sealed-blocks-with-block-markers.md): on Obsidian each chapter callout sits between its block markers.

Every chapter has one layout, in plain form: a title that opens with its
chapter key, `yyyy-mm`, the first month of its window, then the month or
quarter and a moment title the owner chose (`2026-10 October · The third
anniversary`); one plain summary line with its dates in friendly form, its
evidence count by kind, its coverage gaps and who approved it; and claims
that open with a memo mark and show no evidence. Nothing else is in the note.
The window is the calendar month or quarter the key names, so a late closing
never moves it (30 November 2026, 14:22 and 14:24). Until its closing, the
current chapter shows in the same layout as a draft chapter: its title ends
`draft, closes <date>`, its summary line says its claims are not yet approved,
and it becomes an approved chapter only when the owner approves it at its
closing (14:22 to 14:27). The brief and other notes link to a chapter by its
key, `[2026-10](#^c-2026-10)` (15:05). The chapter's
machine facts are its provenance fields: the chapter window in
exact dates with its time zone, the exact counts, the read-through, the
evidence basis, each claim's evidence list mapped claim by claim, and the
approval. They live in the chapter's block entry in the item store (ADR
0017), never in the note. The brief keeps its lines' evidence the same way.
There is no current picture: the record's `summary` carries the relationship's
through-line, rewritten at each closing (15:05). The owner sees a claim's evidence by asking an agent,
which runs a command and answers in chat; nothing is written back into the
note. A summary line that disagrees with its provenance fields is a summary
mismatch finding. How a notes app shows that a command wrote the chapter is
its note surface's business (ADR 0016): in Obsidian each chapter is a callout
whose title is the chapter's title, a draft in one colour and an approved
chapter or volume folded in another, each followed by a block ID made from its
key (`^c-2026-10`, `^v-2025`) that the link resolves to. The layout inside is
the same on every surface. An approved chapter is never edited (ADR 0015 records the one
way it changes), so this layout is permanent once the first one is approved.

## Considered options

- **A heading with the closing date.** The layout until 30 November. Rejected
  because the date moved with the closing, and the owner wanted titles that
  read year first, then month, then the moment, in a form an agent can grep
  (14:24).
- **A current picture at the top of the section.** A few approved lines on
  what holds now. Rejected because the `summary` field already carries the
  through-line, and a second opening paragraph would repeat it (15:05).
- **A YAML block in each chapter.** Easy to parse. Rejected because it
  crowds the reading view with facts a person rarely needs.
- **Visible label lines** (`Window:`, `Evidence mix:`, `Provenance:`). The
  throwaway build's spelling. Rejected for the same reason.
- **Evidence on the claim line.** Tried twice, as a trailing bracketed list
  and as an inline footnote. Rejected because both put machine references in
  the prose a person reads; the owner chose clean claims.
- **A hidden comment line under each chapter.** Chosen first, and withdrawn
  before anything was built on it: it works in one notes app only, and a hand
  edit breaks it (ADR 0017).
- **An italic summary line.** The first locked spelling. Rejected because the
  note check's Markdown lint refuses a line that is all emphasis, so no
  chapter could have passed the core's own check.

## Consequences

- A few facts exist twice, once for people in the summary line and once for
  tools in the provenance fields; the summary mismatch finding keeps the two
  honest.
- The rules read each claim's evidence from the block entry, by the claim's
  position; the evidence entry grammar is unchanged.
- Evidence is not visible in the note. Seeing it takes a command, and a claim
  moved by hand no longer lines up with its place in the record.
- Any later layout must be read beside this one for as long as an approved
  chapter uses it.
- The chapter key and block ID are permanent: a revision may change a
  chapter's moment title and claims, never its key (ADR 0015).
