import { describe, expect, test } from "bun:test";
import { pushBatchInProcess, recordedChapter } from "./support/chapter-plan.ts";
import {
  buildDraftSection,
  createDraftAuditCli,
  readPlanStems,
  runChapterPlanDraftInProcess,
  writeDraftFile,
} from "./support/draft-audit.ts";
import {
  approvedChapterPlainWith,
  briefPlain,
  writeRecordedBlocks,
} from "./support/relationship-recorded.ts";

async function setupBriefDraftAuditWiki() {
  const noteBriefPlain = briefPlain.replaceAll("2026-07", "2026-03");
  const briefFields = "claim evidence 1: chapter 2026-03; read 2026-04-02";
  const marchHeading = "2026-03 March · Spring beds cleared";
  const marchSummary =
    "1 Mar to 31 Mar 2026 · 12 texts · no gaps · approved by Ada";
  const febHeading = "2026-02 February · Winter rain";
  const febSummary =
    "1 Feb to 28 Feb 2026 · 12 texts · no gaps · approved by Ada";
  const marchPlain = approvedChapterPlainWith(marchHeading, marchSummary);
  const febPlain = approvedChapterPlainWith(febHeading, febSummary);

  const base = await writeRecordedBlocks([
    {
      key: "The story so far",
      plain: noteBriefPlain,
      appearance: "generated",
      fields: briefFields,
    },
    recordedChapter({
      key: "2026-03 March",
      heading: marchHeading,
      summaryLine: marchSummary,
      window: "2026-03-01 to 2026-03-31 Europe/Lisbon",
      approved: "2026-04-02 by Ada",
      appearance: "approved",
    }),
    recordedChapter({
      key: "2026-02 February",
      heading: febHeading,
      summaryLine: febSummary,
      window: "2026-02-01 to 2026-02-28 Europe/Lisbon",
      approved: "2026-03-02 by Ada",
      appearance: "approved",
    }),
  ]);
  const cli = createDraftAuditCli(base.stateHome);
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
      {
        id: "chat-2",
        kind: "interaction",
        record: "person_ada",
        channel: "direct",
        locator: "chat:2",
        occurred: "2026-04-12T10:00:00+01:00",
      },
    ],
  });
  const stems = await readPlanStems(cli, base.wiki);
  expect(stems.chapterKey).toBe("2026-04");
  return {
    wiki: base.wiki,
    cli,
    stems,
    noteBriefPlain,
    briefFields,
    marchPlain,
    febPlain,
  };
}

describe("spec I check 4: brief provenance and brief removal", () => {
  test("reports new-chapter-count when a due draft repeats the brief with its recorded provenance line and adds no new chapter", async () => {
    const fixture = await setupBriefDraftAuditWiki();

    const unchangedBriefWithProvenance = `${fixture.noteBriefPlain}\nprovenance: ${fixture.briefFields}`;
    const unchangedDraftPath = writeDraftFile(
      buildDraftSection(
        [unchangedBriefWithProvenance, fixture.marchPlain, fixture.febPlain],
        { summary: null },
      ),
    );
    expect(
      await runChapterPlanDraftInProcess(
        fixture.cli,
        fixture.wiki,
        unchangedDraftPath,
      ),
    ).toEqual({
      status: "findings",
      findings: [
        {
          check: "draft-audit",
          kind: "new-chapter-count",
          line: 1,
          detail:
            'Chapter "2026-04" is due, but the draft adds no new chapter and changes no other block. Repair: add the new chapter for "2026-04" built from chapter plan\'s stems.',
        },
      ],
    });

    const changedBriefWithProvenance = `${fixture.noteBriefPlain}\nprovenance: claim evidence 1: chapter 2026-03; read 2026-05-15`;
    const changedDraftPath = writeDraftFile(
      buildDraftSection(
        [changedBriefWithProvenance, fixture.marchPlain, fixture.febPlain],
        { summary: null },
      ),
    );
    expect(
      await runChapterPlanDraftInProcess(
        fixture.cli,
        fixture.wiki,
        changedDraftPath,
      ),
    ).toEqual({
      status: "awaiting-approval",
      findings: [],
    });
  });

  test("counts removing the note's brief as a block change on a due draft with no new chapter", async () => {
    const fixture = await setupBriefDraftAuditWiki();

    const removedBriefDraftPath = writeDraftFile(
      buildDraftSection([fixture.marchPlain, fixture.febPlain], {
        summary: null,
      }),
    );
    expect(
      await runChapterPlanDraftInProcess(
        fixture.cli,
        fixture.wiki,
        removedBriefDraftPath,
      ),
    ).toEqual({
      status: "awaiting-approval",
      findings: [],
    });

    const keptBriefDraftPath = writeDraftFile(
      buildDraftSection(
        [fixture.noteBriefPlain, fixture.marchPlain, fixture.febPlain],
        { summary: null },
      ),
    );
    expect(
      await runChapterPlanDraftInProcess(
        fixture.cli,
        fixture.wiki,
        keptBriefDraftPath,
      ),
    ).toEqual({
      status: "findings",
      findings: [
        {
          check: "draft-audit",
          kind: "new-chapter-count",
          line: 1,
          detail:
            'Chapter "2026-04" is due, but the draft adds no new chapter and changes no other block. Repair: add the new chapter for "2026-04" built from chapter plan\'s stems.',
        },
      ],
    });
  });
});
