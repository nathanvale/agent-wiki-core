# Relationship

How a wiki keeps a dated, evidenced account between its owner and one person,
project or trip, and how each chapter is drafted, audited and approved.
Archetypes shape it; the drafting steps stay the same.

## Language

### The section

**Relationship capability**:
The capability that gives records a relationship section, its rules and its
drafting flow, shaped by each record's archetypes. It needs no ingestion.
_Avoid_: relationship add-on, relationship mode; engine (the wiki core avoids
it too)

**Relationship section**:
The optional part of a record about the wiki's owner and the record's
subject: most often a person, and equally a project or a trip. On a person's record its claims describe what happens between the two, never the
person alone; fact tables keep standing facts and plans, and generated blocks
show the brief and coming-up entries.
_Avoid_: profile, dossier, relationship notes

**Chapter**:
A dated entry in the relationship section that reads one chapter window of
evidence: one period of the relationship, a calendar month or quarter. It holds
a summary line and claims, with its provenance fields kept in its block entry.
An approved chapter is never edited: it changes only through a chapter revision,
a new approved version with a reason, keeping the earlier version. Code may say snapshot and entry.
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
chapter reference and its block ID `^c-yyyy-mm`. See also Claim address.
_Avoid_: chapter ID, period key, slug

**Chapter window**:
The local days a chapter reads: its calendar month or quarter, by the
record's chapter length; after an earlier approved chapter not ending on a
calendar boundary, it starts the next day through the next calendar month or
quarter end. The day the chapter is closed never moves it.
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

**Volume summary**:
Part of a **Volume**: the command-written block summarizing one calendar year of
folded approved chapters (`<volume> · volume, <N> chapters · <Moment title>`),
holding a summary first line and 1 to 8 memo-marked claims, with its folded
chapter keys (`foldedChapters`) and `claim evidence` kept in its block entry.
_Avoid_: annual summary, year summary, volume recap

**Fold**:
The January operation that folds an earlier volume's approved chapters into that
volume's **Volume summary** block while keeping each folded chapter's full text,
seal, and provenance fields in its block entry (`left-note`). Scope note: fold
is this chapter-to-volume operation, distinct from collapsed callout rendering
in a notes app.
_Avoid_: archive, roll-up, collapse (callout rendering)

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
pointing forward and about the subject, never the owner's own tasks. Generated
from the weekly log and **Scheduled source** ([docs/ingestion/GLOSSARY.md](../ingestion/GLOSSARY.md))
items nightly or on request; never hand-written. On a record
that is not a person its heading reads for that family, such as "Before you
go" on a trip.
_Avoid_: prep notes, cheat sheet; summary (a base field)

**Cue**:
One labelled line of a record's brief, declared by archetypes; every cue is an
instruction that points forward.
_Avoid_: brief item, prompt (an interview prompt is for the owner), tip

**Next cue**:
The brief's first line on every record: the next dated milestone or contact
for the record's subject, with its date and plan. It is about the subject,
never one of the owner's own tasks such as closing a chapter.
_Avoid_: next step, upcoming; Coming up (the block that lists every dated
line); next time (unqualified: a person family field)

**Open loop**:
Something still unresolved on the record's subject, such as a promise or
booking not yet settled. The brief's last line names one when there is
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
evidence; its evidence list is kept in the provenance fields. See also Claim
address.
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
A possible pattern proposed from log rows of one candidate-eligible log kind
across two or more non-overlapping detector spans, listing every sighting,
until the owner records a pattern decision (`interaction`, `correction`,
`fact-new`, `fact-change`, `pattern-confirmed` and `pattern-dismissed` are
excluded). A dismissed candidate is not proposed again; only a later
confirmation reverses a dismissal.
_Avoid_: suggestion, insight, trend; pattern (unqualified)

**Sighting**:
A non-withdrawn, candidate-eligible log row placed by its `date` into the
earliest detector span holding it: an approved chapter's window, the open
window, or the before-first span before the earliest chapter window. Scope
note: gap, post-window and withdrawn rows are excluded; a before-first span is
distinct from a **Chapter window**.
_Avoid_: occurrence, instance, hit

