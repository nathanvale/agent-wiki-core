# Glossary map

Each word has one owner. Find the glossary that owns the word you need, and
use its word.

This repository's `GLOSSARY.md` and the context glossaries listed below are the
source of truth for the words they define. Where another glossary shows one of
them, `GLOSSARY.md` is right.

| Glossary           | Owns                                                                                                                                                                                                                                                              | Where                                                                                                                                                                       |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| This repository    | Every word that `GLOSSARY.md` defines: the wiki core and its consumer wikis, a wiki and what it holds, families, the note contract, contacts, and what a check reports                                                                                            | [GLOSSARY.md](GLOSSARY.md)                                                                                                                                                  |
| Ingestion          | The ingestion capability's words: connectors, sources, the batch contract, batches and items, item subjects, pushes, the store epoch and the item store's layout, pending publications and block markers, coverage, unfiled and orphaned items, handles, party keys and the people list, retraction and erasure | `docs/ingestion/GLOSSARY.md` |
| Relationship       | The relationship capability's words: the relationship section, chapters and their lines, the brief and the through-line, claims and evidence, archetypes and their composition, standing facts and the weekly log, cross-note links, the link guard and locked storage, the drafting flow, the chapter plan, the draft audit and approval | `docs/relationship/GLOSSARY.md` |
| Kernel             | The kernel's own words: Kernel repository, Pin, Pinned commit, Installed kernel, Kernel package, Add-on, Add-on selection, State add-on, Programs add-on, Approval add-on, Diagnostics add-on, Menu add-on, Repair action, Kernel station and verify-cli          | [GLOSSARY.md in agent-cli-kernel](https://github.com/nathanvale/agent-cli-kernel/blob/main/GLOSSARY.md) (installed locally at `node_modules/agent-cli-kernel/GLOSSARY.md`) |
| Template           | The template's own words that this repository uses: Template, Bootstrap, Source packet, Generated repository, Pointer skill, Template upgrade, Pin move, and the shared tool words (Check command, Hosted check, Gate, Recorded hit, Refusal, Repair, Doctor, Lint rule, Changeset) | [GLOSSARY.md in bun-typescript-template](https://github.com/nathanvale/bun-typescript-template/blob/main/GLOSSARY.md)                                                       |
| Command Contract 3 | The frozen CLI contract words: Application CLI, Command, Command identity, Command route, Station, Cause code, Envelope, Effect class, Inspect, Changing command, Outcome, Transaction state, Guidance, Next step and Handoff                                     | [CLI kernel authority](https://github.com/nathanvale/agent-cli-kernel/blob/main/docs/agents/cli-kernel.md)                                                                  |
| Design words       | Module, Interface, Seam and Adapter, with Implementation, Depth, Leverage and Locality                                                                                                                                                                            | The `codebase-design` skill, under "Glossary" in its `SKILL.md`                                                                                                             |
| A consumer wiki    | Its own families, its wiki rules, and the tools only it uses. This repository names no consumer wiki and defines none of its words                                                                                                                                | That wiki's own `GLOSSARY.md`                                                                                                                                               |

How the contexts relate:

- **Ingestion → Relationship**: the chapter plan reads eligible items through record resolution; a reflection is an ingested item, and its refers-to span uses the relationship context's local days.
- **Relationship → Ingestion**: none. The relationship capability needs no ingestion, though it keeps its block entries in the item store, which `GLOSSARY.md` owns; only the chapter plan needs both capabilities.

These pairs are easy to cross:

- **Pin** is the kernel's: the kernel commit a repository names. **Core pin**
  is the wiki core commit a consumer wiki names.
- **Pin move** is the template's, for the kernel Pin. **Core pin move** is
  for the core pin.
- **Pointer skill** is the template's word for any thin skill that points at
  a full one inside an installed package. **Shipped pointer** and **installed
  pointer** are the two places the wiki skill's pointer skill lives.
- **Resolution** is a contact adapter's answer about one contact source. **Record resolution** finds the filed record for an item subject.
- **Unfiled folder** holds notes. **Unfiled record ID** is a record ID with evidence and no filed record.
- **Tool status** says the command-line tool runs. **Store summary** says what an item store holds. A record's **Status** is neither.
- **Chapter** is a period of one relationship, read in one dated entry. A **Contact episode** is one counted day of contact on one channel. A **Volume** is one calendar year of chapters, and the **Story** is all of them.
- **Fingerprint** is the hash of whole content: a note, an item, a batch. A **Seal** is the hash of one sealed block's text as its note surface holds it.
- **Item revision** is a stored version of an ingested item. A **Chapter revision** is a new approved version of a chapter.
- **Covered window** is a batch's half-open span of instants. **Chapter window** is a calendar month or quarter of local days.
- **Contact source** and **Source locator** share the `<word>:<reference>` shape. A contact source sits in header fields and points at contact details; a source locator sits in an evidence list and points at an item's original.
- **Witness** is the kernel's word for a commit or review thread. A **Push receipt** is the item store's record that a push took effect. A **Block entry** is the item store's row for how a sealed block was written, and a **Provenance line** is a draft's line that hands it over; none is a receipt of another.
- **Approval add-on** and its grants are the kernel's. **Approval** of a chapter is the owner's.
- **Contact adapter** resolves contact sources; **Adapter** is a design word; the kernel's **Terminal adapter** reads a terminal. An **Archetype** is none of them.
- **Drift** is an installed family template that differs from its render. A **Summary mismatch** and a **Stale fact** are relationship findings, and a sealed block changed by hand has a broken **Seal**; none is drift.
- **Note surface** is where a wiki's notes live. **Locked storage** is where strictest notes live, outside every everyday wiki; no shipped note surface writes a strictest note.
- **Block key** names a block by its heading text before the first ` · `. A notes app's own block ID is an adapter's, kept beside it and never read by a rule.
- **Consumer guard** checks a consumer wiki's install. The **Link guard** answers for cross-note links. The **Agent guard** refuses an agent's direct write to a note.
- **Wiki root** is what Obsidian calls a vault. **Locked storage** is outside every wiki that may not hold strictest notes; a second, encrypted wiki can be one.
- **Item store** holds pushed evidence. The **Weekly log** holds the owner's own dated events. The kernel's **Journal** holds a command's cases.
- **Item kind** classifies ingested items. **Log kind** classifies log rows.
- **Store format version** is the item store's layout. **Store epoch** counts erasures. **Contract version** is a batch's.
- **Handle** is how a source names a party and never leaves the connector. **Party key** stands for it in batches and the item store.
- **Summary** is a base field. A **Summary line** is a chapter's visible line.
- **Fact-retention check** keeps facts in a draft. Automatic retention, still later work, decides how long evidence is kept.
- **Claim tag** is the kernel's mark on a plan's claim. A **Memo mark** opens a chapter's claim.
- The **Link guard** answers for a cross-note link and never returns text. A connector's original resolver returns an item's original to the owner; the wiki core never calls one.
- A **Retraction** comes from a source and an **Erasure** from the owner. A chapter revision is neither: it replaces an approved chapter with a new approved version and keeps the earlier one.
- **Next time** is the person family field `next_time` ("date · plan"). A **Next-time note** is a note left for the next meeting, and a **Next cue** is the brief's first line.
- **Open loop** is an unresolved matter between the owner and the person, shown at the end of the brief. An **Open row** belongs to a weekly check-in.
- The **Relationship** heading (`## Relationship`) is the command-written section of a record. A **Relationship type** (in `relationship_types`) is how the person relates to the owner.
- A **Lens** is an archetype's book source (book, author and optional grounding line). A **Relational angle** is a way of reading a chapter's evidence from the wiki skill's relationships page.

A consumer wiki that takes a word from here points its own glossary map at
this repository and stops defining the word itself.

## Names in code

A file, folder, exported symbol, command route, cause code or test title that
stands for a glossary term uses that term's words, in the term's order. A
word on a term's `_Avoid_` line is never used to name that term, within the
limits its note in parentheses gives; the same word stays free for another
term that owns it, as `template` does in `FamilyTemplate`.

| Term                | Folder or file                  | Symbols, routes and causes                            |
| ------------------- | ------------------------------- | ----------------------------------------------------- |
| Note check          | `src/note/`                     | route `note check`, `noteCheckFor`, `DOMAIN_NOTES_*`  |
| Consumer guard      | `src/consumer-guard/`           | `installFindings`                                     |
| Install finding     | inside `src/consumer-guard/`    | type `InstallFinding`, kind `nested-kernel`           |
| Wiki skill          | `skills/wiki/`                  | skill name `wiki`                                     |
| Shipped pointer     | `skills/wiki/pointer/`          |                                                       |
| Maintainer skill    | `.agents/skills/`               | never under `skills/`                                 |
| Note contract       | `src/note-contract/`, `src/note-contract/header/rules.ts`           | `BaseField`, `baseFieldFindings`, `headerContractFindings`, kinds `created-missing`, `header-field-invalid` |
| Note name           | `src/note-name/`                                                    | routes `note-name plan`, `note-name apply`, `noteNameFindings`, `crossRecordNoteNameFindings`, kinds `name-mismatch`, `note-in-subfolder`, `shared-note-name`, `replaced-by-unresolved` |
| Family table        | `src/family-table/`, with the reader in `src/shared/family-table.ts` | `FamilyTable`, `FamilyField`, `readFamilyTable`                      |
| Table setting       | `src/family-table/settings/`                                        | `TableSettings`, `tableSettingKeys`, `checkTableSettings`            |
| Record family       | `src/family/`                                                       | routes `family check`, `family drift`, `family list`, `family render` |
| Record check        | inside `src/family/`                                                | `checkNote`, `Finding`                                               |
| Variant             | `src/family-table/` (`src/family-table/variants/rules.ts`, `src/family-table/rules.ts`) and `src/family/` (`src/family/rules.ts`) | types `Variant`, `VariantHeading` and keys `variants`, `afterVariants` (`src/family-table/`); variant check and kinds `variant-missing`, `variant-not-installed` (`src/family/`) |
| Contacts capability | `src/contacts/`                 | capability name `contacts`                            |
| Contact adapter     | `src/contacts/adapters/`        | one file per adapter prefix; type `ContactAdapter`    |
| Resolution          | inside `src/contacts/`          | type `Resolution`: `found`, `missing`, `unavailable`  |
| Header fields       | inside `src/shared/`            | `headerFields` on a note                              |
| Public surface      | `public-surface.json`           |                                                       |
| Shipped content     | `tests/shipped-content.test.ts` |                                                       |
| Example             | `examples/`                     | route `family example`, `data.entry`                  |
| Saved view          | `examples/saved-views/`         | files `*.base`                                        |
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
| Contact value | `src/contact-values/rules.ts` | `contactValues`, types `ContactValue`, `ContactValueKind`, `ContactValueOptions` on `./notes`; batch finding kind `contact-value` |
| Adapter prefix | `src/contact-values/rules.ts` | option `adapterPrefixes` on `ContactValueOptions` (`./notes`) |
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
| Record mark | `src/shared/item-store/database.ts` | table `record_marks` |
| Read-through |  | `readThrough` |
| Party key |  | `partyKey` on `./ingestion`, batch field `parties` |
| People list | `people-list.json` | kind `people-list-record-missing` |
| Evidence basis |  | `evidenceBasis` |
| Orphan check |  | check name `item-store`, kind `orphaned-items` |
| Relationship capability |  | option `relationship`; check name `relationship` |
| Label word, Tone word | `examples/relationship/label-words.json`, `examples/relationship/tone-words.json` |  |
| Relationship type |  | person family field `relationship_types` |
| Chapter plan |  | route `chapter plan`; outputs `summaryStem`, `provenanceStem` |
| Provenance line |  | draft line `provenance: <fields>`; kinds `provenance-missing`, `provenance-malformed`, `provenance-differs` |
| Provenance fields |  | fields `counted`, `claim evidence`; output `provenanceStem` |
| Note surface, Surface profile | `src/note-surface/rules.ts`, `src/note-section/section.ts`, `src/note-section/access.ts` | types `NoteSurface`, `NoteSurfaceFactory`, `SurfaceProfile`, `SurfaceRevision`, `NativeBlockHandle`, `PreparedPublication`, `PreparedFacts`, `PreparedSectionPublication`, `SurfaceMount`, `NoteContext`, `ObservedAppearance`, `ObservedBlock`, `SurfaceFinding`, `NoteLocation`, `NoteRead`, `SurfaceFault`, `ReadOptions`, `RecordListEntry`, `ReadOutcome`, `BlockAppearance`, `HeaderValue`, `HeaderFieldWrite`, `BlockReplacement`, `SectionEditEntry`, `PrepareInput` (with `missingSection`), `PrepareOutcome`, `PreflightOutcome`, `PublishRun`, `PublishOutcome`, `PublishSectionOutcome`, `RecordId`, `SectionHeading`, `BlockKey`, `PlainBlock`, `PrivacyLevel`, `EverydayPrivacyLevel`, `SectionAccess`, `SectionPublishRunInput`, `SectionRead`, `SectionReadOutcome`, `SectionWrite`; issuers `surfaceRevision`, `nativeBlockHandle`, `preparedPublication`; `sectionAccessFor` on `./commands`; `obsidianNoteSurface`, `readSection`, `publishSection`, `intentKeyFor` on `./notes`; check name `surface` |
| Callout | `src/note-surface/obsidian-callout.ts` | `renderCalloutBlock`, `readCallout`, type `CalloutRead`, appearance kind `callout` |
| Marked block, Block marker | `src/block-marker/rules.ts`, `src/block-marker/write/rules.ts` | `formatBlockMarkers`, `parseBlockMarker`, `readBlockMarkers`, `writeSectionBlocks`, types `BlockMarker...` |
| Pending publication | `src/note-surface/rules.ts`, `src/shared/item-store/blocks.ts` | type `PendingPublication`, `StoredPendingPublication`, table `pending_publications` |
| Saved name, Settle, Landed | `src/shared/section-settle.ts` | `landed`, `removeSavedFile` on `NoteSurface`; `settleFor` |
| Conformance kit, Note surface kit | `src/note-surface-kit/` | export entry `./note-surface-kit`, `memoryNoteSurface`, `noteSurfaceConformance`, types `MemoryNoteSurface`, `MemoryNoteSurfaceSeed`, `MemoryRecordSeed`, `MemoryRefusedRecordSeed`, `MemorySectionSeed`, `MemoryBlockSeed`, `MemoryBlockEdit`, `NoteSurfaceConformanceSubject`, `NoteSurfaceConformanceFixture`, `NoteSurfaceConformanceFinding`, `NoteSurfaceConformanceCheck`, `ConformanceExpectedRecord` |
| Block entry | `src/note-surface/rules.ts`, `src/shared/item-store/blocks.ts` | types `BlockEntry`, `StoredBlockEntry`, table `block_entries` |
| Block entry state | `src/shared/item-store/blocks.ts` | type `StoredBlockEntryState`: `in-note`, `left-note`; column `state` on `block_entries`; field `leftNote` on `SectionRead` |
| Command-owned section | `src/note-surface/rules.ts`, `src/note-section/access.ts` | option `commandOwnedSections` on `WikiCoreOptions` and `SectionAccess` |
| Summary mismatch |  | kind `summary-mismatch` |
| Seal | `src/shared/section-seals.ts` | `sealForSealedText`, `sealOfBlock`, field `sealedText` on `ObservedBlock`, `targetSealedTexts` on `PreparedFacts`; check name `seal`; kinds `seal-broken`, `seal-missing` (and `seal-malformed` for a log row's cell) |
| Agent guard | `src/agent-guard/`, `examples/agent-guard/` | export entry `./agent-guard`, `editDecision`, `agentGuardRefusalMessage`, `agentGuardUnreadableRequestMessage`, `agentGuardMissingWikiRootMessage`, `agentHarnessMarkers`, `wikiCommandMarker` |

A row whose folder does not exist yet fixes the name for the work that
creates it. When a change needs a name for something no term covers, add the
term to `GLOSSARY.md` in the same pull request, then name the code after it.
