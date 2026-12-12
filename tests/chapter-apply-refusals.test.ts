import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { readItemStore } from "../src/shared/item-store/read.ts";
import {
  buildDraftWithFrontMatter,
  createChapterApplyCli,
  runChapterApplyInProcess,
  setupCleanFirstChapterWiki,
} from "./support/chapter-apply.ts";
import {
  buildChapterBlock,
  defaultDraftThroughLine,
  draftAuditClock,
  draftAuditClosingDay,
  runChapterPlanDraftInProcess,
  setupTwoChapterDraftAuditWiki,
  writeDraftFile,
} from "./support/draft-audit.ts";
import { storeSelectionIn } from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import {
  defaultCombinedRelationshipSettings,
  relationshipPersonTable,
} from "./support/relationship.ts";

describe("spec O check 3: audit refusal leaves note, store and journal unchanged", () => {
  test("a draft with findings from rules, history and the new chapter is refused with DOMAIN_WIKI_WRITE_REFUSED carrying the same findings as chapter plan --draft", async () => {
    const fixture = await setupTwoChapterDraftAuditWiki();
    const cli = createChapterApplyCli({ stateHome: fixture.stateHome });
    const notePath = `${fixture.wiki}/wiki/people/ada-mercer.md`;
    const noteBytesBefore = readFileSync(notePath);
    const storeBefore = readItemStore(storeSelectionIn(fixture.stateHome));
    expect(storeBefore.kind).toBe("ok");
    if (storeBefore.kind !== "ok") return;

    const tamperedMarch = fixture.marchPlain.replace(
      "Spring beds cleared",
      "Spring beds redone",
    );
    const faultyDraftPath = writeDraftFile(
      buildDraftWithFrontMatter(defaultDraftThroughLine, [
        buildChapterBlock({
          heading: "2026-04 April · Seedlings planted",
          summaryLine: `${fixture.stems.summaryStem} · approved by Ada`,
          claims: ["- Observed: They were flaky at the allotment gate."],
          provenanceLine: `${fixture.stems.provenanceStem}; claim evidence 1: chat:1; approved 2026-05-14 by Ada`,
        }),
        tamperedMarch,
        fixture.febPlain,
      ]),
    );

    const planAudit = await runChapterPlanDraftInProcess(
      cli,
      fixture.wiki,
      faultyDraftPath,
    );
    expect(planAudit.status).toBe("findings");
    expect(planAudit.findings.map((finding) => finding.kind)).toEqual([
      "label-word",
      "earlier-chapter-changed",
      "approval-date",
    ]);

    const applyRun = await runChapterApplyInProcess(
      cli,
      fixture.wiki,
      faultyDraftPath,
    );
    expect(applyRun.exitCode, applyRun.envelope.message).toBe(3);
    expect(applyRun.envelope.result.causeCode).toBe(
      "DOMAIN_WIKI_WRITE_REFUSED",
    );
    expect(applyRun.envelope.result.transactionState).toBe("unchanged");
    expect(applyRun.envelope.result.effects).toEqual({
      completed: [],
      remaining: [],
      uncertain: [],
      inventoryComplete: true,
    });
    expect(applyRun.envelope.result.data).toEqual({
      findings: planAudit.findings,
    });

    expect(readFileSync(notePath)).toEqual(noteBytesBefore);
    const storeAfter = readItemStore(storeSelectionIn(fixture.stateHome));
    expect(storeAfter.kind).toBe("ok");
    if (storeAfter.kind !== "ok") return;
    expect(storeAfter.value.blockEntries).toEqual(
      storeBefore.value.blockEntries,
    );

    const stateReport = await cli.inProcess(["state", "report"]);
    expect(stateReport.kind).toBe("envelope");
    if (stateReport.kind !== "envelope") return;
    const reportData = readObject(
      stateReport.envelope.result.data,
      "state report data",
      (r) => r,
    );
    expect(reportData["unfinished"]).toEqual([]);
  });

  test("refuses a draft whose front matter does not parse as YAML with DOMAIN_WIKI_WRITE_REFUSED before writing anything", async () => {
    const fixture = await setupCleanFirstChapterWiki();
    const noteBytesBefore = readFileSync(fixture.notePath);
    const storeBefore = readItemStore(storeSelectionIn(fixture.stateHome));
    expect(storeBefore.kind).toBe("ok");
    if (storeBefore.kind !== "ok") return;

    const validDraft = readFileSync(fixture.draftPath, "utf8");
    const bodyStart = validDraft.indexOf("## Relationship");
    expect(bodyStart).toBeGreaterThan(-1);
    const malformedDraftPath = writeDraftFile(
      `---\nsummary: "Ada is a friend\n---\n\n${validDraft.slice(bodyStart)}`,
    );

    const refused = await runChapterApplyInProcess(
      fixture.cli,
      fixture.wiki,
      malformedDraftPath,
    );
    expect(refused.exitCode, refused.envelope.message).toBe(3);
    expect(refused.envelope.result.causeCode).toBe("DOMAIN_WIKI_WRITE_REFUSED");
    expect(refused.envelope.result.transactionState).toBe("unchanged");
    expect(refused.envelope.result.effects).toEqual({
      completed: [],
      remaining: [],
      uncertain: [],
      inventoryComplete: true,
    });
    expect(refused.envelope.message).toContain("front matter");
    expect(refused.envelope.message).toContain("Repair:");

    expect(readFileSync(fixture.notePath)).toEqual(noteBytesBefore);
    const storeAfter = readItemStore(storeSelectionIn(fixture.stateHome));
    expect(storeAfter.kind).toBe("ok");
    if (storeAfter.kind !== "ok") return;
    expect(storeAfter.value.blockEntries).toEqual(
      storeBefore.value.blockEntries,
    );
  });
});

