import { expect } from "bun:test";
import { blockKeyMark } from "../../src/note-surface/rules.ts";
import {
  plansHeader,
  plansHeading,
} from "../../src/relationship/fact-tables/plans/rules.ts";
import {
  standingFactsHeader,
  standingFactsHeading,
} from "../../src/relationship/fact-tables/rules.ts";
import {
  supersededFactsHeader,
  supersededFactsHeading,
} from "../../src/relationship/fact-tables/superseded/rules.ts";
import {
  relationshipSectionWords,
  scanBodyItems,
} from "../../src/relationship/section/body/rules.ts";
import { parseClaimEvidence } from "../../src/relationship/section/claim-evidence/rules.ts";
import {
  parseChapterProvenance,
  provenanceStemFieldKeys,
} from "../../src/relationship/section/provenance/rules.ts";
import {
  formatProvenanceRevisionTail,
  formatSummaryRevisionTail,
  readChapterRevisionReasonLine,
} from "../../src/relationship/section/revision/rules.ts";
import {
  formatSummaryStem,
  parseSummaryLine,
} from "../../src/relationship/section/summary-line/rules.ts";
import { parseBlockSeal } from "../../src/shared/item-store/rules.ts";
import { parseLocalDay } from "../../src/shared/local-day/rules.ts";
import {
  parseChapterTitle,
  windowLabelForWindow,
} from "../../src/relationship/section/title/rules.ts";
import { parseLogRowId } from "../../src/relationship/weekly-log/rules.ts";
import { sectionLinesUnder } from "./wiki-skill-relationships.ts";

type FormatReferenceLabelScope = "format-reference" | "provenance-fields";

type FormatReferenceLabel = {
  readonly scope: FormatReferenceLabelScope;
  readonly span: string;
};

export function formatReferenceProse(markdown: string): string {
  const lines = sectionLinesUnder(markdown, "Format reference");
  const workedExampleIndex = lines.findIndex(
    (line) => line.trim() === "### Worked example",
  );
  if (workedExampleIndex === -1) {
    throw new Error(
      "Missing ### Worked example heading under ## Format reference",
    );
  }
  return lines.slice(0, workedExampleIndex).join("\n");
}

function provenanceFieldLines(formatProse: string): string {
  const lines = formatProse.split("\n");
  const startIndex = lines.findIndex((line) =>
    line.trim().startsWith("- **Draft provenance line**:"),
  );
  if (startIndex === -1) return "";
  const rest = lines.slice(startIndex + 1);
  const nextBulletIndex = rest.findIndex((line) => line.startsWith("- **"));
  const block = nextBulletIndex === -1 ? rest : rest.slice(0, nextBulletIndex);
  return block.join("\n");
}

function extractBacktickedCodeSpans(text: string): readonly string[] {
  const spans: string[] = [];
  let index = 0;
  while (index < text.length) {
    if (text[index] !== "`") {
      index += 1;
      continue;
    }
    const closeIndex = text.indexOf("`", index + 1);
    if (closeIndex === -1) break;
    spans.push(text.slice(index + 1, closeIndex));
    index = closeIndex + 1;
  }
  return spans;
}

function liveMemoMarkLabels(): readonly FormatReferenceLabel[] {
  const memoMarks = [
    "- Observed: Example claim.",
    "- Inferred: Example claim.",
    "- Owner's word: Example claim.",
    "- Pattern: Example claim. Owner confirmed 2026-04-01.",
  ];
  const scanned = scanBodyItems(
    memoMarks.map((text, index) => ({ text, line: index + 1 })),
    "chapter-body",
  );
  const parsedMarks = scanned.items.flatMap((item) =>
    item.kind === "chapter-claim" && item.mark !== null
      ? [`${item.mark}:`]
      : [],
  );
  expect(parsedMarks).toEqual([
    "Observed:",
    "Inferred:",
    "Owner's word:",
    "Pattern:",
  ]);
  return parsedMarks.map((span) => ({ scope: "format-reference", span }));
}

