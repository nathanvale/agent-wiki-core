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
  overwriteNoteFile,
  runChapterApplyInProcess,
  runChapterApplyRepairInProcess,
  setupCleanFirstChapterWiki,
} from "./support/chapter-apply.ts";
import { buildChapterBlock, writeDraftFile } from "./support/draft-audit.ts";
import { storeSelectionIn } from "./support/ingestion-wiki.ts";
import { expectNoLeak, expectPlainCovers } from "./support/output-checks.ts";
import { root, spawnCliPlain, testTimeoutForCommands } from "./support/wiki.ts";

const consumerCliPath = join(root, "tests/fixtures/consumer-cli.ts");
const realProcessTimeout = testTimeoutForCommands(8);
const notDueClock = "2025-12-20T12:00:00Z";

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

describe("spec O plain output", () => {
  test(
    "covers written with chapter, written without chapter (Chapter: none), unchanged, repaired, and refused (audit, seal, fault) in process and as a real process with stream, coverage and leak checks",
    async () => {
      const fixture = await setupCleanFirstChapterWiki({
        includeStorySoFar: true,
      });

      const writtenJson = await runChapterApplyInProcess(
        fixture.cli,
        fixture.wiki,
        fixture.draftPath,
      );
      expect(writtenJson.exitCode, writtenJson.envelope.message).toBe(0);
      const writtenInProcess = [
        writtenJson.envelope.message,
        ...chapterApplyPlainLines(writtenJson.envelope),
      ].join("\n");
      expect(writtenInProcess).toContain("  written: The story so far");
      expect(writtenInProcess).toContain(
        `Chapter: ${fixture.stems.chapterKey} (wiki/people/ada-mercer.md)`,
      );
      expectPlainCovers(writtenJson.envelope.result.data, writtenInProcess, {
        allowPlainValues: ["2"],
        context: "written with chapter in process",
      });
      const sealsAfterFirst = readAllSeals(fixture.stateHome);
      expectNoLeak(
        writtenInProcess,
        [
          { label: "locator", value: "chat:1" },
          ...sealsAfterFirst.map((seal, index) => ({
            label: `seal[${String(index)}]`,
            value: seal,
          })),
        ],
        { context: "written with chapter in process" },
      );

      const unchangedReal = spawnCliPlain(
        consumerCliPath,
        [
          "chapter",
          "apply",
          "--wiki",
          fixture.wiki,
          "--record",
          "person_ada",
          "--draft",
          fixture.draftPath,
        ],
        { extraEnv: realProcessEnv(fixture.stateHome) },
      );
      expect(unchangedReal.exitCode).toBe(0);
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
        [
          { label: "locator", value: "chat:1" },
          ...sealsAfterFirst.map((seal, index) => ({
            label: `seal[${String(index)}]`,
            value: seal,
          })),
        ],
        { context: "unchanged real process" },
      );

      const chapterBlock = buildChapterBlock({
        heading: `${fixture.stems.chapterKey} ${fixture.stems.chapterKey === "2025-11" ? "November" : "April"} · Seedlings planted`,
        summaryLine: `${fixture.stems.summaryStem} · approved by Ada`,
        claims: ["- Observed: We traded tomato seedlings on Saturday morning."],
        provenanceLine: `${fixture.stems.provenanceStem}; claim evidence 1: chat:1; approved ${draftAuditClosingDay} by Ada`,
      });
      const updatedBrief = [
        "### The story so far",
        "",
        "- **Next cue:** Sunday morning by the compost bins.",
        "provenance: claim evidence 1: chat:1",
      ].join("\n");
      const briefOnlyDraftPath = writeDraftFile(
        buildDraftWithFrontMatter(fixture.draftSummary, [
          updatedBrief,
          chapterBlock,
        ]),
      );

      const briefOnlyReal = spawnCliPlain(
        consumerCliPath,
        [
          "chapter",
          "apply",
          "--wiki",
          fixture.wiki,
          "--record",
          "person_ada",
          "--draft",
          briefOnlyDraftPath,
        ],
        { extraEnv: realProcessEnv(fixture.stateHome, notDueClock) },
      );
      expect(briefOnlyReal.exitCode).toBe(0);
      expect(briefOnlyReal.stderr).toBe("");
      expect(briefOnlyReal.stdout).toContain("  written: The story so far");
      expect(briefOnlyReal.stdout).toContain("Chapter: none");
      expect(briefOnlyReal.stdout).toContain(
        "Location: wiki/people/ada-mercer.md",
      );
      expectPlainCovers(
        {
          status: "written",
          record: "person_ada",
          headingsWritten: ["The story so far"],
          chapterKey: null,
          location: "wiki/people/ada-mercer.md",
        },
        briefOnlyReal.stdout,
        {
          format: { chapterKey: () => "none" },
          allowPlainValues: ["1"],
          context: "written without chapter real process",
        },
      );
      expectNoLeak(
        `${briefOnlyReal.stdout}\n${briefOnlyReal.stderr}`,
        [
          { label: "locator", value: "chat:1" },
          ...readAllSeals(fixture.stateHome).map((seal, index) => ({
            label: `seal[${String(index)}]`,
            value: seal,
          })),
        ],
        { context: "written without chapter real process" },
      );

      const badBriefDraftPath = writeDraftFile(
        buildDraftWithFrontMatter(fixture.draftSummary, [
          [
            "### The story so far",
            "",
            "- **Next cue:** Saturday morning felt flaky at the gate.",
            "provenance: claim evidence 1: chat:1",
          ].join("\n"),
          chapterBlock,
        ]),
      );
      const auditRefusedReal = spawnCliPlain(
        consumerCliPath,
        [
          "chapter",
          "apply",
          "--wiki",
          fixture.wiki,
          "--record",
          "person_ada",
          "--draft",
          badBriefDraftPath,
        ],
        { extraEnv: realProcessEnv(fixture.stateHome, notDueClock) },
      );
      expect(auditRefusedReal.exitCode).toBe(3);
      expect(auditRefusedReal.stdout).toBe("Diagnostics: no log file\n");
      expect(auditRefusedReal.stderr).toContain("Draft audit refused");
      expect(auditRefusedReal.stderr).toContain("Repair:");
      expect(auditRefusedReal.stderr).toContain("[DOMAIN_WIKI_WRITE_REFUSED]");
      const notDueCli = createChapterApplyCli({
        stateHome: fixture.stateHome,
        clock: notDueClock,
      });
      const auditRefusedJson = await runChapterApplyInProcess(
        notDueCli,
        fixture.wiki,
        badBriefDraftPath,
      );
      const auditRefusedPlainLines = chapterApplyPlainLines(
        auditRefusedJson.envelope,
      );
      const auditRefusedPlain = auditRefusedPlainLines.join("\n");
      expect(auditRefusedPlain).toContain("- line 9 (label-word):");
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
        [
          { label: "locator", value: "chat:1" },
          ...readAllSeals(fixture.stateHome).map((seal, index) => ({
            label: `seal[${String(index)}]`,
            value: seal,
          })),
        ],
        { context: "audit refusal" },
      );

      const cleanNote = readFileSync(fixture.notePath, "utf8");
      const tamperedNote = cleanNote.replace(
        "> - Observed: We traded tomato seedlings on Saturday morning.",
        "> - Observed: We traded tomato seedlings on Saturday morning.\n> - Added hand note line.",
      );
      expect(tamperedNote).not.toBe(cleanNote);
      overwriteNoteFile(fixture.notePath, tamperedNote);

      const sealRefusedReal = spawnCliPlain(
        consumerCliPath,
        [
          "chapter",
          "apply",
          "--wiki",
          fixture.wiki,
          "--record",
          "person_ada",
          "--draft",
          briefOnlyDraftPath,
        ],
        { extraEnv: realProcessEnv(fixture.stateHome, notDueClock) },
      );
      expect(sealRefusedReal.exitCode).toBe(3);
      expect(sealRefusedReal.stdout).toBe("Diagnostics: no log file\n");
      expect(sealRefusedReal.stderr).toContain("--repair");
      expect(sealRefusedReal.stderr).toContain("Repair:");
      expect(sealRefusedReal.stderr).toContain("[DOMAIN_WIKI_WRITE_REFUSED]");
      const sealRefusedJson = await runChapterApplyInProcess(
        notDueCli,
        fixture.wiki,
        briefOnlyDraftPath,
      );
      const sealRefusedPlain = chapterApplyPlainLines(
        sealRefusedJson.envelope,
      ).join("\n");
      expect(sealRefusedPlain).toContain("- (seal-broken):");
      expect(sealRefusedPlain).not.toContain("  ");
      expect(sealRefusedPlain).toContain("Repair:");
      expectPlainCovers(
        sealRefusedJson.envelope.result.data,
        sealRefusedPlain,
        {
          omit: ["findings[].check", "findings[].path"],
          context: "seal refusal in process",
        },
      );
      expectNoLeak(
        `${sealRefusedReal.stdout}\n${sealRefusedReal.stderr}\n${sealRefusedPlain}`,
        [
          { label: "locator", value: "chat:1" },
          ...readAllSeals(fixture.stateHome).map((seal, index) => ({
            label: `seal[${String(index)}]`,
            value: seal,
          })),
        ],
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
      expect(repairedReal.exitCode).toBe(0);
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
        [
          { label: "locator", value: "chat:1" },
          ...readAllSeals(fixture.stateHome).map((seal, index) => ({
            label: `seal[${String(index)}]`,
            value: seal,
          })),
        ],
        { context: "repaired real process" },
      );

      const repairedAgain = await runChapterApplyRepairInProcess(
        notDueCli,
        fixture.wiki,
      );
      expect(repairedAgain.exitCode).toBe(0);
      expect(repairedAgain.envelope.result.data).toMatchObject({
        status: "unchanged",
      });
    },
    realProcessTimeout,
  );

  test("formats { fault } refusals, superseded IDs, and generated finding classes without double spaces and with a Repair on every finding line", () => {
    const faultLines = chapterApplyPlainLines({
      result: {
        data: {
          fault: {
            kind: "conflict",
            repair: "Read the section again and retry chapter apply.",
          },
        },
      },
    });
    expect(faultLines).toEqual([
      "- (conflict): Repair: Read the section again and retry chapter apply.",
    ]);
    expectPlainCovers(
      {
        fault: {
          kind: "conflict",
          repair: "Read the section again and retry chapter apply.",
        },
      },
      faultLines.join("\n"),
      { context: "fault refusal plain lines" },
    );

    const supersededWritten = chapterApplyPlainLines({
      result: {
        superseded: ["op-101", "op-102"],
        data: {
          status: "written",
          record: "person_ada",
          headingsWritten: ["The story so far"],
          chapterKey: null,
          location: "wiki/people/ada-mercer.md",
        },
      },
    });
    expect(supersededWritten[0]).toContain("op-101, op-102");
    expect(supersededWritten).toContain("Chapter: none");
    expect(supersededWritten).toContain("Location: wiki/people/ada-mercer.md");

    const generatedFindings = [
      {
        check: "relationship",
        kind: "label-word",
        line: 12,
        detail: 'Label word "flaky" labels a person.',
      },
      {
        check: "draft-audit",
        kind: "new-chapter-too-soon",
        line: 5,
        detail:
          "Chapter is not due until 2026-06-01. Repair: wait until 2026-06-01.",
      },
      {
        check: "seal",
        kind: "seal-broken",
        detail:
          "chapter 2026-04 changed after approval. Repair: run chapter apply --repair.",
      },
      {
        check: "relationship",
        kind: "quote-run",
        detail: "Double-quoted run of four or more words.",
      },
    ];
    const findingLines = chapterApplyPlainLines({
      result: { data: { findings: generatedFindings } },
    });
    expect(findingLines).toHaveLength(generatedFindings.length);
    for (const line of findingLines) {
      expect(line).not.toContain("  ");
      expect(line).toContain("Repair:");
    }
  });
});
