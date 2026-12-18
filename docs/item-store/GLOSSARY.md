# Item store

How an item store tracks time, coverage, record marks, unfiled and orphaned
items, and the removal of evidence. Words that `GLOSSARY.md` and
[docs/ingestion/GLOSSARY.md](../ingestion/GLOSSARY.md) own keep their meaning
here.

## Language

### The item store's identity

**Store ID**:
The identity a wiki gives its item store. A moved or cloned wiki that keeps it
uses the same item store; an independent wiki has its own.
_Avoid_: wiki ID, database name; root path (a path is not an identity)

### Time and coverage

**Event time**:
When the thing an item records happened, as an instant with its offset. An item
whose kind declares `undated: true` may omit event time when bound to a record ID,
never a party key.
_Avoid_: timestamp, date, occurred-at; created date (a note's)

**Arrival time**:
When the item store received a revision.
_Avoid_: processing time, ingested-at, received date

**Covered window**:
The span from a batch's start instant up to, but not including, its end
instant, which its source claims to have read completely for every item
subject the batch lists.
_Avoid_: window (unqualified: a chapter window is something else), range,
period, sync window

**Coverage claim**:
One covered window for one source and one item subject, as the item store
keeps it. Claims are kept as pushed and combined only when read.
_Avoid_: coverage row, completeness, watermark; claim (unqualified: a
relationship claim cites evidence)

**Covered-to**:
For one source and item subject, the end of the latest span its coverage
claims cover. It says nothing about the spans before it, so it is read with
its coverage gaps.
_Avoid_: watermark, low watermark, checkpoint, bookmark; resume point (each
connector keeps its own)

**Coverage gap**:
A span inside a stated range that no coverage claim covers, for one source and
item subject. Not read is not the same as nothing happened.
_Avoid_: hole, missing data; gap (unqualified)

**Late item**:
An added item whose event time lies inside a span that an earlier push already
claimed to cover for its source and item subject, except that an item from a
**Scheduled source** ([docs/ingestion/GLOSSARY.md](../ingestion/GLOSSARY.md))
whose event time is after its arrival time (`occurred > arrived`) is never late.
Once a scheduled item's event time is at or before its arrival time
(`occurred <= arrived`), the coverage-span check applies unchanged. A revision
is never late, an item in a coverage gap is not late, and an undated item is
never late.
_Avoid_: out-of-order item, stale item, lateness; backfill (a backfill pushes
old history, whose items may or may not be late)

### Records the evidence is about

**Record resolution**:
Finding the one filed record of an enabled family that an item subject names,
at the moment of reading: a record ID directly, a party key through the people
list link true at the item's event time. It writes nothing.
_Avoid_: lookup, attach, identity matching; match (a match is a search hit);
resolution (unqualified: a contact adapter gives a resolution)

**Unfiled record ID**:
A record ID that a batch names before any filed record carries it, with the
family its record will belong to. Its items wait in the item store and reach
the record once it is filed.
_Avoid_: pending record, placeholder; unfiled (unqualified: the unfiled folder
holds notes)

**Record mark**:
What the item store remembers about one record ID: `unfiled` when stored as
waiting for its note, or `filed` once any push has treated it as filed. No push
takes a mark back from `filed` to `unfiled`.
_Avoid_: filed flag, attachment state

**Orphaned item**:
An item whose record ID was pushed as filed and now resolves to no filed
record of an enabled family.
_Avoid_: stranded evidence, detached item, unattached item; dangling (a
dangling locator is in a note)

**Unlinked**:
Said of a party key that no people list row names, whatever any row's dates, or
of a party-keyed item whose event time no people list row covers. Both are
judged against the people list as it stands when the command runs, with no
clock read.
_Avoid_: unmatched, unresolved, pending party; orphaned (an orphaned item has a
record ID with no filed note)

**Orphan check**:
The read-only check, run beside the record checks, that reports each record ID
with orphaned items, with a count and nothing private.
_Avoid_: integrity check, referential check

### Removing evidence

**Retraction**:
A source's statement, in a batch, that an item it pushed earlier no longer
exists at the source. It is kept as a final mark on the item, so the item's
history remains and the item is never eligible again.
_Avoid_: deletion, tombstone, removal, unsend; erasure (that is the owner's)

**Erasure**:
The owner's permanent removal of every trace of one record ID from one
machine's item store, which raises the store epoch. It keeps no mark of whom
it erased, never edits a note, and is the one exception to keeping
everything.
_Avoid_: forget, purge, shred; delete (unqualified); retraction (that comes
from a source)

**Dangling locator**:
A source locator in a block entry's evidence list or a log row's evidence whose
item the item store no longer holds as eligible for that record, after a
retraction or a people list change. An erasure removes the erased record's block
entries with its items, while leaving the record's log rows intact as
`danglingRows`.
_Avoid_: broken locator, dead link; orphan (an orphaned item has no note)

### Store layout and arrivals

**Store format version**:
The number of the item store's own layout, recorded inside the store and
separate from the batch's contract version. A core reads a store at its newest
store format version or an older one, and refuses a newer one with a core pin
move as the repair. Code may say version.
_Avoid_: schema version (the note contract is the schema); migration level,
store version, database version

**Store upgrade**:
Moving an item store from an older store format version to a newer one,
keeping every item.
_Avoid_: migration, schema change; upgrade (unqualified: a core pin move is
not an upgrade)

**Store upgrade step**:
One numbered change that moves an item store from one store format version to
the next, keeping every row. A store upgrade runs each later step in order and
skips none.
_Avoid_: migration, schema change; upgrade (unqualified: a core pin move is
not an upgrade)

**Epoch floor**:
The highest store epoch an item store has reached, kept apart from the store
itself. A store whose epoch is below its floor is a copy restored from before
an erasure, and is refused.
_Avoid_: high-water mark, watermark, minimum epoch

**Store summary**:
What one wiki's item store holds, told without item text or locators: its
store ID, its store format version, its counts and its coverage.
_Avoid_: status (a record's status and tool status are other words), store
status, stats; report (the state report lists journal cases)

**State report**:
The `state report` route's answer: every unfinished case the kernel's journal
holds, each item store's pending erasure and each store condition, read without
changing anything, each with the step that finishes or repairs it.
_Avoid_: health report, status report, recovery list

**Unfinished case**:
A journal case of a changing command (a push, an erasure, a capture, a chapter
apply, a chapter reopen, a weekly-log apply, a brief refresh, a note create,
a note file or a note edit) that never finished. The state report lists it with its next step;
running the same command again closes most of them.
_Avoid_: stuck job, open transaction, pending operation

**Interrupted write**:
An item store left with a rollback journal by a push stopped part way through
its commit. A read-only open reports the store condition `interrupted-write`
and changes nothing; the same push run again rolls the write back and finishes.
Where the store or its folder is not writable, the push cannot finish it, so
the open reports `not-writable` instead.
_Avoid_: torn write, half write; crash (the process's, not the store's)

**Push receipt**:
The item store's one record that a push took effect. It is written in the same
transaction as the push's items, so no receipt exists for a push whose items
were never written. An erasure clears its batch fingerprint and counts and keeps
the receipt.
_Avoid_: witness (the kernel's word for a commit or review thread), commit
marker, load record; journal entry (the kernel's journal is separate);
receipt (unqualified)

**Item revision**:
One stored version of an item. A push that brings an item with changed content
adds an item revision and never replaces one. A revision may change an item's
subject record or kind; the latest arrival governs current reads and retractions,
while erasure removes every revision of an item that ever named the erased record.
Code may say version and update.
_Avoid_: revision (unqualified: a chapter revision is the relationship
context's); edit (for a stored item revision: a note edit changes a filed note); copy

**Current item revision**:
The item revision that readers use: its latest arrival.
_Avoid_: current item, latest item, head

**Arrival number**:
The number the item store gives each added or revised item and each first
retraction. It rises with every arrival, across the whole store.
_Avoid_: sequence, offset, cursor, revision number

**Read-through**:
The highest arrival number in the item store when a read was made.
_Avoid_: high-water mark, watermark, checkpoint, cursor

**Stored item read**:
A narrow, read-only read of stored items, each with its full oldest-to-newest
item revision history, together with matching coverage claims, filtered without
opening block entries or pending publications and without upgrading older store
format versions.
_Avoid_: item query, store dump, live read

## Names in code

| Term | Folder or file | Symbols, routes and causes |
| --- | --- | --- |
| Event time | `src/shared/item-store/item-state.ts`, `src/shared/item-store/read.ts` | item field `occurred`, types `ItemEventTime`, `EventTimeItem`, `storedItemEventTimeOf`, `itemEventTimeColumnsOf`, `eventTimeCurrentItems`, kinds `instant`, `outside-window`, `undated-party` |
| Covered window |  | batch field `window` with `from` and `through`, kind `window-order` |
| Coverage claim, Covered-to, Coverage gap | `src/shared/item-store/coverage.ts`, `src/shared/item-store/read.ts` | type `StoredCoverageClaim`, `coveredSpans`, `coveredSpansForRecord`, `coverageGapsBetween`, reply fields `coveredTo`, `coverageGaps` |
| Record resolution | `src/shared/record-resolution.ts`, `src/shared/item-store/item-subject.ts` | `filedRecords`, `resolveFiledRecord`, `resolveItemSubjects`, `itemSubjectOf`, `itemSubjectFromColumns`, `equalItemSubjects`, types `FiledRecords`, `RecordResolution`, `ItemSubject`, `ItemSubjectResolution`, `ResolvableItem`, `ResolvedItemSubject`, kinds `record-not-filed`, `record-shared` |
| Unfiled record ID | `src/ingestion/batch/rules.ts`, `src/ingestion/batch/unfiled/rules.ts`, `src/ingestion/prepare.ts` | batch field `unfiled`, reply field `nowFiled`, kind `undeclared-family` |
| Record mark | `src/shared/item-store/database.ts`, `src/shared/item-store/read.ts`, `src/shared/item-store/record-marks.ts` | table `record_marks`, types `RecordMark` (`filed`, `unfiled`), `StoredRecordMark`, `RecordMarksOutcome`, `readRecordMarks`, `waitingAndOrphanedRecordMarks`, `missingPeopleListRecords` |
| Orphan check | `src/family/orphan-check.ts` | `orphanedItemFindings`, `peopleListMissingRecordFindings`, `orphanCheckFindings`; check name `item-store`, kinds `orphaned-items`, `people-list-record-missing` |
| Unlinked | `src/shared/item-store/item-subject.ts`, `src/shared/item-store/read.ts`, `src/ingestion/summary/rules.ts` | `unlinkedPartyKeys`, `resolveItemSubjects` kind `unlinked`, `partyKeyItemsIn`, type `StoredPartyKeyItem`, summary field `parties` (`partyKeys`, `unlinkedPartyKeys`, `unlinkedItems`), type `StoreSummaryPartiesBySource` |
| Erasure | `src/shared/item-store/erasure.ts`, `src/shared/item-store/erasure-inspect.ts`, `src/shared/item-store/database.ts` | modes `--erase`, `--resume-erase` on the push route; `runItemStoreErasure`, `openItemStoreReadOnly`, `inspectItemStoreErasure`, types `ItemStoreErasureRead`, `ItemStoreProblemKind`, `PendingErasureStep`; causes `DOMAIN_INGESTION_ERASURE_PENDING`, `DOMAIN_INGESTION_ERASURE_REFUSED` |
| Retraction | `src/ingestion/batch/retractions/rules.ts`, `src/shared/item-store/retractions.ts` | `StoredRetraction`, `RetractionCounts`, `retractionShape`, `batchRetractionFindings`, `retractionsIn`, `retractionKeysOf`, `retractionSubjectFindingsIn`, `storeBatchRetractions`, batch field `retractions`, reply fields `retracted`, `retractionsUnchanged`, summary field `counts.retractions`, kind `retraction-subject`, table `retractions` |
| Dangling locator | `src/relationship/chapter-plan/rules.ts` | type `DanglingLocatorChapter`, `danglingLocatorsFor`, output field `danglingLocators` |
| Push receipt | `src/shared/item-store/receipts.ts`, `src/shared/item-store/push.ts` | type `PushReceipt`, `readPushReceipt`, table `receipts` |
| Epoch floor | `src/shared/item-store/epoch-floor.ts`, `src/shared/item-store/store-refusals.ts`, `src/shared/wiki-command.ts` | `readEpochFloor`, `raiseEpochFloor`, `requireEpochFloor`, `storeRefusalStationEntries`, `storeReadRefusalAnswer`, `recordStoreRefusalOnFault`, `storeRefusalFromFault`, `wikiStoreRefusalStations`, `wikiStoreReadCommand`, cause `DOMAIN_INGESTION_STORE_BELOW_FLOOR` |
| Store format version, Store upgrade | `src/shared/item-store/database.ts`, `src/shared/item-store/store-format.ts` | `storeFormatVersionOf`, `runStoreFormatSteps` |
| Store upgrade step | `src/shared/item-store/database.ts`, `src/shared/item-store/store-format.ts` | type `StoreUpgradeStep`, `storeUpgradeSteps`, `applyStoreFormatVersion` |
| Store summary | `src/ingestion/summary.ts`, `src/ingestion/summary/rules.ts`, `src/shared/item-store/summary.ts` | route `item-store summary`, `itemStoreSummaryFor`, `readItemStoreSummary`, `storeSummaryPlainLines`, `StoreSummaryData`, `StoreSummaryLatestPush` |
| Current item revision | `src/shared/item-store/read.ts`, `src/shared/item-store/read-items.ts` | types `CurrentItemRevision`, `StoredItemRevision`, `StoredItemSnapshot`, `ReadStoredItemsSnapshotOutcome`, `readStoredItemSnapshots`, table `revisions` |
| Arrival number, Read-through | `src/shared/item-store/retractions.ts` | `allocateArrival`, `readHighestArrival`, `readThrough` |
| Late item | `src/shared/item-store/late-item.ts` | `arrivedLate`, `FirstArrivalSubject`, `scheduledSourcesOf`, fields `late`, `wouldBeLate` |
| State report, Unfinished case | `src/ingestion/state-report.ts`, `src/ingestion/state-report/rules.ts`, `src/ingestion/state-report/read.ts` | route `state report`, `readStateReport`, `StateReportRead` (`read`, `refused`), `UnfinishedCommandKind`, `stateCommandKind`, `unfinishedNextSteps` |
| Interrupted write | `src/shared/item-store/refusals.ts`, `src/shared/item-store/rules.ts` | refusal reason and store condition `interrupted-write`, matched by SQLite code `SQLITE_READONLY_ROLLBACK` |
| Stored item read | `src/ingestion/read-items.ts`, `src/ingestion/read-items/rules.ts`, `src/shared/item-store/read-items.ts`, `src/commands/ingestion.ts` | `readStoredItems`, `parseReadStoredItemsOptions`, `readStoredItemsIn`, `revisionsSelectFor`, `coverageSelectFor`, types `StoredItemSubject`, `StoredItemEventTime`, `StoredItemDue`, `StoredItemCompletion`, `StoredItemConsentView`, `StoredInstantSpan`, `StoredItemView`, `StoredItemRevisionView`, `StoredCoverageView`, `ReadStoredItemsOptions`, `ReadStoredItemsOutcome` |