**Pattern decision**:
A `pattern-confirmed` or `pattern-dismissed` row citing readable, non-withdrawn
sightings of one candidate-eligible kind across two or more non-overlapping
detector spans, copying deduplicated sighting evidence without releasing
withheld rows.
_Avoid_: pattern verdict, pattern override, pattern status

**Detector span**:
One of three non-overlapping date buckets for placing sightings: the
`before-first` span before the earliest chapter window, each approved **Chapter
window**, and the open plan window.
_Avoid_: detection window, pattern bucket

### Words and sources the rules read

**Label word**:
A word that labels a person instead of describing what happens between two
people. The relationship rules refuse it in the section.
_Avoid_: banned word, diagnosis word

**Tone word**:
A word that reads a feeling into an exchange. A claim with one, backed only by
written sources, must say the tone is unclear.
_Avoid_: sentiment word, mood word

**Health word**:
A word that names a health condition, diagnosis or treatment. The draft audit
refuses an `Inferred:` claim in a new chapter that holds one; a health fact
enters only as the owner's word or a confirmed standing fact.
_Avoid_: medical word, clinical word, symptom word

**Ordinary word**:
A capitalised word (such as a recurring ordinary noun) that the fact-retention
check treats as ordinary text rather than a proper name. Declared in
`ordinaryWords` on the relationship settings; empty when absent.
_Avoid_: ignore word, stop word, allowlist word

**Written source**:
A source whose items record written exchanges, such as messages or mail, where
tone cannot be heard.
_Avoid_: text-only source (its items may carry no text), text source

**Reflection**:
An item carrying the owner's own words about a relationship, from the one
source the wiki declares for them. It is the one kind of item whose text the
item store keeps. See also **Own-words source** in
[docs/ingestion/GLOSSARY.md](../ingestion/GLOSSARY.md).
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
An archetype fills in its questions and lenses.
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
`findings` with `draft-audit` kinds (listed under `Names in code`) and
`relationship` findings, each naming a line of the draft file.
_Avoid_: validation, review, dry run

**Changed line**:
One line added to or removed from a block other than a chapter in a proposed
relationship section: either added, with its draft line and text, or removed,
with the note's text and no draft line. An edited line is one removal and one
addition.
_Avoid_: diff line, hunk, patch line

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

**Late closing**:
A closing on a local day after the chapter window ended. It keeps the window's
chapter key and records the closing day as the chapter's approval date.
_Avoid_: delayed closing, backdated closing

