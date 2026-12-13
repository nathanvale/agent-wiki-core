import { expect } from "bun:test";
import { detectorSpansFor } from "../../src/relationship/pattern/decisions/rules.ts";
import { reconfirmationItemsFor } from "../../src/relationship/revisions/reconfirmation/rules.ts";
import { parseRelationshipSection } from "../../src/relationship/section/rules.ts";
import {
  type WeeklyLogRow,
  parseLogRowId,
  parseLogRowSummaryText,
  parseWeeklyLogRelativePath,
} from "../../src/relationship/weekly-log/rules.ts";
import {
  type ReopenRequest,
  parseIsoInstant,
  parseOperationId,
  parseReopenReasonBrand,
} from "../../src/shared/item-store/reopen-requests/rules.ts";
import {
  parseBlockSeal,
  parseChapterKey,
  parseLogRowNumber,
} from "../../src/shared/item-store/rules.ts";
import {
  parseLocalDay,
  parseLogWeek,
  parseWeeklyLogFileKey,
} from "../../src/shared/local-day/rules.ts";
import { fixtureWiki } from "../fixtures/consumer.ts";
import {
  buildDraftWithFrontMatter,
  runChapterApplyInProcess,
  setupCleanFirstChapterWiki,
} from "./chapter-apply.ts";
import {
  runChapterReopenInProcess,
  writeReasonFile,
} from "./chapter-reopen.ts";
import {
  sectionForChapter,
  seedRevisedChapterAndClosedRequest,
} from "./chapter-revision.ts";
import {
  buildChapterBlock,
  readPlanStems,
  writeDraftFile,
} from "./draft-audit.ts";
import { storePathIn } from "./ingestion-wiki.ts";
import { defaultCombinedRelationshipSettings } from "./relationship.ts";
import { writeOpenRowsLogFile } from "./weekly-log-open-rows.ts";

export const revisionReconfirmClock = "2026-06-10T12:00:00Z";
export const revisionReconfirmDay = "2026-06-10";
const revisionReconfirmReason = "Late reflection clarified the November visit.";
export const revisionReconfirmThroughLine =
  "Ada is a friend from the allotment who shared soup and seeds.";

const revisionSightingNov =
  "L1\t2025-11-10\t2025-W46\tperson_ada\tcare\tBrought soup after frost.\t-\tchat:1\t-\t-\tnormal\t-";
const revisionSightingDec =
  "L2\t2025-12-10\t2025-W50\tperson_ada\tcare\tChecked in after flu.\t-\tchat:1\t-\t-\tnormal\t-";
export const revisionConfirmedSameDayL3 =
  "L3\t2026-06-10\t2026-W24\tperson_ada\tpattern-confirmed\tOwner confirmed care pattern.\t-\tchapter 2025-11\tL1, L2\t-\tnormal\t-";
export const revisionConfirmedPriorDayL3 =
  "L3\t2026-06-09\t2026-W24\tperson_ada\tpattern-confirmed\tOwner confirmed care pattern.\t-\tchapter 2025-11\tL1, L2\t-\tnormal\t-";
export const revisionConfirmedViaSpanL3 =
  "L3\t2026-06-10\t2026-W24\tperson_ada\tpattern-confirmed\tOwner confirmed care pattern.\t-\tchat:1\tL1, L2\t-\tnormal\t-";

