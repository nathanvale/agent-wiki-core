# Relationship

How a wiki keeps a short, dated, evidenced account of what happens between its
owner and one other person, inside that person's record, and how each
chapter is drafted, audited and approved. The same account can be kept for a
project or a trip. Archetypes shape that account; the
steps that draft it are the same for every record.

## Language

### The section

**Relationship capability**:
The capability that gives records a relationship section, its rules and its
drafting flow, shaped by each record's archetypes. It needs no ingestion.
_Avoid_: relationship add-on, relationship mode; engine (the wiki core avoids
it too)

**Relationship section**:
The optional part of a record about the wiki's owner and the record's
subject: most often a person, and equally a project or a trip. On a person's
record its claims describe what happens between the two, never the person
alone; its
fact tables keep the standing facts and plans, and its generated blocks show
the brief and the coming-up entries.
_Avoid_: profile, dossier, relationship notes

**Chapter**:
A dated entry in the relationship section that reads one chapter window of
evidence: one period of the relationship, a calendar month or quarter. It holds
a summary line and claims, with its provenance fields kept in its block entry.
An approved chapter is never edited: it changes only through a chapter revision,
a new approved version made on purpose with a reason, and the earlier version is
kept. Code may say snapshot and entry.
_Avoid_: season snapshot; episode (a contact episode is a counted contact),
review, report

**Draft chapter**:
The current chapter shown in the note throughout its chapter window, rebuilt
nightly, with its claims unapproved until its closing.
_Avoid_: working chapter, live snapshot, preview

**Moment title**:
The sentence-case words after ` · ` in a chapter or volume title: the period's
biggest moment, suggested nightly on a draft chapter and decided by the owner
at closing.
_Avoid_: headline, subtitle, summary (a base field)

**Chapter key**:
`yyyy-mm`, the first month of a chapter's window: the start of its title, its
chapter reference and its block ID `^c-yyyy-mm`.
_Avoid_: chapter ID, period key, slug

