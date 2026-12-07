import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pushBatchInProcess, recordedChapter } from "./support/chapter-plan.ts";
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
import {
  approvedChapterPlainWith,
  writeRecordedBlocks,
} from "./support/relationship-recorded.ts";

describe("spec I check 4: history immutability, chapter count, chapter key and summary stem", () => {
  test("reports earlier-chapter-changed for one-character and whitespace edits across every content line, and passes when only line endings change", async () => {
    const fixture = await setupTwoChapterDraftAuditWiki();

    const crlfDraftPath = writeDraftFile(
      buildDraftSection(
        [fixture.validNewBlock, fixture.marchPlain, fixture.febPlain],
        { lineEnding: "\r\n" },
      ),
    );
    expect(
      await runChapterPlanDraftInProcess(
        fixture.cli,
        fixture.wiki,
        crlfDraftPath,
      ),
    ).toEqual({
      status: "awaiting-approval",
      findings: [],
    });

    const oneCharEdits: readonly {
      readonly label: string;
      readonly mutatedMarch: string;
    }[] = [
      {
        label: "one-character edit in moment title",
        mutatedMarch: fixture.marchPlain.replace("cleared", "clearex"),
      },
      {
        label: "one-character edit in claim text",
        mutatedMarch: fixture.marchPlain.replace("coffee", "coffeX"),
      },
      {
        label: "whitespace edit adding internal space in claim",
        mutatedMarch: fixture.marchPlain.replace("twice for", "twice  for"),
      },
      {
        label: "whitespace edit adding trailing space on claim",
        mutatedMarch: `${fixture.marchPlain} `,
      },
    ];

    for (const editCase of oneCharEdits) {
      const draftPath = writeDraftFile(
        buildDraftSection([
          fixture.validNewBlock,
          editCase.mutatedMarch,
          fixture.febPlain,
        ]),
      );
      const audit = await runChapterPlanDraftInProcess(
        fixture.cli,
        fixture.wiki,
        draftPath,
      );
      expect(audit.status, editCase.label).toBe("findings");
      expect(
        audit.findings
          .filter((finding) => finding.check === "draft-audit")
          .map((finding) => ({
            check: finding.check,
            kind: finding.kind,
            line: finding.line,
          })),
        editCase.label,
      ).toEqual([
        { check: "draft-audit", kind: "earlier-chapter-changed", line: 14 },
      ]);
    }
  });

  test("reports removed earlier chapter, two swapped, two new chapters, wrong chapter key, and summary line differences", async () => {
    const fixture = await setupTwoChapterDraftAuditWiki();

    const removedPath = writeDraftFile(
      buildDraftSection([fixture.validNewBlock, fixture.marchPlain]),
    );
    const removedAudit = await runChapterPlanDraftInProcess(
      fixture.cli,
      fixture.wiki,
      removedPath,
    );
    expect(removedAudit.status).toBe("findings");
    expect(
      removedAudit.findings.map((finding) => ({
        check: finding.check,
        kind: finding.kind,
        line: finding.line,
      })),
    ).toEqual([
      { check: "draft-audit", kind: "earlier-chapter-missing", line: 5 },
    ]);

    const swappedPath = writeDraftFile(
      buildDraftSection([
        fixture.validNewBlock,
        fixture.febPlain,
        fixture.marchPlain,
      ]),
    );
    const swappedAudit = await runChapterPlanDraftInProcess(
      fixture.cli,
      fixture.wiki,
      swappedPath,
    );
    expect(swappedAudit.status).toBe("findings");
    expect(
      swappedAudit.findings
        .filter((finding) => finding.check === "draft-audit")
        .map((finding) => ({
          check: finding.check,
          kind: finding.kind,
          line: finding.line,
        })),
    ).toEqual([
      { check: "draft-audit", kind: "earlier-chapter-out-of-order", line: 20 },
    ]);

    const secondNewBlock = buildChapterBlock({
      heading: "2026-05 May · Early harvest",
      summaryLine: "1 May to 31 May 2026 · 2 texts · 1 gap · approved by Ada",
      claims: ["- Observed: We harvested early peas."],
      provenanceLine: `${fixture.stems.provenanceStem.replace("2026-04-01 to 2026-04-30", "2026-05-01 to 2026-05-31")}; claim evidence 1: chat:1; approved ${draftAuditClosingDay} by Ada`,
    });
    const twoNewPath = writeDraftFile(
      buildDraftSection([
        secondNewBlock,
        fixture.validNewBlock,
        fixture.marchPlain,
        fixture.febPlain,
      ]),
    );
    const twoNewAudit = await runChapterPlanDraftInProcess(
      fixture.cli,
      fixture.wiki,
      twoNewPath,
    );
    expect(twoNewAudit.status).toBe("findings");
    expect(
      twoNewAudit.findings
        .filter((finding) => finding.check === "draft-audit")
        .map((finding) => ({
          check: finding.check,
          kind: finding.kind,
          line: finding.line,
        })),
    ).toEqual([{ check: "draft-audit", kind: "new-chapter-count", line: 14 }]);

    const wrongKeyBlock = buildChapterBlock({
      heading: "2026-05 May · Wrong month key",
      summaryLine: `${fixture.stems.summaryStem} · approved by Ada`,
      claims: ["- Observed: We met twice at the allotment."],
      provenanceLine: `${fixture.stems.provenanceStem}; claim evidence 1: chat:1; approved ${draftAuditClosingDay} by Ada`,
    });
    const wrongKeyPath = writeDraftFile(
      buildDraftSection([wrongKeyBlock, fixture.marchPlain, fixture.febPlain]),
    );
    const wrongKeyAudit = await runChapterPlanDraftInProcess(
      fixture.cli,
      fixture.wiki,
      wrongKeyPath,
    );
    expect(wrongKeyAudit.status).toBe("findings");
    expect(
      wrongKeyAudit.findings
        .filter((finding) => finding.check === "draft-audit")
        .map((finding) => ({
          check: finding.check,
          kind: finding.kind,
          line: finding.line,
        })),
    ).toEqual([{ check: "draft-audit", kind: "new-chapter-key", line: 7 }]);

    const wrongCountedBlock = buildChapterBlock({
      heading: "2026-04 April · Seedlings planted",
      summaryLine: `${fixture.stems.summaryStem.replace("2 texts", "9 texts")} · approved by Ada`,
      claims: ["- Observed: We met twice at the allotment."],
      provenanceLine: `${fixture.stems.provenanceStem}; claim evidence 1: chat:1; approved ${draftAuditClosingDay} by Ada`,
    });
    const wrongCountedPath = writeDraftFile(
      buildDraftSection([
        wrongCountedBlock,
        fixture.marchPlain,
        fixture.febPlain,
      ]),
    );
    const wrongCountedAudit = await runChapterPlanDraftInProcess(
      fixture.cli,
      fixture.wiki,
      wrongCountedPath,
    );
    expect(wrongCountedAudit.status).toBe("findings");
    expect(
      wrongCountedAudit.findings
        .filter((finding) => finding.check === "draft-audit")
        .map((finding) => ({
          check: finding.check,
          kind: finding.kind,
          line: finding.line,
        })),
    ).toEqual([{ check: "draft-audit", kind: "summary-differs", line: 9 }]);

    const wrongGapsBlock = buildChapterBlock({
      heading: "2026-04 April · Seedlings planted",
      summaryLine: `${fixture.stems.summaryStem.replace("1 gap", "no gaps")} · approved by Ada`,
      claims: ["- Observed: We met twice at the allotment."],
      provenanceLine: `${fixture.stems.provenanceStem}; claim evidence 1: chat:1; approved ${draftAuditClosingDay} by Ada`,
    });
    const wrongGapsPath = writeDraftFile(
      buildDraftSection([wrongGapsBlock, fixture.marchPlain, fixture.febPlain]),
    );
    const wrongGapsAudit = await runChapterPlanDraftInProcess(
      fixture.cli,
      fixture.wiki,
      wrongGapsPath,
    );
    expect(wrongGapsAudit.status).toBe("findings");
    expect(
      wrongGapsAudit.findings
        .filter((finding) => finding.check === "draft-audit")
        .map((finding) => ({
          check: finding.check,
          kind: finding.kind,
          line: finding.line,
        })),
    ).toEqual([{ check: "draft-audit", kind: "summary-differs", line: 9 }]);

    const missingHeadingPath = writeDraftFile(
      "### 2026-04 April · Missing section heading\n",
    );
    const missingHeadingAudit = await runChapterPlanDraftInProcess(
      fixture.cli,
      fixture.wiki,
      missingHeadingPath,
    );
    expect(missingHeadingAudit.status).toBe("findings");
    expect(
      missingHeadingAudit.findings.map((finding) => ({
        check: finding.check,
        kind: finding.kind,
        line: finding.line,
      })),
    ).toEqual([
      { check: "draft-audit", kind: "draft-without-section", line: 1 },
    ]);
  });

  test("keeps a later draft chapter in spliced order when closing an earlier due chapter", async () => {
    const marchHeading = "2026-03 March · Spring beds cleared";
    const marchSummary =
      "1 Mar to 31 Mar 2026 · 12 texts · no gaps · approved by Ada";
    const febHeading = "2026-02 February · Winter rain";
    const febSummary =
      "1 Feb to 28 Feb 2026 · 12 texts · no gaps · approved by Ada";
    const marchPlain = approvedChapterPlainWith(marchHeading, marchSummary);
    const febPlain = approvedChapterPlainWith(febHeading, febSummary);

    const base = await writeRecordedBlocks([
      recordedChapter({
        key: "2026-05 May",
        heading: "2026-05 May · draft, closes 1 Jun",
        summaryLine:
          "1 May to 15 May 2026 so far · 12 texts · no gaps · not yet approved",
        window: "2026-05-01 to 2026-05-15 Europe/Lisbon",
        approved: null,
        appearance: "draft",
      }),
      recordedChapter({
        key: "2026-04 April",
        heading: "2026-04 April · draft, closes 1 May",
        summaryLine:
          "1 Apr to 30 Apr 2026 so far · 12 texts · no gaps · not yet approved",
        window: "2026-04-01 to 2026-04-30 Europe/Lisbon",
        approved: null,
        appearance: "draft",
      }),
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
    const aprilBlock = buildChapterBlock({
      heading: "2026-04 April · Seedlings planted",
      summaryLine: `${stems.summaryStem} · approved by Ada`,
      claims: ["- Observed: We met twice at the allotment."],
      provenanceLine: `${stems.provenanceStem}; claim evidence 1: chat:1; approved ${draftAuditClosingDay} by Ada`,
    });
    const draftPath = writeDraftFile(
      buildDraftSection([aprilBlock, marchPlain, febPlain]),
    );

    expect(
      await runChapterPlanDraftInProcess(cli, base.wiki, draftPath),
    ).toEqual({
      status: "awaiting-approval",
      findings: [],
    });
  });

  test("preserves note order when an unmarked approved chapter sits above a marked approved chapter", async () => {
    const marchHeading = "2026-03 March · Spring beds cleared";
    const marchSummary =
      "1 Mar to 31 Mar 2026 · 12 texts · no gaps · approved by Ada";
    const febHeading = "2026-02 February · Winter rain";
    const febSummary =
      "1 Feb to 28 Feb 2026 · 12 texts · no gaps · approved by Ada";
    const marchPlain = approvedChapterPlainWith(marchHeading, marchSummary);
    const febPlain = approvedChapterPlainWith(febHeading, febSummary);

    const base = await writeRecordedBlocks([
      recordedChapter({
        key: "2026-02 February",
        heading: febHeading,
        summaryLine: febSummary,
        window: "2026-02-01 to 2026-02-28 Europe/Lisbon",
        approved: "2026-03-02 by Ada",
        appearance: "approved",
      }),
    ]);

    const notePath = join(base.wiki, "wiki/people/ada-mercer.md");
    const noteText = readFileSync(notePath, "utf8");
    const updatedNote = noteText.replace(
      "## Relationship\n\n",
      `## Relationship\n\n${marchPlain}\n\n`,
    );
    expect(updatedNote).not.toBe(noteText);
    writeFileSync(notePath, updatedNote, "utf8");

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
    const aprilBlock = buildChapterBlock({
      heading: "2026-04 April · Seedlings planted",
      summaryLine: `${stems.summaryStem} · approved by Ada`,
      claims: ["- Observed: We met twice at the allotment."],
      provenanceLine: `${stems.provenanceStem}; claim evidence 1: chat:1; approved ${draftAuditClosingDay} by Ada`,
    });
    const draftPath = writeDraftFile(
      buildDraftSection([aprilBlock, marchPlain, febPlain]),
    );

    expect(
      await runChapterPlanDraftInProcess(cli, base.wiki, draftPath),
    ).toEqual({
      status: "awaiting-approval",
      findings: [],
    });
  });
});
