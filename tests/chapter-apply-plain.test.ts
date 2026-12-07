import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  chapterApplyPlainLines,
  findingsRefusalText,
} from "../src/relationship/chapter-apply/plain/rules.ts";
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
import {
  buildChapterBlock,
  setupTwoChapterDraftAuditWiki,
  writeDraftFile,
} from "./support/draft-audit.ts";
import { storeSelectionIn } from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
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

function leakValues(stateHome: string) {
  return [
    { label: "locator", value: "chat:1" },
    ...readAllSeals(stateHome).map((seal, index) => ({
      label: `seal[${String(index)}]`,
      value: seal,
    })),
  ];
}

function applyDraftArgv(wiki: string, draftPath: string): readonly string[] {
  return [
    "chapter",
    "apply",
    "--wiki",
    wiki,
    "--record",
    "person_ada",
    "--draft",
    draftPath,
  ];
}

describe("spec O plain output", () => {
  test(
    "covers written with chapter, written without chapter (Chapter: none), unchanged, repaired, and refused (audit, seal, fault) in process and as a real process with stream, coverage and leak checks",
    async () => {
      const fixture = await setupCleanFirstChapterWiki({
        includeStorySoFar: true,
      });

      const chapterHeading = `${fixture.stems.chapterKey} ${fixture.stems.chapterKey === "2025-11" ? "November" : "April"} · Seedlings planted`;
      const writtenReal = spawnCliPlain(
        consumerCliPath,
        applyDraftArgv(fixture.wiki, fixture.draftPath),
        { extraEnv: realProcessEnv(fixture.stateHome) },
      );
      expect(writtenReal.exitCode, writtenReal.stderr).toBe(0);
      expect(writtenReal.stderr).toBe("");
      expect(writtenReal.stdout).toContain("  written: The story so far");
      expect(writtenReal.stdout).toContain(`  written: ${chapterHeading}`);
      expect(writtenReal.stdout).toContain(
        `Chapter: ${fixture.stems.chapterKey} (wiki/people/ada-mercer.md)`,
      );
      expectPlainCovers(
        {
          status: "written",
          record: "person_ada",
          headingsWritten: ["The story so far", chapterHeading],
          chapterKey: fixture.stems.chapterKey,
          location: "wiki/people/ada-mercer.md",
        },
        writtenReal.stdout,
        {
          allowPlainValues: ["2"],
          context: "written with chapter real process",
        },
      );
      const leaksAfterFirst = leakValues(fixture.stateHome);
      expectNoLeak(
        `${writtenReal.stdout}\n${writtenReal.stderr}`,
        leaksAfterFirst,
        {
          context: "written with chapter real process",
        },
      );

      const unchangedReal = spawnCliPlain(
        consumerCliPath,
        applyDraftArgv(fixture.wiki, fixture.draftPath),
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
        leaksAfterFirst,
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
        applyDraftArgv(fixture.wiki, briefOnlyDraftPath),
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
        leakValues(fixture.stateHome),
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
        applyDraftArgv(fixture.wiki, badBriefDraftPath),
        { extraEnv: realProcessEnv(fixture.stateHome, notDueClock) },
      );
      expect(auditRefusedReal.exitCode).toBe(3);
      expect(auditRefusedReal.stdout).toBe("Diagnostics: no log file\n");
      expect(auditRefusedReal.stderr).toContain("Draft audit refused");
      expect(auditRefusedReal.stderr).toContain("- line 9 (label-word):");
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
        badBriefDraftPath,
      );
      expectPlainCovers(
        auditRefusedJson.envelope.result.data,
        auditRefusedReal.stderr,
        {
          omit: ["findings[].check"],
          allowPlainValues: ["1"],
          context: "audit refusal real process",
        },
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

      const sealRefusedReal = spawnCliPlain(
        consumerCliPath,
        applyDraftArgv(fixture.wiki, briefOnlyDraftPath),
        { extraEnv: realProcessEnv(fixture.stateHome, notDueClock) },
      );
      expect(sealRefusedReal.exitCode).toBe(3);
      expect(sealRefusedReal.stdout).toBe("Diagnostics: no log file\n");
      expect(sealRefusedReal.stderr).toContain("- (seal-broken):");
      expect(sealRefusedReal.stderr).toContain("--repair");
      expect(sealRefusedReal.stderr).toContain("Repair:");
      expect(sealRefusedReal.stderr).not.toContain("  ");
      expect(sealRefusedReal.stderr).toContain("[DOMAIN_WIKI_WRITE_REFUSED]");
      const sealRefusedJson = await runChapterApplyInProcess(
        notDueCli,
        fixture.wiki,
        briefOnlyDraftPath,
      );
      expectPlainCovers(
        sealRefusedJson.envelope.result.data,
        sealRefusedReal.stderr,
        {
          omit: ["findings[].check", "findings[].path"],
          allowPlainValues: ["1"],
          context: "seal refusal real process",
        },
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
        leakValues(fixture.stateHome),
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

  test(
    "prints every finding on real-process stderr for multi-chapter seal refusals and real { fault } refusals through chapter apply",
    async () => {
      const multi = await setupTwoChapterDraftAuditWiki();
      const notePath = join(multi.wiki, "wiki/people/ada-mercer.md");
      const originalNote = readFileSync(notePath, "utf8");
      const tamperedBoth = originalNote.replaceAll(
        "We met twice for coffee after the August mix-up.",
        "We met three times for coffee after the August mix-up.",
      );
      expect(tamperedBoth).not.toBe(originalNote);
      overwriteNoteFile(notePath, tamperedBoth);

      const multiDraftPath = writeDraftFile(
        buildDraftWithFrontMatter(
          "Ada is a friend from the allotment garden.",
          [multi.validNewBlock, multi.marchPlain, multi.febPlain],
        ),
      );
      const multiSealJson = await runChapterApplyInProcess(
        multi.cli,
        multi.wiki,
        multiDraftPath,
      );
      expect(multiSealJson.exitCode).toBe(3);
      expect(multiSealJson.envelope.result.causeCode).toBe(
        "DOMAIN_WIKI_WRITE_REFUSED",
      );
      const multiSealReal = spawnCliPlain(
        consumerCliPath,
        applyDraftArgv(multi.wiki, multiDraftPath),
        { extraEnv: realProcessEnv(multi.stateHome) },
      );
      expect(multiSealReal.exitCode).toBe(3);
      expect(multiSealReal.stdout).toBe("Diagnostics: no log file\n");
      expect(multiSealReal.stderr).toContain("- (seal-broken):");
      expect(multiSealReal.stderr).toContain("2026-03");
      expect(multiSealReal.stderr).toContain("2026-02");
      expect(multiSealReal.stderr).toContain("Repair:");
      expect(multiSealReal.stderr).not.toContain("  ");
      expect(multiSealReal.stderr).toContain("[DOMAIN_WIKI_WRITE_REFUSED]");
      expectPlainCovers(
        multiSealJson.envelope.result.data,
        multiSealReal.stderr,
        {
          omit: ["findings[].check", "findings[].path"],
          allowPlainValues: ["2"],
          context: "multi-chapter seal refusal real process",
        },
      );
      expectNoLeak(
        `${multiSealReal.stdout}\n${multiSealReal.stderr}`,
        leakValues(multi.stateHome),
        { context: "multi-chapter seal refusal real process" },
      );

      const faultFixture = await setupCleanFirstChapterWiki({
        includeStorySoFar: true,
      });
      const tablePath = join(faultFixture.wiki, "family-table.json");
      const rawTable = readFileSync(tablePath, "utf8");
      const ownerTable = rawTable.replace(
        '"name": "last_chapter",\n          "valueType": "text",\n          "required": false,\n          "pattern": "^\\\\d{4}-(0[1-9]|1[0-2])$",\n          "writer": "chapter apply"',
        '"name": "last_chapter",\n          "valueType": "text",\n          "required": false,\n          "pattern": "^\\\\d{4}-(0[1-9]|1[0-2])$",\n          "writer": "owner"',
      );
      expect(ownerTable).not.toBe(rawTable);
      writeFileSync(tablePath, ownerTable, "utf8");

      const faultJson = await runChapterApplyInProcess(
        faultFixture.cli,
        faultFixture.wiki,
        faultFixture.draftPath,
      );
      expect(faultJson.exitCode).toBe(3);
      expect(faultJson.envelope.result.causeCode).toBe(
        "DOMAIN_WIKI_WRITE_REFUSED",
      );
      const faultData = readObject(
        faultJson.envelope.result.data,
        "fault refusal data",
        (record) => record,
      );
      const faultEntry = readObject(
        faultData["fault"],
        "fault entry",
        (record) => record,
      );
      expect(faultEntry["kind"]).toBe("invalid-edit");

      const faultReal = spawnCliPlain(
        consumerCliPath,
        applyDraftArgv(faultFixture.wiki, faultFixture.draftPath),
        { extraEnv: realProcessEnv(faultFixture.stateHome) },
      );
      expect(faultReal.exitCode).toBe(3);
      expect(faultReal.stdout).toBe("Diagnostics: no log file\n");
      expect(faultReal.stderr).toContain("(invalid-edit)");
      expect(faultReal.stderr).toContain("Repair:");
      expect(faultReal.stderr).toContain("[DOMAIN_WIKI_WRITE_REFUSED]");
      expectPlainCovers(faultJson.envelope.result.data, faultReal.stderr, {
        context: "fault refusal real process",
      });
      expectNoLeak(
        `${faultReal.stdout}\n${faultReal.stderr}`,
        [{ label: "locator", value: "chat:1" }],
        { context: "fault refusal real process" },
      );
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

    const manyFindings = Array.from({ length: 30 }, (_, index) => ({
      check: "relationship",
      kind: "label-word",
      line: index + 10,
      detail: `Label word "flaky-${String(index)}" labels a person in draft claim number ${String(index)}.`,
    }));
    const bounded = findingsRefusalText(
      "Draft audit refused with 30 findings",
      manyFindings,
      "Draft audit refused. Repair: fix every finding.",
    );
    expect(bounded.length).toBeLessThanOrEqual(1800);
    expect(bounded).toContain("more (use --json for all).");
    expect(bounded).toContain("Repair:");
    expect(bounded).not.toContain("  ");
    expect(bounded).not.toContain("\n");
  });
});
