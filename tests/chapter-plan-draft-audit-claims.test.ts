import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { weeklyLogHeader } from "../src/relationship/weekly-log/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { pushBatchInProcess } from "./support/chapter-plan.ts";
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
import {
  chapterFields,
  writeRecordedBlocks,
} from "./support/relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";

const fixtureHealthWords = [
  "anxiety",
  "depression",
  "diagnosis",
  "illness",
  "medication",
  "surgery",
] as const;

function createHealthAuditCli(
  stateHome: string,
  healthWords?: readonly string[],
) {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: "monthly",
      clock: () => new Date(draftAuditClock),
      ...(healthWords === undefined ? {} : { healthWords }),
    },
  });
}

function draftWithHeader(header: string | null, blocks: readonly string[]) {
  const body = buildDraftSection(blocks, { summary: null });
  if (header === null) return body;
  return `${header}\n\n${body}`;
}

function validHeader(summary: string): string {
  return `---\nsummary: "${summary}"\n---`;
}

describe("spec I check 2: inferred health", () => {
  test("an Inferred claim holding a fixture health word gives exactly inferred-health at the claim line", async () => {
    const fixture = await setupTwoChapterDraftAuditWiki();
    const cli = createHealthAuditCli(fixture.stateHome, fixtureHealthWords);
    const block = buildChapterBlock({
      heading: "2026-04 April · Seedlings planted",
      summaryLine: `${fixture.stems.summaryStem} · approved by Ada`,
      claims: [
        "- Observed: We met twice at the allotment.",
        "- Inferred: She seemed tired after the diagnosis last week.",
      ],
      provenanceLine: `${fixture.stems.provenanceStem}; claim evidence 1: chat:1 | 2: chat:2; approved ${draftAuditClosingDay} by Ada`,
    });
    const draftPath = writeDraftFile(
      draftWithHeader(
        validHeader("Ada is a friend from the allotment garden."),
        [block, fixture.marchPlain, fixture.febPlain],
      ),
    );

    const audit = await runChapterPlanDraftInProcess(
      cli,
      fixture.wiki,
      draftPath,
    );
    expect(audit.status).toBe("findings");
    expect(
      audit.findings.map(({ check, kind, line }) => ({ check, kind, line })),
    ).toEqual([{ check: "draft-audit", kind: "inferred-health", line: 12 }]);
    expect(audit.findings[0]?.detail).toContain("Repair:");
  });

  test("negative control: the same health word in an Owner's word claim gives no findings", async () => {
    const fixture = await setupTwoChapterDraftAuditWiki();
    const cli = createHealthAuditCli(fixture.stateHome, fixtureHealthWords);
    await pushBatchInProcess(cli, fixture.wiki, {
      version: 1,
      source: "reflection",
      window: {
        from: "2026-04-01T00:00:00+01:00",
        through: "2026-05-01T00:00:00+01:00",
      },
      records: ["person_ada"],
      items: [
        {
          id: "ref-1",
          kind: "own-words",
          record: "person_ada",
          locator: "reflection:1",
          occurred: "2026-04-15T10:00:00+01:00",
          text: "Ada shared her diagnosis over tea.",
        },
      ],
    });
    const stems = await readPlanStems(cli, fixture.wiki);
    const block = buildChapterBlock({
      heading: "2026-04 April · Seedlings planted",
      summaryLine: `${stems.summaryStem} · approved by Ada`,
      claims: ["- Owner's word: Ada shared her diagnosis over tea."],
      provenanceLine: `${stems.provenanceStem}; claim evidence 1: reflection:1; approved ${draftAuditClosingDay} by Ada`,
    });
    const draftPath = writeDraftFile(
      draftWithHeader(
        validHeader("Ada is a friend from the allotment garden."),
        [block, fixture.marchPlain, fixture.febPlain],
      ),
    );

    const audit = await runChapterPlanDraftInProcess(
      cli,
      fixture.wiki,
      draftPath,
    );
    expect(audit).toEqual({ status: "awaiting-approval", findings: [] });
  });

  test("negative control: the same health word in an Observed claim gives no findings", async () => {
    const fixture = await setupTwoChapterDraftAuditWiki();
    const cli = createHealthAuditCli(fixture.stateHome, fixtureHealthWords);
    const block = buildChapterBlock({
      heading: "2026-04 April · Seedlings planted",
      summaryLine: `${fixture.stems.summaryStem} · approved by Ada`,
      claims: ["- Observed: Ada sent a message about her surgery date."],
      provenanceLine: `${fixture.stems.provenanceStem}; claim evidence 1: chat:1; approved ${draftAuditClosingDay} by Ada`,
    });
    const draftPath = writeDraftFile(
      draftWithHeader(
        validHeader("Ada is a friend from the allotment garden."),
        [block, fixture.marchPlain, fixture.febPlain],
      ),
    );

    const audit = await runChapterPlanDraftInProcess(
      cli,
      fixture.wiki,
      draftPath,
    );
    expect(audit).toEqual({ status: "awaiting-approval", findings: [] });
  });

  test("negative control: the same health word in a Pattern claim gives no findings", async () => {
    const fixture = await setupTwoChapterDraftAuditWiki();
    mkdirSync(join(fixture.wiki, "weekly-log"), { recursive: true });
    writeFileSync(
      join(fixture.wiki, "weekly-log", "2026.tsv"),
      `${[
        weeklyLogHeader,
        "L1\t2026-02-10\t2026-W07\tperson_ada\thealth\tChecked in during winter illness.\t-\tchapter 2026-02\t-\t-\tnormal\t-",
        "L2\t2026-03-10\t2026-W11\tperson_ada\thealth\tChecked in during March illness.\t-\tchapter 2026-03\t-\t-\tnormal\t-",
        "L3\t2026-03-20\t2026-W12\tperson_ada\tpattern-confirmed\tOwner confirmed closer check-ins during illness weeks.\t-\tchapter 2026-02, chapter 2026-03\tL1, L2\t-\tnormal\t-",
      ].join("\n")}\n`,
      "utf8",
    );
    const cli = createHealthAuditCli(fixture.stateHome, fixtureHealthWords);
    const stems = await readPlanStems(cli, fixture.wiki);
    const block = buildChapterBlock({
      heading: "2026-04 April · Seedlings planted",
      summaryLine: `${stems.summaryStem} · approved by Ada`,
      claims: [
        "- Pattern: We check in more closely during illness weeks; Owner confirmed 2026-05-15",
      ],
      provenanceLine: `${stems.provenanceStem}; claim evidence 1: chapter 2026-02, chapter 2026-03, log L3; approved ${draftAuditClosingDay} by Ada`,
    });
    const draftPath = writeDraftFile(
      draftWithHeader(
        validHeader("Ada is a friend from the allotment garden."),
        [block, fixture.marchPlain, fixture.febPlain],
      ),
    );

    const audit = await runChapterPlanDraftInProcess(
      cli,
      fixture.wiki,
      draftPath,
    );
    expect(audit).toEqual({ status: "awaiting-approval", findings: [] });
  });

  test("negative control: the same Inferred claim with healthWords absent gives no findings", async () => {
    const fixture = await setupTwoChapterDraftAuditWiki();
    const cli = createHealthAuditCli(fixture.stateHome);
    const block = buildChapterBlock({
      heading: "2026-04 April · Seedlings planted",
      summaryLine: `${fixture.stems.summaryStem} · approved by Ada`,
      claims: ["- Inferred: She seemed tired after the diagnosis last week."],
      provenanceLine: `${fixture.stems.provenanceStem}; claim evidence 1: chat:1; approved ${draftAuditClosingDay} by Ada`,
    });
    const draftPath = writeDraftFile(
      draftWithHeader(
        validHeader("Ada is a friend from the allotment garden."),
        [block, fixture.marchPlain, fixture.febPlain],
      ),
    );

    const audit = await runChapterPlanDraftInProcess(
      cli,
      fixture.wiki,
      draftPath,
    );
    expect(audit).toEqual({ status: "awaiting-approval", findings: [] });
  });

  test("negative control: an earlier approved chapter with an Inferred health word gives no findings", async () => {
    const marchHeading = "2026-03 March · Spring beds cleared";
    const marchSummary =
      "1 Mar to 31 Mar 2026 · 12 texts · no gaps · approved by Ada";
    const marchPlain = [
      `### ${marchHeading}`,
      "",
      marchSummary,
      "",
      "- Inferred: She may have been dealing with anxiety during the move.",
    ].join("\n");
    const base = await writeRecordedBlocks([
      {
        key: "2026-03 March",
        plain: marchPlain,
        appearance: "approved",
        fields: chapterFields({
          window: "2026-03-01 to 2026-03-31 Europe/Lisbon",
          counted: "12 texts",
          writtenEpisodes: "2",
          otherEpisodes: "0",
          reflections: "0",
          approved: "2026-04-02 by Ada",
        }),
      },
    ]);
    const cli = createHealthAuditCli(base.stateHome, fixtureHealthWords);
    await pushBatchInProcess(cli, base.wiki, {
      version: 1,
      source: "chat",
      window: {
        from: "2026-04-01T00:00:00+01:00",
        through: "2026-05-01T00:00:00+01:00",
      },
      records: ["person_ada"],
      items: [
        {
          id: "chat-1",
          kind: "interaction",
          record: "person_ada",
          channel: "direct",
          locator: "chat:1",
          occurred: "2026-04-10T10:00:00+01:00",
        },
      ],
    });
    const stems = await readPlanStems(cli, base.wiki);
    const aprilBlock = buildChapterBlock({
      heading: "2026-04 April · Seedlings planted",
      summaryLine: `${stems.summaryStem} · approved by Ada`,
      claims: ["- Observed: We met twice at the allotment."],
      provenanceLine: `${stems.provenanceStem}; claim evidence 1: chat:1; approved ${draftAuditClosingDay} by Ada`,
    });
    const draftPath = writeDraftFile(
      draftWithHeader(
        validHeader("Ada is a friend from the allotment garden."),
        [aprilBlock, marchPlain],
      ),
    );

    const audit = await runChapterPlanDraftInProcess(cli, base.wiki, draftPath);
    expect(audit).toEqual({ status: "awaiting-approval", findings: [] });
  });

  test("generated class check: word-boundary and case matching across health words on Inferred claims", async () => {
    const fixture = await setupTwoChapterDraftAuditWiki();
    const cli = createHealthAuditCli(fixture.stateHome, [
      ...fixtureHealthWords,
      "blood pressure",
    ]);
    const cases: readonly {
      readonly claim: string;
      readonly shouldFlag: boolean;
    }[] = [
      ...fixtureHealthWords.map((word) => ({
        claim: `- Inferred: Quiet week following ${word.toUpperCase()}, likely resting.`,
        shouldFlag: true,
      })),
      {
        claim: "- Inferred: Seemed worried about blood   pressure readings.",
        shouldFlag: true,
      },
      {
        claim: "- Inferred: Read an article about illnesses in winter.",
        shouldFlag: false,
      },
      {
        claim: "- Inferred: Shared notes on the allotment schedule.",
        shouldFlag: false,
      },
    ];

    for (const testCase of cases) {
      const block = buildChapterBlock({
        heading: "2026-04 April · Seedlings planted",
        summaryLine: `${fixture.stems.summaryStem} · approved by Ada`,
        claims: [testCase.claim],
        provenanceLine: `${fixture.stems.provenanceStem}; claim evidence 1: chat:1; approved ${draftAuditClosingDay} by Ada`,
      });
      const draftPath = writeDraftFile(
        draftWithHeader(
          validHeader("Ada is a friend from the allotment garden."),
          [block, fixture.marchPlain, fixture.febPlain],
        ),
      );
      const audit = await runChapterPlanDraftInProcess(
        cli,
        fixture.wiki,
        draftPath,
      );
      expect(
        audit.findings
          .filter((finding) => finding.kind !== "fact-not-retained")
          .map(({ check, kind, line }) => ({ check, kind, line })),
      ).toEqual(
        testCase.shouldFlag
          ? [{ check: "draft-audit", kind: "inferred-health", line: 11 }]
          : [],
      );
    }
  });
});
