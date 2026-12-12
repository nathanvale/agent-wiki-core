import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runChapterApplyInProcess } from "./support/chapter-apply.ts";
import { pushBatchInProcess, recordedChapter } from "./support/chapter-plan.ts";
import {
  buildChapterBlock,
  buildDraftSection,
  draftAuditClosingDay,
  readPlanStems,
  runChapterPlanDraftInProcess,
  setupTwoChapterDraftAuditWiki,
  writeDraftFile,
} from "./support/draft-audit.ts";
import { readObject } from "./support/json.ts";
import {
  addSecondPersonNote,
  baseConfirmedRows,
  buildPatternDraftPath,
  createEmptyWeeklyLogFolder,
  createPatternCli,
  dismissedRow,
  patternLogRow,
  readEnvelopeFindings,
  readEnvelopeStatus,
  sightingFeb,
  sightingMar,
  spawnChapterDraftJson,
  spawnChapterDraftPlain,
  writeWeeklyLogRows,
} from "./support/pattern-claim-audit.ts";
import {
  approvedChapterPlainWith,
  writeRecordedBlocks,
} from "./support/relationship-recorded.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const realCliTimeout = testTimeoutForCommands(4);

describe("spec N ticket 3: pattern-not-in-force claim check", () => {
  test("passes chapter plan --draft and chapter apply when citing an in-force pattern-confirmed row and two non-overlapping chapters", async () => {
    const fixture = await setupTwoChapterDraftAuditWiki();
    writeWeeklyLogRows(fixture.wiki, baseConfirmedRows);
    const cli = createPatternCli(fixture.stateHome);
    const draftPath = await buildPatternDraftPath({
      cli,
      wiki: fixture.wiki,
      marchPlain: fixture.marchPlain,
      febPlain: fixture.febPlain,
      claimEvidence: "chapter 2026-02, chapter 2026-03, log L3",
    });

    const audit = await runChapterPlanDraftInProcess(
      cli,
      fixture.wiki,
      draftPath,
    );
    expect(audit).toEqual({ status: "awaiting-approval", findings: [] });

    const applied = await runChapterApplyInProcess(
      cli,
      fixture.wiki,
      draftPath,
    );
    expect(applied.exitCode, applied.envelope.message).toBe(0);
    const applyData = readObject(
      applied.envelope.result.data,
      "apply data",
      (fields) => fields,
    );
    expect(applyData["status"]).toBe("written");
  });

  test("emits pattern-not-in-force alone when citing no confirming row, a dismissed kind, or a correction-withdrawn confirming row", async () => {
    const cases = [
      {
        label: "no confirming row",
        rows: [sightingFeb, sightingMar],
        claimEvidence: "chapter 2026-02, chapter 2026-03",
      },
      {
        label: "dismissed later",
        rows: [...baseConfirmedRows, dismissedRow],
        claimEvidence: "chapter 2026-02, chapter 2026-03, log L3",
      },
      {
        label: "withdrawn by correction",
        rows: [
          ...baseConfirmedRows,
          patternLogRow({
            id: "L4",
            date: "2026-03-25",
            week: "2026-W13",
            kind: "correction",
            what: "Withdrew L3 confirmation.",
            evidence: "chapter 2026-03",
            refs: "L3",
          }),
        ],
        claimEvidence: "chapter 2026-02, chapter 2026-03, log L3",
      },
    ];

    for (const scenario of cases) {
      const fixture = await setupTwoChapterDraftAuditWiki();
      writeWeeklyLogRows(fixture.wiki, scenario.rows);
      const cli = createPatternCli(fixture.stateHome);
      const draftPath = await buildPatternDraftPath({
        cli,
        wiki: fixture.wiki,
        marchPlain: fixture.marchPlain,
        febPlain: fixture.febPlain,
        claimEvidence: scenario.claimEvidence,
      });

      const audit = await runChapterPlanDraftInProcess(
        cli,
        fixture.wiki,
        draftPath,
      );
      expect(audit.status, scenario.label).toBe("findings");
      expect(
        audit.findings.map((finding) => finding.kind),
        scenario.label,
      ).toEqual(["pattern-not-in-force"]);
      expect(audit.findings[0]?.detail, scenario.label).toContain("Repair:");
    }
  });

  test("single-fault precedence: other-record log row emits evidence-log-other-record without duplicate pattern-not-in-force", async () => {
    const fixture = await setupTwoChapterDraftAuditWiki();
    addSecondPersonNote(fixture.wiki);
    writeWeeklyLogRows(fixture.wiki, [
      patternLogRow({
        id: "L1",
        date: "2026-02-10",
        week: "2026-W07",
        record: "person_sam",
        kind: "repair",
        what: "Sam cleared up a mix-up.",
        evidence: "chat:1",
      }),
      patternLogRow({
        id: "L2",
        date: "2026-03-10",
        week: "2026-W11",
        record: "person_sam",
        kind: "repair",
        what: "Sam reset calmly.",
        evidence: "chat:1",
      }),
      patternLogRow({
        id: "L3",
        date: "2026-03-20",
        week: "2026-W12",
        record: "person_sam",
        kind: "pattern-confirmed",
        what: "Confirmed on Sam's record.",
        evidence: "chat:1",
        refs: "L1, L2",
      }),
    ]);
    const cli = createPatternCli(fixture.stateHome);
    const draftPath = await buildPatternDraftPath({
      cli,
      wiki: fixture.wiki,
      marchPlain: fixture.marchPlain,
      febPlain: fixture.febPlain,
      claimEvidence: "chapter 2026-02, chapter 2026-03, log L3",
    });

    const audit = await runChapterPlanDraftInProcess(
      cli,
      fixture.wiki,
      draftPath,
    );
    expect(audit.status).toBe("findings");
    expect(audit.findings.map((finding) => finding.kind)).toEqual([
      "evidence-log-other-record",
    ]);
  });

  test("single-fault precedence: withheld confirming row emits row-withheld without duplicate pattern-not-in-force", async () => {
    const fixture = await setupTwoChapterDraftAuditWiki();
    writeWeeklyLogRows(fixture.wiki, [
      sightingFeb,
      sightingMar,
      patternLogRow({
        id: "L3",
        date: "2026-03-20",
        week: "2026-W12",
        kind: "pattern-confirmed",
        what: "High-privacy confirmation.",
        evidence: "chapter 2026-02, chapter 2026-03",
        refs: "L1, L2",
        level: "high",
      }),
    ]);
    const cli = createPatternCli(fixture.stateHome);
    const draftPath = await buildPatternDraftPath({
      cli,
      wiki: fixture.wiki,
      marchPlain: fixture.marchPlain,
      febPlain: fixture.febPlain,
      claimEvidence: "chapter 2026-02, chapter 2026-03, log L3",
    });

    const audit = await runChapterPlanDraftInProcess(
      cli,
      fixture.wiki,
      draftPath,
    );
    expect(audit.status).toBe("findings");
    expect(audit.findings.map((finding) => finding.kind)).toEqual([
      "row-withheld",
    ]);
  });

  test("preserves N9 pattern-unconfirmed when Owner confirmed date is omitted", async () => {
    const fixture = await setupTwoChapterDraftAuditWiki();
    writeWeeklyLogRows(fixture.wiki, baseConfirmedRows);
    const cli = createPatternCli(fixture.stateHome);
    const draftPath = await buildPatternDraftPath({
      cli,
      wiki: fixture.wiki,
      marchPlain: fixture.marchPlain,
      febPlain: fixture.febPlain,
      claimLine: "- Pattern: We repair quickly after a short pause.",
      claimEvidence: "chapter 2026-02, chapter 2026-03, log L3",
    });

    const audit = await runChapterPlanDraftInProcess(
      cli,
      fixture.wiki,
      draftPath,
    );
    expect(audit.status).toBe("findings");
    expect(audit.findings.map((finding) => finding.kind)).toEqual([
      "pattern-unconfirmed",
    ]);
  });

  test("N11: before-first + first-chapter confirmation cannot back a Pattern line until two non-overlapping chapters exist", async () => {
    const marchHeading = "2026-03 March · Seed swap";
    const marchSummary =
      "1 Mar to 31 Mar 2026 · 12 texts · no gaps · approved by Ada";
    const marchPlain = approvedChapterPlainWith(marchHeading, marchSummary);
    const seeded = await writeRecordedBlocks([
      recordedChapter({
        key: "2026-03 March",
        heading: marchHeading,
        summaryLine: marchSummary,
        window: "2026-03-01 to 2026-03-31 Europe/Lisbon",
        approved: "2026-04-02 by Ada",
        appearance: "approved",
      }),
    ]);
    const cli = createPatternCli(seeded.stateHome);
    await pushBatchInProcess(cli, seeded.wiki, {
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
          occurred: "2026-04-12T10:00:00+01:00",
        },
      ],
    });
    writeWeeklyLogRows(seeded.wiki, [
      patternLogRow({
        id: "L1",
        date: "2026-02-15",
        week: "2026-W07",
        kind: "repair",
        what: "Cleared up a mix-up before the first chapter.",
        evidence: "chat:1",
      }),
      patternLogRow({
        id: "L2",
        date: "2026-03-15",
        week: "2026-W11",
        kind: "repair",
        what: "Reset calmly during March.",
        evidence: "chapter 2026-03",
      }),
      patternLogRow({
        id: "L3",
        date: "2026-03-20",
        week: "2026-W12",
        kind: "pattern-confirmed",
        what: "Owner confirmed quick repair across before-first and March.",
        evidence: "chat:1, chapter 2026-03",
        refs: "L1, L2",
      }),
    ]);
    const stems = await readPlanStems(cli, seeded.wiki);
    const makeDraft = (evidence: string) =>
      writeDraftFile(
        buildDraftSection(
          [
            buildChapterBlock({
              heading: "2026-04 April · Spring seedlings",
              summaryLine: `${stems.summaryStem} · approved by Ada`,
              claims: [
                "- Pattern: We repair quickly after a short pause; Owner confirmed 2026-05-15",
              ],
              provenanceLine: `${stems.provenanceStem}; claim evidence 1: ${evidence}; approved ${draftAuditClosingDay} by Ada`,
            }),
            marchPlain,
          ],
          { summary: "Ada and I keep a steady spring rhythm." },
        ),
      );

    const oneChapterAudit = await runChapterPlanDraftInProcess(
      cli,
      seeded.wiki,
      makeDraft("chapter 2026-03, log L3"),
    );
    expect(oneChapterAudit.status).toBe("findings");
    expect(oneChapterAudit.findings.map((finding) => finding.kind)).toEqual([
      "pattern-chapter-count",
    ]);

    const twoChapterAudit = await runChapterPlanDraftInProcess(
      cli,
      seeded.wiki,
      makeDraft("chapter 2026-03, chapter 2026-04, log L3"),
    );
    expect(twoChapterAudit).toEqual({
      status: "awaiting-approval",
      findings: [],
    });
  });

  test(
    "mid-flight dismissal via real CLI (JSON and plain): plan --draft passes, dismissing before chapter apply refuses with pattern-not-in-force and leaves note unchanged",
    async () => {
      const fixture = await setupTwoChapterDraftAuditWiki();
      writeWeeklyLogRows(fixture.wiki, baseConfirmedRows);
      const cli = createPatternCli(fixture.stateHome);
      const draftPath = await buildPatternDraftPath({
        cli,
        wiki: fixture.wiki,
        marchPlain: fixture.marchPlain,
        febPlain: fixture.febPlain,
        claimEvidence: "chapter 2026-02, chapter 2026-03, log L3",
      });
      const notePath = join(fixture.wiki, "wiki", "people", "ada-mercer.md");
      const beforeNote = readFileSync(notePath, "utf8");

      const planJson = spawnChapterDraftJson({
        subcommand: "plan",
        wiki: fixture.wiki,
        draftPath,
        stateHome: fixture.stateHome,
      });
      expect(planJson.exitCode, `${planJson.stderr}${planJson.stdout}`).toBe(0);
      expect(readEnvelopeFindings(planJson.stdout)).toEqual([]);

      writeWeeklyLogRows(fixture.wiki, [...baseConfirmedRows, dismissedRow]);

      const applyJson = spawnChapterDraftJson({
        subcommand: "apply",
        wiki: fixture.wiki,
        draftPath,
        stateHome: fixture.stateHome,
      });
      expect(
        applyJson.exitCode,
        `${applyJson.stderr}${applyJson.stdout}`,
      ).not.toBe(0);
      expect(
        readEnvelopeFindings(applyJson.stdout).map((finding) => finding.kind),
      ).toContain("pattern-not-in-force");

      const applyPlain = spawnChapterDraftPlain({
        subcommand: "apply",
        wiki: fixture.wiki,
        draftPath,
        stateHome: fixture.stateHome,
      });
      expect(applyPlain.exitCode, applyPlain.stderr).not.toBe(0);
      expect(applyPlain.stderr).toContain("pattern-not-in-force");
      expect(readFileSync(notePath, "utf8")).toBe(beforeNote);
    },
    realCliTimeout,
  );

  test("no weekly-log folder keeps spec C alone in-process, while an empty weekly-log folder enforces pattern-not-in-force", async () => {
    const fixture = await setupTwoChapterDraftAuditWiki();
    const cli = createPatternCli(fixture.stateHome);
    const draftPath = await buildPatternDraftPath({
      cli,
      wiki: fixture.wiki,
      marchPlain: fixture.marchPlain,
      febPlain: fixture.febPlain,
      claimEvidence: "chapter 2026-02, chapter 2026-03",
    });

    const noFolderAudit = await runChapterPlanDraftInProcess(
      cli,
      fixture.wiki,
      draftPath,
    );
    expect(noFolderAudit).toEqual({
      status: "awaiting-approval",
      findings: [],
    });

    const missingLogDraftPath = await buildPatternDraftPath({
      cli,
      wiki: fixture.wiki,
      marchPlain: fixture.marchPlain,
      febPlain: fixture.febPlain,
      claimEvidence: "chapter 2026-02, chapter 2026-03, log L1",
    });
    const missingLogAudit = await runChapterPlanDraftInProcess(
      cli,
      fixture.wiki,
      missingLogDraftPath,
    );
    expect(missingLogAudit.findings.map((finding) => finding.kind)).toEqual([
      "evidence-log-missing",
    ]);

    createEmptyWeeklyLogFolder(fixture.wiki);
    const emptyFolderDraftPath = await buildPatternDraftPath({
      cli,
      wiki: fixture.wiki,
      marchPlain: fixture.marchPlain,
      febPlain: fixture.febPlain,
      claimEvidence: "chapter 2026-02, chapter 2026-03",
    });
    const emptyFolderAudit = await runChapterPlanDraftInProcess(
      cli,
      fixture.wiki,
      emptyFolderDraftPath,
    );
    expect(emptyFolderAudit.findings.map((finding) => finding.kind)).toEqual([
      "pattern-not-in-force",
    ]);
  });

  test(
    "no weekly-log folder via real CLI: chapter plan --draft and chapter apply pass with spec C Pattern claim alone",
    async () => {
      const fixture = await setupTwoChapterDraftAuditWiki();
      const cli = createPatternCli(fixture.stateHome);
      const draftPath = await buildPatternDraftPath({
        cli,
        wiki: fixture.wiki,
        marchPlain: fixture.marchPlain,
        febPlain: fixture.febPlain,
        claimEvidence: "chapter 2026-02, chapter 2026-03",
      });
      const notePath = join(fixture.wiki, "wiki", "people", "ada-mercer.md");

      const planJson = spawnChapterDraftJson({
        subcommand: "plan",
        wiki: fixture.wiki,
        draftPath,
        stateHome: fixture.stateHome,
      });
      expect(planJson.exitCode, `${planJson.stderr}${planJson.stdout}`).toBe(0);
      expect(readEnvelopeFindings(planJson.stdout)).toEqual([]);

      const applyJson = spawnChapterDraftJson({
        subcommand: "apply",
        wiki: fixture.wiki,
        draftPath,
        stateHome: fixture.stateHome,
      });
      expect(applyJson.exitCode, `${applyJson.stderr}${applyJson.stdout}`).toBe(
        0,
      );
      expect(readEnvelopeStatus(applyJson.stdout)).toBe("written");
      expect(readFileSync(notePath, "utf8")).toContain(
        "- Pattern: We repair quickly after a short pause; Owner confirmed 2026-05-15",
      );
    },
    realCliTimeout,
  );
});
