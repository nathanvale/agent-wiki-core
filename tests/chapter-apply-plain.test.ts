import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chapterApplyPlainLines } from "../src/relationship/chapter-apply/plain/rules.ts";
import { readItemStore } from "../src/shared/item-store/read.ts";
import {
  buildDraftWithFrontMatter,
  createChapterApplyCli,
  draftAuditClock,
  draftAuditClosingDay,
  notDueClock,
  overwriteNoteFile,
  runChapterApplyInProcess,
  runChapterApplyRepairInProcess,
  setupCleanFirstChapterWiki,
  standingFactsBlock,
} from "./support/chapter-apply.ts";
import { buildChapterBlock, writeDraftFile } from "./support/draft-audit.ts";
import { storeSelectionIn } from "./support/ingestion-wiki.ts";
import { expectNoLeak, expectPlainCovers } from "./support/output-checks.ts";
import { root, spawnCliPlain, testTimeoutForCommands } from "./support/wiki.ts";

const consumerCliPath = join(root, "tests/fixtures/consumer-cli.ts");
const realProcessTimeout = testTimeoutForCommands(8);

function realProcessEnv(
  stateHome: string,
  clock = draftAuditClock,
): Readonly<Record<string, string>> {
  return {
    XDG_STATE_HOME: stateHome,
    FIXTURE_WIKI_INGESTION: "on",
    FIXTURE_WIKI_RELATIONSHIP: "on",
    FIXTURE_WIKI_CLOCK: clock,
    FIXTURE_WIKI_CHAPTER_LENGTH: "monthly",
  };
}

function readAllSeals(stateHome: string): readonly string[] {
  const store = readItemStore(storeSelectionIn(stateHome));
  if (store.kind !== "ok") return [];
  return store.value.blockEntries.map((entry) => entry.seal);
}

function leakValues(stateHome: string) {
  return [
    { label: "locator", value: "chat:1" },
    ...readAllSeals(stateHome).map((seal, index) => ({
      label: `seal[${String(index)}]`,
      value: seal,
    })),
  ];
}

function runApplyDraftPlain(
  wiki: string,
  draftPath: string,
  stateHome: string,
  clock = draftAuditClock,
) {
  return spawnCliPlain(
    consumerCliPath,
    [
      "chapter",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      draftPath,
    ],
    { extraEnv: realProcessEnv(stateHome, clock) },
  );
}

