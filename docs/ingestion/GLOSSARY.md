# Ingestion

How outside evidence about records reaches a wiki: connectors push batches, and
the core checks each one and keeps every item in a private item store outside
the wiki. Words that `GLOSSARY.md` owns (record, record ID, filed, finding,
fingerprint, contact rule, item store, store ID) keep their meaning here.

## Language

### Sources and connectors

**Ingestion capability**:
The capability that lets connectors push dated evidence about records of
enabled families into a wiki's item store.
_Avoid_: importer, ingest add-on; import (an import makes a note)

**Connector**:
A program outside the wiki core that reads one source and pushes batches. It
gives every item a stable source locator and can open the original a locator
points to. The core ships connector examples to copy and never runs a
connector.
_Avoid_: tool (the command-line tool is the consumer's), wrapper, tap,
exporter, producer; adapter (contact adapters are the core's)

**Source**:
One place evidence is read from, such as a message app or a mailbox, as a
consumer declares it under its source name. Item IDs and coverage claims
belong to one source, so two connectors never share one.
_Avoid_: feed, stream, provider, origin; source (unqualified, where a contact
source is meant)

**Channel**:
A declared kind of exchange within a source, such as direct or group messages.
A channel name means the same in every source that declares it.
_Avoid_: thread, conversation, folder

**Item kind**:
A consumer-declared kind of ingested item, with whether its items may carry text
and how much. Code may say type and kind.
_Avoid_: category; log kind (a weekly log row's)

**Enabled family**:
A record family whose records may receive ingested items, because the
consumer's ingestion declarations name it.
_Avoid_: ingestion family, allowed family; installed family (a family whose
template is in the wiki)

**Ingestion declarations**:
A consumer's one statement of its sources and their channels, its item kinds and
its enabled families. Code may say config and options.
_Avoid_: catalog, settings

### The batch contract

**Batch contract**:
The one definition of a valid ingestion batch, named by its contract version and
contract addition. It is closed: a batch with a field the contract does not name
is refused, never partly read. Code may say spec.
_Avoid_: schema (the note contract is the schema), protocol, format

**Contract version**:
The batch contract's major number, which every batch states. A core refuses a
batch of a contract version it does not read. Code may say version.
_Avoid_: schema version

**Contract addition**:
The count of optional fields that have joined the batch contract within one
contract version. A field joins only together with the storage that keeps it.
_Avoid_: minor version, extension, extra field; revision (an item's)

### Batches and items

**Ingested item**:
One dated piece of evidence about one item subject, pushed from outside. It
never becomes a note. Say item once the context is clear. Code may say entry.
_Avoid_: message, event, row; record (a record is a note); import; log row (the
owner's weekly log has rows)

**Item subject**:
What an ingested item is about: a record ID, when the connector knows whose
item it is, or a party key, which only a read resolves to a record. An item
names one, never both.
_Avoid_: target, about, owner; subject (unqualified)

**Ingestion batch**:
The evidence a connector pushes in one call: one source's items, retractions
and covered window for a list of item subjects, accepted or refused as a
whole. Say batch once the context is clear.
_Avoid_: payload, export, upload, message

**Source locator**:
`<source name>:<reference>`, pointing to where an item's original can be found
at its source. It is built from the source's own lasting identity for that
record, never from a row number, a position or a path, and it never copies the
original.
_Avoid_: link, URL, pointer; contact source (that points at contact details)

**Refers-to span**:
The local dates an item is about, when they differ from its event time, such
as a reflection written in spring about a winter holiday. A reader places the
item by its span and says it was remembered later.
_Avoid_: about date, period; window (unqualified); event time (when it was
said)

**Batch finding**:
A finding about one position in a batch. It names its kind and never a value
from the batch.
_Avoid_: validation error, issue

**Push**:
One run of the shared command that hands a batch to the item store. A push
stores the whole batch or nothing.
_Avoid_: ingest, import, upload, sync, load

**Push plan**:
What a push of one batch would add, revise and flag against the item store as
it stands, reported without storing anything. It reserves nothing for a later
push.
_Avoid_: dry run, preview, trial push; batch check (that needs no wiki)

### The item store

**Store format version**:
The version of the item store's own layout, separate from the batch's contract
version. Code may say version.
_Avoid_: schema version (the note contract is the schema); migration level

**Store upgrade**:
Moving an item store from an older store format version to a newer one,
keeping every item.
_Avoid_: migration, schema change; upgrade (unqualified: a core pin move is
not an upgrade)

**Store epoch**:
The number an item store raises at each erasure. Every batch states the store
epoch it was made under, and a batch from any other epoch is refused, so
evidence made before an erasure cannot return. Code may say version.
_Avoid_: generation, erasure count; epoch (unqualified)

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
adds an item revision and never replaces one. Code may say version and update.
_Avoid_: revision (unqualified: a chapter revision is the relationship
context's); edit, copy

**Current item revision**:
The item revision that readers use: its latest arrival.
_Avoid_: current item, latest item, head

**Eligible item**:
An item that has a current item revision and no retraction. Only eligible items
count as evidence.
_Avoid_: live item, active item, valid item; current item

**Arrival number**:
The number the item store gives each added or revised item. It rises with
every arrival, across the whole store.
_Avoid_: sequence, offset, cursor, revision number

**Read-through**:
The highest arrival number in the item store when a read was made.
_Avoid_: high-water mark, watermark, checkpoint, cursor

**Pending publication**:
The item store's one row for an in-flight write to a record's section: its
intent key, command identity, operation ID, base and target block lists, the
header values the write sets, and the adapter's step state. A later read or
write settles it against the note surface before moving on.
_Avoid_: inflight write, write journal, lock row, pending edit

**Saved name**:
The name of the temporary file a whole-file write saves through
`run.checkpoint` after writing that file and before renaming it over the note.
It is the one fact a stopped write is settled from.
_Avoid_: step state (a recoverable-steps surface's word), marker file, lock
file

**Settle**:
To decide a pending publication on an `atomic-file` surface from its saved
name alone, never from the note's content: no saved name, or its file still
present, means the write never started; a saved name whose file is gone means
it landed, and its target block entries are in force. A landed row's header
values are compared with the note once: a field the owner changed is left out
of the write that settles the row, so the owner's value is kept, and that write
warns naming the field. A read shows the settled
view and writes nothing; the next write deletes the row first, then removes
only that row's file.
_Avoid_: classify, recover, reconcile, resume

**Landed**:
Said of a stopped write that settles as having reached the note. A note
surface answers it with `landed(savedName)`.
_Avoid_: applied, committed, completed

**Command-owned section**:
A section heading a consumer's own routes write through `publishSection`,
listed in `commandOwnedSections`. The `surface` check reads command-owned
sections and reports surface findings only in them; in any other section an
ordinary callout is never a finding.
_Avoid_: managed section, system section, owned heading

**Marked block**:
The lines between a matching pair of block markers in a note the owner also
edits. On Obsidian every sealed block is a marked block; a marked block whose
key has no block entry is hand-kept. See also Sealed block.
_Avoid_: agent block, managed block, code block, generated block, region

**Block marker**:
One of the two HTML comment lines the Obsidian note surface writes around a
marked block: `<!-- BEGIN:agent-wiki-core-block KEY -->` before it and
`<!-- END:agent-wiki-core-block KEY -->` after it, each holding the block key
the heading shows. The bytes between a block's markers are the command's;
every other byte is the owner's. Obsidian hides the lines in reading view, and
no rule reads one.
_Avoid_: anchor, fence, sentinel, delimiter, tag

**Block entry state**:
Whether a block entry's block is still in the note (`in-note`) or has left
it (`left-note`). An entry in force in state `in-note` whose block the section
no longer holds is reported as `seal-missing`. A block an edit leaves out has
its block entry removed, unless it holds text: then it is marked `left-note`
and kept, and `readSection` lists it under `leftNote`.
_Avoid_: block status, lifecycle state; status (a record's status is separate)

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

**Orphan check**:
The read-only check, run beside the record checks, that reports each record ID
with orphaned items, with a count and nothing private.
_Avoid_: integrity check, referential check

### Handles and parties

**Handle**:
How a source names one party to an exchange, such as a phone number, an email
address or a user name. A handle stays with its connector; batches and the
item store carry its party key instead.
_Avoid_: sender, address, user; contact source (a pointer in a record);
contact ID

**Party key**:
A keyed hash of one handle that stands for its party in batches and the item
store. Every spelling of one handle gives one party key, and without the
owner's secret it reveals nothing about the handle.
_Avoid_: handle hash, sender ID, party ID, contact ID; fingerprint (a
fingerprint has no key)

**People list**:
A consumer's private list of dated links, each tying one party key to one
record ID for the dates it was true. A party key links to at most one record
at a time, and fixing a wrong match changes only this list.
_Avoid_: crosswalk, party crosswalk, handle map, identity map, address book,
contact list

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
A source locator in a block entry's evidence list whose item the item store
no longer holds as eligible for that record, after a retraction or a people
list change. An erasure leaves none for the erased record: its block entries
go with its items.
_Avoid_: broken locator, dead link; orphan (an orphaned item has no note)

### Conformance kits

**Conformance kit**:
The test-only checks that prove an implementation of a seam meets its contract,
kept off the runtime export entry. Kinds: note surface kit.
_Avoid_: test suite, harness, contract test, TCK

**Note surface kit**:
A kind of conformance kit for note surfaces: the in-memory surface for tests
and the checks every note surface adapter must pass.
_Avoid_: surface harness, adapter test kit, memory adapter

## Names in code

| Term | Folder or file | Symbols, routes and causes |
| --- | --- | --- |
| Ingested item | `src/ingestion/batch/rules.ts` | type `IngestedItemV1` on `./ingestion`; batch field `items`, item field `id`; kinds `too-many-items`, `duplicate-id` |
| Ingestion batch | `src/ingestion/batch/rules.ts`, `examples/ingestion/` | export entry `./ingestion`, type `BatchV1`, `checkBatch`, `batchV1Schema`; fixtures `examples/ingestion/valid/`, `examples/ingestion/invalid/` |
| Batch contract, Contract version, Contract addition | `examples/ingestion/batch-v1.schema.json`, `tests/fixtures/ingestion/released-schemas/` | `batchContract`, `{ version, addition }`, `accepts` on a refusal; batch field `version`, kinds `version`, `unknown-key`, `shape` |
| Batch finding | `src/ingestion/batch/rules.ts` | type `BatchFinding` with `position`, `kind` and `id` |
| Ingestion declarations | `src/ingestion/rules.ts`, `examples/ingestion/declarations.json` | type `IngestionDeclarations` with `sources`, `kinds`, `families`; `assertIngestionDeclarations`, `ingestionStringShapes`, `ingestionLimits` |
| Source, Channel, Item kind |  | batch field `source`, item fields `channel`, `kind`; kinds `undeclared-source`, `undeclared-channel`, `undeclared-kind`, `text-not-allowed`, `text-too-long` |
| Source locator |  | item field `locator`, kind `locator-prefix` |
| Event time |  | item field `occurred`, kinds `instant`, `outside-window` |
| Covered window |  | batch field `window` with `from` and `through`, kind `window-order` |
| Record ID |  | batch field `records`, item field `record`; kinds `record-not-listed`, `duplicate-record` |
| Item subject |  | item fields `record` and `party`, kind `item-subject` |
| Refers-to span |  | item field `refersTo`, kind `refers-to-order` |
| Push | `src/ingestion/push.ts`, `src/shared/item-store/push.ts` | route `ingestion-batch push`, `ingestionBatchPushFor`, `writeBatchToItemStore`, causes `DOMAIN_INGESTION_BATCH_REFUSED`, `DOMAIN_INGESTION_HELD`, `DOMAIN_INGESTION_UNRESOLVED`, `DOMAIN_INGESTION_UNAVAILABLE`, `DOMAIN_INGESTION_UNCONFIRMED` |
| Push plan |  | route `ingestion-batch plan` |
| Push receipt | `src/shared/item-store/push.ts` | type `PushReceipt`, `readPushReceipt`, table `receipts` |
| Erasure |  | modes `--erase`, `--resume-erase` on the push route; causes `DOMAIN_INGESTION_ERASURE_PENDING`, `DOMAIN_INGESTION_ERASURE_REFUSED` |
| Retraction |  | batch field `retractions`, kind `retraction-subject` |
| Store epoch |  | batch field `storeEpoch`, cause `DOMAIN_INGESTION_EPOCH_STALE` |
| Epoch floor |  | cause `DOMAIN_INGESTION_STORE_BELOW_FLOOR` |
| Item store | `src/shared/item-store/` | effect `item-store.write`, `readItemStore`, `wikiStateFolders`, `stateReportIdentity` on `./commands` |
| Store ID | `item-store-id.json`, `src/shared/item-store/identity.ts` | `selectItemStore`, type `ItemStoreSelection` |
| Store format version, Store upgrade | `src/shared/item-store/database.ts` | `storeFormatVersionOf`, `storeUpgradeSteps`, `runStoreUpgrades`, `upgradeItemStore`, type `StoreUpgradeStep` |
| Store summary |  | route `item-store summary` |
| Current item revision | `src/shared/item-store/read.ts` | type `CurrentItemRevision`, `StoredItemRevision`, table `revisions` |
| Coverage claim, Covered-to, Coverage gap | `src/shared/item-store/read.ts` | type `StoredCoverageClaim`, `coveredSpans`, `coverageGapsBetween`, reply fields `coveredTo`, `coverageGaps` |
| Record resolution | `src/shared/record-resolution.ts` | `filedRecords`, `resolveFiledRecord`, types `FiledRecords`, `RecordResolution`, kinds `record-not-filed`, `record-shared` |
| Unfiled record ID | `src/ingestion/batch/rules.ts`, `src/ingestion/batch/unfiled/rules.ts`, `src/ingestion/prepare.ts` | batch field `unfiled`, reply field `nowFiled`, kind `undeclared-family` |
| Record mark | `src/shared/item-store/database.ts`, `src/shared/item-store/read.ts` | table `record_marks`, types `RecordMark` (`filed`, `unfiled`), `StoredRecordMark`, `RecordMarksOutcome`, `readRecordMarks` |
| Read-through |  | `readThrough` |
| Party key |  | `partyKey` on `./ingestion`, batch field `parties` |
| People list | `people-list.json` | kind `people-list-record-missing` |
| Evidence basis |  | `evidenceBasis` |
| Orphan check | `src/family/orphan-check.ts` | `orphanedItemFindings`, `orphanCheckFindings`; check name `item-store`, kind `orphaned-items` |
