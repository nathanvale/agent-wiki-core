import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  buildChapterBlock,
  buildDraftSection,
  draftAuditClock,
  draftAuditClosingDay,
  runChapterPlanDraftInProcess,
  setupTwoChapterDraftAuditWiki,
  writeDraftFile,
} from "./support/draft-audit.ts";
import {
  defaultCombinedRelationshipSettings,
  relationshipPersonNote,
} from "./support/relationship.ts";

const fixtureHealthWords = ["diagnosis", "medication"] as const;

type LineCase = {
  readonly label: string;
  readonly expectedCheck: "draft-audit" | "relationship";
  readonly expectedKind: string;
  readonly expectedLine: number;
  readonly clock?: string;
  readonly nonEmptyHeading?: boolean;
  readonly buildDraft: (
    fixture: Awaited<ReturnType<typeof setupTwoChapterDraftAuditWiki>>,
  ) => string;
};

const lineCases: readonly LineCase[] = [
  {
    label: "label-word names the claim line",
    expectedCheck: "relationship",
    expectedKind: "label-word",
    expectedLine: 12,
    buildDraft: (f) =>
      buildDraftSection([
        buildChapterBlock({
          heading: "2026-04 April · Seedlings planted",
          summaryLine: `${f.stems.summaryStem} · approved by Ada`,
          claims: [
            "- Observed: We met at the allotment.",
            "- Observed: She seemed flaky about Saturday.",
          ],
          provenanceLine: `${f.stems.provenanceStem}; claim evidence 1: chat:1 | 2: chat:2; approved ${draftAuditClosingDay} by Ada`,
        }),
        f.marchPlain,
        f.febPlain,
      ]),
  },
  {
    label: "tone-unmarked names the claim line",
    expectedCheck: "relationship",
    expectedKind: "tone-unmarked",
    expectedLine: 12,
    buildDraft: (f) =>
      buildDraftSection([
        buildChapterBlock({
          heading: "2026-04 April · Seedlings planted",
          summaryLine: `${f.stems.summaryStem} · approved by Ada`,
          claims: [
            "- Observed: We met at the allotment.",
            "- Observed: Her reply sounded curt on Friday.",
          ],
          provenanceLine: `${f.stems.provenanceStem}; claim evidence 1: chat:1 | 2: chat:2; approved ${draftAuditClosingDay} by Ada`,
        }),
        f.marchPlain,
        f.febPlain,
      ]),
  },
  {
    label: "evidence-undeclared-source names the claim line",
    expectedCheck: "relationship",
    expectedKind: "evidence-undeclared-source",
    expectedLine: 11,
    buildDraft: (f) =>
      buildDraftSection([
        buildChapterBlock({
          heading: "2026-04 April · Seedlings planted",
          summaryLine: `${f.stems.summaryStem} · approved by Ada`,
          claims: ["- Observed: We met at the allotment."],
          provenanceLine: `${f.stems.provenanceStem}; claim evidence 1: sms:1; approved ${draftAuditClosingDay} by Ada`,
        }),
        f.marchPlain,
        f.febPlain,
      ]),
  },
  {
    label: "inferred-health names the claim line",
    expectedCheck: "draft-audit",
    expectedKind: "inferred-health",
    expectedLine: 12,
    buildDraft: (f) =>
      buildDraftSection([
        buildChapterBlock({
          heading: "2026-04 April · Seedlings planted",
          summaryLine: `${f.stems.summaryStem} · approved by Ada`,
          claims: [
            "- Observed: We met at the allotment.",
            "- Inferred: She seemed tired after the diagnosis.",
          ],
          provenanceLine: `${f.stems.provenanceStem}; claim evidence 1: chat:1 | 2: chat:2; approved ${draftAuditClosingDay} by Ada`,
        }),
        f.marchPlain,
        f.febPlain,
      ]),
  },
  {
    label: "shape-heading-not-empty names draft line 1",
    expectedCheck: "relationship",
    expectedKind: "shape-heading-not-empty",
    expectedLine: 1,
    nonEmptyHeading: true,
    buildDraft: (f) =>
      buildDraftSection([f.validNewBlock, f.marchPlain, f.febPlain]),
  },
  {
    label: "draft-without-section names draft line 1",
    expectedCheck: "draft-audit",
    expectedKind: "draft-without-section",
    expectedLine: 1,
    buildDraft: () =>
      '---\nsummary: "Ada is a friend."\n---\n\n## Notes\n\nHello.\n',
  },
  {
    label: "header-field-invalid names draft line 1",
    expectedCheck: "draft-audit",
    expectedKind: "header-field-invalid",
    expectedLine: 1,
    buildDraft: () => "---\nsummary: [unclosed\n---\n\n## Relationship\n",
  },
  {
    label:
      "earlier-chapter-changed plain edit names earlier chapter heading line",
    expectedCheck: "draft-audit",
    expectedKind: "earlier-chapter-changed",
    expectedLine: 14,
    buildDraft: (f) =>
      buildDraftSection([
        f.validNewBlock,
        f.marchPlain.replace("coffee", "tea"),
        f.febPlain,
      ]),
  },
  {
    label: "earlier-chapter-missing names section heading line",
    expectedCheck: "draft-audit",
    expectedKind: "earlier-chapter-missing",
    expectedLine: 5,
    buildDraft: (f) => buildDraftSection([f.validNewBlock, f.marchPlain]),
  },
  {
    label:
      "earlier-chapter-out-of-order names out-of-order chapter heading line",
    expectedCheck: "draft-audit",
    expectedKind: "earlier-chapter-out-of-order",
    expectedLine: 20,
    buildDraft: (f) =>
      buildDraftSection([f.validNewBlock, f.febPlain, f.marchPlain]),
  },
  {
    label:
      "new-chapter-count two new chapters names second chapter heading line",
    expectedCheck: "draft-audit",
    expectedKind: "new-chapter-count",
    expectedLine: 14,
    buildDraft: (f) =>
      buildDraftSection([
        f.validNewBlock,
        buildChapterBlock({
          heading: "2026-05 May · Extra chapter",
          summaryLine: `${f.stems.summaryStem} · approved by Ada`,
          claims: ["- Observed: Extra line."],
          provenanceLine: `${f.stems.provenanceStem}; claim evidence 1: chat:1; approved ${draftAuditClosingDay} by Ada`,
        }),
        f.marchPlain,
        f.febPlain,
      ]),
  },
  {
    label: "new-chapter-key names new chapter heading line",
    expectedCheck: "draft-audit",
    expectedKind: "new-chapter-key",
    expectedLine: 7,
    buildDraft: (f) =>
      buildDraftSection([
        buildChapterBlock({
          heading: "2026-05 May · Wrong key",
          summaryLine: `${f.stems.summaryStem} · approved by Ada`,
          claims: ["- Observed: We met twice at the allotment."],
          provenanceLine: `${f.stems.provenanceStem}; claim evidence 1: chat:1; approved ${draftAuditClosingDay} by Ada`,
        }),
        f.marchPlain,
        f.febPlain,
      ]),
  },
  {
    label: "summary-differs names summary line",
    expectedCheck: "draft-audit",
    expectedKind: "summary-differs",
    expectedLine: 9,
    buildDraft: (f) =>
      buildDraftSection([
        buildChapterBlock({
          heading: "2026-04 April · Seedlings planted",
          summaryLine:
            "1 Apr to 30 Apr 2026 · 99 texts · no gaps · approved by Ada",
          claims: ["- Observed: We met twice at the allotment."],
          provenanceLine: `${f.stems.provenanceStem}; claim evidence 1: chat:1; approved ${draftAuditClosingDay} by Ada`,
        }),
        f.marchPlain,
        f.febPlain,
      ]),
  },
  {
    label: "locator-not-held in chapter names claim line",
    expectedCheck: "draft-audit",
    expectedKind: "locator-not-held",
    expectedLine: 12,
    buildDraft: (f) =>
      buildDraftSection([
        buildChapterBlock({
          heading: "2026-04 April · Seedlings planted",
          summaryLine: `${f.stems.summaryStem} · approved by Ada`,
          claims: [
            "- Observed: We met twice at the allotment.",
            "- Observed: We shared tools on Tuesday.",
          ],
          provenanceLine: `${f.stems.provenanceStem}; claim evidence 1: chat:1 | 2: chat:missing; approved ${draftAuditClosingDay} by Ada`,
        }),
        f.marchPlain,
        f.febPlain,
      ]),
  },
  {
    label: "provenance-missing names new chapter heading line",
    expectedCheck: "draft-audit",
    expectedKind: "provenance-missing",
    expectedLine: 7,
    buildDraft: (f) =>
      buildDraftSection([
        buildChapterBlock({
          heading: "2026-04 April · Seedlings planted",
          summaryLine: `${f.stems.summaryStem} · approved by Ada`,
          claims: ["- Observed: We met twice at the allotment."],
          provenanceLine: null,
        }),
        f.marchPlain,
        f.febPlain,
      ]),
  },
  {
    label: "provenance-malformed names provenance line",
    expectedCheck: "draft-audit",
    expectedKind: "provenance-malformed",
    expectedLine: 12,
    buildDraft: (f) =>
      buildDraftSection([
        buildChapterBlock({
          heading: "2026-04 April · Seedlings planted",
          summaryLine: `${f.stems.summaryStem} · approved by Ada`,
          claims: ["- Observed: We met twice at the allotment."],
          provenanceLine: "not a valid provenance string",
        }),
        f.marchPlain,
        f.febPlain,
      ]),
  },
  {
    label: "provenance-differs names provenance line",
    expectedCheck: "draft-audit",
    expectedKind: "provenance-differs",
    expectedLine: 12,
    buildDraft: (f) =>
      buildDraftSection([
        buildChapterBlock({
          heading: "2026-04 April · Seedlings planted",
          summaryLine: `${f.stems.summaryStem} · approved by Ada`,
          claims: ["- Observed: We met twice at the allotment."],
          provenanceLine: `${f.stems.provenanceStem.replace(/read-through \d+/, "read-through 99")}; claim evidence 1: chat:1; approved ${draftAuditClosingDay} by Ada`,
        }),
        f.marchPlain,
        f.febPlain,
      ]),
  },
  {
    label: "approval-date names provenance line",
    expectedCheck: "draft-audit",
    expectedKind: "approval-date",
    expectedLine: 12,
    buildDraft: (f) =>
      buildDraftSection([
        buildChapterBlock({
          heading: "2026-04 April · Seedlings planted",
          summaryLine: `${f.stems.summaryStem} · approved by Ada`,
          claims: ["- Observed: We met twice at the allotment."],
          provenanceLine: `${f.stems.provenanceStem}; claim evidence 1: chat:1; approved 2026-05-14 by Ada`,
        }),
        f.marchPlain,
        f.febPlain,
      ]),
  },
  {
    label: "summary-mismatch names summary line",
    expectedCheck: "relationship",
    expectedKind: "summary-mismatch",
    expectedLine: 9,
    buildDraft: (f) =>
      buildDraftSection([
        buildChapterBlock({
          heading: "2026-04 April · Seedlings planted",
          summaryLine: `${f.stems.summaryStem} · approved by Sam`,
          claims: ["- Observed: We met twice at the allotment."],
          provenanceLine: `${f.stems.provenanceStem}; claim evidence 1: chat:1; approved ${draftAuditClosingDay} by Ada`,
        }),
        f.marchPlain,
        f.febPlain,
      ]),
  },
  {
    label: "new-chapter-too-soon names new chapter heading line",
    expectedCheck: "draft-audit",
    expectedKind: "new-chapter-too-soon",
    expectedLine: 7,
    clock: "2026-04-30T12:00:00Z",
    buildDraft: (f) =>
      buildDraftSection([f.validNewBlock, f.marchPlain, f.febPlain]),
  },
  {
    label: "through-line-missing names summary header line when empty",
    expectedCheck: "draft-audit",
    expectedKind: "through-line-missing",
    expectedLine: 2,
    buildDraft: (f) =>
      `---\nsummary: ""\n---\n\n${buildDraftSection([f.validNewBlock, f.marchPlain, f.febPlain], { summary: null })}`,
  },
  {
    label: "through-line-too-long names summary header line",
    expectedCheck: "draft-audit",
    expectedKind: "through-line-too-long",
    expectedLine: 2,
    buildDraft: (f) =>
      buildDraftSection([f.validNewBlock, f.marchPlain, f.febPlain], {
        summary: `Ada ${"a".repeat(197)}`,
      }),
  },
  {
    label: "through-line-name names summary header line",
    expectedCheck: "draft-audit",
    expectedKind: "through-line-name",
    expectedLine: 2,
    buildDraft: (f) =>
      buildDraftSection([f.validNewBlock, f.marchPlain, f.febPlain], {
        summary: "I keep the shared tool shed key.",
      }),
  },
];

