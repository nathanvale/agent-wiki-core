# Ingestion

How outside evidence about records reaches a wiki: connectors push batches, and
the core checks each one and keeps every item in a private item store outside
the wiki. Words that `GLOSSARY.md` owns (record, record ID, filed, finding,
fingerprint, item store, store ID) and that `docs/contacts/GLOSSARY.md` owns
(contact rule) keep their meaning here.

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
`<source name>:<reference>`, pointing to an item's original at its source. Built
from the source's lasting identity, or a fingerprint of the original's bytes
when the source has none, never a row number, position or path, and never
copying the original. See also Locator scheme, Native identity, Content
identity, Opaque code, Original resolver.
_Avoid_: link, URL, pointer; contact source (that points at contact details)

**Locator scheme**:
A source's declared convention for structuring and versioning its source
locators into optional record-kind paths, a scheme version whose meaning never
changes, and an encoded identity. Optional on hand-kept sources; required for
connectors. See also Source locator, Opaque code.
_Avoid_: URI scheme, locator format, ID format

**Opaque code**:
An invertible, contact-safe encoding of a record's identity in a source locator
so digit-only identities never look like phone numbers and the original bytes
recover without loss. Reversible, unlike a fingerprint or hash. See also Locator
scheme, Source locator.
_Avoid_: encoded ID, base32 ID, slug; hash (a hash is not invertible)

**Native identity**:
A source's lasting global identifier for a record, preferred first for a source
locator because it survives syncs, re-exports, renames and moves. Excludes row
numbers, positions, offsets and file paths. See also Content identity, Source
locator.
_Avoid_: source ID, external ID, row ID, primary key

**Content identity**:
A fallback identity from a fingerprint of an original's bytes when a source has
no native identity. Byte-identical originals share one record and one source
locator, surviving renames and moves while changing when bytes change. See also
Native identity, Fingerprint.
_Avoid_: content hash, file hash, checksum

**Original resolver**:
A read-only function in a consumer's private wiki that takes a source locator
and returns the original text live or one of three fixed failures. Never lives
in or runs from the wiki core, keeps no copy, and writes nothing to notes, logs
or the item store. See also Source locator, Connector kit.
_Avoid_: resolver (alone; record resolution and the link guard are separate),
fetcher, loader, reader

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

**Retraction**:
A source's statement in a batch that an item no longer exists at the source; defined in [docs/item-store/GLOSSARY.md](../item-store/GLOSSARY.md).

**Arrival number**:
The number the item store gives each added or revised item and each first
retraction. It rises with every arrival, across the whole store.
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

### Conformance kits

**Conformance kit**:
The test-only checks that prove an implementation of a seam meets its contract,
kept off the runtime export entry. Kinds: note surface kit, connector kit.
_Avoid_: test suite, harness, contract test, TCK

**Note surface kit**:
A kind of conformance kit for note surfaces: the in-memory surface for tests
and the checks every note surface adapter must pass.
_Avoid_: surface harness, adapter test kit, memory adapter

