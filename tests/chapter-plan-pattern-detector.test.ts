import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runChapterApplyInProcess } from "./support/chapter-apply.ts";
import {
  recordedChapter,
  runChapterPlanInProcess,
} from "./support/chapter-plan.ts";
import { writeDraftFile } from "./support/draft-audit.ts";
import {
  buildFoldDraft,
  seedFourChaptersOf2025,
  sydneyFoldCli,
} from "./support/fold-volume.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import { expectNoLeak } from "./support/output-checks.ts";
import {
  collectFilesRecursively,
  makePatternLogLine,
  patternPlanCli,
  patternPlanCliEnv,
  readPlanDataFromCliJson,
  seedMinimalStore,
  threeSourceExpectedCandidates,
  threeSourceExpectedConfirmed,
  threeSourceLog2025,
  threeSourceLog2026,
  updateAdaArchetypes,
  writeHandKeptChaptersToAda,
  writePatternArchetypeTable,
  writePatternWeeklyLog,
} from "./support/pattern-detector.ts";
import { writeRecordedBlocks } from "./support/relationship-recorded.ts";
import {
  root,
  spawnCliJson,
  spawnCliPlain,
  testTimeoutForCommands,
} from "./support/wiki.ts";

const realProcessTimeout = testTimeoutForCommands(8);
const consumerCliPath = join(root, "tests/fixtures/consumer-cli.ts");

