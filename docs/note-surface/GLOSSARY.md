# Note surface

The note surface, sealed blocks, block entries, provenance and seals.

## Language

**Note surface**:
The place a wiki's notes live, behind one interface: Markdown files in a
repository, or a notes app reached through its own interface. Commands, rules
and checks read and write a note only through it, as blocks in plain form.
_Avoid_: backend, dialect, storage (locked storage is another thing); vault
(what Obsidian calls a wiki root)

**Surface profile**:
What a note surface says it can and cannot promise: whether a write lands all
at once, whether an approved block opens folded, the highest privacy level it
may hold, and whether it has a history to restore from.
_Avoid_: capabilities, feature flags

**Strictest note**:
A note at the strictest privacy level. It lives only in locked storage, never
on an everyday wiki's note surface, and an everyday wiki reaches it only
through a cross-note link.
_Avoid_: strictest entry, private entry; entry (unqualified: a block entry is
the item store's row)

**Sealed block**:
A heading and the lines under it that a command wrote, with a block entry
that holds its seal. A block with no block entry is hand-kept. See also Marked
block (the ingestion glossary).
_Avoid_: locked section, protected block, managed block, agent block

**Callout**:
An Obsidian callout block (`> [!type] ...`) that a command-owned block renders
as on the Obsidian note surface and unwraps back to plain form on read. It is
presentation only, inside the block markers.

**Block key**:
What names a block within its section: its heading text before its first
` · `, or the whole heading text when it has none, so a chapter keeps its key
from draft to approved and when its moment title is revised. A note surface
may keep its notes app's own identifier beside it, to find the block again.
_Avoid_: block ID (a notes app's), anchor

**Block entry**:
The item store's row for one sealed block: its block key, its seal, its
provenance fields, when it was written and by which route. An approved
chapter's also keeps its text, and every earlier version of it.
_Avoid_: block record (a record is a note), master copy, custody, sidecar,
hidden line; receipt (a push receipt is the item store's)

**Provenance fields**:
What a block entry says about how its block was written. A chapter's
say what the chapter was read from, each claim's evidence list and who
approved it, and its summary line must agree with them. No note carries them.
_Avoid_: metadata, YAML box, footer

**Provenance line**:
The last line of a block in a draft file, by which a drafter hands the block's
provenance fields to the command that writes it. The command stores the fields
and writes the block without the line; no note carries one.
_Avoid_: machine receipt, receipt (a push receipt is the item store's), hidden
line, footer

**Seal**:
The SHA-256 of a sealed block's text as its note surface holds it, kept in its
block entry. A block whose text no longer matches its seal was changed outside
a command. See also Row seal (the relationship archetypes glossary) for a
weekly log row's chained seal.
_Avoid_: fingerprint (that is the hash of whole content: a note's, an item's
or a batch's), signature (no key signs it), checksum, stamp, lock; drift (an
installed family template's)

## Names in code

| Term | Folder or file | Symbols, routes and causes |
| --- | --- | --- |
| Note surface, Surface profile | `src/note-surface/rules.ts`, `src/note-section/section.ts`, `src/note-section/access.ts` | types `NoteSurface`, `NoteSurfaceFactory`, `SurfaceProfile`, `SurfaceRevision`, `NativeBlockHandle`, `PreparedPublication`, `PreparedFacts`, `PreparedSectionPublication`, `SurfaceMount`, `NoteContext`, `ObservedAppearance`, `ObservedBlock`, `SurfaceFinding`, `NoteLocation`, `NoteRead`, `SurfaceFault`, `ReadOptions`, `RecordListEntry`, `ReadOutcome`, `BlockAppearance`, `HeaderValue`, `HeaderFieldWrite`, `BlockReplacement`, `SectionEditEntry`, `PrepareInput` (with `missingSection`), `PrepareOutcome`, `PreflightOutcome`, `PublishRun`, `PublishOutcome`, `PublishSectionOutcome`, `RecordId`, `SectionHeading`, `BlockKey`, `PlainBlock`, `PrivacyLevel`, `EverydayPrivacyLevel`, `SectionAccess`, `SectionPublishRunInput`, `SectionRead`, `SectionReadOutcome`, `SectionWrite` (with `repairApprovedKeys`, `replaceBrokenSealKeys`); issuers `surfaceRevision`, `nativeBlockHandle`, `preparedPublication`; `sectionAccessFor` on `./commands`; `obsidianNoteSurface`, `readSection`, `publishSection`, `intentKeyFor` on `./notes`; check name `surface` |
| Callout | `src/note-surface/obsidian-callout.ts` | `renderCalloutBlock`, `readCallout`, type `CalloutRead`, appearance kind `callout` |
| Block entry | `src/note-surface/rules.ts`, `src/shared/item-store/blocks.ts` | types `BlockEntry`, `StoredBlockEntry`, table `block_entries` |
| Block entry state | `src/shared/item-store/blocks.ts` | type `StoredBlockEntryState`: `in-note`, `left-note`; column `state` on `block_entries`; field `leftNote` on `SectionRead` |
| Command-owned section | `src/note-surface/rules.ts`, `src/note-section/access.ts` | option `commandOwnedSections` on `WikiCoreOptions` and `SectionAccess` |
| Seal | `src/shared/section-seals.ts`, `src/relationship/weekly-log/seal/rules.ts`, `src/family/weekly-log-seal-check.ts` | `sealForSealedText`, `sealOfBlock`, field `sealedText` on `ObservedBlock`, `targetSealedTexts` on `PreparedFacts`; check name `seal`; kinds `seal-broken`, `seal-missing`, `seal-malformed` |
