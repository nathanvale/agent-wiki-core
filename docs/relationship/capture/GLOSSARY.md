# Relationship capture and weekly check-in

Capture, next-time notes, open rows, suggestions, owner kinds, and weekly
check-in terms for the relationship capability.

## Language

### Capture and check-in

**Capture**:
Storing one **Reflection** (the owner's words, for one record, dated now, with
an optional refers-to span) in the item store through `reflection add` and the
push's own function, replying with the locator a log row can cite. Capture never
writes a weekly-log row directly; rows are audited and appended through
`weekly-log plan --draft` and `weekly-log apply`. See also Reflection and
Weekly check-in.
_Avoid_: quick note, jot, log entry

**Next-time note**:
A weekly log row of kind `next-time` for something to raise or do the next time
the owner sees the person. A next-time note holds no event date (its event cell
is `-`), may cite the locator of one item from a scheduled source in `evidence`,
and stays an open row until closed by a `done` row or withdrawn by a
`correction` row. See also Open row, Event date and Log row.
_Avoid_: reminder, next-time task, `next_time`

**Open row**:
A weekly log row of an openable kind (`next-time`, `commitment`, `plan`,
`booking`, or `care`) that has not yet been closed by a `done` row or withdrawn
by a `correction` row. Open rows surface during a weekly check-in so the owner
can act on or close them. See also Openable kind, Next-time note and Weekly
check-in.
_Avoid_: open loop, open item, pending task

**Openable kind**:
One of the five core log kinds whose rows can stay open and be closed by a
`done` row: `next-time`, `commitment`, `plan`, `booking`, or `care`. See also
Open row and Log kind.
_Avoid_: closeable kind, task kind

**Suggestion**:
A weekly log row of kind `suggestion` proposing a future log row for owner
review. Its summary opens with `<proposed-kind>: ` naming a core log kind or an
archetype kind active on that record, and never names `suggestion`, `done`,
`correction`, `pattern-confirmed`, or `pattern-dismissed`. Accepting a
suggestion writes a new row of the proposed kind citing the suggestion row in
`refs`; declining a suggestion writes a `correction` row naming it in `refs`.
See also Owner kind and Log row.
_Avoid_: draft row, candidate, proposal

**Owner kind**:
A core log kind that represents an owner judgement or state change (`conflict`,
`repair`, `care`, `correction`, `done`, `pattern-confirmed`, or
`pattern-dismissed`), marked `ownerKind: true` in the log kind registry. A row
that accepts a suggestion by citing it in `refs` with matching kind is also an
owner-kind row. See also Log kind and Suggestion.
_Avoid_: protected kind, human kind, approval kind, manual kind

**Weekly check-in**:
A listing of the records seen in an ISO week (most contact first), produced by
`weekly-log plan --check-in`, with at most three fixed questions for each
record, reflections already captured for that week, rows appended in that week,
pending suggestions, and overdue next-time notes. A reflection that an
`owner-note` row cites is withheld whenever that row is a withheld row, as well
as by its item kind's `holds`. See also Capture, Reflection, Open row and
Suggestion.
_Avoid_: weekly review, interview, check-in survey

**Uncited item**:
An eligible item filed to a record that no weekly log row cites yet.
`weekly-log plan` lists them for one record; rhythm status counts them for
every record.
_Avoid_: unlogged item, missing row, backlog

### Capture log kinds

These four core log kinds extend the log kind registry for capture and weekly
check-in.

| Log kind | Meaning |
| --- | --- |
| `next-time` | A next-time note left for the next meeting, with no event date (`-`). |
| `done` | Owner closure of one or more earlier open rows for the same record, citing them in `refs`. |
| `care` | A reason to go gently with the person for now, in the owner's words. |
| `suggestion` | A proposed row for owner review whose summary opens with `<proposed-kind>: `. |

## Names in code

| Term | Folder or file | Symbols, routes and causes |
| --- | --- | --- |
| Next-time note, Open row, Suggestion | `src/relationship/weekly-log/kind-rules/rules.ts` | folder `kind-rules`, `kindRuleFindings` |
| Next-time note | `src/relationship/weekly-log/rules.ts`, `src/relationship/weekly-log/kind-rules/rules.ts` | core log kind `next-time`; finding kind `next-time-dated` |
| Open row, Openable kind | `src/relationship/weekly-log/rules.ts`, `src/relationship/weekly-log/kind-rules/rules.ts`, `src/relationship/weekly-log/parse/fields/rules.ts` | `openableLogKinds`, core log kinds `done`, `care`; finding kind `done-refs` |
| Suggestion | `src/relationship/weekly-log/rules.ts`, `src/relationship/weekly-log/kind-rules/rules.ts`, `src/family/weekly-log-section-read.ts` | core log kind `suggestion`, `parseSuggestionKind`; finding kind `suggestion-kind` |
| Owner kind | `src/relationship/weekly-log/rules.ts`, `src/relationship/weekly-log/kind-rules/rules.ts`, `src/relationship/archetypes/log-kinds/rules.ts`, `src/commands/mount.ts` | field `ownerKind`, `isOwnerLogKind`, `isOwnerLogRow` (re-exported on `./commands`) |
| Capture | `src/relationship/reflection/rules.ts`, `src/relationship/reflection/add.ts`, `src/relationship/reflection/outcomes.ts`, `src/relationship/reflection/stations.ts`, `src/relationship/reflection/plain/rules.ts`, `src/ingestion/state-plain.ts` | route `reflection add`, setting `reflectionKind`, type `CaptureId`, `reflectionAddFor`, `buildCaptureLocator`, `captureIdFor`, `parseRefersToOption`, `runPreparedBatchPush` |
| Open row, Next-time note, Suggestion | `src/relationship/weekly-log/open-rows/rules.ts` | folder `open-rows`, `openRowsFor`, `nextTimeDueDate`, `dueNextTimeNotes`, `suggestionStatesFor`, `pendingSuggestionsFor`, `isOpenableLogKind`, `nextTimeDueDatePlaceholder`, types `NextTimeDueDate`, `ScheduledItem`, `DueNextTimeNote`, `PendingSuggestion`, `SuggestionState`; outputs `dueNotes`, `pendingSuggestions` |
| Weekly check-in | `src/relationship/weekly-log/check-in/rules.ts`, `src/relationship/weekly-log/check-in/prepare.ts`, `src/relationship/weekly-log/check-in/plain/rules.ts` | folder `check-in`, options `--check-in` and `--week` on `weekly-log plan`, `checkInQuestions`, `isoWeekLocalDaySpan`, `seenRecordsForWeek`, `buildWeeklyCheckIn`, `withheldOwnerNoteLocators`, `runWeeklyLogCheckIn`, `weeklyCheckInPlainLines`, types `WeeklyCheckIn`, `CheckInRecordEntry`, `CheckInReflection`, `CheckInWeekRow`, `CheckInSeenRecord`, `PreparedCheckInRecord`, `WeeklyCheckInCommandOptions`, `WeeklyCheckInAnswer`; output `checkInDone` |
| Uncited item | `src/relationship/weekly-log/uncited/rules.ts` | folder `uncited`, `WeeklyLogUncitedItem`, `uncitedItemsOf`, `uncitedItemCounts` |