function liveSummaryLineLabels(): readonly FormatReferenceLabel[] {
  expect(blockKeyMark).toBe(" · ");

  const draftStem = formatSummaryStem({
    firstLocalDate: "2026-04-01",
    lastLocalDate: "2026-04-15",
    soFar: true,
    counted: [],
    gapCount: 0,
  });
  expect(draftStem).toBe("1 Apr to 15 Apr 2026 so far · no messages · no gaps");

  const oneGapStem = formatSummaryStem({
    firstLocalDate: "2026-04-01",
    lastLocalDate: "2026-04-30",
    soFar: false,
    counted: [{ count: 1, name: "text" }],
    gapCount: 1,
  });
  expect(oneGapStem).toBe("1 Apr to 30 Apr 2026 · 1 text · 1 gap");

  const fourKindStem = formatSummaryStem({
    firstLocalDate: "2026-04-01",
    lastLocalDate: "2026-04-30",
    soFar: false,
    counted: [
      { count: 4, name: "texts" },
      { count: 3, name: "emails" },
      { count: 2, name: "calls" },
      { count: 1, name: "note" },
    ],
    gapCount: 2,
  });
  expect(fourKindStem).toBe(
    "1 Apr to 30 Apr 2026 · 4 texts, 3 emails, 2 calls and 1 other · 2 gaps",
  );

  const summaryCases = [
    {
      line: "1 Apr to 15 Apr 2026 so far · no messages · no gaps · not yet approved",
      isDraft: true,
      expected: {
        ok: true as const,
        firstLocalDate: "2026-04-01",
        lastLocalDate: "2026-04-15",
        counted: { kinds: [], otherCount: 0 },
        gapCount: 0,
        attribution: null,
        revision: { kind: "none" as const },
      },
    },
    {
      line: "1 Apr to 30 Apr 2026 · 1 text · 1 gap · approved by Owner",
      isDraft: false,
      expected: {
        ok: true as const,
        firstLocalDate: "2026-04-01",
        lastLocalDate: "2026-04-30",
        counted: { kinds: [{ count: 1, name: "text" }], otherCount: 0 },
        gapCount: 1,
        attribution: "Owner",
        revision: { kind: "none" as const },
      },
    },
    {
      line: "1 Apr to 30 Apr 2026 · 4 texts, 3 emails, 2 calls and 1 other · 2 gaps · approved by Owner",
      isDraft: false,
      expected: {
        ok: true as const,
        firstLocalDate: "2026-04-01",
        lastLocalDate: "2026-04-30",
        counted: {
          kinds: [
            { count: 4, name: "texts" },
            { count: 3, name: "emails" },
            { count: 2, name: "calls" },
          ],
          otherCount: 1,
        },
        gapCount: 2,
        attribution: "Owner",
        revision: { kind: "none" as const },
      },
    },
  ];
  for (const item of summaryCases) {
    expect(parseSummaryLine(item.line, { isDraft: item.isDraft })).toEqual(
      item.expected,
    );
  }

  const revisedDay = parseLocalDay("2026-06-10");
  expect(revisedDay).not.toBeNull();
  const revisionTail =
    revisedDay === null
      ? ""
      : formatSummaryRevisionTail({ revisedDate: revisedDay });
  expect(revisionTail).toBe(" · revised 10 Jun 2026");

  const draftParts = draftStem.split(blockKeyMark);
  const oneGapParts = oneGapStem.split(blockKeyMark);
  const fourKindParts = fourKindStem.split(blockKeyMark);
  return [
    blockKeyMark,
    (draftParts[0] ?? "").slice(-"so far".length),
    draftParts[1] ?? "",
    (fourKindParts[1] ?? "").replace(/^.+ (and )1( other)$/, "$1<N>$2"),
    draftParts[2] ?? "",
    oneGapParts[2] ?? "",
    (fourKindParts[2] ?? "").replace(/^2 /, "<N> "),
    "approved by <attribution>",
    "not yet approved",
    revisionTail.trim().replace("10 Jun 2026", "<d Mon> <yyyy>"),
  ].map((span) => ({ scope: "format-reference", span }));
}