**Approval**:
The owner's acceptance, at a closing, of one new or revised chapter and the
through-line it rewrites. The chapter's summary line records it.
_Avoid_: sign-off; grant (the kernel's approval add-on grants effects)

**Section writer**:
The changing command `chapter apply` that audits a drafted relationship section
through the draft audit and writes it through the note surface under effect
`relationship-section.write`, sealing each written block in the item store and
updating `summary`, `last_chapter` and `updated` at closing; with `--repair`,
it restores approved chapters whose block is missing or no longer matches its
seal.
_Avoid_: note writer, section saver, chapter saver

**Voice rule**:
One of the rules for how a chapter is written, such as starting with
the owner's part.
_Avoid_: style rule, tone rule

**Flow table**:
For each source, where its items may go: the item store, the weekly log, the
chapter plan, a model's prompt and the note.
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
_Avoid_: nightly run, nightly job (the whole night; see Nightly run)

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

## Names in code

| Term | Folder or file | Symbols, routes and causes |
| --- | --- | --- |
| Health word | `examples/relationship/health-words.json`, `src/relationship/settings/rules.ts` | option `healthWords` on `RelationshipSettings`; kind `inferred-health` |
| Ordinary word | `src/relationship/settings/rules.ts`, `src/relationship/draft-audit/fact-retention/rules.ts` | option `ordinaryWords` on `RelationshipSettings`; `factRetentionAuditFindings`; kind `fact-not-retained` |
| Draft audit | `src/relationship/draft-audit/` | `auditChapterDraft`, `parseDraftSection`, `draftSummaryFromHeader`, `isHeaderFieldInvalidFinding`, `evidenceLocatorFindings`, types `DraftHeaderParseOutcome`, `ValidParsedDraftHeader`, `DraftAuditAnswer`, `DraftThroughLineChange`, field `proposedSummary`; kinds `draft-without-section`, `header-field-invalid`, `earlier-chapter-changed`, `earlier-chapter-missing`, `earlier-chapter-out-of-order`, `new-chapter-count`, `new-chapter-too-soon`, `new-chapter-key`, `summary-differs`, `provenance-missing`, `provenance-malformed`, `provenance-differs`, `approval-date`, `inferred-health`, `through-line-missing`, `through-line-too-long`, `through-line-name`, `stale-fact-unflagged`, `fact-row-uncited`, `fact-privacy-exceeds-note`, `fact-dropped`, `superseded-fact-changed`, `fact-not-retained`, `locator-not-held` |
| Changed line | `src/relationship/draft-audit/section/changed-lines/rules.ts` | `changedLinesForOtherBlocks`, type `DraftChangedLine`, field `changedLines` |
| Late closing | `src/relationship/draft-audit/rules.ts` | kinds `approval-date`, `new-chapter-key` |
| Chapter key | `src/relationship/chapter-keys/rules.ts`, `src/relationship/chapter-show.ts` | route `chapter show`, option `--chapter-key`, `chapterShowFor`, `readApprovedChapter`, `recordChapterKeysForSection`, `hasChapterKey`, types `RecordChapterKeys`, `ChapterShowOutcome`, `ChapterShowRefusalReason`, `ApprovedChapterView`, `ChapterShowPlacement` |
| Volume, Volume summary, Fold | `src/relationship/volume/rules.ts`, `src/relationship/volume/plan/rules.ts`, `src/relationship/volume/shape/rules.ts`, `src/relationship/draft-audit/fold/rules.ts`, `src/shared/item-store/block-read.ts` | `VolumeKey`, `volumeKeySchema`, `NonEmptyFoldedChapters`, `parseVolumeTitle`, `parseVolumeBlock`, `parseVolumeBlockEntry`, `formatVolumeTitlePrefix`, `formatVolumeSummaryStem`, `foldDueForSection`, `volumeStemsForSection`, `foldAuditFindings`, `readStoredBlockVersions`, `isVolumeHeading`, types `VolumeTitle`, `ParsedVolumeBlock`, `VolumeBlockEntry`, `VolumeStem`, `VolumeParseOutcome`, `VolumeBlockEntryOutcome`, `StoredBlockVersionsOutcome`; chapter plan outputs `foldDue`, `volumeStems`; provenance field `foldedChapters`; kinds `fold-not-due`, `fold-not-approved`, `fold-too-recent`, `fold-loses-fact`, `fold-key-dropped`, `fold-title-differs`, `shape-volume-title`, `shape-volume-summary`, `shape-volume-claims` |
| Pattern candidate, Sighting, Pattern decision, Detector span | `src/relationship/pattern/decisions/`, `src/relationship/pattern/candidates/`, `src/relationship/pattern/claim-audit/`, `src/relationship/pattern/shared-kinds/` | `DetectorSpan`, `DetectorSpanId`, `excludedCandidateKinds`, `detectorSpansFor`, `hasDetectorSpanPair`, `patternDecisionKindOf`, `latestPatternDecisionByKind`, `sightingEvidenceOf`, `patternDecisionFindingForRow`, `patternDecisionFindingsForDraft`, `patternCandidatesFor`, `patternClaimAuditFindings`, `readSharedKinds`, types `PatternCandidate`, `ConfirmedPatternEntry`, `SharedKindEntry`, `OtherRecordSharedKindOutcome`; outputs `patternCandidates`, `confirmedPatterns`, `sharedKinds`; log kinds `pattern-confirmed`, `pattern-dismissed`; kinds `pattern-kind-mixed`, `pattern-refs-one-window`, `row-withheld`, `pattern-not-in-force` |