export async function setupSeededRevisionReconfirmFixture(
  options: {
    readonly revisedAfterLogRow?: number;
    readonly confirmedRow?: string;
    readonly patternInThirdChapter?: boolean;
  } = {},
) {
  const revisedAfterLogRow = options.revisedAfterLogRow ?? 3;
  const confirmedRow = options.confirmedRow ?? revisionConfirmedSameDayL3;
  const patternInThirdChapter = options.patternInThirdChapter === true;
  const first = await setupCleanFirstChapterWiki();
  const appliedFirst = await runChapterApplyInProcess(
    first.cli,
    first.wiki,
    first.draftPath,
  );
  expect(appliedFirst.exitCode, appliedFirst.envelope.message).toBe(0);

  writeOpenRowsLogFile(first.wiki, "2025.tsv", [
    revisionSightingNov,
    revisionSightingDec,
  ]);
  writeOpenRowsLogFile(first.wiki, "2026.tsv", [confirmedRow]);

  const decStems = await readPlanStems(first.cli, first.wiki);
  const v1PlainBlock = [
    `### ${first.stems.chapterKey} November · Seedlings planted`,
    `${first.stems.summaryStem} · approved by Ada`,
    "",
    "- Observed: We traded tomato seedlings on Saturday morning.",
  ].join("\n");
  const decClaim = patternInThirdChapter
    ? "- Observed: Checked in after winter flu."
    : "- Pattern: Ada regularly checks in with practical help during cold snaps. Owner confirmed 2026-05-15.";
  const decEvidence = patternInThirdChapter
    ? "chat:1"
    : "chapter 2025-11, chapter 2025-12, log L3";
  const decPlainBlock = [
    `### ${decStems.chapterKey} December · Winter care`,
    `${decStems.summaryStem} · approved by Ada`,
    "",
    decClaim,
  ].join("\n");
  const decDraftBlock = buildChapterBlock({
    heading: `${decStems.chapterKey} December · Winter care`,
    summaryLine: `${decStems.summaryStem} · approved by Ada`,
    claims: [decClaim],
    provenanceLine: `${decStems.provenanceStem}; claim evidence 1: ${decEvidence}; approved ${first.closingDay} by Ada`,
  });
  const decDraftPath = writeDraftFile(
    buildDraftWithFrontMatter(revisionReconfirmThroughLine, [
      decDraftBlock,
      v1PlainBlock,
    ]),
  );
  const appliedDec = await runChapterApplyInProcess(
    first.cli,
    first.wiki,
    decDraftPath,
  );
  expect(appliedDec.exitCode, appliedDec.envelope.message).toBe(0);

  if (patternInThirdChapter) {
    const janStems = await readPlanStems(first.cli, first.wiki);
    const janDraftBlock = buildChapterBlock({
      heading: `${janStems.chapterKey} January · Winter pattern`,
      summaryLine: `${janStems.summaryStem} · approved by Ada`,
      claims: [
        "- Pattern: Ada regularly checks in with practical help during cold snaps. Owner confirmed 2026-05-15.",
      ],
      provenanceLine: `${janStems.provenanceStem}; claim evidence 1: chapter 2025-12, chapter 2026-01, log L3; approved ${first.closingDay} by Ada`,
    });
    const janDraftPath = writeDraftFile(
      buildDraftWithFrontMatter(revisionReconfirmThroughLine, [
        janDraftBlock,
        decPlainBlock,
        v1PlainBlock,
      ]),
    );
    const appliedJan = await runChapterApplyInProcess(
      first.cli,
      first.wiki,
      janDraftPath,
    );
    expect(appliedJan.exitCode, appliedJan.envelope.message).toBe(0);
  }

  const cli = fixtureWiki({
    environment: { XDG_STATE_HOME: first.stateHome },
    ingestion: true,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: "monthly",
      clock: () => new Date(revisionReconfirmClock),
    },
  });
  const reasonPath = writeReasonFile(first.wiki, revisionReconfirmReason);
  const opened = await runChapterReopenInProcess(cli, [
    "--wiki",
    first.wiki,
    "--record",
    "person_ada",
    "--reference",
    "2025-11",
    "--because-file",
    reasonPath,
  ]);
  expect(opened.exitCode, opened.envelope.message).toBe(0);

  const storePath = storePathIn(first.stateHome);
  seedRevisedChapterAndClosedRequest({
    storePath,
    notePath: first.notePath,
    revisionDay: revisionReconfirmDay,
    revisionReason: revisionReconfirmReason,
    revisedAfterLogRow,
  });
  return {
    wiki: first.wiki,
    stateHome: first.stateHome,
    notePath: first.notePath,
    storePath,
    cli,
    decPlainBlock,
    v2PlainBlock: [
      "### 2025-11 November · Seed swap clarified",
      `${first.stems.summaryStem} · approved by Ada · revised 10 Jun 2026`,
      `Revised because: ${revisionReconfirmReason}`,
      "",
      "- Observed: Traded heirloom tomato seedlings after market.",
    ].join("\n"),
  };
}

function mustBrand<T>(value: T | null, label: string): T {
  if (value === null) throw new Error(`Expected valid ${label}`);
  return value;
}

