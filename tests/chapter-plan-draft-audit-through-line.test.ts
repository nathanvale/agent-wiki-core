import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { pushAprilChatBatch } from "./support/chapter-apply.ts";
import {
  buildChapterBlock,
  buildDraftSection,
  draftAuditClock,
  draftAuditClosingDay,
  readPlanStems,
  runChapterPlanDraftInProcess,
  setupTwoChapterDraftAuditWiki,
  writeDraftFile,
} from "./support/draft-audit.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import { firstStoreId, newStateHome } from "./support/ingestion-wiki.ts";
import {
  defaultCombinedRelationshipSettings,
  relationshipPersonTable,
} from "./support/relationship.ts";

function draftWithHeader(header: string | null, blocks: readonly string[]) {
  const body = buildDraftSection(blocks, { summary: null });
  if (header === null) return body;
  return `${header}\n\n${body}`;
}

function validHeader(summary: string): string {
  return `---\nsummary: "${summary}"\n---`;
}

describe("spec I check 7: through-line", () => {
  test("absent, empty, multi-line and extra-key summaries each give exactly through-line-missing", async () => {
    const fixture = await setupTwoChapterDraftAuditWiki();
    const cases: readonly {
      readonly label: string;
      readonly header: string | null;
      readonly expectedLine: number;
    }[] = [
      { label: "no header fields", header: null, expectedLine: 1 },
      { label: "empty header block", header: "---\n\n---", expectedLine: 1 },
      {
        label: "empty summary string",
        header: '---\nsummary: ""\n---',
        expectedLine: 2,
      },
      {
        label: "whitespace-only summary",
        header: '---\nsummary: "   "\n---',
        expectedLine: 2,
      },
      {
        label: "two-line summary",
        header:
          "---\nsummary: |\n  Ada is a friend from the allotment.\n  We share tools.\n---",
        expectedLine: 2,
      },
      {
        label: "folded two-line summary",
        header:
          "---\nsummary: >-\n  Ada is a friend from the allotment.\n  We share tools.\n---",
        expectedLine: 2,
      },
      {
        label: "summary beside another key",
        header:
          '---\ntitle: "Ada Mercer"\nsummary: "Ada is a friend from the allotment."\n---',
        expectedLine: 3,
      },
    ];

    for (const testCase of cases) {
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
        {
          check: "draft-audit",
          kind: "through-line-missing",
          line: testCase.expectedLine,
        },
      ]);
      expect(audit.findings[0]?.detail, testCase.label).toContain("Repair:");
    }
  });

  test("201-character summary gives exactly through-line-too-long; 200-character summary gives none", async () => {
    const fixture = await setupTwoChapterDraftAuditWiki();
    const summary200 = `Ada ${"a".repeat(196)}`;
    const summary201 = `Ada ${"a".repeat(197)}`;
    expect(summary200.length).toBe(200);
    expect(summary201.length).toBe(201);

    const tooLongPath = writeDraftFile(
      draftWithHeader(validHeader(summary201), [
        fixture.validNewBlock,
        fixture.marchPlain,
        fixture.febPlain,
      ]),
    );
    const tooLongAudit = await runChapterPlanDraftInProcess(
      fixture.cli,
      fixture.wiki,
      tooLongPath,
    );
    expect(tooLongAudit.status).toBe("findings");
    expect(
      tooLongAudit.findings.map(({ check, kind, line }) => ({
        check,
        kind,
        line,
      })),
    ).toEqual([
      { check: "draft-audit", kind: "through-line-too-long", line: 2 },
    ]);

    const cleanPath = writeDraftFile(
      draftWithHeader(validHeader(summary200), [
        fixture.validNewBlock,
        fixture.marchPlain,
        fixture.febPlain,
      ]),
    );
    const cleanAudit = await runChapterPlanDraftInProcess(
      fixture.cli,
      fixture.wiki,
      cleanPath,
    );
    expect(cleanAudit).toEqual({ status: "awaiting-approval", findings: [] });
  });

  test("summary not starting with the person's first name gives exactly through-line-name", async () => {
    const fixture = await setupTwoChapterDraftAuditWiki();
    const wrongNamePath = writeDraftFile(
      draftWithHeader(
        validHeader("I keep the shared tool shed key with her."),
        [fixture.validNewBlock, fixture.marchPlain, fixture.febPlain],
      ),
    );
    const audit = await runChapterPlanDraftInProcess(
      fixture.cli,
      fixture.wiki,
      wrongNamePath,
    );
    expect(audit.status).toBe("findings");
    expect(
      audit.findings.map(({ check, kind, line }) => ({ check, kind, line })),
    ).toEqual([{ check: "draft-audit", kind: "through-line-name", line: 2 }]);
  });

  test("negative control: family table with summaryMaxLength null gives no length finding for 201 characters", async () => {
    const fixture = await setupTwoChapterDraftAuditWiki();
    writeFileSync(
      join(fixture.wiki, "family-table.json"),
      JSON.stringify(
        { ...relationshipPersonTable, summaryMaxLength: null },
        null,
        2,
      ),
      "utf8",
    );
    const summary201 = `Ada ${"a".repeat(197)}`;
    const draftPath = writeDraftFile(
      draftWithHeader(validHeader(summary201), [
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

  test("generated class check: boundary lengths and name prefixes on through-line", async () => {
    const fixture = await setupTwoChapterDraftAuditWiki();
    const prefixes: readonly {
      readonly prefix: string;
      readonly nameValid: boolean;
    }[] = [
      { prefix: "Ada ", nameValid: true },
      { prefix: "Ada's ", nameValid: true },
      { prefix: "Ada, ", nameValid: true },
      { prefix: "Adam ", nameValid: false },
      { prefix: "I keep ", nameValid: false },
    ];
    const lengths = [199, 200, 201] as const;

    for (const { prefix, nameValid } of prefixes) {
      for (const targetLength of lengths) {
        const summary = prefix + "x".repeat(targetLength - prefix.length);
        const draftPath = writeDraftFile(
          draftWithHeader(validHeader(summary), [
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
        const expectedKinds = [
          ...(targetLength > 200 ? ["through-line-too-long"] : []),
          ...(nameValid ? [] : ["through-line-name"]),
        ];
        expect(
          audit.findings.map(({ check, kind, line }) => ({
            check,
            kind,
            line,
          })),
          `${prefix} (${String(targetLength)})`,
        ).toEqual(
          expectedKinds.map((kind) => ({
            check: "draft-audit",
            kind,
            line: 2,
          })),
        );
      }
    }
  });

  test("negative control: non-person project record does not require first-name prefix", async () => {
    const projectStateHome = newStateHome();
    const projectWiki = familyWikiFixture({
      table: {
        ...relationshipPersonTable,
        familyHeader: "from-folder",
        families: [
          ...relationshipPersonTable.families,
          {
            family: "project",
            folder: "wiki/projects/",
            headings: [
              { name: "Context", hint: "Say what this is.", optional: false },
              { name: "Relationship", hint: "Log.", optional: true },
              { name: "Evidence", hint: "Evidence.", optional: false },
            ],
          },
        ],
      },
      notes: {
        "wiki/projects/allotment-shed.md": [
          "---",
          'title: "Allotment Shed"',
          'summary: "Shared tool shed at the north gate."',
          'created: "2026-01-10"',
          "tags: [example-wiki]",
          'record_id: "project_shed"',
          "---",
          "",
          "# Allotment Shed",
          "",
          "## Context",
          "",
          "Shared timber shed.",
          "",
          "## Evidence",
          "",
          "- None yet.",
          "",
        ].join("\n"),
      },
      extraFiles: {
        "item-store-id.json": `${JSON.stringify({ version: 1, storeId: firstStoreId })}\n`,
      },
    });
    const projectCli = fixtureWiki({
      environment: { XDG_STATE_HOME: projectStateHome },
      ingestion: true,
      ingestionFamilies: ["person", "project"],
      relationship: {
        ...defaultCombinedRelationshipSettings,
        chapterLength: "monthly",
        clock: () => new Date(draftAuditClock),
      },
    });
    await pushAprilChatBatch(projectCli, projectWiki, "project_shed");
    const projectStems = await readPlanStems(
      projectCli,
      projectWiki,
      "project_shed",
    );
    const projectChapter = buildChapterBlock({
      heading: `${projectStems.chapterKey} ${projectStems.chapterKey === "2025-11" ? "November" : "April"} · Roof repaired`,
      summaryLine: `${projectStems.summaryStem} · approved by Ada`,
      claims: ["- Observed: We replaced two roof panels."],
      provenanceLine: `${projectStems.provenanceStem}; claim evidence 1: chat:1; approved ${draftAuditClosingDay} by Ada`,
    });
    const projectDraftPath = writeDraftFile(
      draftWithHeader(
        validHeader("I keep the shared tool shed key on the porch hook."),
        [projectChapter],
      ),
    );
    const projectAudit = await runChapterPlanDraftInProcess(
      projectCli,
      projectWiki,
      projectDraftPath,
      "project_shed",
    );
    expect(projectAudit).toEqual({
      status: "awaiting-approval",
      findings: [],
    });
  });

  test("YAML front matter forms: multi-line quoted keys and flow mappings are refused; valid single-line block scalars and comments pass", async () => {
    const fixture = await setupTwoChapterDraftAuditWiki();
    const multiLineCases: readonly {
      readonly label: string;
      readonly header: string;
      readonly expectedLine: number;
    }[] = [
      {
        label: "double-quoted key folded two lines",
        header:
          '---\n"summary": >-\n  Ada is a friend.\n  We share tools.\n---',
        expectedLine: 2,
      },
      {
        label: "single-quoted key folded two lines",
        header:
          "---\n'summary': >-\n  Ada is a friend.\n  We share tools.\n---",
        expectedLine: 2,
      },
      {
        label: "flow mapping spanning two lines",
        header:
          '---\n{\n  summary: "Ada is a friend\n  from the allotment."\n}\n---',
        expectedLine: 3,
      },
    ];

    for (const testCase of multiLineCases) {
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
        {
          check: "draft-audit",
          kind: "through-line-missing",
          line: testCase.expectedLine,
        },
      ]);
      expect(audit.findings[0]?.detail, testCase.label).toContain("Repair:");
    }

    const validSingleLineCases: readonly {
      readonly label: string;
      readonly header: string;
    }[] = [
      {
        label: "indent-before-chomp block scalar",
        header: "---\nsummary: >2-\n  Ada is a friend.\n---",
      },
      {
        label: "block scalar with trailing comment",
        header: "---\nsummary: >- # note\n  Ada is a friend.\n---",
      },
      {
        label: "indented YAML comment after single-line summary",
        header: '---\nsummary: "Ada is a friend."\n  # comment\n---',
      },
    ];

    for (const testCase of validSingleLineCases) {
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
      expect(audit, testCase.label).toEqual({
        status: "awaiting-approval",
        findings: [],
      });
    }
  });
});