describe("spec O plain output", () => {
  test(
    "covers written with chapter, written without chapter (Chapter: none), unchanged, repaired, and refused (audit, seal, fault) in process and as a real process with stream, coverage and leak checks",
    async () => {
      const fixture = await setupCleanFirstChapterWiki({
        includeStandingFacts: true,
      });

      const chapterHeading = `${fixture.stems.chapterKey} ${fixture.stems.chapterKey === "2025-11" ? "November" : "April"} · Seedlings planted`;
      const writtenReal = runApplyDraftPlain(
        fixture.wiki,
        fixture.draftPath,
        fixture.stateHome,
      );
      expect(writtenReal.exitCode, writtenReal.stderr).toBe(0);
      expect(writtenReal.stderr).toBe("");
      expect(writtenReal.stdout).toContain("  written: The story so far");
      expect(writtenReal.stdout).toContain("  written: Coming up");
      expect(writtenReal.stdout).toContain("  written: Standing facts");
      expect(writtenReal.stdout).toContain(`  written: ${chapterHeading}`);
      expect(writtenReal.stdout).toContain(
        `Chapter: ${fixture.stems.chapterKey} (wiki/people/ada-mercer.md)`,
      );
      expectPlainCovers(
        {
          status: "written",
          record: "person_ada",
          headingsWritten: [
            "The story so far",
            "Coming up",
            "Standing facts",
            chapterHeading,
          ],
          chapterKey: fixture.stems.chapterKey,
          location: "wiki/people/ada-mercer.md",
        },
        writtenReal.stdout,
        {
          allowPlainValues: ["4"],
          context: "written with chapter real process",
        },
      );
      const leaksAfterFirst = leakValues(fixture.stateHome);
      expectNoLeak(
        `${writtenReal.stdout}\n${writtenReal.stderr}`,
        leaksAfterFirst,
        { context: "written with chapter real process" },
      );

      const unchangedReal = runApplyDraftPlain(
        fixture.wiki,
        fixture.draftPath,
        fixture.stateHome,
      );
      expect(unchangedReal.exitCode, unchangedReal.stderr).toBe(0);
      expect(unchangedReal.stderr).toBe("");
      expect(unchangedReal.stdout).toContain(
        "No changes written (wiki/people/ada-mercer.md).",
      );
      const unchangedJson = await runChapterApplyInProcess(
        fixture.cli,
        fixture.wiki,
        fixture.draftPath,
      );
      expectPlainCovers(
        unchangedJson.envelope.result.data,
        unchangedReal.stdout,
        {
          omit: ["headingsWritten", "chapterKey"],
          context: "unchanged real process",
        },
      );
      expectNoLeak(
        `${unchangedReal.stdout}\n${unchangedReal.stderr}`,
        leaksAfterFirst,
        { context: "unchanged real process" },
      );

      const chapterBlock = buildChapterBlock({
        heading: `${fixture.stems.chapterKey} ${fixture.stems.chapterKey === "2025-11" ? "November" : "April"} · Seedlings planted`,
        summaryLine: `${fixture.stems.summaryStem} · approved by Ada`,
        claims: ["- Observed: We traded tomato seedlings on Saturday morning."],
        provenanceLine: `${fixture.stems.provenanceStem}; claim evidence 1: chat:1; approved ${draftAuditClosingDay} by Ada`,
      });
      const updatedStandingFacts = [
        "### Standing facts",
        "",
        "| Fact | Value | Since | As of |",
        "| --- | --- | --- | --- |",
        "| Meeting spot | Saturday morning at the allotment gate | 2026-04-10 | 2026-04-12 |",
        "| Compost spot | Sunday morning by the compost bins | 2026-04-12 | 2026-04-12 |",
        "provenance: row 1: group=preferences; known-by=said; evidence=chat:1 | row 2: group=preferences; known-by=said; evidence=chat:2",
      ].join("\n");
      const standingOnlyDraftPath = writeDraftFile(
        buildDraftWithFrontMatter(fixture.draftSummary, [
          updatedStandingFacts,
          chapterBlock,
        ]),
      );

      const standingOnlyReal = runApplyDraftPlain(
        fixture.wiki,
        standingOnlyDraftPath,
        fixture.stateHome,
        notDueClock,
      );
      expect(standingOnlyReal.exitCode, standingOnlyReal.stderr).toBe(0);
      expect(standingOnlyReal.stderr).toBe("");
      expect(standingOnlyReal.stdout).toContain("  written: Standing facts");
      expect(standingOnlyReal.stdout).toContain("Chapter: none");
      expect(standingOnlyReal.stdout).toContain(
        "Location: wiki/people/ada-mercer.md",
      );
      expectPlainCovers(
        {
          status: "written",
          record: "person_ada",
          headingsWritten: ["Standing facts"],
          chapterKey: null,
          location: "wiki/people/ada-mercer.md",
        },
        standingOnlyReal.stdout,
        {
          format: { chapterKey: () => "none" },
          allowPlainValues: ["1"],
          context: "written without chapter real process",
        },
      );
      expectNoLeak(
        `${standingOnlyReal.stdout}\n${standingOnlyReal.stderr}`,
        leakValues(fixture.stateHome),
        { context: "written without chapter real process" },
      );

      const badDraftPath = writeDraftFile(
        buildDraftWithFrontMatter(fixture.draftSummary, [
          standingFactsBlock("Saturday morning felt flaky at the gate"),
          chapterBlock,
        ]),
      );
      const auditRefusedReal = runApplyDraftPlain(
        fixture.wiki,
        badDraftPath,
        fixture.stateHome,
        notDueClock,
      );
      expect(auditRefusedReal.exitCode, auditRefusedReal.stderr).toBe(3);
      expect(auditRefusedReal.stdout).toBe("Diagnostics: no log file\n");
      expect(auditRefusedReal.stderr).toContain("Draft audit refused");
      expect(auditRefusedReal.stderr).toContain("(fact-dropped):");
      expect(auditRefusedReal.stderr).toContain("Repair:");
      expect(auditRefusedReal.stderr).not.toContain("  ");
      expect(auditRefusedReal.stderr).toContain("[DOMAIN_WIKI_WRITE_REFUSED]");
      const notDueCli = createChapterApplyCli({
        stateHome: fixture.stateHome,
        clock: notDueClock,
      });
      const auditRefusedJson = await runChapterApplyInProcess(
        notDueCli,
        fixture.wiki,
        badDraftPath,
      );
      expectPlainCovers(
        auditRefusedJson.envelope.result.data,
        auditRefusedReal.stderr,
        {
          omit: ["findings[].check"],
          allowPlainValues: ["2"],
          context: "audit refusal real process",
        },
      );
      const auditRefusedPlainLines = chapterApplyPlainLines(
        auditRefusedJson.envelope,
      );
      const auditRefusedPlain = auditRefusedPlainLines.join("\n");
      expect(auditRefusedPlain).toContain("(fact-dropped):");
      expect(auditRefusedPlain).toContain("Repair:");
      expect(auditRefusedPlain).not.toContain("  ");
      expectPlainCovers(
        auditRefusedJson.envelope.result.data,
        auditRefusedPlain,
        {
          omit: ["findings[].check"],
          context: "audit refusal in process",
        },
      );
      expectNoLeak(
        `${auditRefusedReal.stdout}\n${auditRefusedReal.stderr}\n${auditRefusedPlain}`,
        leakValues(fixture.stateHome),
        { context: "audit refusal" },
      );

      const cleanNote = readFileSync(fixture.notePath, "utf8");
      const tamperedNote = cleanNote.replace(
        "> - Observed: We traded tomato seedlings on Saturday morning.",
        "> - Observed: We traded tomato seedlings on Saturday morning.\n> - Added hand note line.",
      );
      expect(tamperedNote).not.toBe(cleanNote);
      overwriteNoteFile(fixture.notePath, tamperedNote);

      const sealRefusedReal = runApplyDraftPlain(
        fixture.wiki,
        standingOnlyDraftPath,
        fixture.stateHome,
        notDueClock,
      );
      expect(sealRefusedReal.exitCode, sealRefusedReal.stderr).toBe(3);
      expect(sealRefusedReal.stdout).toBe("Diagnostics: no log file\n");
      expect(sealRefusedReal.stderr).toContain("- (seal-broken):");
      expect(sealRefusedReal.stderr).toContain(
        "Run: chapter reopen --wiki <root> --record person_ada --reference 2025-11 --from-edit",
      );
      expect(sealRefusedReal.stderr).not.toContain(
        "fix the seal-broken finding in the draft",
      );
      expect(sealRefusedReal.stderr).not.toContain("  ");
      expect(sealRefusedReal.stderr).toContain("[DOMAIN_WIKI_WRITE_REFUSED]");
      const sealRefusedJson = await runChapterApplyInProcess(
        notDueCli,
        fixture.wiki,
        standingOnlyDraftPath,
      );
      const sealRepair =
        "Fix every finding or fault named in the refusal and run chapter apply again.";
      expect(sealRefusedJson.envelope.result.repairAction).toBe(sealRepair);
      expect(sealRefusedReal.stderr).toContain(`\nRepair: ${sealRepair}\n`);
      expectPlainCovers(
        sealRefusedJson.envelope.result.data,
        sealRefusedReal.stderr,
        {
          omit: ["findings[].check", "findings[].path"],
          format: {
            "findings[].detail": (value) =>
              String(value).replace(/\s+/g, " ").trim(),
          },
          allowPlainValues: ["1"],
          allowPlainLines: [`Repair: ${sealRepair}`],
          context: "seal refusal real process",
        },
      );
      const sealRefusedPlain = chapterApplyPlainLines(
        sealRefusedJson.envelope,
      ).join("\n");
      expect(sealRefusedPlain).toContain("- (seal-broken):");
      expect(sealRefusedPlain).not.toContain("  ");
      expect(sealRefusedPlain).toContain(
        "Run: chapter reopen --wiki <root> --record person_ada --reference 2025-11 --from-edit",
      );
      expect(sealRefusedPlain).not.toContain(
        "fix the seal-broken finding in the draft",
      );
      expectPlainCovers(
        sealRefusedJson.envelope.result.data,
        sealRefusedPlain,
        {
          omit: ["findings[].check", "findings[].path"],
          format: {
            "findings[].detail": (value) =>
              String(value).replace(/\s+/g, " ").trim(),
          },
          context: "seal refusal in process",
        },
      );
      expectNoLeak(
        `${sealRefusedReal.stdout}\n${sealRefusedReal.stderr}\n${sealRefusedPlain}`,
        leakValues(fixture.stateHome),
        { context: "seal refusal" },
      );

      const repairedReal = spawnCliPlain(
        consumerCliPath,
        [
          "chapter",
          "apply",
          "--wiki",
          fixture.wiki,
          "--record",
          "person_ada",
          "--repair",
        ],
        { extraEnv: realProcessEnv(fixture.stateHome, notDueClock) },
      );
      expect(repairedReal.exitCode, repairedReal.stderr).toBe(0);
      expect(repairedReal.stderr).toBe("");
      expect(repairedReal.stdout).toContain(
        `  repaired: ${fixture.stems.chapterKey}`,
      );
      expect(repairedReal.stdout).toContain(
        "    note line not in kept text: - Added hand note line.",
      );
      expect(repairedReal.stdout).toContain(
        "Location: wiki/people/ada-mercer.md",
      );
      expectPlainCovers(
        {
          status: "repaired",
          record: "person_ada",
          chapterKeys: [fixture.stems.chapterKey],
          repairedChapters: [
            {
              chapterKey: fixture.stems.chapterKey,
              blockKey: `${fixture.stems.chapterKey} November`,
              noteOnlyLines: ["- Added hand note line."],
            },
          ],
          location: "wiki/people/ada-mercer.md",
        },
        repairedReal.stdout,
        {
          omit: ["chapterKeys", "repairedChapters[].blockKey"],
          allowPlainValues: ["1"],
          context: "repaired real process",
        },
      );
      expectNoLeak(
        `${repairedReal.stdout}\n${repairedReal.stderr}`,
        leakValues(fixture.stateHome),
        { context: "repaired real process" },
      );

      const repairedAgain = await runChapterApplyRepairInProcess(
        notDueCli,
        fixture.wiki,
      );
      expect(repairedAgain.exitCode, repairedAgain.envelope.message).toBe(0);
      expect(repairedAgain.envelope.result.data).toMatchObject({
        status: "unchanged",
      });
    },
    realProcessTimeout,
  );
});
