# Relationship generated blocks

Generated blocks, rescue, view check, birthday rows, and the `owner-note` log
kind for the relationship capability.

## Language

### Generated blocks and view check

**Generated block**:
A block in the relationship section rebuilt mechanically from the weekly log,
the item store, the composed archetype, optional contact birthdays, and the
clock, with no model and no draft: `The story so far` (or the family's
configured brief heading) and `Coming up`. A generated block is sealed with a
`read` cursor in its block entry so `family check` can rebuild and compare it
deterministically, and deleting both blocks and rebuilding leaves approved
chapters untouched. See also Rescue, View check, Sealed block and Block entry.
_Avoid_: view, dynamic block, auto block, computed section

**Rescue**:
Preserving the owner's hand-edited lines from a generated block whose seal no
longer verifies during `brief refresh --rescue`. Rescue stores the kept lines as
one captured reflection with a deterministic capture ID, appends one
`owner-note` weekly-log row citing that reflection, and then rebuilds the
generated block so nothing the owner wrote is lost. See also Generated block,
Capture and `owner-note`.
_Avoid_: salvage, recovery, migration, keep-edit

**View check**:
The `family check` check (wire check name `view`, finding kind `view-differs`;
and `chapter plan --draft` finding kind `view-drafted`) that rebuilds each
in-force generated block from the `read` cursor and timestamp recorded in its
block entry and compares plain form and `claim evidence` map while leaving
birthday rows aside. A broken seal, missing in-force generated block, or missing
cited log row reports `view-differs` without duplicating a `seal` finding; a
legacy sealed brief without a `ReadThroughState` or a hand-kept block with no block
entry produces zero findings. See also Generated block and Seal.
_Avoid_: view, diff check, staleness check, drift check

**Birthday**:
An upcoming contact birthday occurrence within 30 local days of the build date,
supplied at rebuild time by the optional `birthdays` reader on
`RelationshipSettings`, listed in `Coming up` with `What` set to `Birthday` and
citation `contact <source>`, and never stored in note front matter or
`Standing facts`. See also Generated block and Contact source.
_Avoid_: birth date field, dob, anniversary row

**`owner-note`**:
A core weekly-log kind (`ownerKind: false`, `requiresRefs: false`,
`labelRule: "checked"`, not openable) written only by `brief refresh --rescue`
to cite the captured reflection that preserved an owner's hand edit to a
generated block. Suggestions and `weekly-log plan --draft` reject `owner-note`,
while `family check` accepts stored `owner-note` rows. See also Rescue and Log
kind.
_Avoid_: rescued-note, hand-edit-row, manual-note

## Kind registry

This core log kind extends the log kind registry for generated-block rescue.

| Log kind | Meaning |
| --- | --- |
| `owner-note` | A rescued hand edit to a generated block, written only by `brief refresh --rescue` and citing the captured reflection. |

## Names in code

| Term | Folder or file | Symbols, routes and causes |
| --- | --- | --- |
| Generated block | `src/shared/generated-blocks/rules.ts` | `StoreArrival`, `ContactSourceName`, `parseStoreArrival`, `parseContactSourceName`, `emptyNextCueLine` |
| Generated block | `src/relationship/generated-blocks/rules.ts`, `src/relationship/generated-blocks/format/rules.ts`, `src/relationship/generated-blocks/match/rules.ts` | folder `generated-blocks`, `buildGeneratedBlocks`, `generatedBlockMatch`, `comingUpHeading`, `formatBriefText`, `formatComingUpCell`, `formatNextLine`, `formatComingUpTable` |
| Generated block | `src/relationship/section/rules.ts`, `src/relationship/shape/rules.ts`, `src/relationship/shape/coming-up/rules.ts`, `src/relationship/shape/items/rules.ts` | `ParsedComingUpBlock`, `ParsedComingUpRow`, `comingUpShapeFindings`, `parseComingUpBlock`, `itemShapeFindings` |
| Generated block | `src/relationship/section/provenance/read-through/rules.ts` | `ReadThroughState`, `ReadThroughLogRow`, `ParsedReadField`, `parseReadField`, `formatReadThrough` |
| Birthday | `src/relationship/settings/rules.ts`, `src/relationship/section/claim-evidence/rules.ts`, `src/relationship/generated-blocks/birthdays.ts`, `src/relationship/generated-blocks/rules.ts` | setting `birthdays`, evidence entry kind `contact`, `readBirthdaysForRecord`, `birthdays-unavailable`, `BirthdayEntry`, `BirthdaysReadOutcome` |
| View check | `src/family/rules.ts`, `src/family/view-check.ts`, `src/family/surface-section-check.ts`, `src/family/section-finding-line.ts`, `src/relationship/draft-audit/generated/rules.ts`, `src/relationship/chapter-apply/generated/rules.ts`, `src/relationship/chapter-apply/generated/prepare.ts`, `src/relationship/chapter-apply/generated/chapter-links/rules.ts`, `src/relationship/section/unmarked/rules.ts` | check name `view`, finding kinds `view-differs` and `view-drafted`, `viewFindingsForRecord`, `readViewCheckContext`, `formatSectionFindingLine`, `sectionSealRuleLine`, `skipGeneratedBlockKeys`, `isGeneratedBlockHeading`, `draftGeneratedBlockFindings`, `extractNoteGeneratedBlocks`, `approvedSectionFromSpliced`, `SplicedDraftBlock`, `ViewFinding`, `GeneratedBlocksApplyPlan`, `FormatFindingLine`, `buildMinuteOf`, `hasDraftGeneratedBlock`, `sectionWithoutGeneratedBlocks`, `planGeneratedBlocksForApply`, `withGeneratedBlocksPlan`, `prepareGeneratedBlocksPlan`, `hasBlockingSealFindings`, `auditDraftForApply`, `GeneratedBlockApplyState`, `preservedHandEditedKeys`, `chapterLinksOf`, `withoutUnmarkedBlocks` |
| View check | `src/shared/item-store/read-through.ts`, `src/shared/item-store/rules.ts` | `readStoreItemsThrough`, `StoreReadThroughOutcome`, `StoreReadThroughItem` |
| `owner-note` | `src/relationship/weekly-log/rules.ts`, `src/relationship/weekly-log/kind-rules/rules.ts`, `src/relationship/weekly-log/plan/draft-audit/rules.ts`, `src/relationship/pattern/decisions/rules.ts`, `src/relationship/fact-tables/plan/rules.ts` | core log kind `owner-note` |
