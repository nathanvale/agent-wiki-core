import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildDraftWithFrontMatter,
  createChapterApplyCli,
  createChapterApplyWiki,
  draftAuditClock,
  pushAprilChatBatch,
} from "./support/chapter-apply.ts";
import {
  chapterApplyArgs,
  createSecondWikiInStateHome,
  runChapterApplyCrash,
  stateHandleFor,
} from "./support/chapter-apply-settle.ts";
import {
  buildChapterBlock,
  readPlanStems,
  writeDraftFile,
} from "./support/draft-audit.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import { readObject, readString } from "./support/json.ts";
import { relationshipPersonNote } from "./support/relationship.ts";
import {
  cleanDraftRow,
  crashProcessEnv,
  createWeeklyLogApplyCli,
  readWeeklyLogFindingsFromData,
  seedWeeklyLogApplyWiki,
  spawnCrashProcess,
  writeWeeklyLogDraft,
} from "./support/weekly-log-apply.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const processTimeout = testTimeoutForCommands(6);

describe("spec P ticket 2 AC 3: audit refusal, unfinished case preservation, and cross-command blocking", () => {
  for (const scenario of [
    {
      name: "row-id-gap",
      badRow: cleanDraftRow({ id: "L5" }),
      expectedKind: "row-id-gap",
    },
    {
      name: "bad cell (invalid log kind)",
      badRow: cleanDraftRow({ kind: "not-a-kind" }),
      expectedKind: "log-row-kind",
    },
    {
      name: "locator-not-held",
      badRow: cleanDraftRow({ evidence: "chat:missing-locator" }),
      expectedKind: "locator-not-held",
    },
    {
      name: "draft non-dash seal",
      badRow: cleanDraftRow({
        seal: "v1:sha256:0000000000000000000000000000000000000000000000000000000000000000",
      }),
      expectedKind: "log-row-seal",
    },
  ]) {
    test(`refuses ${scenario.name} with findings matching weekly-log plan --draft and leaves disk untouched`, async () => {
      const { wiki, stateHome, cli } = await seedWeeklyLogApplyWiki();
      const draftPath = writeWeeklyLogDraft([scenario.badRow]);

      const planRun = await cli.inProcess([
        "weekly-log",
        "plan",
        "--wiki",
        wiki,
        "--record",
        "person_ada",
        "--draft",
        draftPath,
      ]);
      const applyRun = await cli.inProcess([
        "weekly-log",
        "apply",
        "--wiki",
        wiki,
        "--record",
        "person_ada",
        "--draft",
        draftPath,
      ]);
      expect(planRun.kind).toBe("envelope");
      expect(applyRun.kind).toBe("envelope");
      if (planRun.kind !== "envelope" || applyRun.kind !== "envelope") return;

      expect(applyRun.envelope.result.causeCode).toBe(
        "DOMAIN_WIKI_WRITE_REFUSED",
      );
      const applyFindings = readWeeklyLogFindingsFromData(
        applyRun.envelope.result.data,
      );
      const planData = readObject(
        planRun.envelope.result.data,
        "plan data",
        (r) => r,
      );
      const planFindings = readWeeklyLogFindingsFromData(planData["draft"]);
      expect(applyFindings).toEqual(planFindings);
      expect(
        applyFindings.some((finding) => finding.kind === scenario.expectedKind),
      ).toBe(true);
      expect(existsSync(join(wiki, "weekly-log"))).toBe(false);
      const report = stateHandleFor(stateHome).report();
      expect(report.ok ? report.unfinished.length : 0).toBe(0);

      const fixedDraft = writeWeeklyLogDraft([cleanDraftRow()]);
      const fixedRun = await cli.inProcess([
        "weekly-log",
        "apply",
        "--wiki",
        wiki,
        "--record",
        "person_ada",
        "--draft",
        fixedDraft,
      ]);
      expect(fixedRun.kind).toBe("envelope");
      if (fixedRun.kind === "envelope") {
        expect(fixedRun.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
        const fixedData = readObject(
          fixedRun.envelope.result.data,
          "fixed data",
          (r, p) => ({ status: readString(r["status"], `${p}.status`) }),
        );
        expect(fixedData.status).toBe("written");
      }
    });
  }

  test("refuses empty draft with DOMAIN_PRECONDITION_UNMET and leaves no weekly-log folder", async () => {
    const { wiki, stateHome, cli } = await seedWeeklyLogApplyWiki();
    const emptyDraft = writeWeeklyLogDraft([]);
    const run = await cli.inProcess([
      "weekly-log",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      emptyDraft,
    ]);
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(existsSync(join(wiki, "weekly-log"))).toBe(false);
    const report = stateHandleFor(stateHome).report();
    expect(report.ok ? report.unfinished.length : 0).toBe(0);
  });

  test("refuses identical re-send when --record differs from the draft row record instead of returning unchanged", async () => {
    const { wiki, cli } = await seedWeeklyLogApplyWiki();
    writeFileSync(
      join(wiki, "wiki/people/bob-smith.md"),
      relationshipPersonNote({ recordId: "person_bob", relationship: "" }),
      "utf8",
    );
    const draftPath = writeWeeklyLogDraft([cleanDraftRow()]);
    const first = await cli.inProcess([
      "weekly-log",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      draftPath,
    ]);
    expect(first.kind).toBe("envelope");
    if (first.kind !== "envelope") return;
    expect(first.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");

    const wrongRecord = await cli.inProcess([
      "weekly-log",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "person_bob",
      "--draft",
      draftPath,
    ]);
    expect(wrongRecord.kind).toBe("envelope");
    if (wrongRecord.kind !== "envelope") return;
    expect(wrongRecord.envelope.result.causeCode).toBe(
      "DOMAIN_WIKI_WRITE_REFUSED",
    );
  });

  test("refuses re-sending a landed row carrying its real stored seal with log-row-seal instead of returning unchanged", async () => {
    const { wiki, cli } = await seedWeeklyLogApplyWiki();
    const first = await cli.inProcess([
      "weekly-log",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      writeWeeklyLogDraft([cleanDraftRow()]),
    ]);
    expect(first.kind).toBe("envelope");
    if (first.kind !== "envelope") return;
    expect(first.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");

    const landedLine =
      readFileSync(join(wiki, "weekly-log", "2026.tsv"), "utf8")
        .trimEnd()
        .split("\n")
        .at(-1) ?? "";
    expect(landedLine).toContain("v1:sha256:");
    const sealedResend = await cli.inProcess([
      "weekly-log",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      writeWeeklyLogDraft([landedLine]),
    ]);
    expect(sealedResend.kind).toBe("envelope");
    if (sealedResend.kind !== "envelope") return;
    expect(sealedResend.envelope.result.causeCode).toBe(
      "DOMAIN_WIKI_WRITE_REFUSED",
    );
    const findings = readWeeklyLogFindingsFromData(
      sealedResend.envelope.result.data,
    );
    expect(findings.some((finding) => finding.kind === "log-row-seal")).toBe(
      true,
    );
  });

  test("refuses unreadable --draft path with DOMAIN_PRECONDITION_UNMET", async () => {
    const { wiki, cli } = await seedWeeklyLogApplyWiki();
    const run = await cli.inProcess([
      "weekly-log",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      join(wiki, "does-not-exist-draft.tsv"),
    ]);
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
  });

  test("refuses blank --record with DOMAIN_PRECONDITION_UNMET", async () => {
    const { wiki, cli } = await seedWeeklyLogApplyWiki();
    const run = await cli.inProcess([
      "weekly-log",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "   ",
      "--draft",
      writeWeeklyLogDraft([cleanDraftRow()]),
    ]);
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
  });

  test(
    "refused weekly-log apply does not supersede an existing unfinished weekly-log apply case on the same wiki",
    async () => {
      const { wiki, stateHome, cli } = await seedWeeklyLogApplyWiki();
      const goodDraft = writeWeeklyLogDraft([cleanDraftRow()]);
      const crash = await spawnCrashProcess({
        argv: [
          "weekly-log",
          "apply",
          "--wiki",
          wiki,
          "--record",
          "person_ada",
          "--draft",
          goodDraft,
        ],
        env: crashProcessEnv(stateHome, {
          FIXTURE_CRASH_AT: "saved-not-confirmed",
        }),
      });
      expect(crash).toMatchObject({ kind: "signalled", signalCode: "SIGKILL" });
      const beforeReport = stateHandleFor(stateHome).report();
      expect(beforeReport.ok).toBe(true);
      if (!beforeReport.ok) return;
      expect(beforeReport.unfinished).toHaveLength(1);
      const savedBytes = readFileSync(join(wiki, "weekly-log", "2026.tsv"));

      const badDraft = writeWeeklyLogDraft([
        cleanDraftRow({ id: "L9", evidence: "chat:missing" }),
      ]);
      const refused = await cli.inProcess([
        "weekly-log",
        "apply",
        "--wiki",
        wiki,
        "--record",
        "person_ada",
        "--draft",
        badDraft,
      ]);
      expect(refused.kind).toBe("envelope");
      if (refused.kind !== "envelope") return;
      expect(refused.envelope.result.causeCode).toBe(
        "DOMAIN_WIKI_WRITE_REFUSED",
      );
      expect(
        readFileSync(join(wiki, "weekly-log", "2026.tsv")).equals(savedBytes),
      ).toBe(true);
      const afterReport = stateHandleFor(stateHome).report();
      expect(afterReport.ok).toBe(true);
      if (!afterReport.ok) return;
      expect(afterReport.unfinished).toHaveLength(1);
      expect(afterReport.unfinished[0]?.operationId).toBe(
        beforeReport.unfinished[0]?.operationId,
      );
    },
    processTimeout,
  );

  test(
    "unfinished chapter apply blocks weekly-log apply with DOMAIN_WIKI_WRITE_UNRESOLVED and vice versa",
    async () => {
      const stateHome = newStateHome();
      const wiki = createChapterApplyWiki();
      const chapterCli = createChapterApplyCli({ stateHome });
      await pushAprilChatBatch(chapterCli, wiki);
      const goodDraft = writeWeeklyLogDraft([
        cleanDraftRow({
          id: "L1",
          date: "2026-04-02",
          week: "2026-W14",
          evidence: "chat:1",
        }),
      ]);
      const crash = await spawnCrashProcess({
        argv: [
          "weekly-log",
          "apply",
          "--wiki",
          wiki,
          "--record",
          "person_ada",
          "--draft",
          goodDraft,
        ],
        env: crashProcessEnv(stateHome, {
          FIXTURE_CRASH_AT: "saved-not-confirmed",
          FIXTURE_WIKI_CLOCK: draftAuditClock,
        }),
      });
      expect(crash).toMatchObject({ kind: "signalled", signalCode: "SIGKILL" });

      const stemsOnWiki = await readPlanStems(chapterCli, wiki);
      const closingDay = draftAuditClock.slice(0, 10);
      const monthName =
        stemsOnWiki.chapterKey === "2025-11" ? "November" : "April";
      const blockedChapterDraft = writeDraftFile(
        buildDraftWithFrontMatter(
          "Ada is a friend from the allotment who traded tomato seedlings in spring.",
          [
            buildChapterBlock({
              heading: `${stemsOnWiki.chapterKey} ${monthName} · Seedlings planted`,
              summaryLine: `${stemsOnWiki.summaryStem} · approved by Ada`,
              claims: [
                "- Observed: We traded tomato seedlings on Saturday morning.",
              ],
              provenanceLine: `${stemsOnWiki.provenanceStem}; claim evidence 1: chat:1; approved ${closingDay} by Ada`,
            }),
          ],
        ),
      );

      const { wiki: chapterWiki, draftPath: chapterDraft } =
        await createSecondWikiInStateHome(stateHome);

      const chapterCrash = runChapterApplyCrash(
        stateHome,
        chapterApplyArgs(chapterWiki, chapterDraft),
        "saved-not-confirmed",
        draftAuditClock,
      );
      expect(chapterCrash.killed).toBe(true);

      const blockedLogApply = await createWeeklyLogApplyCli({
        stateHome,
        clockIso: draftAuditClock,
      }).inProcess([
        "weekly-log",
        "apply",
        "--wiki",
        chapterWiki,
        "--record",
        "person_ada",
        "--draft",
        writeWeeklyLogDraft([
          cleanDraftRow({
            id: "L1",
            date: "2026-04-02",
            week: "2026-W14",
            evidence: "chat:1",
          }),
        ]),
      ]);
      expect(blockedLogApply.kind).toBe("envelope");
      if (blockedLogApply.kind === "envelope") {
        expect(blockedLogApply.envelope.result.causeCode).toBe(
          "DOMAIN_WIKI_WRITE_UNRESOLVED",
        );
      }

      const blockedChapterApply = await chapterCli.inProcess([
        "chapter",
        "apply",
        "--wiki",
        wiki,
        "--record",
        "person_ada",
        "--draft",
        blockedChapterDraft,
      ]);
      expect(blockedChapterApply.kind).toBe("envelope");
      if (blockedChapterApply.kind === "envelope") {
        expect(blockedChapterApply.envelope.result.causeCode).toBe(
          "DOMAIN_WIKI_WRITE_UNRESOLVED",
        );
      }
    },
    processTimeout,
  );
});