function liveChapterTitleLabels(): readonly FormatReferenceLabel[] {
  const monthlyWindow = windowLabelForWindow(
    { firstLocalDate: "2026-04-01", lastLocalDate: "2026-04-30" },
    "monthly",
  );
  const quarterlyWindow = windowLabelForWindow(
    { firstLocalDate: "2026-04-01", lastLocalDate: "2026-06-30" },
    "quarterly",
  );
  const spanWindow = windowLabelForWindow(
    { firstLocalDate: "2026-04-10", lastLocalDate: "2026-05-09" },
    "monthly",
  );
  expect([monthlyWindow, quarterlyWindow, spanWindow]).toEqual([
    "2026-04 April",
    "2026-04 Q2 Apr to Jun",
    "2026-04 Apr to May",
  ]);

  const titleCases = [
    {
      heading: "2026-04 April · Quiet weeks",
      expected: {
        kind: "approved" as const,
        key: "2026-04",
        chapterLength: "month" as const,
        windowLabel: "2026-04 April",
        isSpan: false,
        valid: true as const,
      },
    },
    {
      heading: "2026-04 Q2 Apr to Jun · Quiet quarter",
      expected: {
        kind: "approved" as const,
        key: "2026-04",
        chapterLength: "quarter" as const,
        windowLabel: "2026-04 Q2 Apr to Jun",
        isSpan: false,
        valid: true as const,
      },
    },
    {
      heading: "2026-04 Apr to May · Quiet span",
      expected: {
        kind: "approved" as const,
        key: "2026-04",
        chapterLength: "month" as const,
        windowLabel: "2026-04 Apr to May",
        isSpan: true,
        valid: true as const,
      },
    },
    {
      heading: "2026-04 April · draft, closes 30 Apr",
      expected: {
        kind: "draft" as const,
        key: "2026-04",
        chapterLength: "month" as const,
        windowLabel: "2026-04 April",
        isSpan: false,
        valid: true as const,
      },
    },
  ];
  for (const item of titleCases) {
    expect(parseChapterTitle(item.heading)).toEqual(item.expected);
  }

  return [
    monthlyWindow.replace("2026-04", "<yyyy-mm>").replace("April", "<Month>"),
    quarterlyWindow
      .replace("2026-04", "<yyyy-mm>")
      .replace("Q2", "Q<n>")
      .replace("Apr", "<Mon>")
      .replace("Jun", "<Mon>"),
    spanWindow
      .replace("2026-04", "<yyyy-mm>")
      .replace("Apr", "<Mon>")
      .replace("May", "<Mon>"),
    "draft, closes <d Mon>",
  ].map((span) => ({ scope: "format-reference", span }));
}

function liveClaimEvidenceAndProvenanceLabels(): readonly FormatReferenceLabel[] {
  const parsedEvidence = parseClaimEvidence(
    "1: chat:msg-1 | 2: chapter 2026-03 | 3: log L1",
  );
  expect(parsedEvidence?.size).toBe(3);
  expect(parsedEvidence?.get(1)).toEqual([
    { kind: "locator", source: "chat", reference: "msg-1", raw: "chat:msg-1" },
  ]);
  expect(parsedEvidence?.get(2)).toEqual([
    { kind: "chapter", key: "2026-03", raw: "chapter 2026-03" },
  ]);
  const logId = parseLogRowId("L1");
  expect(logId).not.toBeNull();
  if (logId !== null) {
    expect(parsedEvidence?.get(3)).toEqual([
      { kind: "log", id: logId, raw: "log L1" },
    ]);
  }
  expect(parseClaimEvidence("none")?.size).toBe(0);

  const sampleProvenance = parseChapterProvenance(
    [
      "window 2026-04-01 to 2026-04-30 Europe/Lisbon",
      "skipped 2026-03-01 to 2026-03-31",
      "counted 2 texts",
      "written episodes 2",
      "other episodes 0",
      "reflections 1",
      "remembered later 1",
      "log rows 2 through L5",
      "coverage gaps none",
      "read-through 3",
      `evidence basis v1:sha256:${"a".repeat(64)}`,
      "claim evidence 1: chat:msg-1 | 2: log L1",
      "recalled ideas Sample Book: idea one / idea two / idea three",
      "approved 2026-05-01 by Owner",
    ].join("; "),
    false,
  );
  expect(sampleProvenance.faults).toEqual([]);
  expect(sampleProvenance.approved).toBe(true);
  expect(sampleProvenance.approvedDate).toBe("2026-05-01");
  expect(sampleProvenance.attribution).toBe("Owner");

  const emptyLogProvenance = parseChapterProvenance(
    [
      "window 2026-04-01 to 2026-04-30 Europe/Lisbon",
      "counted none",
      "written episodes 0",
      "other episodes 0",
      "reflections 0",
      "log rows 0",
      "coverage gaps none",
      "read-through 0",
      `evidence basis v1:sha256:${"a".repeat(64)}`,
      "claim evidence none",
      "approved 2026-05-01 by Owner",
    ].join("; "),
    false,
  );
  expect(emptyLogProvenance.faults).toEqual([]);

  const revisedDay = parseLocalDay("2026-06-10");
  const sampleSeal = parseBlockSeal(`v1:sha256:${"a".repeat(64)}`);
  if (revisedDay === null || sampleSeal === null) {
    throw new Error("Expected valid revision date and seal oracle.");
  }
  expect(
    formatProvenanceRevisionTail({
      revisedDate: revisedDay,
      replacesSeal: sampleSeal,
    }),
  ).toBe(`revised 2026-06-10; replaces v1:sha256:${"a".repeat(64)}`);
  expect(
    readChapterRevisionReasonLine({
      entry: { text: "Revised because: Late reflection arrived.", line: 3 },
      isDraft: false,
      isRevised: true,
    }).kind,
  ).toBe("present");

  return [
    ...provenanceStemFieldKeys.map((span) => ({
      scope: "provenance-fields" as const,
      span,
    })),
    ...[
      "claim evidence",
      "none",
      "<source>:<reference>",
      "chapter <yyyy-mm>",
      "log <row id>",
      "recalled ideas",
      "approved",
      "revised",
      "replaces",
    ].map((span) => ({ scope: "provenance-fields" as const, span })),
    { scope: "format-reference", span: "Revised because: <reason>" },
  ];
}

