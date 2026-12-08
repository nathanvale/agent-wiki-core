# Item store

How an item store tracks time, coverage, record marks, unfiled and orphaned
items, and the removal of evidence. Words that `GLOSSARY.md` and
[docs/ingestion/GLOSSARY.md](../ingestion/GLOSSARY.md) own keep their meaning
here.

## Language

### Time and coverage

**Event time**:
When the thing an item records happened, as an instant with its offset.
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
claimed to cover for its source and item subject. A revision is never late,
and an item in a coverage gap is not late.
_Avoid_: out-of-order item, stale item; backfill (a backfill pushes old
history, whose items may or may not be late)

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

## Names in code

| Term | Folder or file | Symbols, routes and causes |
| --- | --- | --- |
| Event time |  | item field `occurred`, kinds `instant`, `outside-window` |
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