describe("chapter plan pattern detector across all three chapter sources", () => {
  test(
    "produces identical patternCandidates and confirmedPatterns across SQLite block entries, hand-kept summary lines, and folded volumes in-process and via real CLI",
    async () => {
      const clock = "2026-04-15T12:00:00Z";

      const sqliteSeed = await writeRecordedBlocks([
        recordedChapter({
          key: "2025-01 Q1 Jan to Mar",
          heading: "2025-01 Q1 Jan to Mar · Winter check-ins",
          summaryLine:
            "1 Jan to 31 Mar 2025 · 12 texts · no gaps · approved by Owner",
          window: "2025-01-01 to 2025-03-31 Australia/Sydney",
          approved: "2025-04-01 by Owner",
          appearance: "approved",
        }),
        recordedChapter({
          key: "2025-07 Q3 Jul to Sep",
          heading: "2025-07 Q3 Jul to Sep · Summer talks",
          summaryLine:
            "1 Jul to 30 Sep 2025 · 12 texts · no gaps · approved by Owner",
          window: "2025-07-01 to 2025-09-30 Australia/Sydney",
          approved: "2025-10-01 by Owner",
          appearance: "approved",
        }),
        recordedChapter({
          key: "2026-01 Q1 Jan to Mar",
          heading: "2026-01 Q1 Jan to Mar · Spring walks",
          summaryLine:
            "1 Jan to 31 Mar 2026 · 12 texts · no gaps · approved by Owner",
          window: "2026-01-01 to 2026-03-31 Australia/Sydney",
          approved: "2026-04-01 by Owner",
          appearance: "approved",
        }),
      ]);
      writePatternWeeklyLog(sqliteSeed.wiki, "2025", threeSourceLog2025);
      writePatternWeeklyLog(sqliteSeed.wiki, "2026", threeSourceLog2026);

      const handSeed = await writeRecordedBlocks([]);
      await seedMinimalStore(handSeed.wiki, handSeed.stateHome);
      writeHandKeptChaptersToAda(handSeed.wiki);
      writePatternWeeklyLog(handSeed.wiki, "2025", threeSourceLog2025);
      writePatternWeeklyLog(handSeed.wiki, "2026", threeSourceLog2026);

      const stateFolded = newStateHome();
      const { wiki: wikiFolded } = await seedFourChaptersOf2025({
        stateHome: stateFolded,
        include2026Chapter: true,
        patternChapter2026: true,
        briefLine:
          "- **Ask about:** Rain hike memories ([2025-07](#^c-2025-07)).",
      });
      const foldCli = sydneyFoldCli(stateFolded, "2026-04-03T10:00:00Z");
      const foldDraft = writeDraftFile(
        buildFoldDraft({
          kept2026Block: [
            "### 2026-01 Q1 Jan to Mar · New year walks",
            "",
            "1 Jan to 31 Mar 2026 · 4 texts · no gaps · approved by Owner",
            "",
            "- Observed: We walked along the bay.",
            "- Pattern: We keep returning to quiet walks; Owner confirmed 2026-04-02",
          ].join("\n"),
          volumeSummary:
            "1 Jan to 31 Dec 2025 · 4 approved chapters folded on 3 Apr 2026.",
        }),
      );
      const appliedFold = await runChapterApplyInProcess(
        foldCli,
        wikiFolded,
        foldDraft,
      );
      expect(appliedFold.exitCode, appliedFold.envelope.message).toBe(0);
      writePatternWeeklyLog(wikiFolded, "2025", threeSourceLog2025);
      writePatternWeeklyLog(wikiFolded, "2026", threeSourceLog2026);

      for (const [wiki, stateHome] of [
        [sqliteSeed.wiki, sqliteSeed.stateHome],
        [handSeed.wiki, handSeed.stateHome],
        [wikiFolded, stateFolded],
      ] as const) {
        const inProc = readObject(
          await runChapterPlanInProcess(
            patternPlanCli({
              stateHome,
              clock,
              chapterLength: "quarterly",
              timeZone: "Australia/Sydney",
            }),
            wiki,
          ),
          "inProc",
          (data) => data,
        );
        expect(inProc["patternCandidates"]).toEqual(
          threeSourceExpectedCandidates,
        );
        expect(inProc["confirmedPatterns"]).toEqual(
          threeSourceExpectedConfirmed,
        );

        const env = patternPlanCliEnv({
          stateHome,
          clock,
          chapterLength: "quarterly",
          timeZone: "Australia/Sydney",
        });
        const args = [
          "chapter",
          "plan",
          "--wiki",
          wiki,
          "--record",
          "person_ada",
        ];
        const cliJson = spawnCliJson(consumerCliPath, args, { extraEnv: env });
        expect(cliJson.exitCode, `${cliJson.stderr}${cliJson.stdout}`).toBe(0);
        const cliData = readPlanDataFromCliJson(cliJson.stdout);
        expect(cliData["patternCandidates"]).toEqual(
          threeSourceExpectedCandidates,
        );
        expect(cliData["confirmedPatterns"]).toEqual(
          threeSourceExpectedConfirmed,
        );

        const cliPlain = spawnCliPlain(consumerCliPath, args, {
          extraEnv: env,
        });
        expect(cliPlain.exitCode, cliPlain.stderr).toBe(0);
        expect(cliPlain.stdout).toContain("Pattern candidates:");
        expect(cliPlain.stdout).toContain("- conflict (2 sightings)");
        expect(cliPlain.stdout).toContain(
          "  - L1 (2025-W03, chapter:2025-01:2025-01-01..2025-03-31): Late arrival caused tension.",
        );
        expect(cliPlain.stdout).toContain(
          "  - L2 (2025-W29, chapter:2025-07:2025-07-01..2025-09-30): Missed call reopened tension.",
        );
        expect(cliPlain.stdout).toContain("Confirmed patterns:");
        expect(cliPlain.stdout).toContain(
          "- L5 (2026-04-05, repair): Confirmed recurring repair after tension.",
        );
      }
    },
    realProcessTimeout,
  );

  test(
    "absent weekly log emits empty pattern arrays and zero empty plain sections",
    async () => {
      const { wiki, stateHome } = await writeRecordedBlocks([]);
      await seedMinimalStore(wiki, stateHome);
      const env = patternPlanCliEnv({
        stateHome,
        clock: "2026-04-15T12:00:00Z",
        chapterLength: "monthly",
      });
      const args = [
        "chapter",
        "plan",
        "--wiki",
        wiki,
        "--record",
        "person_ada",
      ];
      const cliJson = spawnCliJson(consumerCliPath, args, { extraEnv: env });
      expect(cliJson.exitCode, `${cliJson.stderr}${cliJson.stdout}`).toBe(0);
      const data = readPlanDataFromCliJson(cliJson.stdout);
      expect(data["patternCandidates"]).toEqual([]);
      expect(data["confirmedPatterns"]).toEqual([]);

      const cliPlain = spawnCliPlain(consumerCliPath, args, { extraEnv: env });
      expect(cliPlain.exitCode, cliPlain.stderr).toBe(0);
      expect(cliPlain.stdout).not.toContain("Pattern candidates:");
      expect(cliPlain.stdout).not.toContain("Confirmed patterns:");
    },
    realProcessTimeout,
  );

  test(
    "excludes excludedCandidateKinds, includes archetype-declared kinds, redacts contact values, and preserves before-first confirmation",
    async () => {
      const { wiki, stateHome } = await writeRecordedBlocks([
        recordedChapter({
          key: "2026-02 February",
          heading: "2026-02 February · First chapter",
          summaryLine:
            "1 Feb to 28 Feb 2026 · 12 texts · no gaps · approved by Owner",
          window: "2026-02-01 to 2026-02-28 Europe/Lisbon",
          approved: "2026-03-01 by Owner",
          appearance: "approved",
        }),
      ]);
      writePatternArchetypeTable(wiki);
      updateAdaArchetypes(wiki, ["mentor"]);
      writePatternWeeklyLog(wiki, "2026", [
        makePatternLogLine({
          id: "L1",
          date: "2026-01-10",
          kind: "interaction",
          what: "Excluded interaction before first chapter.",
          evidence: "chat:i1",
        }),
        makePatternLogLine({
          id: "L2",
          date: "2026-02-10",
          kind: "interaction",
          what: "Excluded interaction in first chapter.",
          evidence: "chat:i2",
        }),
        makePatternLogLine({
          id: "L3",
          date: "2026-01-12",
          kind: "check-in",
          what: "Mentor check-in via ada.secret@example.org before first.",
          evidence: "chat:m1",
          archetype: "mentor",
        }),
        makePatternLogLine({
          id: "L4",
          date: "2026-02-14",
          kind: "check-in",
          what: "Mentor check-in on +351 912 345 678 in first chapter.",
          evidence: "chat:m2",
          archetype: "mentor",
        }),
        makePatternLogLine({
          id: "L5",
          date: "2026-01-15",
          kind: "gift",
          what: "Sent book before first chapter.",
          evidence: "chat:g1",
        }),
        makePatternLogLine({
          id: "L6",
          date: "2026-02-18",
          kind: "gift",
          what: "Sent tea during first chapter.",
          evidence: "chat:g2",
        }),
        makePatternLogLine({
          id: "L7",
          date: "2026-03-05",
          kind: "pattern-confirmed",
          what: "Confirmed recurring thoughtful gifts via confirm.secret@example.org.",
          evidence: "chat:g1, chat:g2",
          refs: "L5, L6",
        }),
      ]);

      const expectedCandidates = [
        {
          kind: "check-in",
          spanCount: 2,
          sightings: [
            {
              id: "L3",
              date: "2026-01-12",
              week: "2026-W03",
              spanId: "before-first",
              what: "Mentor check-in via [redacted-email] before first.",
              evidence: ["chat:m1"],
            },
            {
              id: "L4",
              date: "2026-02-14",
              week: "2026-W07",
              spanId: "chapter:2026-02:2026-02-01..2026-02-28",
              what: "Mentor check-in on [redacted-phone] in first chapter.",
              evidence: ["chat:m2"],
            },
          ],
        },
      ];
      const expectedConfirmed = [
        {
          id: "L7",
          date: "2026-03-05",
          kind: "gift",
          what: "Confirmed recurring thoughtful gifts via [redacted-email].",
          evidence: ["chat:g1", "chat:g2"],
          refs: ["L5", "L6"],
        },
      ];
      const secrets = [
        "ada.secret@example.org",
        "+351 912 345 678",
        "confirm.secret@example.org",
      ];

      const data = readObject(
        await runChapterPlanInProcess(
          patternPlanCli({
            stateHome,
            clock: "2026-03-20T12:00:00Z",
            chapterLength: "monthly",
          }),
          wiki,
        ),
        "planData",
        (value) => value,
      );
      expect(data["patternCandidates"]).toEqual(expectedCandidates);
      expect(data["confirmedPatterns"]).toEqual(expectedConfirmed);
      expectNoLeak(JSON.stringify(data), secrets);

      const cliJson = spawnCliJson(
        consumerCliPath,
        ["chapter", "plan", "--wiki", wiki, "--record", "person_ada"],
        {
          extraEnv: patternPlanCliEnv({
            stateHome,
            clock: "2026-03-20T12:00:00Z",
            chapterLength: "monthly",
          }),
        },
      );
      expect(cliJson.exitCode, `${cliJson.stderr}${cliJson.stdout}`).toBe(0);
      const cliData = readPlanDataFromCliJson(cliJson.stdout);
      expect(cliData["patternCandidates"]).toEqual(expectedCandidates);
      expect(cliData["confirmedPatterns"]).toEqual(expectedConfirmed);
      expectNoLeak(cliJson.stdout, secrets, { context: "redacted CLI stdout" });
      expectNoLeak(cliJson.stderr, secrets, { context: "redacted CLI stderr" });
    },
    realProcessTimeout,
  );

  test(
    "withheld pattern-confirmed decision row leaks zero sentinel bytes at normal level while appearing at high level",
    async () => {
      const sentinel = "SENTINEL_CONFIRMED_HIGH_ONLY_9F3A2B";
      const { wiki, stateHome } = await writeRecordedBlocks([
        recordedChapter({
          key: "2026-01 January",
          heading: "2026-01 January · Winter",
          summaryLine:
            "1 Jan to 31 Jan 2026 · 12 texts · no gaps · approved by Owner",
          window: "2026-01-01 to 2026-01-31 Europe/Lisbon",
          approved: "2026-02-01 by Owner",
          appearance: "approved",
        }),
        recordedChapter({
          key: "2026-02 February",
          heading: "2026-02 February · Late winter",
          summaryLine:
            "1 Feb to 28 Feb 2026 · 12 texts · no gaps · approved by Owner",
          window: "2026-02-01 to 2026-02-28 Europe/Lisbon",
          approved: "2026-03-01 by Owner",
          appearance: "approved",
        }),
      ]);
      writePatternArchetypeTable(wiki);
      writePatternWeeklyLog(wiki, "2026", [
        makePatternLogLine({
          id: "L1",
          date: "2026-01-10",
          kind: "conflict",
          what: "First disagreement.",
          evidence: "chat:c1",
          level: "normal",
        }),
        makePatternLogLine({
          id: "L2",
          date: "2026-02-10",
          kind: "conflict",
          what: "Second disagreement.",
          evidence: "chat:c2",
          level: "normal",
        }),
        makePatternLogLine({
          id: "L3",
          date: "2026-03-05",
          kind: "pattern-confirmed",
          what: `Confirmed privately: ${sentinel}`,
          evidence: "chat:c1, chat:c2",
          refs: "L1, L2",
          level: "high",
        }),
      ]);

      const env = patternPlanCliEnv({
        stateHome,
        clock: "2026-03-15T12:00:00Z",
        chapterLength: "monthly",
      });

      const args = [
        "chapter",
        "plan",
        "--wiki",
        wiki,
        "--record",
        "person_ada",
      ];
      updateAdaArchetypes(wiki, ["confidant"]);
      const highJson = spawnCliJson(consumerCliPath, args, { extraEnv: env });
      expect(highJson.exitCode, `${highJson.stderr}${highJson.stdout}`).toBe(0);
      expect(highJson.stdout).toContain(sentinel);
      const highPlain = spawnCliPlain(consumerCliPath, args, { extraEnv: env });
      expect(highPlain.exitCode, highPlain.stderr).toBe(0);
      expect(highPlain.stdout).toContain(sentinel);

      updateAdaArchetypes(wiki, ["mentor"]);
      const normalJson = spawnCliJson(consumerCliPath, args, { extraEnv: env });
      expect(
        normalJson.exitCode,
        `${normalJson.stderr}${normalJson.stdout}`,
      ).toBe(0);
      const normalData = readPlanDataFromCliJson(normalJson.stdout);
      expect(normalData["patternCandidates"]).toEqual([]);
      expect(normalData["confirmedPatterns"]).toEqual([
        { id: "L3", date: "2026-03-05", kind: "conflict" },
      ]);

      const normalPlain = spawnCliPlain(consumerCliPath, args, {
        extraEnv: env,
      });
      expect(normalPlain.exitCode, normalPlain.stderr).toBe(0);
      expect(normalPlain.stdout).toContain("- L3 (2026-03-05, conflict)");

      expectNoLeak(normalJson.stdout, [sentinel], { context: "normal JSON" });
      expectNoLeak(normalJson.stderr, [sentinel], {
        context: "normal JSON stderr",
      });
      expectNoLeak(normalPlain.stdout, [sentinel], { context: "normal plain" });
      expectNoLeak(normalPlain.stderr, [sentinel], {
        context: "normal plain stderr",
      });

      const stateFiles = collectFilesRecursively(stateHome);
      expect(stateFiles.length).toBeGreaterThan(0);
      for (const stateFile of stateFiles) {
        const bytes = readFileSync(stateFile);
        expect(bytes.includes(Buffer.from(sentinel, "utf8"))).toBe(false);
      }
    },
    realProcessTimeout,
  );
});
