# Relationship archetypes

Archetypes, standing facts and the weekly log for the relationship capability.

## Language

### Archetypes

**Archetype**:
A named, data-only description of one way a record is kept, such as partner,
manager, neighbour or trip planner: the archetype sections, brief cues, log kinds,
chapter questions, interview prompts, lens, front matter fields and privacy
level it adds, and how long its chapters usually run. A record of any family names one or more: a person, a
project or a trip.
_Avoid_: adapter (a contact adapter is the core's), plugin, profile type,
manifest, persona; template (unqualified)

**Archetype table**:
The wiki-root JSON file (`archetypes.json`) holding a wiki's archetypes, its
lens wording and its relationship defaults. A missing file means no archetypes.
_Avoid_: archetype manifest, archetype registry, archetype config

**Archetype table schema**:
The generated JSON Schema Draft 2020-12 file (`examples/archetypes/archetype-table.schema.json`) that validates an archetype table's closed structure for consumer wikis.

**Neighbour example**:
The one fictional archetype table (`examples/archetypes/neighbour.json`) shipped with the wiki core, naming a fictional book and author.

**Archetype field**:
One optional front matter field an archetype declares for records that name it,
kept in code-point order after family fields and never holding a contact fact.
_Avoid_: archetype extra, extra

**Lens wording**:
The one sentence in the archetype table that frames every archetype's lens,
holding `<BOOK>` and `<AUTHOR>` once each.
_Avoid_: lens prompt, lens template

**Archetype versions**:
The provenance field naming each archetype and version that drafted a chapter,
in composed order.
_Avoid_: archetypes (for the provenance field)

**Composed archetype**:
What the archetypes one record names act as together: the union of what each
adds, in the order named, at the strictest privacy level among them (the privacy
join: `normal`, then `high`, then `strictest`, with `inherit` adding nothing)
and the shortest chapter length among them. One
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
See also Wiki highest level and Withheld row.
_Avoid_: security label, confidentiality, sensitivity

### Facts and the weekly log

**Fact table**:
A typed Markdown table block in the relationship section that keeps standing
facts, plans or superseded facts as dated rows outside prose, so summarising
cannot lose them. Each row's provenance fields live in the block's block entry
keyed by row number and are never printed in the note.
_Avoid_: ledger, profile table, data table

**Standing fact**:
One fact about a record's person that is kept as its own dated row and never
summarised away, such as a name, an animal, a health fact, an important date
or a stated preference. It carries an as-of date: when it was last confirmed.
_Avoid_: profile field, attribute, detail; fact (unqualified)

**Fact group**:
One of the six closed groups of a standing fact: `identity`,
`people-and-animals`, `health`, `dates`, `situation` or `preferences`. It sets
the fact's age limit and keeps health facts under stricter confirmation.
_Avoid_: group (unqualified), fact category, category

**Known by**:
How a standing fact came to be known: `said`, `observed` or `document`. A
`health` row may only be `said` or `document`, never `observed`.
_Avoid_: fact source; source (belongs to Ingestion)

**As-of date**:
The local day a standing fact or plan row was last confirmed, written in the
table's `As of` column, optionally followed by `check` when flagged to verify.
_Avoid_: confirmed date, verified date; date (unqualified)

**Age limit**:
How many days a standing fact's as-of date may stand before it becomes a stale
fact, set by its fact group (`183` days for `situation`, `365` days for
`identity`, `people-and-animals`, `health` and `preferences`, and none for
`dates`).
_Avoid_: expiry, TTL, staleness threshold

**Stale fact**:
A standing fact whose as-of date is strictly older than the age limit for its
fact group. It is flagged `check` until it is confirmed with new evidence or
replaced.
_Avoid_: drift (an installed family template's), outdated fact, expired fact

**Plan row**:
One row in the `Plans` fact table holding a stated intention or upcoming plan
(`Plan`, `As of`, `Plan status`), with its evidence list kept in the block
entry.
_Avoid_: plan (unqualified), intention

**Plan status**:
The state of a plan row: `open`, `done` or `dropped`. Removing an `open` plan
row is refused as `fact-dropped`, while removing a `done` or `dropped` row is
allowed.
_Avoid_: status (root Status is record status)

**Superseded fact**:
One row in the `Superseded facts` fact table recording a standing fact that
stopped being true (`Fact`, `Value`, `Since`, `Until`), with its fact group,
known-by and evidence list kept in the block entry. Superseded fact rows are
append-only and never edited or removed.
_Avoid_: archived fact, historical fact, old fact

**Coming-up entry**:
One dated item about the record's person in the Coming up block: a plan,
booking, open commitment, scheduled item or birthday, generated from the
weekly log, scheduled sources and the person's contact. It stays in view until
it happens or is closed; an open commitment stays after its date.
_Avoid_: upcoming entry, upcoming item, reminder, to-do, event

**Weekly log**:
The owner's one append-only list of dated relationship events across every
record outside locked storage, one log row per event, each carrying its log
kind from the kind registry, its log week, an optional event date and evidence
that chapter claims may cite through a log reference. A correction is a new
row, never an edit.
_Avoid_: journal (the kernel's), diary, activity log, timeline, ledger; log
(unqualified)

**Log row**:
One event in the weekly log, with its log week, its log kind, the one record
it concerns, an optional event date, its evidence, any earlier log references
and the privacy level it was written under. Code may say entry. See also
Withheld row.
_Avoid_: event, item (an ingested item is pushed evidence)

**Log kind**:
A declared kind of log row from the kind registry, such as plan or repair.
Every record shares the relationship capability's kinds, an archetype adds its
own, and one log kind means the same under every archetype. Code may say kind.
_Avoid_: event type, category; item kind (an ingested item's)

**Kind registry**:
The set of log kinds a wiki uses: the core kinds the relationship capability
owns plus every kind declared in its archetype table, each with one domain
meaning shared across every wiki. Core kinds pair with `-`; archetype kinds pair
with a declaring archetype, are label-checked, and take optional references. See
also Log kind, Log row and Weekly log.
_Avoid_: kind list, event catalog, taxonomy

| Log kind | Meaning |
| --- | --- |
| `fact-new` | A new standing fact disclosed about the person or relationship. |
| `fact-change` | A change to an earlier recorded fact, citing the earlier log row. |
| `correction` | A correction to an earlier log row, citing the earlier log row. |
| `plan` | A stated intention or upcoming plan for a future time. |
| `commitment` | A promise or undertaking made by either side. |
| `booking` | A confirmed reservation or scheduled appointment. |
| `trip` | Travel taken or planned for a date or span. |
| `health` | A health event, condition or treatment disclosed by the person. |
| `life-event` | A major change in work, home, family or circumstances. |
| `milestone` | A notable anniversary, achievement or shared marker. |
| `interaction` | A notable conversation, visit or shared occasion. |
| `preference` | A stated like, dislike or personal preference. |
| `gift` | A gift given, received or noted for later. |
| `conflict` | A disagreement, rupture or point of friction. |
| `repair` | A step taken to mend friction or restore closeness. |
| `pattern-confirmed` | Owner confirmation of a pattern candidate across two or more non-overlapping detector spans, citing its sightings. |
| `pattern-dismissed` | Owner dismissal of a pattern candidate across two or more non-overlapping detector spans, citing its sightings. |

**Event date**:
When the event recorded in a log row happens itself, apart from when the
evidence was recorded: a single date or a span, which may be a day, a month or
a year. See also Log row, Weekly log and Log week.
_Avoid_: event time (an ingested item's instant), scheduled date; date
(unqualified)

**Log reference**:
An entry in a claim's evidence list that cites a log row of the same record by
its row identifier. See also Log row, Weekly log, Evidence list and Withheld
row.
_Avoid_: row link, log pointer; chapter reference (cites a chapter),
cross-note link (cites another record's note)

**Log week**:
The ISO-8601 week of a log row's evidence date, carried beside the date for
the reader. See also Log row, Event date and Weekly log.
_Avoid_: calendar week

**Row seal**:
The `seal` cell of a log row: `v1:sha256:<64 lower-case hex>` for a row the
log writer appended, or `-` for a hand-kept row. Its value is the SHA-256 of
the previous row's chain value and the row's first eleven tab-separated cells,
so every row covers earlier rows in the seal chain and editing, inserting,
removing or reordering any row breaks that row's seal or the next sealed row's. A hand-kept
row carries `-` and still advances the chain. See also Seal (the root
glossary), Seal chain, Log tail, Log row and Weekly log.
_Avoid_: row checksum, row fingerprint, row signature

**Seal chain**:
The ordered sequence of row seal values across every year file of the weekly
log, from the first row onward. After a sealed row, verification carries its
stored value forward; after a hand-kept or malformed row, verification carries
the computed value forward. See also Row seal and Log tail.
_Avoid_: hash chain, digest chain

**Log tail**:
The verified end of a clean weekly log's seal chain, carrying the previous
row's chain value and the latest year file key. Only a weekly log with zero
parse findings and zero seal findings produces a verified log tail. See also
Row seal and Seal chain.
_Avoid_: chain tip, head hash

**Fact-retention check**:
The check of a draft that every name, date and number in it, or in a
read-model line it removes, still has a home in a fact table of the section or
in the weekly log. A commitment is a log row, kept in view by the generated
coming-up entries, and is not checked here.
_Avoid_: retention check (retention also means how long evidence is kept),
fact check, recall check

## Names in code

| Term | Folder or file | Symbols, routes and causes |
| --- | --- | --- |
| Archetype, Archetype table, Archetype field, Archetype section, Lens wording, Composed archetype | `src/relationship/archetypes/`, `src/relationship/archetypes/table/`, `src/relationship/archetypes/selection/`, `src/relationship/archetypes/composed/`, `src/relationship/archetypes/sections/`, `src/relationship/archetypes/plan-outputs/`, `src/relationship/chapter-plan/plain/archetype/rules.ts`, `src/family-table/fields/rules.ts`, `src/shared/family-table.ts`, `examples/archetypes/archetype-table.schema.json`, `examples/archetypes/neighbour.json`, `scripts/generate-archetype-json-schema.ts` | `archetypeTableShape`, `archetypeTableFileName`, `archetypeTableLimitBytes`, `parseArchetypeTable`, `parseArchetypeName`, `readArchetypeTable`, `selectRecordArchetypes`, `selectRecordChapterLength`, `effectiveChapterLengthFor`, `effectiveFamilyOf`, `archetypeFieldArchetypes`, `archetypesFamilyField`, `chapterLengthFamilyField`, `composedArchetypeFor`, `composedArchetypeForPlan`, `selectChapterQuestions`, `planCuesFor`, `planLensesFor`, `planArchetypeFieldsFor`, `cuesPlainLines`, `lensesPlainLines`, `archetypeFieldsPlainLines`, `parseArchetypeVersions`, `formatArchetypeVersions`, `archetypeSectionsForNote`, `composedSectionTitleSet`, `archetypeSectionFindings`, `archetypeFieldMapOf`; chapter plan outputs `archetypes`, `archetypesFrom`, `cues`, `lenses`, `archetypeFields`; types `ArchetypeName`, `ArchetypeVersion`, `ArchetypeKindName`, `SectionId`, `ArchetypePrivacyLevel`, `ArchetypeChapterLength`, `ArchetypeSection`, `ArchetypeKind`, `ArchetypeCue`, `ArchetypeLens`, `ArchetypeField`, `ArchetypeEntry`, `ArchetypeTable`, `ArchetypeTableState`, `ArchetypeTableFindingKind`, `ArchetypeTableFinding`, `ArchetypeTableRead`, `ArchetypeSelection`, `ArchetypeSelectionSource`, `ArchetypeSelectionFinding`, `ComposedArchetype`, `ArchetypeVersionEntry`, `PlanCue`, `PlanLens`; check name `archetype`; kinds `shape`, `unknown-key`, `duplicate-archetype`, `kind-conflict`, `section-conflict`, `section-title-conflict`, `field-conflict`, `field-contact-fact`, `cue-reserved`, `lens-wording`, `lens-book`, `lens-conflict`, `default-unknown`, `archetype-table-invalid`, `archetype-unknown`, `archetype-retired`, `no-own-level` |
| Weekly log | `src/relationship/weekly-log/`, `src/shared/weekly-log.ts`, `src/shared/weekly-log-write.ts`, `src/family/weekly-log-check.ts` | routes `weekly-log plan`, `weekly-log apply`, effect `weekly-log.append`, `weeklyLogPlanFor`, `weeklyLogApplyFor`, `buildWeeklyLogPlan`, `auditWeeklyLogDraft`, `weeklyLogPlanPlainLines`, `weeklyLogApplyPlainLines`, check name `weekly-log`; `readWeeklyLog`, `parseWeeklyLogFiles`, `auditWeeklyLog`, `weeklyLogCheckFindings`, `maxWeeklyLogFiles`, `weeklyLogFileLimitBytes`; types `WeeklyLogFileKey`, `WeeklyLogRelativePath`, `WeeklyLogReadOutcome`, `WeeklyLogReadFailure`, `WeeklyLogFileInput`, `RawWeeklyLogFields`, `WeeklyLogFinding`, `WeeklyLogFindingKind`, `WeeklyLogLatest`, `WeeklyLogPlan`, `WeeklyLogDraftAuditAnswer`, `Bytes`, `LogRowCount`, `CountedRowTotal`; kinds `log-unreadable`, `log-file-shape`, `log-header-invalid`, `log-row-shape`, `log-row-id`, `log-row-week`, `log-row-date`, `log-row-record`, `log-row-kind`, `log-row-refs`, `log-row-what`, `log-row-event-date`, `log-row-evidence`, `log-row-archetype`, `log-row-level`, `log-row-seal`, `log-record-missing`, `log-evidence-undeclared-source`, `log-evidence-chapter-missing`, `log-quote-run`, `log-label-word`, `log-contact-value`, `pattern-kind-mixed`, `pattern-refs-one-window`, `row-withheld`; draft-audit kinds `row-id-gap`, `row-other-record`, `row-date-future`, `locator-not-held`, `row-archetype-wrong`, `row-level-wrong`, `pattern-kind-mixed`, `pattern-refs-one-window`, `row-withheld` |
| Log row | `src/relationship/weekly-log/rules.ts` | `parseLogRowId`, `logRowNumberOf`, `parseLogRowSummaryText`, types `LogRowId`, `LogRowSummaryText`, `LogRowArchetype`, `LogRowSeal`, `LogRowPrivacyLevel`, `WeeklyLogRow` |
| Log kind, Kind registry | `src/relationship/weekly-log/rules.ts`, `src/relationship/archetypes/log-kinds/rules.ts` | `parseLogKind`, `resolveLogKind`, `isReferenceRequiredLogKind`, `logKindLabelRule`, `coreLogKindNames`, types `ReferenceRequiredLogKind`, `ReferenceOptionalLogKind`, `CoreLogKind`, `LogKind`, `LogKindLabelRule`, `ResolvedLogKind` |
| Event date | `src/relationship/weekly-log/rules.ts` | `parseEventDate`, types `EventDatePoint`, `LogEventDate` |
| Log week | `src/shared/local-day/rules.ts` | `isoWeekOfLocalDay`, `parseLogWeek`, `parseWeeklyLogFileKey`, types `LogWeek`, `WeeklyLogFileKey` |
| Log reference | `src/relationship/section/claim-evidence/rules.ts`, `src/relationship/evidence/rules.ts` | `EvidenceEntry` (`kind: "log"`), kinds `evidence-log-missing`, `evidence-log-other-record` |
| Row seal | `src/relationship/weekly-log/rules.ts`, `src/relationship/weekly-log/parse/line/rules.ts`, `src/relationship/weekly-log/seal/rules.ts`, `src/family/weekly-log-seal-check.ts` | `parseRowSealValue`, `parseLogRowSeal`, `formatRowSeal`, `verifyWeeklyLogChain`, `sealDraftLogRows`, `weeklyLogSealFindings`, `weeklyLogTempRelativePath`, `isWeeklyLogTempEntryName`, types `RowSealValue`, `LogRowSeal`, `SealedRowText`, `RowSealPrevious`, `SealFailureSpan`, `VerifiedLogTail`, `WeeklyLogSealFinding`; check name `seal`, kinds `seal-broken`, `seal-malformed` |
| Fact table, Standing fact, Fact group, Known by, As-of date, Age limit, Stale fact, Plan row, Plan status, Superseded fact | `src/relationship/fact-tables/`, `src/relationship/fact-tables/plans/`, `src/relationship/fact-tables/superseded/`, `src/relationship/draft-audit/fact-tables/` | `standingFactsHeading`, `standingFactsHeader`, `plansHeading`, `plansHeader`, `supersededFactsHeading`, `supersededFactsHeader`, `standingFactAgeLimits`, `parseStandingFactsBlock`, `parseStandingFactsBlockEntry`, `parsePlansBlock`, `parsePlansBlockEntry`, `parseSupersededFactsBlock`, `parseSupersededFactsBlockEntry`, `standingFactsFindings`, `plansFindings`, `supersededFactsFindings`, `staleFactsForSection`, `uncitedFactRowsForSection`, `factTableAuditFindings`, types `AgeLimitDays`, `TableRowNumber`, `FactGroup`, `FactTableCheckSource`, `StandingFactsBlockEntry`, `StandingFactRow`, `PlanStatus`, `PlanRow`, `ParsedPlansBlock`, `PlansBlockEntry`, `SupersededFactRow`, `ParsedSupersededFactsBlock`, `SupersededFactsBlockEntry`, `StaleFactEntry`, `UncitedFactRowEntry`, `ParsedStandingFactsBlock`; chapter plan outputs `staleFacts`, `uncitedFactRows`; kinds `fact-table-header`, `fact-row-shape`, `fact-table-order`, `fact-since-invalid`, `fact-until-invalid`, `fact-as-of-invalid`, `plan-status-invalid`, `fact-held-by-contact`, `fact-contact-value`, `fact-group-invalid`, `fact-known-by-invalid`, `health-fact-observed`, `fact-evidence-empty`, `stale-fact-unflagged` |
| Brief | `src/relationship/brief-headings/rules.ts`, `src/relationship/settings/rules.ts` | option `briefHeadings` on `RelationshipSettings`; `BriefHeadingContext`, `briefHeadingsFault`, `briefHeadingContextFor`, `briefHeadingFamilyFindings`; kind `brief-heading-unknown-family` |
| Recalled ideas | `src/relationship/draft-audit/recalled-ideas/`, `src/relationship/section/provenance/fields/rules.ts` | `recalledIdeasAuditFindings`, `parseRecalledIdeasBooks`, types `LensBook`, `RecalledIdeasAuditFindingKind`; kinds `recalled-ideas-missing`, `recalled-ideas-unknown` |
