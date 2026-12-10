import { describe, expect, test } from "bun:test";
import {
  buildDraftWithFrontMatter,
  createChapterApplyCli,
} from "./support/chapter-apply.ts";
import { pushBatchInProcess } from "./support/chapter-plan.ts";
import {
  buildChapterBlock,
  defaultDraftThroughLine,
  readPlanStems,
  runChapterPlanDraftInProcess,
  writeDraftFile,
} from "./support/draft-audit.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import {
  approvedChapterPlainWith,
  chapterFields,
  checkRecordedBlocks,
  recordedRelationshipWiki,
} from "./support/relationship-recorded.ts";

describe("spec I check 2: span title calendar repair and same-key chapter references", () => {
  test("approved span title over a complete calendar month or quarter repairs to the calendar label and applying it clears the finding", async () => {
    const calendarCases = [
      {
        spanKey: "2026-04 Apr to May",
        spanHeading: "2026-04 Apr to May · Spring",
        repairedKey: "2026-04 April",
        repairedHeading: "2026-04 April · Spring",
        summaryLine:
          "1 Apr to 30 Apr 2026 · 5 texts · no gaps · approved by Ada",
        window: "2026-04-01 to 2026-04-30 Europe/Lisbon",
        expectedDetail:
          'Chapter "2026-04 Apr to May · Spring" title ("2026-04 Apr to May") does not match calendar month window ("2026-04-01 to 2026-04-30", expected "2026-04 April"). Repair: title the chapter "2026-04 April".',
      },
      {
        spanKey: "2026-04 Apr to Sep",
        spanHeading: "2026-04 Apr to Sep · Spring",
        repairedKey: "2026-04 Q2 Apr to Jun",
        repairedHeading: "2026-04 Q2 Apr to Jun · Spring",
        summaryLine:
          "1 Apr to 30 Jun 2026 · 5 texts · no gaps · approved by Ada",
        window: "2026-04-01 to 2026-06-30 Europe/Lisbon",
        expectedDetail:
          'Chapter "2026-04 Apr to Sep · Spring" title ("2026-04 Apr to Sep") does not match calendar quarter window ("2026-04-01 to 2026-06-30", expected "2026-04 Q2 Apr to Jun"). Repair: title the chapter "2026-04 Q2 Apr to Jun".',
      },
    ] as const;

    for (const testCase of calendarCases) {
      const fields = chapterFields({
        window: testCase.window,
        counted: "5 texts",
      });
      const findings = await checkRecordedBlocks([
        {
          key: testCase.spanKey,
          plain: approvedChapterPlainWith(
            testCase.spanHeading,
            testCase.summaryLine,
          ),
          appearance: "approved",
          fields,
        },
      ]);
      expect(findings).toEqual([
        {
          path: "wiki/people/ada-mercer.md",
          check: "relationship",
          kind: "summary-mismatch",
          detail: testCase.expectedDetail,
        },
      ]);

      const repairedFindings = await checkRecordedBlocks([
        {
          key: testCase.repairedKey,
          plain: approvedChapterPlainWith(
            testCase.repairedHeading,
            testCase.summaryLine,
          ),
          appearance: "approved",
          fields,
        },
      ]);
      expect(repairedFindings).toEqual([]);
    }

    const wrongEndFindings = await checkRecordedBlocks([
      {
        key: "2026-04 Apr to May",
        plain: approvedChapterPlainWith(
          "2026-04 Apr to May · Short span",
          "21 Apr to 15 May 2026 · 5 texts · no gaps · approved by Ada",
        ),
        appearance: "approved",
        fields: chapterFields({
          window: "2026-04-21 to 2026-05-15 Europe/Lisbon",
          counted: "5 texts",
        }),
      },
    ]);
    expect(wrongEndFindings).toEqual([
      {
        path: "wiki/people/ada-mercer.md",
        check: "relationship",
        kind: "summary-mismatch",
        detail:
          'Chapter "2026-04 Apr to May · Short span" approved window ("2026-04-21 to 2026-05-15") does not match "2026-04 Apr to May" (expected end 2026-05-31). Repair: set the provenance window to end on "2026-05-31".',
      },
    ]);
  });

  test("non-pattern claim citing the same chapter key reports shared-key ambiguity and locator repair through chapter plan --draft", async () => {
    const handKeptPlain = [
      "### 2026-04 April · Hand-kept April note",
      "",
      "3 Apr to 20 Apr 2026 · approved by Ada",
      "",
      "- Observed: We pruned the apple tree together.",
    ].join("\n");
    const wiki = recordedRelationshipWiki({ relationship: handKeptPlain });
    const stateHome = newStateHome();
    const cli = createChapterApplyCli({
      stateHome,
      clock: "2026-06-15T12:00:00Z",
      chapterLength: "monthly",
    });

    await pushBatchInProcess(cli, wiki, {
      version: 1,
      source: "chat",
      window: {
        from: "2026-04-21T00:00:00+01:00",
        through: "2026-06-01T00:00:00+01:00",
      },
      records: ["person_ada"],
      items: [
        {
          id: "apr-24",
          kind: "interaction",
          record: "person_ada",
          channel: "direct",
          locator: "chat:apr-24",
          occurred: "2026-04-24T09:00:00+01:00",
        },
      ],
    });

    const stems = await readPlanStems(cli, wiki);
    const sameKeyDraft = writeDraftFile(
      buildDraftWithFrontMatter(defaultDraftThroughLine, [
        buildChapterBlock({
          heading: "2026-04 Apr to May · Late April and May",
          summaryLine: `${stems.summaryStem} · approved by Ada`,
          claims: ["- Observed: We followed up on the apple tree."],
          provenanceLine: `${stems.provenanceStem}; claim evidence 1: chapter 2026-04; approved 2026-06-15 by Ada`,
        }),
        handKeptPlain,
      ]),
      "same-key-reference.md",
    );

    const sameKeyAudit = await runChapterPlanDraftInProcess(
      cli,
      wiki,
      sameKeyDraft,
    );
    expect(sameKeyAudit).toEqual({
      status: "findings",
      findings: [
        {
          check: "relationship",
          kind: "evidence-chapter-order",
          line: 11,
          detail:
            'Chapter "2026-04 Apr to May · Late April and May" claim 1 cites "chapter 2026-04", but chapters sharing key "2026-04" cannot be told apart by a chapter reference. Repair: cite that chapter\'s source locators instead.',
        },
      ],
    });

    const laterKeyDraft = writeDraftFile(
      buildDraftWithFrontMatter(defaultDraftThroughLine, [
        buildChapterBlock({
          heading: "2026-04 Apr to May · Late April and May",
          summaryLine: `${stems.summaryStem} · approved by Ada`,
          claims: ["- Observed: We followed up on the apple tree."],
          provenanceLine: `${stems.provenanceStem}; claim evidence 1: chapter 2026-05; approved 2026-06-15 by Ada`,
        }),
        handKeptPlain,
      ]),
      "later-key-reference.md",
    );
    const laterKeyAudit = await runChapterPlanDraftInProcess(
      cli,
      wiki,
      laterKeyDraft,
    );
    expect(laterKeyAudit).toEqual({
      status: "findings",
      findings: [
        {
          check: "relationship",
          kind: "evidence-chapter-order",
          line: 11,
          detail:
            'Chapter "2026-04 Apr to May · Late April and May" claim 1 cites "chapter 2026-05", which is not an earlier chapter.',
        },
      ],
    });

    const repairedDraft = writeDraftFile(
      buildDraftWithFrontMatter(defaultDraftThroughLine, [
        buildChapterBlock({
          heading: "2026-04 Apr to May · Late April and May",
          summaryLine: `${stems.summaryStem} · approved by Ada`,
          claims: ["- Observed: We followed up on the apple tree."],
          provenanceLine: `${stems.provenanceStem}; claim evidence 1: chat:apr-24; approved 2026-06-15 by Ada`,
        }),
        handKeptPlain,
      ]),
      "same-key-repaired.md",
    );
    expect(
      await runChapterPlanDraftInProcess(cli, wiki, repairedDraft),
    ).toEqual({
      status: "awaiting-approval",
      findings: [],
    });

    const patternSameKeyDraft = writeDraftFile(
      buildDraftWithFrontMatter(defaultDraftThroughLine, [
        buildChapterBlock({
          heading: "2026-04 Apr to May · Late April and May",
          summaryLine: `${stems.summaryStem} · approved by Ada`,
          claims: [
            "- Pattern: We coordinate garden tasks steadily; Owner confirmed 2026-06-15",
          ],
          provenanceLine: `${stems.provenanceStem}; claim evidence 1: chapter 2026-04; approved 2026-06-15 by Ada`,
        }),
        handKeptPlain,
      ]),
      "pattern-same-key.md",
    );
    const patternAudit = await runChapterPlanDraftInProcess(
      cli,
      wiki,
      patternSameKeyDraft,
    );
    expect(
      patternAudit.findings.filter(
        (finding) => finding.kind === "evidence-chapter-order",
      ),
    ).toEqual([]);
  });

  test("F3: approved plain-month title with a two-month span window fails family check", async () => {
    const findings = await checkRecordedBlocks([
      {
        key: "2026-04 April",
        plain: approvedChapterPlainWith(
          "2026-04 April · Mislabelled",
          "21 Apr to 31 May 2026 · 5 texts · no gaps · approved by Ada",
        ),
        appearance: "approved",
        fields: chapterFields({
          window: "2026-04-21 to 2026-05-31 Europe/Lisbon",
          counted: "5 texts",
        }),
      },
    ]);
    expect(findings.map((finding) => finding.kind)).toEqual([
      "summary-mismatch",
    ]);
    expect(findings.map((finding) => finding.detail)).toEqual([
      'Chapter "2026-04 April · Mislabelled" title ("2026-04 April") does not match span window ("2026-04-21 to 2026-05-31", expected "2026-04 Apr to May"). Repair: title the chapter "2026-04 Apr to May".',
    ]);
  });
});