export function evaluateDirectRowReconfirmation(input: {
  readonly confirmedRowId: string;
  readonly confirmedRowDate: string;
  readonly revisedAfterLogRow: number;
}) {
  const v1Seal = `v1:sha256:${"a".repeat(64)}`;
  const stem =
    "counted 1 text; written episodes 1; other episodes 0; reflections 0; coverage gaps none; read-through 1";
  const novSection = sectionForChapter({
    heading: "2025-11 November · Seed swap clarified",
    summaryLine:
      "1 Nov to 30 Nov 2025 · 1 text · no gaps · approved by Ada · revised 10 Jun 2026",
    afterSummaryLines: [`Revised because: ${revisionReconfirmReason}`],
    provenanceFields: `window 2025-11-01 to 2025-11-30 Europe/Lisbon; ${stem}; evidence basis v2:sha256:${"b".repeat(64)}; claim evidence 1: chat:1; approved 2026-05-15 by Ada; revised ${revisionReconfirmDay}; replaces ${v1Seal}`,
    version: 2,
  });
  const decSection = sectionForChapter({
    heading: "2025-12 December · Winter care",
    summaryLine: "1 Dec to 31 Dec 2025 · 1 text · no gaps · approved by Ada",
    claims: [
      "- Pattern: Practical help continues across winter. Owner confirmed 2026-05-15.",
    ],
    provenanceFields: `window 2025-12-01 to 2025-12-31 Europe/Lisbon; ${stem}; evidence basis v2:sha256:${"c".repeat(64)}; claim evidence 1: chapter 2025-11, chapter 2025-12, log ${input.confirmedRowId}; approved 2026-05-15 by Ada`,
    version: 1,
  });
  const parsedSection = parseRelationshipSection(
    {
      ...novSection,
      note: {
        ...novSection.note,
        blocks: [...decSection.note.blocks, ...novSection.note.blocks],
      },
      entries: new Map([...decSection.entries, ...novSection.entries]),
    },
    "Relationship",
  );
  const confirmedId = mustBrand(parseLogRowId(input.confirmedRowId), "rowId");
  const novId = mustBrand(parseLogRowId("L2"), "novId");
  const decId = mustBrand(parseLogRowId("L3"), "decId");
  const baseRow = {
    record: "person_ada" as const,
    eventDate: { kind: "none" } as const,
    archetype: { kind: "core" } as const,
    level: "normal" as const,
    seal: { kind: "unsealed" } as const,
    file: mustBrand(parseWeeklyLogRelativePath("weekly-log/2026.tsv"), "file"),
    fileKey: mustBrand(parseWeeklyLogFileKey("2026"), "fileKey"),
  };
  const chatEvidence = [
    {
      kind: "locator" as const,
      source: "chat",
      reference: "1",
      raw: "chat:1",
    },
  ] as const;
  const recordRows: readonly WeeklyLogRow[] = [
    {
      ...baseRow,
      id: novId,
      date: mustBrand(parseLocalDay("2025-11-10"), "novDate"),
      week: mustBrand(parseLogWeek("2025-W46"), "novWeek"),
      kind: { kind: "core", name: "care" },
      what: mustBrand(parseLogRowSummaryText("Brought soup."), "what"),
      evidence: chatEvidence,
      refs: [],
      line: 2,
    },
    {
      ...baseRow,
      id: decId,
      date: mustBrand(parseLocalDay("2025-12-10"), "decDate"),
      week: mustBrand(parseLogWeek("2025-W50"), "decWeek"),
      kind: { kind: "core", name: "care" },
      what: mustBrand(parseLogRowSummaryText("Checked in."), "what"),
      evidence: chatEvidence,
      refs: [],
      line: 3,
    },
    {
      ...baseRow,
      id: confirmedId,
      date: mustBrand(parseLocalDay(input.confirmedRowDate), "confirmedDate"),
      week: mustBrand(parseLogWeek("2026-W24"), "confirmedWeek"),
      kind: { kind: "core", name: "pattern-confirmed" },
      what: mustBrand(parseLogRowSummaryText("Confirmed care."), "what"),
      evidence: [{ kind: "chapter", key: "2025-11", raw: "chapter 2025-11" }],
      refs: [novId, decId],
      line: 4,
    },
  ];
  const spans = detectorSpansFor({
    approvedChapters: [
      {
        chapterKey: "2025-11",
        window: {
          firstLocalDate: "2025-11-01",
          lastLocalDate: "2025-11-30",
        },
        readThrough: 1,
      },
      {
        chapterKey: "2025-12",
        window: {
          firstLocalDate: "2025-12-01",
          lastLocalDate: "2025-12-31",
        },
        readThrough: 1,
      },
    ],
    openWindow: null,
  });
  const stamp = mustBrand(parseIsoInstant("2026-06-10T12:00:00.000Z"), "stamp");
  const reopenRequests: readonly ReopenRequest[] = [
    {
      state: "closed",
      recordId: "person_ada",
      chapterKey: mustBrand(parseChapterKey("2025-11"), "chapterKey"),
      proposedLines: [],
      targetSeal: mustBrand(parseBlockSeal(v1Seal), "targetSeal"),
      openedAt: stamp,
      updatedAt: stamp,
      closedAt: stamp,
      operationId: mustBrand(parseOperationId("op-direct-l1"), "opId"),
      resolution: {
        kind: "revised",
        reason: mustBrand(
          parseReopenReasonBrand(revisionReconfirmReason),
          "reason",
        ),
        revisedAfterLogRow: mustBrand(
          parseLogRowNumber(input.revisedAfterLogRow),
          "revisedAfterLogRow",
        ),
      },
    },
  ];
  return reconfirmationItemsFor({
    recordId: "person_ada",
    parsedSection,
    leftNote: [],
    recordRows,
    spans,
    reopenRequests,
    withheldIds: new Set(),
    withdrawnIds: new Set(),
  });
}
