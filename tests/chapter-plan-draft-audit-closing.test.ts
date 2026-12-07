import { describe, expect, test } from "bun:test";
import {
  buildChapterBlock,
  buildDraftSection,
  createDraftAuditCli,
  draftAuditClosingDay,
  readPlanStems,
  runChapterPlanDraftInProcess,
  setupTwoChapterDraftAuditWiki,
  writeDraftFile,
} from "./support/draft-audit.ts";

function draftWithHeader(header: string, blocks: readonly string[]): string {
  return `${header}\n\n${buildDraftSection(blocks, { summary: null })}`;
}

const validAdaHeader =
  '---\nsummary: "Ada is a friend from the allotment garden."\n---';

describe("spec I check 3: header fields", () => {
  test("unparseable header fields give exactly header-field-invalid at draft line 1 in chapter plan --draft", async () => {
    const fixture = await setupTwoChapterDraftAuditWiki();
    const invalidHeaders = [
      {
        label: "unclosed quote in YAML",
        header: '---\nsummary: "Ada is a friend\n---',
      },
      {
        label: "unclosed front matter delimiter",
        header: '---\nsummary: "Ada is a friend."',
      },
      {
        label: "non-mapping YAML sequence",
        header: "---\n- summary\n---",
      },
    ] as const;

    for (const testCase of invalidHeaders) {
      const draftPath = writeDraftFile(
        draftWithHeader(testCase.header, [
          fixture.validNewBlock,
          fixture.marchPlain,
          fixture.febPlain,
        ]),
      );
      const audit = await runChapterPlanDraftInProcess(
        fixture.cli,
        fixture.wiki,
        draftPath,
      );
      expect(audit.status, testCase.label).toBe("findings");
      expect(
        audit.findings.map(({ check, kind, line }) => ({ check, kind, line })),
        testCase.label,
      ).toEqual([
        { check: "draft-audit", kind: "header-field-invalid", line: 1 },
      ]);
      expect(audit.findings[0]?.detail, testCase.label).toContain(
        "front matter",
      );
      expect(audit.findings[0]?.detail, testCase.label).toContain("Repair:");
    }
  });

  test("negative control: the same draft with valid header fields gives zero findings", async () => {
    const fixture = await setupTwoChapterDraftAuditWiki();
    const draftPath = writeDraftFile(
      draftWithHeader(validAdaHeader, [
        fixture.validNewBlock,
        fixture.marchPlain,
        fixture.febPlain,
      ]),
    );
    const audit = await runChapterPlanDraftInProcess(
      fixture.cli,
      fixture.wiki,
      draftPath,
    );
    expect(audit).toEqual({ status: "awaiting-approval", findings: [] });
  });
});

