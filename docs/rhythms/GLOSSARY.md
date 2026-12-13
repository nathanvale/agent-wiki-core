# Rhythms

The owner's working rhythms with the wiki: the nightly run, unattended mode,
rhythm status and the morning line.

## Language

**Rhythm**:
One of the three recurring times the wiki's work is done: nightly (the nightly
run, which needs no owner), weekly (the weekly check-in) and by chapter (the
closing, on each record's own day set by its chapter length). The owner's
working rhythm with the wiki, never a relationship's own rhythm. Capture has no
time and is not a rhythm.
_Avoid_: routine, ritual; cadence (a chapter's length is Chapter length); schedule (the consumer's)

**Nightly order**:
The core's stated sequence of mounted routes that a nightly run follows, each
safe to run again and none supplying the owner's approval. Its steps include
the nightly writer, when mounted.
_Avoid_: nightly pipeline, playbook; schedule (the consumer's)

**Nightly run**:
One run of the nightly order by the consumer, in unattended mode, safe to run
again whole after a stop. A row it appends is an ordinary log row
([ADR 0020](../adr/0020-rows-a-nightly-run-adds-carry-no-mark.md)).
_Avoid_: night run, unattended run, nightly job, cron; batch run (a batch is pushed evidence); proposed row, night row (its rows are ordinary log rows)

**Unattended mode**:
A run in which no owner will answer. The `--unattended` option or the
`WIKI_UNATTENDED` environment variable sets it; a child process inherits the
variable unless its environment is replaced, so the nightly order passes it to
every child explicitly. A changing route then refuses each step that needs the
owner, and the draft audit reports rows that would need one; it never lets a
route do more, and on a route with nothing owner-only it changes nothing. It
guards an honest script, not against a process that clears its own
environment (ADR 0020).
_Avoid_: headless, auto mode, assume yes, yes flag, no-input; non-interactive (the kernel's Interactive run is about terminals); batch mode (a batch is pushed evidence)

**Rhythm status**:
What each rhythm owes today, read without the wiki lock and never failing on a
store: today's records, briefs rebuilt today and out-of-date briefs, uncited
items, the weekly check-in, chapters to close, what needs the owner, and every
rhythm problem, ending in the morning line. A brief here means a record's
generated blocks, both `The story so far` and `Coming up`. Not Tool status and
not a record's Status.
_Avoid_: daily status, health report; dashboard (the People dashboard shows people); status (unqualified: a record's, or the tool's)

**Rhythm problem**:
One thing rhythm status lists that would refuse a commit or a later command: a
store condition, an unfinished case from the state report, or a finding of
`family check`. Each keeps its own detail and adds a problem line that names
people only by note title. A finding is one source of a rhythm problem, not a
synonym.
_Avoid_: system health, issue, warning; alert (the consumer's notice that no morning line arrived); summary (a base field); problem (unqualified: a finding's code word)

**Missed night**:
A rhythm problem rhythm status raises when the item store's newest push
receipt arrived more than 36 hours before the run's clock, so a nightly run
probably did not push. An empty store or a recent push with nothing new raises
none.
_Avoid_: stale store, overdue push; skipped night (a skipped week is the check-in's)

**Morning line**:
The one line rhythm status builds for the owner from its lists, problems first,
naming people only by note title and never by an identifier. It is printed on
every run; morning is when the owner reads it, not when it is made.
_Avoid_: morning summary, briefs updated; notification (the consumer's delivery); digest (a hash is a fingerprint); summary (a base field)

## Names in code

A problem line is at most 120 characters (`problemLineLimit`) and the morning
line at most 200 (`morningLineLimit`). The opposite of `unattended` is the tag
`attended`; the words "owner present" appear only in the repair text. Data says
`needsOwner` where the morning line says "Needs you".

| Term | Folder or file | Symbols, routes and causes |
| --- | --- | --- |
| Unattended mode | `src/shared/unattended/rules.ts`, `src/shared/unattended/causes.ts`, `src/shared/unattended/stations.ts` | folder `unattended`, option `--unattended`, environment variable `WIKI_UNATTENDED`, cause `DOMAIN_OWNER_REQUIRED`, `UnattendedMode` with tags `attended` and `unattended`, `unattendedEnvironmentVariable`, `unattendedModeOf`, `unattendedOption`, `unattendedCauses`, `ownerRequiredRepair`, `ownerRequiredRefusal`, `ownerRequiredStation`, `ownerRequiredAnswer`, `OwnerRequiredAnswer` |
| Unattended mode | `src/relationship/chapter-apply/unattended.ts`, `src/relationship/reflection/unattended.ts`, `src/relationship/brief-refresh/unattended.ts`, `src/relationship/chapter-reopen/` | `chapterApplyOwnerRequired`, `reflectionAddOwnerRequired`, `briefRefreshOwnerRequired`; option `--unattended` on `chapter apply`, `chapter reopen`, `reflection add`, `brief refresh`, `weekly-log apply` and `weekly-log plan` (where it requires `--draft`); cause `DOMAIN_OWNER_REQUIRED` on `chapter apply --draft`, `chapter reopen` `--because-file` / `--dismiss`, `reflection add` and `brief refresh --rescue` |
| Unattended mode | `src/relationship/weekly-log/plan/draft-audit/unattended/rules.ts` | folder `unattended`, `unattendedRowFindings`, `UnattendedRowFinding`, `UnattendedRowFindingKind` with kinds `owner-kind-unattended`, `next-time-unattended` and `pushed-evidence-missing`, `excludedSources` |
| Unattended mode | `src/ingestion/push-mode/rules.ts` | folder `push-mode`, `PushMode` with tags `batch`, `erase` and `resume-erase`, `pushModeOf`, `ownerRequiredFor`, `ownWordsBatchNeedsOwner`, `refusedSource`, prepared batch kind `owner-required` |
| Rhythm status | `src/relationship/rhythm-status.ts`, `src/relationship/rhythm-status/rules.ts`, `src/relationship/rhythm-status/read.ts`, `src/relationship/rhythm-status/records.ts`, `src/relationship/rhythm-status/record-lists.ts` | route `rhythm status`, `rhythmStatusFor`, `readRhythmStatus`, `readRhythmRecords`, `RhythmRecordsOptions`, `RhythmRecordsAnswer` (`read`, `store-refused`, `refused`), `RhythmRun`, `RhythmRecordLists`, `RhythmStatusLists`, `RhythmStatusData`, `rhythmStatusListsOf`, `rhythmStatusReplyOf`, `rhythmPlainLines`, `StoreGated` (`read`, `unreadable`), `noteTitleOf`, `recordTitleOf`, `RecordCount`, `briefOutOfDateOf`, `chapterToCloseOf`, `checkInOf`, `ownerCountsOf`, `needsOwnerOf`; fields `today`, `briefs` (`rebuiltToday`, `outOfDate`), `uncited`, `checkIn` (`week`, `done`), `chapters` (`dueOn`), `needsOwner`, `pendingSuggestions`, `problems`, `morningLine` |
| Rhythm problem | `src/relationship/rhythm-status/rules.ts` | `RhythmProblem` on `raisedBy` (`store`, `state-report`, `family-check`, `rhythm-status`; a read `rhythm status` makes that is refused gives check `refused`, kind `refused` or `record-refused`), `problemLineLimit`, `problemLineOf`, `storeProblemLines`, `stateReportLines`, `familyCheckLines`, `storeProblemOf`, `storeRefusalKindOf`, `stateReportProblemsOf`, `familyCheckProblemsOf`, `missedNightAgeMilliseconds`, `missedNightProblemsOf`, `LatestPushRead` (`none`, `pushed`), kinds `no-recent-push` and `morning-line-over-limit` |
| Rhythm problem | `src/family/check-read.ts`, `src/family/check-read/rules.ts`, `src/commands/mount.ts` | folder `check-read`, `readFamilyFindings`, `runFamilyCheck`, `FamilyCheckRun`, `FamilyCheckCommandOptions`, `FamilyFindingsRead` (`findings`, `store-refused`, `refused`), `FamilyStoreUse` (`open`, `closed`), `familyCheckOptionsFor` |
| Morning line | `src/relationship/rhythm-status/morning-line/rules.ts` | folder `morning-line`, `morningLineLimit`, `morningLineSchema`, `MorningLine`, `MorningLineAnswer` (`built`, `over-limit`), `morningLineAnswerOf`, `morningLineOf`, `morningLineFallback`, `morningLineWords`, `MorningLineLists`, `NeedsOwner` (`suggestions`, `dueNextTimeNotes`, `staleFacts`, `reconfirmations`, `proposedReopens`), `needsOwnerWords` |
| Nightly order | `examples/nightly-run/nightly-run.ts`, `examples/nightly-run/nightly-order.ts`, `examples/nightly-run/README.md` | folder `nightly-run`, `runNightlyOrder`, `NightlyRunReport` (`finished`, `stopped`), `nightlyOrderOf`, `NightlyContext`, `NightlyStep` (`self-test`, `push`, `read-uncited`, `append`, `refresh`, `check`, `morning-line`), `NightlyStepRun`, `StepEnd` (`go-on`, `ends`), `DraftRows` (answers `drafted`, `nothing-to-draft`) |
| Nightly order | `examples/nightly-run/process-group.ts`, `examples/nightly-run/step-answer.ts` | `runChild`, `ChildEnd` (`stderrTruncated`), `CurrentChild`, `Settled`, `settledUnlessAborted`, `signalGroup`; `ChildAnswer`, `StepOutcome` (`completed`, `needs-owner`, `refused`, `stopped`, `timed-out`, `no-answer`), `outcomeOfEnd`, `uncitedReadOf`, `ownerRequiredCause` |
| Nightly run | `tests/nightly-run-example.test.ts`, `tests/nightly-run-retry.test.ts`, `tests/nightly-run-stop.test.ts`, `tests/support/nightly-run.ts`, `tests/fixtures/nightly-run-fixture.ts`, `tests/fixtures/full-output-cli.ts` | `nightlyRunFixture`, `NightlyRunFixture`, `runNightlyFixture`, `nightlyChildrenPerRun`, `nightlyBatchFiles`, `chatBatchFile`, `calendarBatchFile`, `calendarItems`, `nightlyEndState`, `nightlyDraftRows`, `fileAppears`, `namedThingsIn`, `storeRowsOf`, `logTextOf`, `wikiBytesOf`, `notePathOf`, `stepsOf`, `childrenLeft`, `runFoldersLeft`, `fullOutputBytes`; CLI modes `slow-refresh`, `killed-refresh`, `exit-130-refresh`, `lingering-refresh`, `escape-push`, `malformed-uncited`, `negative-count-uncited`, `fraction-count-uncited`, `empty-uncited`, `null-uncited`, `success-self-test`, `graceful-group-refresh`, `full-stderr-answer`, `short-stderr-answer`; draft mode `hang-slow-start`; fixture variable `FIXTURE_DROP_UNATTENDED`; `signal` on a started process |
| Rhythm | `skills/wiki/references/rhythms.md`, `tests/wiki-skill-rhythms.test.ts` | page `rhythms` |