export function liveFormatReferenceLabels(): readonly FormatReferenceLabel[] {
  const staticSpans = [
    `### ${relationshipSectionWords.briefHeading}`,
    `### ${standingFactsHeading}`,
    standingFactsHeader.join(" | "),
    `### ${plansHeading}`,
    plansHeader.join(" | "),
    `### ${supersededFactsHeading}`,
    supersededFactsHeader.join(" | "),
    `${relationshipSectionWords.suggestedMomentPrefix}<moment title>`,
    `${relationshipSectionWords.recalledIdeasPrefix}<book>: <idea> / <idea> / <idea>`,
    `${relationshipSectionWords.provenancePrefix} <fields>`,
    `${relationshipSectionWords.ownerConfirmed} <YYYY-MM-DD>`,
    relationshipSectionWords.toneUnclear,
  ].map((span) => ({ scope: "format-reference" as const, span }));
  return [
    ...liveChapterTitleLabels(),
    ...liveSummaryLineLabels(),
    ...staticSpans,
    ...liveMemoMarkLabels(),
    ...liveClaimEvidenceAndProvenanceLabels(),
  ];
}

export function formatReferenceDriftFindings(
  markdown: string,
  expectedLabels: readonly FormatReferenceLabel[],
): string[] {
  const prose = formatReferenceProse(markdown);
  const proseSpans = new Set(extractBacktickedCodeSpans(prose));
  const provenanceSpans = new Set(
    extractBacktickedCodeSpans(provenanceFieldLines(prose)),
  );
  return expectedLabels
    .filter(({ scope, span }) =>
      scope === "provenance-fields"
        ? !provenanceSpans.has(span)
        : !proseSpans.has(span),
    )
    .map(({ span }) => span);
}

export function removeFormatReferenceCodeSpan(input: {
  readonly markdown: string;
  readonly label: FormatReferenceLabel;
}): string {
  const token = `\`${input.label.span}\``;
  const prose = formatReferenceProse(input.markdown);
  const target =
    input.label.scope === "provenance-fields"
      ? provenanceFieldLines(prose)
      : prose;
  const occurrences = target.split(token).length - 1;
  if (occurrences === 0) {
    throw new Error(
      `Missing backticked token ${token} in ${input.label.scope}`,
    );
  }
  if (input.label.scope === "provenance-fields") {
    expect(occurrences).toBe(1);
  }
  const mutatedTarget =
    occurrences === 1
      ? target.replace(token, "")
      : target.replaceAll(token, "");
  const mutatedProse =
    input.label.scope === "provenance-fields"
      ? prose.replace(target, mutatedTarget)
      : mutatedTarget;
  return input.markdown.replace(prose, mutatedProse);
}
