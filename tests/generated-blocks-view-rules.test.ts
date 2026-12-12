import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { formatSectionFindingLine } from "../src/family/section-finding-line.ts";
import { renderCalloutBlock } from "../src/note-surface/obsidian-callout.ts";
import { normalizePlainBlock } from "../src/note-surface/rules.ts";
import { archetypeSectionFindings } from "../src/relationship/archetypes/sections/rules.ts";
import { parseArchetypeTable } from "../src/relationship/archetypes/table/rules.ts";
import { evidenceEntriesForBlock } from "../src/relationship/evidence-show/blocks/rules.ts";
import { readModelFindingsForSection } from "../src/relationship/read-model/rules.ts";
import { parseBlockLines } from "../src/relationship/section/rules.ts";
import { readFamilyTable } from "../src/shared/family-table.ts";
import { sectionContentLines } from "../src/shared/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  makeLogLine,
  seedGeneratedBlocksOnDisk,
  testRelationshipSettings,
  writeWeeklyLog,
} from "./support/generated-blocks-seed.ts";
import {
  ingestionWiki,
  newStateHome,
  personNote,
  runFixtureProcess,
} from "./support/ingestion-wiki.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";

describe("archetype box contact rejection, evidence show brief/Coming up, and notice/offset fallbacks", () => {
  test("rejects contact <source> in archetype box rows", () => {
    const block = parseBlockLines(
      sectionContentLines(
        normalizePlainBlock(
          [
            "### Shared ledger",
            "| Item | Evidence |",
            "| --- | --- |",
            "| Key | contact google |",
          ].join("\n"),
        ),
      ),
      null,
      false,
    );
    expect(block?.kind).toBe("unknown");
    if (block === null) return;
    const tableRead = parseArchetypeTable({
      rawText: JSON.stringify({
        formatVersion: 1,
        archetypes: {
          alpha: {
            version: 1,
            about: "Test archetype.",
            privacyLevel: "normal",
            sections: [
              {
                id: "shared-ledger",
                title: "Shared ledger",
                columns: ["Item"],
              },
            ],
            kinds: [],
            questions: [],
          },
        },
      }),
    });
    expect(tableRead.kind).toBe("valid");
    if (tableRead.kind !== "valid") return;
    const composedSections = [...tableRead.table.archetypes.values()].flatMap(
      (entry) => entry.sections,
    );
    const findings = archetypeSectionFindings({
      parsed: { carriesSection: true, blocks: [block] },
      composedSections,
      recordId: "person_ada",
      logRowRecords: { kind: "available", records: new Map() },
      hasQuoteRun: () => false,
      labelPattern: null,
    });
    expect(findings.map((f) => f.kind)).toContain("evidence-unknown-entry");
  });

  test("real evidence show CLI resolves brief 2, whole-note Coming up, and contact <source> with zero store lookup", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const rows = writeWeeklyLog(wiki, [
      makeLogLine({
        id: "L1",
        date: "2026-11-10",
        kind: "commitment",
        what: "Send book link",
        event: "2026-12-10",
      }),
    ]);
    await seedGeneratedBlocksOnDisk({
      wiki,
      stateHome,
      timeZone: "UTC",
      writtenAt: new Date("2026-12-01T00:15:00Z"),
      rows,
      storeArrival: 0,
      birthdays: [{ date: "2026-12-18", source: "google" }],
    });
    const env = {
      FIXTURE_WIKI_RELATIONSHIP: "on",
      FIXTURE_WIKI_TIME_ZONE: "UTC",
    };
    const wholeNote = runFixtureProcess(
      stateHome,
      ["evidence", "show", "--wiki", wiki, "--record", "person_ada_example"],
      { ingestion: true, extraEnv: env },
    );
    expect(wholeNote.exitCode, wholeNote.stderr).toBe(0);
    expect(wholeNote.stdout).toContain("### Coming up");
    expect(wholeNote.stdout).toContain(
      "- contact google (contact source: google)",
    );

    const briefClaim = runFixtureProcess(
      stateHome,
      [
        "evidence",
        "show",
        "--wiki",
        wiki,
        "--record",
        "person_ada_example",
        "--reference",
        "brief 2",
      ],
      { ingestion: true, extraEnv: env },
    );
    expect(briefClaim.exitCode, briefClaim.stderr).toBe(0);
    expect(briefClaim.stdout).toContain("Claim: brief 2 (The story so far)");
    expect(briefClaim.stdout).toContain("L1");

    const contactEntry = runFixtureProcess(
      stateHome,
      [
        "evidence",
        "show",
        "--wiki",
        wiki,
        "--record",
        "person_ada_example",
        "--reference",
        "contact google",
      ],
      { ingestion: true, extraEnv: env },
    );
    expect(contactEntry.exitCode, contactEntry.stderr).toBe(0);
    expect(contactEntry.stdout).toContain(
      "- contact google (contact source: google)",
    );
  });

  test("formatSectionFindingLine drops note title first to fit 120 chars and renderCalloutBlock converts offset timestamps in wiki timeZone", () => {
    const mediumDetail = formatSectionFindingLine({
      summary: "The story so far differs from its sources",
      noteLabel: "A Very Long Person Display Title That Pushes Line Over Limit",
      command:
        "brief refresh --wiki <root> --record person_ada_example --rescue",
    });
    expect(mediumDetail.split("\n")).toHaveLength(1);
    expect(mediumDetail.length).toBeLessThanOrEqual(120);
    expect(mediumDetail).not.toContain("A Very Long Person");
    expect(mediumDetail).toContain(
      "brief refresh --wiki <root> --record person_ada_example --rescue",
    );

    const converted = renderCalloutBlock(
      "The story so far",
      normalizePlainBlock(
        "### The story so far\n- **Next:** Nothing booked yet",
      ),
      { kind: "generated", rebuiltAt: "2026-12-01T00:15:00Z" },
      "Australia/Melbourne",
    );
    expect(converted).toContain(
      "> [!info] The story so far · rebuilt nightly, last 1 Dec 11:15 am",
    );
  });
});