**Chapter window**:
The local days a chapter reads: its calendar month or quarter, by the
record's chapter length; after an earlier approved chapter whose window did not
end on a calendar boundary, it starts the day after that window and runs to the
end of the next calendar month or quarter. The day the chapter is closed never
moves it.
_Avoid_: season window, period; covered window (a batch's)

**Chapter length**:
How long a record's chapters run: a calendar month or a calendar quarter. Each
archetype may set one and the shortest among a record's archetypes wins; a
record may override it. It sets the chapter window, never the day a chapter is
closed.
_Avoid_: episode length, cadence, pace, frequency; season (a quarter is not a
weather season)

**Volume**:
One calendar year of one record's chapters.
_Avoid_: season, year (for one record's chapters); volume for one chapter

**Story**:
The whole account of one record's relationship: every volume, from the first
chapter on.
_Avoid_: series, history, timeline

**Local day**:
A calendar day in the wiki's one declared time zone.
_Avoid_: date (unqualified), UTC day

**Summary line**:
The one line under a chapter's heading, in plain text: its dates, how
much evidence it read, counted by kind, its coverage gaps, who approved it
and, for a chapter revision, when it was revised.
_Avoid_: caption, header, metadata; summary (a base field)

**Brief**:
The lines headed "The story so far": at most five labelled lines, from the
next cue to an open loop, each
pointing forward and about the person, never the owner's own tasks. A command
generates it from the weekly log and
scheduled items, nightly or on request; nobody writes it by hand. On a record
that is not a person its heading reads for that family, such as "Before you
go" on a trip.
_Avoid_: prep notes, cheat sheet; summary (a base field)

**Cue**:
One labelled line of The story so far, declared by archetypes; every cue is an
instruction that points forward.
_Avoid_: brief item, prompt (an interview prompt is for the owner), tip

**Next cue**:
The brief's first line on every record: the next time the owner sees or
speaks with the record's person, with its date and plan. It is about the
person, never one of the owner's own tasks such as closing a chapter.
_Avoid_: next step, upcoming; Coming up (the block that lists every dated
line); next time (unqualified: a person family field)

**Open loop**:
Something still unresolved between the owner and the record's person, such
as a promise not yet kept. The brief's last line names one when there is
room. It is never one of the owner's own tasks or a line of My notes.
_Avoid_: to-do, action item, task; open row (a weekly check-in's)

**Through-line**:
The `summary` of a record that has a relationship section: rewritten at each
closing from every approved chapter and volume, weighted towards the latest.
On a record without the section, `summary` is the owner's and is not a
through-line. On a person record it is third person and starts with the
person's first name, the first word of the note name; `chapter apply` is its
only command writer, and the owner's first line and hand edits are its
starting text.
_Avoid_: current picture, opening paragraph; summary line (a chapter's)

**Read model**:
The through-line, the record's `summary` rewritten at each closing, and
the brief together: copies derived from chapters and the weekly log, which
remain the history.
_Avoid_: source of truth; record (a record is a note)

**Claim**:
One line of a chapter that opens with its memo mark. It shows no
evidence; its evidence list is kept in the provenance fields.
_Avoid_: statement; finding (a check reports findings); coverage claim (the
item store's)

**Memo mark**:
The word a claim opens with to say what it is: Observed, citing source locators;
Inferred, citing what it rests on; Owner's word, citing a reflection; or
Pattern. Code may say label and tag.
_Avoid_: claim label, confidence; claim tag (the kernel's mark on a plan)

**Evidence list**:
The source locators, chapter references, log references and cross-note links
that a claim rests on. The note shows none of them: they are kept in the
provenance fields of the claim's block, claim by claim.
_Avoid_: citations, footnote, bracketed list; sources (unqualified)

**Chapter reference**:
A reference to a chapter in the same record by its chapter key, `yyyy-mm`,
the first month of its window.
_Avoid_: snapshot reference, chapter link, backlink

**Pattern line**:
A claim marked Pattern. It names two chapters whose windows do not
overlap and carries the owner's dated confirmation.
_Avoid_: trait, tendency, habit, theme

**Pattern candidate**:
A possible pattern proposed from log rows of one log kind seen in two or more
chapter windows, listing every sighting, until the owner confirms or dismisses
it. A dismissed candidate is not proposed again; only the owner's later
confirmation reverses a dismissal.
_Avoid_: suggestion, insight, trend; pattern (unqualified)

### Archetypes

**Archetype**:
A named, data-only description of one way a record is kept, such as partner,
manager or trip planner: the archetype sections, brief cues, log kinds,
chapter questions, interview prompts, lens, front matter extras and privacy
level it adds, and how long its chapters usually run. A record of any family names one or more: a person, a
project or a trip.
_Avoid_: adapter (a contact adapter is the core's), plugin, profile type,
manifest, persona; template (unqualified)

**Composed archetype**:
What the archetypes one record names act as together: the union of what each
adds, in the order named, at the strictest privacy level and the shortest
chapter length among them. One
archetype never removes another's part, and two different meanings under one
name are refused.
_Avoid_: composed adapter, bundle, mixin, stack

**Archetype section**:
A part of the relationship section that one archetype adds, such as rituals
for a partner.
_Avoid_: lens section, profile section, custom section

**Chapter question**:
A question an archetype asks of every chapter window its records' chapters
read, beside the questions every chapter answers.
_Avoid_: snapshot question, lens question; prompt (an interview prompt is
for the owner)

**Interview prompt**:
A question an archetype offers the owner at a closing, to fill a gap or check
a stale fact.
_Avoid_: survey, check-in question; prompt (unqualified: a model's prompt is
in the flow table)

**Relational angle**:
One of the ways of reading a chapter's evidence that the wiki skill's
relationships page drafts with, such as rupture and repair. Say angle once the context is clear.
_Avoid_: framework, model, perspective; lens (a lens is an archetype's book source)

**Lens**:
An archetype's book source: a book, its author and an optional grounding line.
_Avoid_: angle (a relational angle is a way of reading evidence), framework, prompt

**Recalled ideas**:
The three one-line ideas a drafter states from a lens before applying it, shown
beside the draft chapter and kept in the chapter's block entry after closing.
_Avoid_: book notes, lens summary, takeaways

**Privacy level**:
How strictly the notes an archetype describes are kept: normal, high or
strictest, or the level of the record's other archetypes. Anything drawn from a
note keeps at least its level until the owner releases it. Code may say label.
_Avoid_: security label, confidentiality, sensitivity

### Facts and the weekly log

**Standing fact**:
One fact about a record's person that is kept as its own dated row and never
summarised away, such as a name, an animal, a health fact, an important date
or a stated preference. It carries an as-of date: when it was last confirmed.
_Avoid_: profile field, attribute, detail; fact (unqualified)

**Stale fact**:
A standing fact whose as-of date is older than the age limit for its kind of
fact. It is flagged to check until it is confirmed or replaced.
_Avoid_: drift (an installed family template's), outdated fact, expired fact

**Coming-up entry**:
One dated item about the record's person in the Coming up block: a plan,
booking, open commitment, scheduled item or birthday, generated from the
weekly log, scheduled sources and the person's contact. It stays in view until
it happens or is closed; an open commitment stays after its date.
_Avoid_: upcoming entry, upcoming item, reminder, to-do, event

**Weekly log**:
The owner's one append-only list of dated relationship events across every
record outside locked storage, one log row per event. A correction is a new
row, never an edit.
_Avoid_: journal (the kernel's), diary, activity log, timeline; log
(unqualified)

**Log row**:
One event in the weekly log, with its week, its log kind, the one record it
concerns and the privacy level it was written under. Code may say entry.
_Avoid_: event, item (an ingested item is pushed evidence)

**Log kind**:
A declared kind of log row, such as plan or repair. Every record shares the
relationship capability's kinds, an archetype adds its own, and one log kind
means the same under every archetype. Code may say kind.
_Avoid_: event type, category; item kind (an ingested item's)

**Fact-retention check**:
The check of a draft that every name, date and number in it, or in a
read-model line it removes, still has a home in a fact table of the section or
in the weekly log. A commitment is a log row, kept in view by the generated
coming-up entries, and is not checked here.
_Avoid_: retention check (retention also means how long evidence is kept),
fact check, recall check

### Links between records

**Cross-note link**:
An owner-approved reference from one record's chapter or log row to
a note kept elsewhere, such as a strictest note, written as an opaque link
reference that names nothing and never as the cited text. A notes app cannot
show the cited note through it.
_Avoid_: pointer (a shipped pointer is a skill), embed, transclusion,
wikilink, backlink; chapter reference (that stays in one record)

**Released form**:
How much of a cited note an approved cross-note link lets the citing record
show: the link alone, the cited note to the owner, or a paraphrase in a claim.
_Avoid_: share level, visibility, permission

**Link guard**:
The one way a cross-note link is checked. It answers with the link's released
form only when the cited note exists and the owner's approval stands; otherwise it
gives one answer that is the same in every case. It never hands the cited
text to the wiki core.
_Avoid_: proxy, resolver, gate; guard (unqualified: the consumer guard checks
an install)

**Locked storage**:
The place that holds strictest notes, outside every wiki that may not hold
them: for example a second wiki in its own repository, encrypted before it
reaches version control and opened only on purpose. Such a wiki reaches it
only through the link guard and holds at most cross-note links to it.
_Avoid_: vault, private vault, secure store, safe, holder; store (unqualified:
an item store holds pushed evidence)

### Words and sources the rules read

**Label word**:
A word that labels a person instead of describing what happens between two
people. The relationship rules refuse it in the section.
_Avoid_: banned word, diagnosis word

**Tone word**:
A word that reads a feeling into an exchange. A claim with one, backed only by
written sources, must say the tone is unclear.
_Avoid_: sentiment word, mood word

**Written source**:
A source whose items record written exchanges, such as messages or mail, where
tone cannot be heard.
_Avoid_: text-only source (its items may carry no text), text source

**Reflection**:
An item carrying the owner's own words about a relationship, from the one
source the wiki declares for them. It is the one kind of item whose text the
item store keeps.
_Avoid_: diary entry, journal entry; note (a note is a file)

**Remembered later**:
A reflection recorded after the span it refers to: its event time's local day
is after the last date of its refers-to span. It counts in the chapter window
that holds that span, marked so recall is not mistaken for the day's news.
_Avoid_: backdated reflection, retroactive reflection, late reflection (late is
a batch arrival after a window closed)

### Drafting a chapter

**Drafting flow**:
The fixed steps every chapter draft goes through, the same for every
archetype: gather the chapter window, count the evidence, ask the chapter
questions, check the draft (the rules, the earlier chapters, the new
chapter, the fact-retention check and the evidence), then wait for approval.
An archetype fills in only its questions.
_Avoid_: template method (the pattern's name), pipeline, workflow; template
(unqualified)

**Chapter plan**:
What the item store holds for one record in one chapter window: contact
episodes, the evidence mix, coverage gaps and items, reported without changing
anything.
_Avoid_: season plan, digest, report; plan (unqualified: a push plan and a
planned change are other plans)

**Contact episode**:
One record, one local day, one channel and one class of source, written or
other, with at least one item, counted once.
_Avoid_: text episode, interaction count, touchpoint; contact (unqualified);
episode (unqualified); chapter (a chapter is a period of the relationship)

**Evidence mix**:
How a chapter's evidence divides between written sources, other sources and
reflections.
_Avoid_: source breakdown, stats

**Evidence basis**:
The fingerprint of everything a chapter plan read for one record and one chapter
window. Equal evidence gives an equal basis; it says nothing about who drafted
or approved.
_Avoid_: draft run (no run is recorded), run ID, manifest

**Window label**:
The part of a chapter heading before ` · ` that names its chapter key and
window: `<yyyy-mm> <Month>` or `<yyyy-mm> Q<n> <Mon> to <Mon>` for a calendar
window, and `<yyyy-mm> <Mon> to <Mon>` for a span window. Printed by
`chapter plan` as `windowLabel`.
_Avoid_: heading prefix, period label

**Summary stem**:
The part of a chapter's summary line that the evidence fixes, from the friendly
dates through the gaps part, spelled by the section module for the chapter
plan. The drafter adds the approval part to complete the summary line.
_Avoid_: summary prefix, summary header

**Provenance stem**:
The part of a chapter's provenance fields that the evidence fixes, from `window`
through `evidence basis`, spelled by the section module for the chapter plan.
The drafter adds `claim evidence`, any `recalled ideas` and `approved`.
_Avoid_: provenance prefix, provenance header

**Draft audit**:
The check of a proposed relationship section against the relationship rules,
the item store and the record's earlier chapters, before the owner
reads it. A clean audit reports `awaiting-approval`; otherwise it reports
`findings` with `draft-audit` kinds (`draft-without-section`,
`earlier-chapter-changed`, `earlier-chapter-missing`,
`earlier-chapter-out-of-order`, `new-chapter-count`, `new-chapter-key`,
`summary-differs`, `provenance-missing`, `provenance-malformed`,
`provenance-differs`, `approval-date`) and `relationship` findings, each
naming a line of the draft file.
_Avoid_: validation, review, dry run

**Awaiting approval**:
The status a clean draft audit reports when a proposed relationship section has
zero findings. It means the draft matches the chapter plan and earlier chapters,
not that the owner has approved it.
_Avoid_: passed, ready-to-merge

**Summary mismatch**:
A finding that a chapter's summary line and its provenance fields
disagree, naming both values.
_Avoid_: drift (an installed family template's), inconsistency

**Closing**:
The few minutes in which the owner reads a draft chapter, adds context, picks
the title for its biggest moment and approves it.
_Avoid_: sitting, sit, session; meeting, review

**Approval**:
The owner's acceptance, at a closing, of one new or revised chapter and the
through-line it rewrites. The chapter's summary line records it.
_Avoid_: sign-off; grant (the kernel's approval add-on grants effects)

**Section writer**:
The changing command `chapter apply` that audits a drafted relationship section
through the draft audit and writes it through the note surface under effect
`relationship-section.write`, sealing each written block in the item store and
updating `summary`, `last_chapter` and `updated` at closing. It declares causes
`DOMAIN_WIKI_WRITE_REFUSED`, `DOMAIN_WIKI_WRITE_UNAVAILABLE`,
`DOMAIN_WIKI_WRITE_HELD`, `DOMAIN_WIKI_WRITE_UNRESOLVED` and
`DOMAIN_WIKI_WRITE_UNCONFIRMED`, and replies with `status` (`written` or
`unchanged`), `record`, `headingsWritten`, `chapterKey` and `location`.
_Avoid_: note writer, section saver, chapter saver

**Voice rule**:
One of the rules for how a chapter is written, such as starting with
the owner's part.
_Avoid_: style rule, tone rule

**Flow table**:
For each source, where its items may go: the item store, the chapter plan, a
model's prompt and the note.
_Avoid_: data map, privacy table, permissions

### Person notes and the People dashboard

**Person family fields**:
The consumer's family fields that every person note shares, each declared in
the family table with its type, requiredness and writer: `updated`, `status`,
then `relationship_types` through `quiet_on_record`.
_Avoid_: person metadata, person properties

**Relationship type**:
How a person is related to me, such as mum, partner or friend: a value of the
generated field `relationship_types`. See also Archetype.
_Avoid_: Relationship field, relation, role

**Nightly writer**:
The command that runs each night and writes every person family field that
closing, contact sync or the owner does not.
_Avoid_: nightly run, nightly job (for this writer)

**Next time**:
The person family field `next_time`, formatted `"YYYY-MM-DD · <plan>"`: the
next time the owner sees the person. Distinct from a Next cue (the brief's
first line) and a Next-time note.
_Avoid_: next meeting, next contact; next cue (the brief's first line)

**Last on record**:
The latest recorded contact with a person, written as a date in `last_on_record`
so the wiki never claims the owner did not see someone.
_Avoid_: last contact, last seen

**Quiet on record**:
A gap past the usual interval between recorded contacts, written in
`quiet_on_record` as "nothing recorded for 41 days, usually 30".
_Avoid_: gone quiet, overdue, out of touch

**People dashboard**:
The saved view across person notes with three views: Seeing soon, Chapters to
close and Quiet on record.
_Avoid_: people list (the ingestion people list maps record IDs), CRM, directory
