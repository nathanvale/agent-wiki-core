# Glossary map

Each word has one owner. Find the glossary that owns the word you need, and
use its word.

This repository's [GLOSSARY.md](GLOSSARY.md) and the context glossaries listed below are the
source of truth for the words they define. Where another glossary shows one of
them, [GLOSSARY.md](GLOSSARY.md) is right.

| Glossary | Owns | Where |
| --- | --- | --- |
| This repository | Every word that [GLOSSARY.md](GLOSSARY.md) defines: the wiki core and its consumer wikis, a wiki and what it holds, families, the note contract, and what a check reports | [GLOSSARY.md](GLOSSARY.md) |
| Contacts | The contacts capability's words: contact base, contact sources, the contact rule, contact values, contact adapters, adapter prefixes, resolution and the contact check | [docs/contacts/GLOSSARY.md](docs/contacts/GLOSSARY.md) |
| Ingestion | The ingestion capability's words: connectors, sources, the batch contract, batches and items, item consent, locator schemes, opaque codes, native and content identity, original resolvers, item subjects, pushes, the store epoch, pending publications and block markers, handles, party keys and the people list, and conformance kits | [docs/ingestion/GLOSSARY.md](docs/ingestion/GLOSSARY.md) |
| Item store | The item store's time, coverage, record resolution, unfiled and orphaned item, record mark, retraction, erasure, store layout, push receipt, item revision, and arrival words | [docs/item-store/GLOSSARY.md](docs/item-store/GLOSSARY.md) |
| Relationship | The relationship capability's words: the relationship section, chapters and their lines, the brief and the through-line, claims and evidence, the drafting flow, the chapter plan, the draft audit and approval | [docs/relationship/GLOSSARY.md](docs/relationship/GLOSSARY.md) |
| Relationship archetypes | Archetypes and their composition, standing facts and the weekly log | [docs/relationship/archetypes/GLOSSARY.md](docs/relationship/archetypes/GLOSSARY.md) |
| Relationship links | Wiki highest level, cross-note links, link references, released forms, the link guard, locked storage, withheld rows, unavailable placeholders and claim addresses | [docs/relationship/links/GLOSSARY.md](docs/relationship/links/GLOSSARY.md) |
| Relationship capture | Capture, next-time notes, open rows, suggestions, owner kinds and weekly check-in | [docs/relationship/capture/GLOSSARY.md](docs/relationship/capture/GLOSSARY.md) |
| Relationship generated blocks | Generated blocks, rescue, view check, birthdays and `owner-note` | [docs/relationship/generated-blocks/GLOSSARY.md](docs/relationship/generated-blocks/GLOSSARY.md) |
| Kernel | The kernel's own words: Kernel repository, Pin, Pinned commit, Installed kernel, Kernel package, Add-on, Add-on selection, State add-on, Programs add-on, Approval add-on, Diagnostics add-on, Menu add-on, Repair action, Kernel station and verify-cli | [GLOSSARY.md in agent-cli-kernel](https://github.com/nathanvale/agent-cli-kernel/blob/main/GLOSSARY.md) (installed locally under node_modules/agent-cli-kernel) |
| Template | The template's own words that this repository uses: Template, Bootstrap, Source packet, Generated repository, Pointer skill, Template upgrade, Pin move, and the shared tool words (Check command, Hosted check, Gate, Recorded hit, Refusal, Repair, Doctor, Lint rule, Changeset) | [GLOSSARY.md in bun-typescript-template](https://github.com/nathanvale/bun-typescript-template/blob/main/GLOSSARY.md) |
| Command Contract 3 | The frozen CLI contract words: Application CLI, Command, Command identity, Command route, Station, Cause code, Envelope, Effect class, Inspect, Changing command, Outcome, Transaction state, Guidance, Next step and Handoff | [CLI kernel authority](https://github.com/nathanvale/agent-cli-kernel/blob/main/docs/agents/cli-kernel.md) |
| Design words | Module, Interface, Seam and Adapter, with Implementation, Depth, Leverage and Locality | The `codebase-design` skill, under "Glossary" in its `SKILL.md` |
| A consumer wiki | Its own families, its wiki rules, and the tools only it uses. This repository names no consumer wiki and defines none of its words | That wiki's own glossary |

How the contexts relate:

- **Ingestion → Relationship**: the chapter plan reads eligible items through record resolution; a reflection is an ingested item, and its refers-to span uses the relationship context's local days.
- **Relationship → Ingestion**: none. The relationship capability needs no ingestion, though it keeps its block entries in the item store, which [GLOSSARY.md](GLOSSARY.md) owns; only the chapter plan needs both capabilities.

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
- **Consumer guard** checks a consumer wiki's install. The **Link guard** answers for cross-note links. The **Agent guard** refuses an agent's direct write or commit to a note or the weekly log.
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
- **Open loop** is an unresolved matter between the owner and the person, shown at the end of the brief. An **Open row** is a `next-time`, `commitment`, `plan`, `booking`, or `care` weekly log row not yet closed by `done` or withdrawn by `correction`.
- The **Relationship** heading (`## Relationship`) is the command-written section of a record. A **Relationship type** (in `relationship_types`) is how the person relates to the owner.
- A **Lens** is an archetype's book source (book, author and optional grounding line). A **Relational angle** is a way of reading a chapter's evidence from the wiki skill's relationships page.
- **Generated block** is rebuilt mechanically (`The story so far`, `Coming up`). **Approved chapter** is drafted, audited, approved, and kept verbatim.
- **View check** rebuilds a generated block from its `read` cursor (`view`, `view-differs`). **Seal check** verifies a block's hash (`seal`).
- **Rescue** saves a hand edit via `brief refresh --rescue` (`owner-note`). **Capture** stores an explicit reflection via `reflection add`.

A consumer wiki pointing here stops defining these words itself.

## Names in code

Files, folders, exported symbols, routes, causes and test titles use the owning glossary term's words in order. Words on `_Avoid_` are never used for that term; the same word stays free for another term that owns it (such as `template` in `FamilyTemplate`). Ingestion terms live in [docs/ingestion/GLOSSARY.md#names-in-code](docs/ingestion/GLOSSARY.md#names-in-code), item store terms live in [docs/item-store/GLOSSARY.md#names-in-code](docs/item-store/GLOSSARY.md#names-in-code), relationship terms live in [docs/relationship/GLOSSARY.md#names-in-code](docs/relationship/GLOSSARY.md#names-in-code), relationship archetype terms live in [docs/relationship/archetypes/GLOSSARY.md#names-in-code](docs/relationship/archetypes/GLOSSARY.md#names-in-code), relationship link and privacy ceiling terms live in [docs/relationship/links/GLOSSARY.md#names-in-code](docs/relationship/links/GLOSSARY.md#names-in-code), relationship capture and weekly check-in terms live in [docs/relationship/capture/GLOSSARY.md#names-in-code](docs/relationship/capture/GLOSSARY.md#names-in-code), and relationship generated block terms live in [docs/relationship/generated-blocks/GLOSSARY.md#names-in-code](docs/relationship/generated-blocks/GLOSSARY.md#names-in-code).

| Term | Folder or file | Symbols, routes and causes |
| --- | --- | --- |
| Note check | `src/note/` | routes `note check`, `note create`, `note file`, `noteCheckFor`, `noteCreateFor`, `noteFileFor`, `DOMAIN_NOTES_*`, `DOMAIN_NOTE_CREATE_*`, `DOMAIN_NOTE_FILE_*` |
| Consumer guard | `src/consumer-guard/` | `installFindings` |
| Install finding | inside `src/consumer-guard/` | type `InstallFinding`, kind `nested-kernel` |
| Wiki skill | `skills/wiki/` | skill name `wiki` |
| Shipped pointer | `skills/wiki/pointer/` |  |
| Maintainer skill | `.agents/skills/` | never under `skills/` |
| Note contract | `src/note-contract/`, `src/note-contract/header/rules.ts` | `BaseField`, `baseFieldFindings`, `headerContractFindings`, kinds `created-missing`, `header-field-invalid` |
| Note name | `src/note-name/` | routes `note-name plan`, `note-name apply`, `noteNameFindings`, `crossRecordNoteNameFindings`, `noteNameByteLimit`, `checkNoteNameBytes`, type `NoteNameBytesOutcome`, kinds `name-mismatch`, `note-in-subfolder`, `shared-note-name`, `replaced-by-unresolved` |
| Record ID | `src/note-name/rules.ts`, `src/note-name/record-id.ts` | `recordIdFromTitle`, `checkRecordId`, types `RecordIdOutcome`, `RecordIdRefusalKind`, `RecordIdCheckOutcome` on `./note-name` |
| Family table | `src/family-table/`, with the reader in `src/shared/family-table.ts` | `FamilyTable`, `FamilyField`, `readFamilyTable` |
| Table setting | `src/family-table/settings/` | `TableSettings`, `tableSettingKeys`, `checkTableSettings` |
| Record family | `src/family/` | routes `family check`, `family drift`, `family list`, `family render` |
| Record check | inside `src/family/` | `checkNote`, `Finding` |
| Variant | `src/family-table/` (`src/family-table/variants/rules.ts`, `src/family-table/rules.ts`) and `src/family/` (`src/family/rules.ts`) | types `Variant`, `VariantHeading` and keys `variants`, `afterVariants` (`src/family-table/`); variant check and kinds `variant-missing`, `variant-not-installed` (`src/family/`) |
| Contacts capability | `src/contacts/` | capability name `contacts` |
| Contact adapter | `src/contacts/adapters/` | one file per adapter prefix; type `ContactAdapter` |
| Resolution | inside `src/contacts/` | type `Resolution`: `found`, `missing`, `unavailable` |
| Header fields | inside `src/shared/`, `src/note-surface/obsidian-header*.ts` | `headerFields` on a note |
| Public surface | `recorded-surface.json` |  |
| Shipped content | `tests/shipped-content.test.ts` |  |
| Example | `examples/` | route `family example`, `data.entry` |
| Saved view | `examples/saved-views/` | files `*.base` |
| Contact value | `src/contact-values/rules.ts` | `contactValues`, types `ContactValue`, `ContactValueKind`, `ContactValueOptions` on `./notes`; batch finding kind `contact-value` |
| Adapter prefix | `src/contact-values/rules.ts` | option `adapterPrefixes` on `ContactValueOptions` (`./notes`) |
| Relationship capability |  | option `relationship`; check name `relationship` |
| Local day | `src/shared/local-day/rules.ts` | `LocalDay`, `TimeZoneName`, `isLocalDay`, `isTimeZoneName`, `parseLocalDay`, `parseTimeZoneName`; `localDayOf`, `firstInstantOfLocalDay` on `./notes` |
| Wiki calendar, Declared time zone | `src/shared/calendar/rules.ts` | `WikiCalendar`, `DeclaredCalendar`, `DefaultUtcCalendar`, `Calendars`, `CalendarRead`, `CalendarSettings`, `assertCalendars`, option `calendar` on `WikiCoreOptions` |
| Label word, Tone word, Health word | `examples/relationship/label-words.json`, `examples/relationship/tone-words.json`, `examples/relationship/health-words.json` |  |
| Relationship type |  | person family field `relationship_types` |
| Chapter plan | `src/relationship/chapter-plan/` | route `chapter plan`; outputs `windowLabel`, `coverageGaps`, `readThrough`, `evidenceBasis`, `summaryStem`, `provenanceStem` |
| Draft audit | `src/relationship/draft-audit/` | `--draft` on `chapter plan`; `draft` (`status`, `findings`) |
| Section writer | `src/relationship/chapter-apply/` | route `chapter apply`, `chapterApplyFor`, effect `relationship-section.write`, `DOMAIN_WIKI_WRITE_*` |
| Provenance line |  | draft line `provenance: <fields>`; kinds `provenance-missing`, `provenance-malformed`, `provenance-differs` |
| Provenance fields |  | fields `counted`, `claim evidence`; output `provenanceStem` |
| Note surface, Surface profile | `src/note-surface/rules.ts`, `src/note-section/section.ts`, `src/note-section/access.ts` | types `NoteSurface`, `NoteSurfaceFactory`, `SurfaceProfile`, `SurfaceRevision`, `NativeBlockHandle`, `PreparedPublication`, `PreparedFacts`, `PreparedSectionPublication`, `SurfaceMount`, `NoteContext`, `ObservedAppearance`, `ObservedBlock`, `SurfaceFinding`, `NoteLocation`, `NoteRead`, `SurfaceFault`, `ReadOptions`, `RecordListEntry`, `ReadOutcome`, `BlockAppearance`, `HeaderValue`, `HeaderFieldWrite`, `BlockReplacement`, `SectionEditEntry`, `PrepareInput` (with `missingSection`), `PrepareOutcome`, `PreflightOutcome`, `PublishRun`, `PublishOutcome`, `PublishSectionOutcome`, `RecordId`, `SectionHeading`, `BlockKey`, `PlainBlock`, `PrivacyLevel`, `EverydayPrivacyLevel`, `SectionAccess`, `SectionPublishRunInput`, `SectionRead`, `SectionReadOutcome`, `SectionWrite` (with `repairApprovedKeys`, `replaceBrokenSealKeys`); issuers `surfaceRevision`, `nativeBlockHandle`, `preparedPublication`; `sectionAccessFor` on `./commands`; `obsidianNoteSurface`, `readSection`, `publishSection`, `intentKeyFor` on `./notes`; check name `surface` |
| Callout | `src/note-surface/obsidian-callout.ts` | `renderCalloutBlock`, `readCallout`, type `CalloutRead`, appearance kind `callout` |
| Marked block, Block marker | `src/block-marker/rules.ts`, `src/block-marker/write/rules.ts` | `formatBlockMarkers`, `parseBlockMarker`, `readBlockMarkers`, `writeSectionBlocks`, types `BlockMarker...` |
| Pending publication | `src/note-surface/rules.ts`, `src/shared/item-store/blocks.ts` | type `PendingPublication`, `StoredPendingPublication`, table `pending_publications` |
| Saved name, Settle, Landed | `src/shared/section-settle.ts` | `landed`, `removeSavedFile` on `NoteSurface`; `settleFor` |
| Conformance kit, Note surface kit | `src/note-surface-kit/` | export entry `./note-surface-kit`, `memoryNoteSurface`, `noteSurfaceConformance`, types `MemoryNoteSurface`, `MemoryNoteSurfaceSeed`, `MemoryRecordSeed`, `MemoryRefusedRecordSeed`, `MemorySectionSeed`, `MemoryBlockSeed`, `MemoryBlockEdit`, `NoteSurfaceConformanceSubject`, `NoteSurfaceConformanceFixture`, `NoteSurfaceConformanceFinding`, `NoteSurfaceConformanceCheck`, `ConformanceExpectedRecord` |
| Connector kit | `src/connector-kit/` | export entry `./connector-kit`, `connectorConformance`, types `ConnectorConformanceSubject`, `ConnectorConformanceFinding`, `ConnectorConformanceCheck`, `ConnectorConformanceFindingKind`, `LaterConnectorConformanceFindingKind`, `ConnectorIdentityFixture`, `ReadIdentityOutcome` |
| Locator scheme, Opaque code, Original resolver | `src/ingestion/locator/rules.ts` | `opaqueCode`, `opaqueBytes`, types `OpaqueCode`, `OpaqueCodeOutcome`, `OpaqueBytesOutcome`, `OriginalAccess`, `OriginalOutcome`, `OriginalResolver` on `./ingestion`, source field `locator`, batch finding kind `locator-scheme` |
| Block entry | `src/note-surface/rules.ts`, `src/shared/item-store/blocks.ts` | types `BlockEntry`, `StoredBlockEntry`, table `block_entries` |
| Block entry state | `src/shared/item-store/blocks.ts` | type `StoredBlockEntryState`: `in-note`, `left-note`; column `state` on `block_entries`; field `leftNote` on `SectionRead` |
| Command-owned section | `src/note-surface/rules.ts`, `src/note-section/access.ts` | option `commandOwnedSections` on `WikiCoreOptions` and `SectionAccess` |
| Summary mismatch |  | kind `summary-mismatch` |
| Seal | `src/shared/section-seals.ts`, `src/relationship/weekly-log/seal/rules.ts`, `src/family/weekly-log-seal-check.ts` | `sealForSealedText`, `sealOfBlock`, field `sealedText` on `ObservedBlock`, `targetSealedTexts` on `PreparedFacts`; check name `seal`; kinds `seal-broken`, `seal-missing`, `seal-malformed` |
| Agent guard | `src/agent-guard/`, `examples/agent-guard/` | export entry `./agent-guard`, `editDecision`, `agentGuardRefusalMessage`, `agentGuardUnreadableRequestMessage`, `agentGuardMissingWikiRootMessage`, `agentHarnessMarkers`, `wikiCommandMarker` |

Rows without folders fix future names. Add new terms to [GLOSSARY.md](GLOSSARY.md) in the same pull request.