**Connector kit**:
A kind of conformance kit for connectors: the test-only checks a consumer runs
in its own tests to prove a connector's locator stability, round-trip decoding,
version retention, contact safety and original resolver contract. See also
Conformance kit, Original resolver.
_Avoid_: connector harness, connector test suite, TCK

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
| Locator scheme, Opaque code, Original resolver | `src/ingestion/locator/rules.ts` | `opaqueCode`, `opaqueBytes`, `OpaqueCode`, `OpaqueCodeOutcome`, `OpaqueBytesOutcome`, `OriginalOutcome`, `OriginalResolver` on `./ingestion`, source field `locator`, kind `locator-scheme` |
| Connector kit | `src/connector-kit/` | `./connector-kit`, `connectorConformance`, `ReadIdentityOutcome`, `ConnectorIdentityFixture`, `ConnectorConformance*` |
| Record ID |  | batch field `records`, item field `record`; kinds `record-not-listed`, `duplicate-record` |
| Item subject | `src/ingestion/batch/item-subject/rules.ts` | item fields `record` and `party`, kinds `item-subject`, `no-subject` |
| Refers-to span |  | item field `refersTo`, kind `refers-to-order` |
| Push | `src/ingestion/push.ts`, `src/ingestion/push-outcomes.ts`, `src/shared/item-store/push.ts` | route `ingestion-batch push`, `ingestionBatchPushFor`, `writeBatchToItemStore`, `StoreWriteRefusal`, `storeRefusalCauseCode`, `pushStateCauseCode`, `unchangedPushReply`, `unconfirmedPushReply`, causes `DOMAIN_INGESTION_BATCH_REFUSED`, `DOMAIN_INGESTION_EPOCH_STALE`, `DOMAIN_INGESTION_HELD`, `DOMAIN_INGESTION_UNRESOLVED`, `DOMAIN_INGESTION_UNAVAILABLE`, `DOMAIN_INGESTION_UNCONFIRMED` |
| Push plan | `src/ingestion/plan.ts`, `src/ingestion/plan/rules.ts`, `src/shared/item-store/plan.ts` | route `ingestion-batch plan`, `ingestionBatchPlanFor`, `planBatchFromSnapshot`, `pushPlanLine`, `pushPlanPlainLines`, `refusedPushPlan`, `epochStalePushPlan`, `PushPlan`, `PushPlanData`, fields `wouldRetract`, `retractionsUnchanged` |
| Push receipt | `src/shared/item-store/receipts.ts`, `src/shared/item-store/push.ts` | type `PushReceipt`, `readPushReceipt`, table `receipts` |
| Store epoch | `src/ingestion/batch/retractions/rules.ts`, `src/ingestion/causes/rules.ts`, `src/shared/item-store/retractions.ts`, `src/shared/item-store/refusals.ts` | type `StoreEpoch`, `storeEpochShape`, `initialStoreEpoch`, `parseStoreEpoch`, `batchStoreEpoch`, `readStoreEpoch`, `assertMatchingStoreEpoch`, `ItemStoreEpochStale`, `epochStaleRefusalText`, batch field `storeEpoch`, cause `DOMAIN_INGESTION_EPOCH_STALE` |
| Epoch floor | `src/shared/item-store/epoch-floor.ts`, `src/shared/item-store/store-refusals.ts`, `src/shared/wiki-command.ts` | `readEpochFloor`, `raiseEpochFloor`, `requireEpochFloor`, `storeRefusalStationEntries`, `storeReadRefusalAnswer`, `recordStoreRefusalOnFault`, `storeRefusalFromFault`, `wikiStoreRefusalStations`, `wikiStoreReadCommand`, cause `DOMAIN_INGESTION_STORE_BELOW_FLOOR` |
| Item store | `src/shared/item-store/` | effect `item-store.write`, `readItemStore`, `wikiStateFolders`, `stateReportIdentity` on `./commands` |
| Store ID | `item-store-id.json`, `src/shared/item-store/identity.ts` | `selectItemStore`, type `ItemStoreSelection` |
| Store format version, Store upgrade | `src/shared/item-store/database.ts` | `storeFormatVersionOf`, `runStoreUpgrades`, `upgradeItemStore` |
| Store upgrade step | `src/shared/item-store/database.ts`, `src/shared/item-store/store-format.ts` | type `StoreUpgradeStep`, `storeUpgradeSteps`, `applyStoreFormatVersion` |
| Store summary | `src/ingestion/summary.ts`, `src/ingestion/summary/rules.ts`, `src/shared/item-store/summary.ts` | route `item-store summary`, `itemStoreSummaryFor`, `readItemStoreSummary`, `storeSummaryPlainLines`, `StoreSummaryData`, `StoreSummaryLatestPush` |
| Current item revision | `src/shared/item-store/read.ts` | type `CurrentItemRevision`, `StoredItemRevision`, table `revisions` |
| Eligible item | `src/shared/item-store/retractions.ts`, `src/shared/item-store/read.ts` | type `ItemEligibleState`, `itemEligibleStateOf`, `recordLocatorStatesOf`, `locatorEligibleStateOf`, field `eligibility` |
| Arrival number, Read-through | `src/shared/item-store/retractions.ts` | `allocateArrival`, `readHighestArrival`, `readThrough` |
| Party key | `src/ingestion/party-key/rules.ts` | `partyKey`, `parsePartyKey`, `partyKeyShape`, types `PartyKey`, `PartyKeyOptions`, `PartyKeyOutcome` on `./ingestion`, batch field `parties`, kinds `party-not-listed`, `duplicate-party` |
| People list | `people-list.json`, `src/shared/item-store/people-list.ts` | `readPeopleList`, types `PeopleListRow`, `PeopleListOutcome`, `PeopleListFinding`, `PeopleListFindingKind`, kind `people-list-record-missing` |
| Evidence basis |  | `evidenceBasis` |
