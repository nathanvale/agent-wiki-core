import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import { sectionSealRuleLine } from "../src/family/section-finding-line.ts";
import { surfaceCheckFindings } from "../src/family/surface-check.ts";
import { normalizePlainBlock } from "../src/note-surface/rules.ts";
import { relationshipRulesFor } from "../src/relationship/rules.ts";
import { parseRawRowLine } from "../src/relationship/weekly-log/parse/line/rules.ts";
import {
  parseWeeklyLogRelativePath,
  weeklyLogHeader,
} from "../src/relationship/weekly-log/rules.ts";
import {
  sealDraftLogRows,
  verifyWeeklyLogChain,
} from "../src/relationship/weekly-log/seal/rules.ts";
import { defaultUtcCalendar } from "../src/shared/calendar/rules.ts";
import { readFamilyTable } from "../src/shared/family-table.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  makeLogLine,
  seedGeneratedBlocksOnDisk,
  testRelationshipSettings,
  writeWeeklyLog,
} from "./support/generated-blocks-seed.ts";
import { chatBatch, chatItem } from "./support/ingestion.ts";
import {
  ingestionWiki,
  newStateHome,
  personNote,
  pushArguments,
  runFixtureProcess,
} from "./support/ingestion-wiki.ts";
import {
  fixedTestDay,
  putFixtureBlock,
  readFamilyCheckFindings,
} from "./support/seal-check.ts";

function makeBatchWithOneItem(recordId: string) {
  return chatBatch([chatItem("msg-1", { record: recordId })], {
    records: [recordId],
  });
}

function makeSealedLogLines(rawLines: readonly string[]): string[] {
  const path = parseWeeklyLogRelativePath("weekly-log/2026.tsv");
  if (path === null) throw new Error("Invalid path");
  const empty = verifyWeeklyLogChain({
    rows: [],
    latestFileKey: null,
    hasWeeklyLogFindings: false,
  });
  if (empty.tail === null) throw new Error("Missing tail");
  const parsed = rawLines.map((line, index) => {
    const raw = parseRawRowLine({ rawLine: line, path, line: index + 2 });
    if (!raw.ok) throw new Error("Invalid raw line");
    return {
      sealedRowText: raw.sealedRowText,
      seal: { kind: "unsealed" as const },
    };
  });
  const [first, ...rest] = parsed;
  if (first === undefined) throw new Error("Empty rows");
  const sealed = sealDraftLogRows({ tail: empty.tail, rows: [first, ...rest] });
  if (!sealed.ok) throw new Error("Seal failed");
  return sealed.rows.map((row) => row.lineText);
}