describe("Spec M withheld high row during family check view rebuild", () => {
  test("hides withheld high row on normal note and shows it on high note during family check rebuild", async () => {
    const archetypesJson = JSON.stringify({
      formatVersion: 1,
      archetypes: {
        trusted: {
          version: 1,
          about: "High privacy archetype.",
          privacyLevel: "high",
          sections: [],
          kinds: [],
          questions: [],
        },
      },
    });
    const logLines = [
      makeLogLine({
        id: "L1",
        date: "2026-11-10",
        kind: "commitment",
        what: "Public task",
        event: "2026-12-10",
        level: "normal",
      }),
      makeLogLine({
        id: "L2",
        date: "2026-11-11",
        kind: "commitment",
        what: "Private medical follow-up",
        event: "2026-12-12",
        level: "high",
      }),
    ];

    const normalHome = newStateHome();
    const normalWiki = ingestionWiki();
    writeFileSync(join(normalWiki, "archetypes.json"), archetypesJson);
    const normalRows = writeWeeklyLog(normalWiki, logLines);
    await seedGeneratedBlocksOnDisk({
      wiki: normalWiki,
      stateHome: normalHome,
      timeZone: "UTC",
      writtenAt: new Date("2026-12-01T00:15:00Z"),
      rows: normalRows,
      storeArrival: 0,
      noteLevel: "normal",
    });
    const normalCli = fixtureWiki({
      environment: { XDG_STATE_HOME: normalHome },
      ingestion: true,
      relationship: testRelationshipSettings("UTC"),
      calendar: {
        timeZone: "UTC",
        clock: () => new Date("2026-12-05T00:00:00Z"),
      },
    });
    const normalCheck = await normalCli.inProcess([
      "family",
      "check",
      "--wiki",
      normalWiki,
    ]);
    expect(normalCheck.kind).toBe("envelope");
    if (normalCheck.kind === "envelope") {
      expect(
        readFamilyCheckFindings(normalCheck.envelope.result.data).filter(
          (f) => f.check === "view",
        ),
      ).toEqual([]);
    }
    expect(
      readFileSync(join(normalWiki, "wiki/people/ada-example.md"), "utf8"),
    ).not.toContain("Private medical follow-up");

    const highHome = newStateHome();
    const highNote = personNote("person_ada_example", "Ada Example").replace(
      'record_id: "person_ada_example"\n',
      'record_id: "person_ada_example"\narchetypes:\n  - trusted\n',
    );
    const highWiki = ingestionWiki({
      notes: { "wiki/people/ada-example.md": highNote },
    });
    const familyTablePath = join(highWiki, "family-table.json");
    const loadedHighTable = readFamilyTable(highWiki);
    if (!loadedHighTable.ok) throw new Error("Expected valid family table");
    writeFileSync(
      familyTablePath,
      JSON.stringify(
        {
          ...loadedHighTable.table,
          families: loadedHighTable.table.families.map((entry, index) =>
            index === 0
              ? {
                  ...entry,
                  familyFields: [
                    {
                      name: "archetypes",
                      valueType: "list",
                      required: false,
                      writer: "owner",
                    },
                  ],
                }
              : entry,
          ),
        },
        null,
        2,
      ),
    );
    writeFileSync(join(highWiki, "archetypes.json"), archetypesJson);
    const highRows = writeWeeklyLog(highWiki, logLines);
    await seedGeneratedBlocksOnDisk({
      wiki: highWiki,
      stateHome: highHome,
      timeZone: "UTC",
      writtenAt: new Date("2026-12-01T00:15:00Z"),
      rows: highRows,
      storeArrival: 0,
      noteLevel: "high",
    });
    const highCli = fixtureWiki({
      environment: { XDG_STATE_HOME: highHome },
      ingestion: true,
      relationship: {
        ...testRelationshipSettings("UTC"),
        highestLevel: "high",
      },
      calendar: {
        timeZone: "UTC",
        clock: () => new Date("2026-12-05T00:00:00Z"),
      },
    });
    const highCheck = await highCli.inProcess([
      "family",
      "check",
      "--wiki",
      highWiki,
    ]);
    expect(highCheck.kind).toBe("envelope");
    if (highCheck.kind === "envelope") {
      expect(
        readFamilyCheckFindings(highCheck.envelope.result.data).filter(
          (f) => f.check === "view",
        ),
      ).toEqual([]);
    }
    expect(
      readFileSync(join(highWiki, "wiki/people/ada-example.md"), "utf8"),
    ).toContain("Private medical follow-up");
  });

  test("Coming up table preserves 1-based data row position across malformed rows and binds row 2 to contact google", () => {
    const block = parseBlockLines(
      sectionContentLines(
        normalizePlainBlock(
          [
            "### Coming up",
            "| Date | What |",
            "| --- | --- |",
            "| broken |",
            "| 2026-12-20 | Birthday |",
          ].join("\n"),
        ),
      ),
      {
        seal: "s",
        fields:
          "claim evidence 1: log L1 | 2: contact google; read log L1, store 0",
        writtenAt: "2026-12-01T00:00:00Z",
        route: "brief refresh",
        version: 1,
      },
      true,
    );
    expect(block?.kind).toBe("coming-up");
    if (block?.kind !== "coming-up") return;
    expect(block.shapeFaults.map((f) => f.kind)).toEqual([
      "shape-coming-up-table",
    ]);
    expect(block.rows).toHaveLength(1);
    expect(block.rows[0]?.position).toBe(2);
    expect(block.rows[0]?.dateCell).toBe("2026-12-20");
    expect(block.rows[0]?.whatCell).toBe("Birthday");

    const entries = evidenceEntriesForBlock(block);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.map((entry) => entry.raw)).toEqual(["contact google"]);

    const readModelFindings = readModelFindingsForSection({
      parsed: { carriesSection: true, blocks: [block] },
      recordId: "person_ada",
      logRowRecords: { kind: "available", records: new Map() },
    });
    expect(readModelFindings).toEqual([]);
  });
});