describe("spec I check 8: draft lines", () => {
  test("every finding kind from checks 2 to 7 reports its exact draft line", async () => {
    const fixture = await setupTwoChapterDraftAuditWiki();
    const notePath = join(fixture.wiki, "wiki/people/ada-mercer.md");

    for (const testCase of lineCases) {
      const targetWiki =
        testCase.nonEmptyHeading === true
          ? (await setupTwoChapterDraftAuditWiki()).wiki
          : fixture.wiki;
      const targetStateHome =
        testCase.nonEmptyHeading === true
          ? (await setupTwoChapterDraftAuditWiki()).stateHome
          : fixture.stateHome;
      let runWiki = targetWiki;
      let runStateHome = targetStateHome;
      if (testCase.nonEmptyHeading === true) {
        const headingFixture = await setupTwoChapterDraftAuditWiki();
        runWiki = headingFixture.wiki;
        runStateHome = headingFixture.stateHome;
        writeFileSync(
          join(runWiki, "wiki/people/ada-mercer.md"),
          relationshipPersonNote({
            recordId: "person_ada",
            currentContext: "Keep discussions brief.",
            relationship: `${headingFixture.marchPlain}\n\n${headingFixture.febPlain}`,
          }),
          "utf8",
        );
      }
      const cli = fixtureWiki({
        environment: { XDG_STATE_HOME: runStateHome },
        ingestion: true,
        relationship: {
          ...defaultCombinedRelationshipSettings,
          chapterLength: "monthly",
          clock: () => new Date(testCase.clock ?? draftAuditClock),
          healthWords: fixtureHealthWords,
        },
      });
      const draftPath = writeDraftFile(testCase.buildDraft(fixture));
      const audit = await runChapterPlanDraftInProcess(cli, runWiki, draftPath);
      const matched = audit.findings.find(
        (finding) =>
          finding.check === testCase.expectedCheck &&
          finding.kind === testCase.expectedKind,
      );
      expect(matched, `${testCase.label} (note: ${notePath})`).toBeDefined();
      expect(matched?.line, testCase.label).toBe(testCase.expectedLine);
    }
  });
});