describe("spec O check 3: draft audit parity", () => {
  test("chapter apply refuses with the exact findings of chapter plan --draft for inferred-health, header-field-invalid and through-line-missing, writes nothing, and writes the clean draft", async () => {
    const fixture = await setupTwoChapterDraftAuditWiki();
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: fixture.stateHome },
      ingestion: true,
      relationship: {
        ...defaultCombinedRelationshipSettings,
        chapterLength: "monthly",
        clock: () => new Date(draftAuditClock),
        healthWords: ["diagnosis", "illness", "surgery"],
      },
    });
    const notePath = `${fixture.wiki}/wiki/people/ada-mercer.md`;
    const noteBytesBefore = readFileSync(notePath);
    const storeBefore = readItemStore(storeSelectionIn(fixture.stateHome));
    expect(storeBefore.kind).toBe("ok");
    if (storeBefore.kind !== "ok") return;

    const cleanSummary = "Ada is a friend from the allotment garden.";
    const inferredHealthDraft = writeDraftFile(
      buildDraftWithFrontMatter(cleanSummary, [
        buildChapterBlock({
          heading: "2026-04 April · Seedlings planted",
          summaryLine: `${fixture.stems.summaryStem} · approved by Ada`,
          claims: ["- Inferred: She seemed tired after the diagnosis."],
          provenanceLine: `${fixture.stems.provenanceStem}; claim evidence 1: chat:1; approved ${draftAuditClosingDay} by Ada`,
        }),
        fixture.marchPlain,
        fixture.febPlain,
      ]),
    );
    const invalidHeaderBody = buildDraftWithFrontMatter(null, [
      fixture.validNewBlock,
      fixture.marchPlain,
      fixture.febPlain,
    ]);
    const headerInvalidDraft = writeDraftFile(
      `---\nsummary: "Ada is a friend\n---\n\n${invalidHeaderBody}`,
    );
    const missingThroughLineDraft = writeDraftFile(
      buildDraftWithFrontMatter(null, [
        fixture.validNewBlock,
        fixture.marchPlain,
        fixture.febPlain,
      ]),
    );

    const refusalCases = [
      {
        label: "inferred-health",
        draftPath: inferredHealthDraft,
        expected: [{ check: "draft-audit", kind: "inferred-health", line: 11 }],
      },
      {
        label: "header-field-invalid",
        draftPath: headerInvalidDraft,
        expected: [
          { check: "draft-audit", kind: "header-field-invalid", line: 1 },
        ],
      },
      {
        label: "through-line-missing",
        draftPath: missingThroughLineDraft,
        expected: [
          { check: "draft-audit", kind: "through-line-missing", line: 1 },
        ],
      },
    ] as const;

    for (const testCase of refusalCases) {
      const planAudit = await runChapterPlanDraftInProcess(
        cli,
        fixture.wiki,
        testCase.draftPath,
      );
      expect(planAudit.status, testCase.label).toBe("findings");
      expect(
        planAudit.findings.map(({ check, kind, line }) => ({
          check,
          kind,
          line,
        })),
        testCase.label,
      ).toEqual([...testCase.expected]);

      const applyRun = await runChapterApplyInProcess(
        cli,
        fixture.wiki,
        testCase.draftPath,
      );
      expect(
        applyRun.exitCode,
        `${testCase.label}: ${applyRun.envelope.message}`,
      ).toBe(3);
      expect(applyRun.envelope.result.causeCode, testCase.label).toBe(
        "DOMAIN_WIKI_WRITE_REFUSED",
      );
      expect(applyRun.envelope.result.transactionState, testCase.label).toBe(
        "unchanged",
      );
      expect(applyRun.envelope.result.data, testCase.label).toEqual({
        findings: planAudit.findings,
      });

      expect(readFileSync(notePath), testCase.label).toEqual(noteBytesBefore);
      const storeAfter = readItemStore(storeSelectionIn(fixture.stateHome));
      expect(storeAfter.kind).toBe("ok");
      if (storeAfter.kind !== "ok") return;
      expect(storeAfter.value.blockEntries, testCase.label).toEqual(
        storeBefore.value.blockEntries,
      );
    }

    const cleanDraftPath = writeDraftFile(
      buildDraftWithFrontMatter(cleanSummary, [
        fixture.validNewBlock,
        fixture.marchPlain,
        fixture.febPlain,
      ]),
    );
    const cleanApply = await runChapterApplyInProcess(
      cli,
      fixture.wiki,
      cleanDraftPath,
    );
    expect(cleanApply.exitCode, cleanApply.envelope.message).toBe(0);
    expect(cleanApply.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    const writtenNote = readFileSync(notePath, "utf8");
    expect(writtenNote).toContain("2026-04 April · Seedlings planted");
    expect(writtenNote).toContain(cleanSummary);
    const storeWritten = readItemStore(storeSelectionIn(fixture.stateHome));
    expect(storeWritten.kind).toBe("ok");
    if (storeWritten.kind !== "ok") return;
    expect(
      storeWritten.value.blockEntries.some(
        (entry) => entry.blockKey === "2026-04 April",
      ),
    ).toBe(true);
  });

  test("from-folder person note without family header reports through-line-name in both plan --draft and chapter apply", async () => {
    const fixture = await setupTwoChapterDraftAuditWiki();
    writeFileSync(
      join(fixture.wiki, "family-table.json"),
      JSON.stringify(
        { ...relationshipPersonTable, familyHeader: "from-folder" },
        null,
        2,
      ),
      "utf8",
    );
    const notePath = join(fixture.wiki, "wiki/people/ada-mercer.md");
    const noteWithoutFamily = readFileSync(notePath, "utf8").replace(
      "family: person\n",
      "",
    );
    expect(noteWithoutFamily).not.toContain("family: person");
    writeFileSync(notePath, noteWithoutFamily, "utf8");

    const draftPath = writeDraftFile(
      buildDraftWithFrontMatter("I keep the shared tool shed key with her.", [
        fixture.validNewBlock,
        fixture.marchPlain,
        fixture.febPlain,
      ]),
    );
    const planAudit = await runChapterPlanDraftInProcess(
      fixture.cli,
      fixture.wiki,
      draftPath,
    );
    expect(planAudit.status).toBe("findings");
    expect(
      planAudit.findings.map(({ check, kind, line }) => ({
        check,
        kind,
        line,
      })),
    ).toEqual([{ check: "draft-audit", kind: "through-line-name", line: 2 }]);

    const applyRun = await runChapterApplyInProcess(
      fixture.cli,
      fixture.wiki,
      draftPath,
    );
    expect(applyRun.exitCode, applyRun.envelope.message).toBe(3);
    expect(applyRun.envelope.result.causeCode).toBe(
      "DOMAIN_WIKI_WRITE_REFUSED",
    );
    expect(applyRun.envelope.result.data).toEqual({
      findings: planAudit.findings,
    });
  });

  test("leading and trailing whitespace on summary produces matching findings in plan --draft and chapter apply", async () => {
    const fixture = await setupTwoChapterDraftAuditWiki();
    const cases: readonly {
      readonly label: string;
      readonly summary: string;
      readonly expectedKind: "through-line-name" | "through-line-too-long";
    }[] = [
      {
        label: "leading space before first name",
        summary: " Ada is a friend from the allotment garden.",
        expectedKind: "through-line-name",
      },
      {
        label: "201-char trailing-space summary",
        summary: `Ada ${"a".repeat(196)} `,
        expectedKind: "through-line-too-long",
      },
    ];

    for (const testCase of cases) {
      const draftPath = writeDraftFile(
        buildDraftWithFrontMatter(testCase.summary, [
          fixture.validNewBlock,
          fixture.marchPlain,
          fixture.febPlain,
        ]),
      );
      const planAudit = await runChapterPlanDraftInProcess(
        fixture.cli,
        fixture.wiki,
        draftPath,
      );
      expect(planAudit.status, testCase.label).toBe("findings");
      expect(
        planAudit.findings.map(({ check, kind, line }) => ({
          check,
          kind,
          line,
        })),
        testCase.label,
      ).toEqual([
        { check: "draft-audit", kind: testCase.expectedKind, line: 2 },
      ]);

      const applyRun = await runChapterApplyInProcess(
        fixture.cli,
        fixture.wiki,
        draftPath,
      );
      expect(
        applyRun.exitCode,
        `${testCase.label}: ${applyRun.envelope.message}`,
      ).toBe(3);
      expect(applyRun.envelope.result.causeCode, testCase.label).toBe(
        "DOMAIN_WIKI_WRITE_REFUSED",
      );
      expect(applyRun.envelope.result.data, testCase.label).toEqual({
        findings: planAudit.findings,
      });
    }
  });
});
