# Relationship chapter revisions

Chapter revisions, reopen requests, kept versions, and reconfirmation for the
relationship capability. Words that [GLOSSARY.md](../../../GLOSSARY.md) and
[docs/relationship/GLOSSARY.md](../GLOSSARY.md) own keep their meaning here.

## Language

### Revisions and reopening

**Chapter revision**:
A kind of approved **Chapter** that replaces an in-force approved chapter with a
new approved version through an open reopen request. Includes a new sealed
version approved at a closing with its revision date and reason; excludes draft
edits before approval and generated-block updates. _See also_ **Reopen
request**, **Kept version**, **Reconfirmation**, **Chapter**, **Through-line**,
**Approval**, **Seal**, **Item revision**.
_Avoid_: chapter edit, amendment, chapter update, patch

**Reopen request**:
A record of intent to revise one approved chapter, moving through lifecycle
states `proposed` (a proposed reopen recorded from an unauthorized hand edit,
allowed unattended, multiple per record, authorizing no draft), `open`
(owner-confirmed with a reason, at most one per record, authorizing a revision
draft), and `closed` (dismissed or completed). Includes approved chapters in the
note; excludes draft, hand-kept, and folded `left-note` chapters. _See also_
**Chapter revision**, **Seal**, **Rescue**, **Rhythm status**, **Morning line**.
_Avoid_: revision ticket, edit proposal, unlock

**Kept version**:
A kind of **Block entry** holding an earlier approved version (`1..N-1`) whole
in the item store after a chapter revision supersedes it, removed only by
erasure. Includes earlier superseded approved versions; excludes the in-force
version `N`, **Kept original**, folded `left-note` chapters, and unapproved
proposed lines on a reopen request. _See also_ **Chapter revision**, **Block
entry**, **Erasure**, **Kept original**, **Fold**.
_Avoid_: archive, chapter snapshot, backup, history row

**Reconfirmation**:
The owner's review of patterns that rested on a revised chapter so each is
confirmed again or dismissed. Includes affected `pattern-confirmed` weekly-log
rows and later approved chapters' `Pattern:` lines citing a revised chapter or
invalidated row; excludes `Standing facts` and `Plans` rows and editing later
approved chapters on disk. _See also_ **Chapter revision**, **Pattern
decision**, **Pattern line**, **Rhythm status**, **Morning line**.
_Avoid_: recheck, pattern audit, pattern refresh

## Names in code

| Term | Folder or file | Symbols, routes and causes |
| --- | --- | --- |
| Chapter revision | `src/shared/item-store/rules.ts`, `src/relationship/revisions/rules.ts`, `src/relationship/section/revision/rules.ts` | `ChapterKey`, `parseChapterKey`, `BlockSeal`, `BlockVersion`, `LogRowNumber`, `initialLogRowNumber`, `parseLogRowNumber`, `ApprovedBlockEntry`, `RevisionNoteBlockState`, `resolveApprovedChapterForRevision`, `ProvenanceRevision`, `SummaryRevision`, `ParsedRevisionReason`, `summaryMonthNames`, `monthNumberByName`, `formatSummaryRevisionTail`, `formatProvenanceRevisionTail`, `isSummaryRevisionPart`, `parseSummaryRevisionPart`, `isValidProvenanceRevisedValue`, `isValidProvenanceReplacesValue`, `parseProvenanceRevisionFields`, `isRevisionReasonLine`, `readChapterRevisionReasonLine` |
| Chapter revision | `src/relationship/chapter-plan/revision/rules.ts`, `src/relationship/chapter-plan/plain/revision/rules.ts`, `src/relationship/draft-audit/revision/rules.ts`, `src/relationship/chapter-plan.ts` | option `--revise`, `ChapterPlanMode`, `ChapterPlanRevisionContext`, `resolveChapterPlanRevision`, `chapterPlanRevisionPlainLines`, `RevisionAuditFindingKind`, `draftChapterKeyFor`, `draftChapterBlockOf`, `chapterModeAuditFindings`, fields `summaryRevisionTail`, `provenanceRevisionTail`, `revisionReason`, `originalApprovedDate`, `proposedLines`, findings `revision-unchanged`, `revision-reason`, `shape-revision-reason` |
| Chapter revision | `src/relationship/chapter-apply/revision/`, `src/relationship/chapter-apply/transaction.ts`, `src/relationship/chapter-apply/read-back.ts`, `src/relationship/chapter-apply.ts` | option `--revise` on `chapter apply`, `ChapterApplyInput`, `parseChapterApplyInput`, `ExpectedRevisionReadBack`, `ChapterRevisionState`, `chapterRevisionStateOf`, `revisionNoteStateRefusalText`, `isRevisionDraftLanded`, `planChapterRevisionSection`, `prepareChapterRevision`, `ReadyRevisionOutcome`, `CloseWrittenRevisionOutcome`, `UnchangedRevisionOutcome`, `RevisionPrepareOutcome`, `TransactionPreflightRefusal`, `preflightReadyRevision`, `preflightWrittenRevision`, `closeRevisionReopen`, `TransactionStepState`, `ChapterReopenStoreSeam` |
| Reopen request | `src/shared/item-store/reopen-requests/rules.ts`, `src/shared/item-store/reopen-requests.ts`, `src/shared/item-store/store-format.ts`, `src/shared/item-store/database.ts` | table `reopen_requests`, index `reopen_requests_one_open_per_record`, column `proposed_lines`, column `revised_after_log_row`, `ReopenReason`, `ProposedReopenLine`, `OperationId`, `IsoInstant`, `ReopenRequest`, `ProposedReopenRequest`, `OpenReopenRequest`, `ClosedReopenRequest`, `ClosedReopenResolution`, `reopenRequestRowSchema`, `parseReopenRequestRow`, `openReopenRequest`, `recordProposedReopenLines`, `closeReopenRequest`, `readReopenRequest`, `readOpenReopenRequestForRecord`, `readReopenRequestsForRecord`, `readAllReopenRequests`, `OpenReopenOutcome`, `RecordProposedLinesOutcome`, `CloseReopenOutcome`, `writingStoreTransaction` |
| Reopen request | `src/relationship/chapter-reopen/`, `src/commands/chapter-commands.ts` | folder `chapter-reopen`, route `chapter reopen`, options `--reference`, `--because-file`, `--from-edit`, `--dismiss`, `--unattended`, effect `reopen-request.write`, state kind `chapter-reopen`, `chapterReopenFor`, `ReopenCommandMode`, `ChapterReopenData`, `chapterReopenPlainDataSchema`, `parseReopenReason`, `reasonFileLimitBytes`, `ReopenReasonParseOutcome` |
| Reconfirmation | `src/relationship/revisions/reconfirmation/rules.ts`, `src/relationship/weekly-log/rules.ts`, `src/relationship/pattern/claim-audit/rules.ts` | folder `reconfirmation`, `PatternKindName`, `ClaimPosition`, `LaterChapterPatternReference`, `ReconfirmationItem`, `RevisedChapterReference`, `reconfirmationItemsFor`, `maxLogRowNumberOf`, `ConfirmedPatternRowStatus`, field `reconfirm`, `needsOwner.reconfirmations`, `needsOwner.proposedReopens` |