describe("spec I check 5: late closing", () => {
  test("twenty days after window end, literal window key and closing day approval date pass; attribution mismatch gives summary-mismatch; window last day gives approval-date; closing month key gives new-chapter-key", async () => {
    const fixture = await setupTwoChapterDraftAuditWiki();
    const lateClosingClock = "2026-05-20T12:00:00Z";
    const cli = createDraftAuditCli(fixture.stateHome, lateClosingClock);
    const stems = await readPlanStems(cli, fixture.wiki);

    const cleanBlock = buildChapterBlock({
      heading: "2026-04 April · Greenhouse roof mended",
      summaryLine: `${stems.summaryStem} · approved by Ada`,
      claims: ["- Observed: We met twice at the allotment."],
      provenanceLine: `${stems.provenanceStem}; claim evidence 1: chat:1; approved 2026-05-20 by Ada`,
    });
    const cleanPath = writeDraftFile(
      draftWithHeader(validAdaHeader, [
        cleanBlock,
        fixture.marchPlain,
        fixture.febPlain,
      ]),
    );
    expect(
      await runChapterPlanDraftInProcess(cli, fixture.wiki, cleanPath),
    ).toEqual({ status: "awaiting-approval", findings: [] });

    const mismatchBlock = buildChapterBlock({
      heading: "2026-04 April · Greenhouse roof mended",
      summaryLine: `${stems.summaryStem} · approved by Ada`,
      claims: ["- Observed: We met twice at the allotment."],
      provenanceLine: `${stems.provenanceStem}; claim evidence 1: chat:1; approved 2026-05-20 by Sam`,
    });
    const mismatchPath = writeDraftFile(
      draftWithHeader(validAdaHeader, [
        mismatchBlock,
        fixture.marchPlain,
        fixture.febPlain,
      ]),
    );
    const mismatchAudit = await runChapterPlanDraftInProcess(
      cli,
      fixture.wiki,
      mismatchPath,
    );
    expect(mismatchAudit.status).toBe("findings");
    expect(
      mismatchAudit.findings.map(({ check, kind, line }) => ({
        check,
        kind,
        line,
      })),
    ).toEqual([{ check: "relationship", kind: "summary-mismatch", line: 9 }]);

    const windowEndDateBlock = buildChapterBlock({
      heading: "2026-04 April · Greenhouse roof mended",
      summaryLine: `${stems.summaryStem} · approved by Ada`,
      claims: ["- Observed: We met twice at the allotment."],
      provenanceLine: `${stems.provenanceStem}; claim evidence 1: chat:1; approved 2026-04-30 by Ada`,
    });
    const windowEndDatePath = writeDraftFile(
      draftWithHeader(validAdaHeader, [
        windowEndDateBlock,
        fixture.marchPlain,
        fixture.febPlain,
      ]),
    );
    const windowEndDateAudit = await runChapterPlanDraftInProcess(
      cli,
      fixture.wiki,
      windowEndDatePath,
    );
    expect(windowEndDateAudit.status).toBe("findings");
    expect(
      windowEndDateAudit.findings.map(({ check, kind, line }) => ({
        check,
        kind,
        line,
      })),
    ).toEqual([{ check: "draft-audit", kind: "approval-date", line: 12 }]);

    const closingMonthKeyBlock = buildChapterBlock({
      heading: "2026-05 May · Greenhouse roof mended",
      summaryLine: `${stems.summaryStem} · approved by Ada`,
      claims: ["- Observed: We met twice at the allotment."],
      provenanceLine: `${stems.provenanceStem}; claim evidence 1: chat:1; approved 2026-05-20 by Ada`,
    });
    const closingMonthKeyPath = writeDraftFile(
      draftWithHeader(validAdaHeader, [
        closingMonthKeyBlock,
        fixture.marchPlain,
        fixture.febPlain,
      ]),
    );
    const closingMonthKeyAudit = await runChapterPlanDraftInProcess(
      cli,
      fixture.wiki,
      closingMonthKeyPath,
    );
    expect(closingMonthKeyAudit.status).toBe("findings");
    expect(
      closingMonthKeyAudit.findings.map(({ check, kind, line }) => ({
        check,
        kind,
        line,
      })),
    ).toEqual([
      { check: "relationship", kind: "summary-mismatch", line: 9 },
      { check: "draft-audit", kind: "new-chapter-key", line: 7 },
    ]);
  });
});

describe("spec I check 4: quarter title", () => {
  test("on a monthly plan, a quarter title gives new-chapter-key alongside relationship summary-mismatch and the monthly title gives none", async () => {
    const fixture = await setupTwoChapterDraftAuditWiki();
    const quarterBlock = buildChapterBlock({
      heading: "2026-04 Q2 Apr to Jun · Seedlings planted",
      summaryLine: `${fixture.stems.summaryStem} · approved by Ada`,
      claims: ["- Observed: We met twice at the allotment."],
      provenanceLine: `${fixture.stems.provenanceStem}; claim evidence 1: chat:1; approved ${draftAuditClosingDay} by Ada`,
    });
    const quarterPath = writeDraftFile(
      draftWithHeader(validAdaHeader, [
        quarterBlock,
        fixture.marchPlain,
        fixture.febPlain,
      ]),
    );
    const quarterAudit = await runChapterPlanDraftInProcess(
      fixture.cli,
      fixture.wiki,
      quarterPath,
    );
    expect(quarterAudit.status).toBe("findings");
    expect(
      quarterAudit.findings.map(({ check, kind, line }) => ({
        check,
        kind,
        line,
      })),
    ).toEqual([
      { check: "relationship", kind: "summary-mismatch", line: 9 },
      { check: "draft-audit", kind: "new-chapter-key", line: 7 },
    ]);

    const monthlyPath = writeDraftFile(
      draftWithHeader(validAdaHeader, [
        fixture.validNewBlock,
        fixture.marchPlain,
        fixture.febPlain,
      ]),
    );
    expect(
      await runChapterPlanDraftInProcess(
        fixture.cli,
        fixture.wiki,
        monthlyPath,
      ),
    ).toEqual({ status: "awaiting-approval", findings: [] });
  });
});