describe("family check view findings, missing blocks, and footer counts", () => {
  test("deleted generated block, missing read log row, added brief line, removed Coming up row, caught-up store, stored owner-note, and default-utc", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const rows = writeWeeklyLog(wiki, [
      makeLogLine({
        id: "L1",
        date: "2026-11-10",
        kind: "commitment",
        what: "Send the book link",
        event: "2026-12-10",
      }),
      makeLogLine({
        id: "L2",
        date: "2026-11-11",
        kind: "owner-note",
        what: "Kept hand edit stored from rescue",
      }),
    ]);
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      relationship: testRelationshipSettings("UTC"),
      commandOwnedSections: ["Relationship"],
      calendar: {
        timeZone: "UTC",
        clock: () => new Date("2026-12-05T00:00:00Z"),
      },
    });
    const pushed = await cli.inProcess(
      pushArguments(wiki, makeBatchWithOneItem("person_ada_example")),
    );
    expect(pushed.kind).toBe("envelope");
    if (pushed.kind === "envelope") {
      expect(pushed.exitCode, pushed.envelope.message).toBe(0);
    }
    const noteLabel = await seedGeneratedBlocksOnDisk({
      wiki,
      stateHome,
      timeZone: "UTC",
      writtenAt: new Date("2026-12-01T00:15:00Z"),
      rows,
      storeArrival: 1,
    });
    const clean = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(clean.kind).toBe("envelope");
    if (clean.kind === "envelope") {
      expect(readFamilyCheckFindings(clean.envelope.result.data)).toEqual([]);
    }
    const cleanPlain = runFixtureProcess(
      stateHome,
      ["family", "check", "--wiki", wiki],
      {
        ingestion: true,
        extraEnv: {
          FIXTURE_WIKI_RELATIONSHIP: "on",
          FIXTURE_WIKI_TIME_ZONE: "UTC",
        },
      },
    );
    expect(cleanPlain.stdout.split(sectionSealRuleLine).length - 1).toBe(0);

    const notePath = join(wiki, noteLabel);
    const original = readFileSync(notePath, "utf8");
    const editedBoth = original
      .replace(
        "> - **Open loop:** Send the book link",
        "> - **Open loop:** Send the book link\n> - **Extra:** Added line",
      )
      .replace("> | 2026-12-10 | Send the book link |\n", "");
    writeFileSync(notePath, editedBoth);

    const editedRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(editedRun.kind).toBe("envelope");
    if (editedRun.kind === "envelope") {
      const findings = readFamilyCheckFindings(editedRun.envelope.result.data);
      expect(findings.filter((f) => f.check === "view")).toHaveLength(2);
      expect(findings.filter((f) => f.check === "seal")).toEqual([]);
    }

    const loadedTable = readFamilyTable(wiki);
    if (!loadedTable.ok) throw new Error("Expected valid family table");
    const noTzOutcome = await surfaceCheckFindings(
      "fixture-wiki",
      wiki,
      loadedTable.table,
      {
        environment: { XDG_STATE_HOME: stateHome },
        ingestion: {
          families: ["person"],
          sources: { calendar: { scheduled: true } },
        },
        relationship: {
          sectionHeading: "Relationship",
          rules: relationshipRulesFor(testRelationshipSettings("UTC")),
          calendar: defaultUtcCalendar(),
        },
        noteSurface: obsidianNoteSurface,
        commandOwnedSections: ["Relationship"],
        weeklyLogRows: rows,
      },
    );
    expect(noTzOutcome.kind).toBe("ok");
    if (noTzOutcome.kind === "ok") {
      expect(noTzOutcome.findings.filter((f) => f.check === "view")).toEqual(
        [],
      );
    }

    const withoutComingUp = original.replace(
      /<!-- BEGIN:agent-wiki-core-block Coming up -->[\s\S]*?<!-- END:agent-wiki-core-block Coming up -->/,
      "",
    );
    expect(withoutComingUp).not.toBe(original);
    writeFileSync(notePath, withoutComingUp);
    const deletedRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(deletedRun.kind).toBe("envelope");
    if (deletedRun.kind === "envelope") {
      const findings = readFamilyCheckFindings(deletedRun.envelope.result.data);
      expect(findings.filter((f) => f.check === "view")).toHaveLength(1);
      expect(findings.filter((f) => f.check === "seal")).toEqual([]);
    }

    const missingLogHome = newStateHome();
    const missingLogWiki = ingestionWiki();
    const missingLogRows = writeWeeklyLog(missingLogWiki, [
      makeLogLine({
        id: "L1",
        date: "2026-11-10",
        kind: "commitment",
        what: "Send book",
      }),
    ]);
    await seedGeneratedBlocksOnDisk({
      wiki: missingLogWiki,
      stateHome: missingLogHome,
      timeZone: "UTC",
      writtenAt: new Date("2026-12-01T00:15:00Z"),
      rows: missingLogRows,
      storeArrival: 0,
      overrideReadLogId: "L99",
    });
    const missingLogCli = fixtureWiki({
      environment: { XDG_STATE_HOME: missingLogHome },
      ingestion: true,
      relationship: testRelationshipSettings("UTC"),
      calendar: {
        timeZone: "UTC",
        clock: () => new Date("2026-12-05T00:00:00Z"),
      },
    });
    const missingLogRun = await missingLogCli.inProcess([
      "family",
      "check",
      "--wiki",
      missingLogWiki,
    ]);
    expect(missingLogRun.kind).toBe("envelope");
    if (missingLogRun.kind === "envelope") {
      const findings = readFamilyCheckFindings(
        missingLogRun.envelope.result.data,
      );
      expect(findings.filter((f) => f.check === "view")).toHaveLength(2);
      expect(findings.filter((f) => f.check === "seal")).toEqual([]);
    }
  });

  test("footer appears once for 3 findings, zero times for weekly-log-only seal, and legacy no-read + hand-kept Coming up stay clean", async () => {
    const logOnlyWiki = ingestionWiki();
    const logOnlyHome = newStateHome();
    const [sealedRow] = makeSealedLogLines([
      makeLogLine({
        id: "L1",
        date: "2026-11-10",
        kind: "interaction",
        what: "Shared lunch at park.",
      }),
    ]);
    if (sealedRow === undefined) throw new Error("Missing sealed row");
    mkdirSync(join(logOnlyWiki, "weekly-log"), { recursive: true });
    writeFileSync(
      join(logOnlyWiki, "weekly-log", "2026.tsv"),
      `${weeklyLogHeader}\n${sealedRow.replace("park", "parz")}\n`,
    );
    const logOnlyPlain = runFixtureProcess(
      logOnlyHome,
      ["family", "check", "--wiki", logOnlyWiki],
      {
        ingestion: true,
        extraEnv: {
          FIXTURE_WIKI_RELATIONSHIP: "on",
          FIXTURE_WIKI_TIME_ZONE: "UTC",
        },
      },
    );
    expect(logOnlyPlain.stdout).toContain("[seal]");
    expect(logOnlyPlain.stdout.split(sectionSealRuleLine).length - 1).toBe(0);

    const multiHome = newStateHome();
    const multiWiki = ingestionWiki({
      notes: {
        "wiki/people/ada-example.md": personNote(
          "person_ada_example",
          "Ada Example",
        ),
        "wiki/people/bea-example.md": personNote(
          "person_bea_example",
          "Bea Example",
        ),
      },
    });
    const multiRows = writeWeeklyLog(multiWiki, [
      makeLogLine({
        id: "L1",
        date: "2026-11-10",
        record: "person_ada_example",
        kind: "commitment",
        what: "Send notes",
        event: "2026-12-10",
      }),
      makeLogLine({
        id: "L2",
        date: "2026-11-10",
        record: "person_bea_example",
        kind: "commitment",
        what: "Call about travel",
        event: "2026-12-12",
      }),
    ]);
    const adaLabel = await seedGeneratedBlocksOnDisk({
      wiki: multiWiki,
      stateHome: multiHome,
      timeZone: "UTC",
      writtenAt: new Date("2026-12-01T00:15:00Z"),
      rows: multiRows,
      storeArrival: 0,
      recordId: "person_ada_example",
    });
    const beaLabel = await seedGeneratedBlocksOnDisk({
      wiki: multiWiki,
      stateHome: multiHome,
      timeZone: "UTC",
      writtenAt: new Date("2026-12-01T00:15:00Z"),
      rows: multiRows,
      storeArrival: 0,
      recordId: "person_bea_example",
    });
    const adaPath = join(multiWiki, adaLabel);
    writeFileSync(
      adaPath,
      readFileSync(adaPath, "utf8")
        .replace("- **Open loop:** Send notes", "- **Open loop:** Send notes!")
        .replace("| 2026-12-10 | Send notes |", "| 2026-12-10 | Send notes! |"),
    );
    const beaPath = join(multiWiki, beaLabel);
    writeFileSync(
      beaPath,
      readFileSync(beaPath, "utf8").replace(
        "- **Open loop:** Call about travel",
        "- **Open loop:** Call about travel!",
      ),
    );
    const multiPlain = runFixtureProcess(
      multiHome,
      ["family", "check", "--wiki", multiWiki],
      {
        ingestion: true,
        extraEnv: {
          FIXTURE_WIKI_RELATIONSHIP: "on",
          FIXTURE_WIKI_TIME_ZONE: "UTC",
        },
      },
    );
    expect(multiPlain.stdout.split("[view] view-differs").length - 1).toBe(3);
    expect(multiPlain.stdout.split(sectionSealRuleLine).length - 1).toBe(1);

    const noReadHome = newStateHome();
    const noReadWiki = ingestionWiki();
    await seedGeneratedBlocksOnDisk({
      wiki: noReadWiki,
      stateHome: noReadHome,
      timeZone: "UTC",
      writtenAt: new Date("2026-12-01T00:15:00Z"),
      rows: [],
      storeArrival: 0,
      legacyRead: "",
    });
    const noReadCli = fixtureWiki({
      environment: { XDG_STATE_HOME: noReadHome },
      ingestion: true,
      relationship: testRelationshipSettings("UTC"),
      calendar: {
        timeZone: "UTC",
        clock: () => new Date("2026-12-05T00:00:00Z"),
      },
    });
    const noReadRun = await noReadCli.inProcess([
      "family",
      "check",
      "--wiki",
      noReadWiki,
    ]);
    expect(noReadRun.kind).toBe("envelope");
    if (noReadRun.kind === "envelope") {
      expect(
        readFamilyCheckFindings(noReadRun.envelope.result.data).filter(
          (f) => f.check === "view",
        ),
      ).toEqual([]);
    }

    const handKeptSurface = memoryNoteSurface({
      records: [
        {
          recordId: "person_ada",
          family: "person",
          location: { label: "wiki/people/ada.md", href: null },
          headerFields: { title: "Ada" },
          sections: {
            Relationship: [
              {
                key: "Coming up",
                plain: normalizePlainBlock(
                  "### Coming up\n| Date | What |\n| --- | --- |\n| 2026-12-10 | Coffee |",
                ),
              },
            ],
          },
        },
      ],
    });
    const handKeptCli = fixtureWiki({
      environment: { XDG_STATE_HOME: newStateHome() },
      ingestion: true,
      relationship: testRelationshipSettings("UTC"),
      calendar: {
        timeZone: "UTC",
        clock: () => new Date("2026-12-05T00:00:00Z"),
      },
      noteSurface: () => handKeptSurface,
    });
    const handKeptRun = await handKeptCli.inProcess([
      "family",
      "check",
      "--wiki",
      noReadWiki,
    ]);
    expect(handKeptRun.kind).toBe("envelope");
    if (handKeptRun.kind === "envelope") {
      expect(
        readFamilyCheckFindings(handKeptRun.envelope.result.data).filter(
          (f) => f.check === "view",
        ),
      ).toEqual([]);
    }
  });

  test("broken seal in non-Relationship command-owned section emits 0 Relationship footers while broken seal in Relationship emits 1", async () => {
    const runBrokenSealPlain = async (
      section: string,
      key: string,
      body: string,
    ) => {
      const stateHome = newStateHome();
      const wiki = ingestionWiki();
      const cli = fixtureWiki({
        environment: { XDG_STATE_HOME: stateHome },
        ingestion: true,
        relationship: testRelationshipSettings("UTC"),
        calendar: {
          timeZone: "UTC",
          clock: () => new Date("2026-12-05T00:00:00Z"),
        },
      });
      await putFixtureBlock(cli, wiki, {
        section,
        key,
        plain: `### ${key}\n${body}`,
        writtenOn: fixedTestDay,
      });
      const notePath = join(wiki, "wiki/people/ada-example.md");
      writeFileSync(
        notePath,
        readFileSync(notePath, "utf8").replace(body, `${body}!`),
      );
      return runFixtureProcess(stateHome, ["family", "check", "--wiki", wiki], {
        ingestion: true,
        extraEnv: {
          FIXTURE_WIKI_RELATIONSHIP: "on",
          FIXTURE_WIKI_TIME_ZONE: "UTC",
        },
      });
    };

    const fixturePlain = await runBrokenSealPlain(
      "Fixture blocks",
      "2027-03 March",
      "Fixture block text.",
    );
    expect(fixturePlain.exitCode, fixturePlain.stderr).toBe(0);
    expect(fixturePlain.stdout).toContain("[seal] seal-broken");
    expect(fixturePlain.stdout.split(sectionSealRuleLine).length - 1).toBe(0);

    const relPlain = await runBrokenSealPlain(
      "Relationship",
      "2027-04 April",
      "Relationship block text.",
    );
    expect(relPlain.exitCode, relPlain.stderr).toBe(0);
    expect(relPlain.stdout).toContain("[seal] seal-broken");
    expect(relPlain.stdout.split(sectionSealRuleLine).length - 1).toBe(1);
  });
});
