import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { publishSection, readSection } from "agent-wiki-core/notes";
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
  storeSelectionIn,
} from "./support/ingestion-wiki.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";

function withArchetypesField(wiki: string): void {
  const loaded = readFamilyTable(wiki);
  if (!loaded.ok) throw new Error("Expected valid family table");
  writeFileSync(
    join(wiki, "family-table.json"),
    JSON.stringify(
      {
        ...loaded.table,
        families: loaded.table.families.map((entry, index) =>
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
}

function chatBatchFor(ids: readonly string[]) {
  return chatBatch(ids.map((id) => chatItem(id)));
}

describe("view check rebuild, store-behind, unreadable/invalid log, Melbourne timeZone, and invalid archetypes", () => {
  test("unreadable and invalid weekly logs produce zero view findings while keeping log-unreadable", async () => {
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
    ]);
    await seedGeneratedBlocksOnDisk({
      wiki,
      stateHome,
      timeZone: "UTC",
      writtenAt: new Date("2026-12-01T00:15:00Z"),
      rows,
      storeArrival: 0,
    });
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
    const logPath = join(wiki, "weekly-log", "2026.tsv");
    chmodSync(logPath, 0o000);
    try {
      const unreadableRun = await cli.inProcess([
        "family",
        "check",
        "--wiki",
        wiki,
      ]);
      expect(unreadableRun.kind).toBe("envelope");
      if (unreadableRun.kind === "envelope") {
        const findings = readFamilyCheckFindings(
          unreadableRun.envelope.result.data,
        );
        expect(findings.filter((f) => f.check === "view")).toEqual([]);
        expect(findings.some((f) => f.kind === "log-unreadable")).toBe(true);
      }
    } finally {
      chmodSync(logPath, 0o644);
    }

    const originalLog = readFileSync(logPath, "utf8");
    const droppedRowLog = originalLog.replace("\tcommitment\t", "\tbad-kind\t");
    writeFileSync(logPath, droppedRowLog);
    const invalidRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(invalidRun.kind).toBe("envelope");
    if (invalidRun.kind === "envelope") {
      const findings = readFamilyCheckFindings(invalidRun.envelope.result.data);
      expect(findings.filter((f) => f.check === "view")).toEqual([]);
      expect(findings.some((f) => f.check === "weekly-log")).toBe(true);
    }
  });

  test("valid-seal block with changed archetype cue emits 0 view findings when store is behind and view-differs when caught up, including on chmod 0444 SQLite", async () => {
    const stateHome = newStateHome();
    const noteWithArchetype = personNote(
      "person_ada_example",
      "Ada Example",
    ).replace(
      'record_id: "person_ada_example"\n',
      'record_id: "person_ada_example"\narchetypes:\n  - friend\n',
    );
    const wiki = ingestionWiki({
      notes: { "wiki/people/ada-example.md": noteWithArchetype },
    });
    withArchetypesField(wiki);
    const archetypesPath = join(wiki, "archetypes.json");
    writeFileSync(
      archetypesPath,
      JSON.stringify({
        formatVersion: 1,
        archetypes: {
          friend: {
            version: 1,
            about: "Close friend.",
            privacyLevel: "normal",
            sections: [],
            kinds: [],
            questions: [],
            cues: [],
          },
        },
      }),
    );
    const rows = writeWeeklyLog(wiki, [
      makeLogLine({
        id: "L1",
        date: "2026-11-10",
        kind: "care",
        what: "Studio lease is up next month",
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
    const firstPush = await cli.inProcess(
      pushArguments(wiki, chatBatchFor(["msg-1"])),
    );
    expect(firstPush.kind).toBe("envelope");
    if (firstPush.kind === "envelope") {
      expect(firstPush.exitCode, firstPush.envelope.message).toBe(0);
    }
    await seedGeneratedBlocksOnDisk({
      wiki,
      stateHome,
      timeZone: "UTC",
      writtenAt: new Date("2026-12-01T00:15:00Z"),
      rows,
      storeArrival: 5,
    });

    writeFileSync(
      archetypesPath,
      JSON.stringify({
        formatVersion: 1,
        archetypes: {
          friend: {
            version: 1,
            about: "Close friend.",
            privacyLevel: "normal",
            sections: [],
            kinds: [],
            questions: [],
            cues: [{ label: "Go gently", kinds: ["care"] }],
          },
        },
      }),
    );

    const behindRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(behindRun.kind).toBe("envelope");
    if (behindRun.kind === "envelope") {
      const findings = readFamilyCheckFindings(behindRun.envelope.result.data);
      expect(findings.filter((f) => f.check === "view")).toEqual([]);
      expect(findings.filter((f) => f.check === "seal")).toEqual([]);
    }

    const secondPush = await cli.inProcess(
      pushArguments(wiki, chatBatchFor(["msg-2", "msg-3", "msg-4", "msg-5"])),
    );
    expect(secondPush.kind).toBe("envelope");
    if (secondPush.kind === "envelope") {
      expect(secondPush.exitCode, secondPush.envelope.message).toBe(0);
    }

    const caughtUpRun = await cli.inProcess([
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    expect(caughtUpRun.kind).toBe("envelope");
    if (caughtUpRun.kind === "envelope") {
      const findings = readFamilyCheckFindings(
        caughtUpRun.envelope.result.data,
      );
      const viewFindings = findings.filter((f) => f.check === "view");
      expect(viewFindings).toHaveLength(1);
      expect(viewFindings[0]?.kind).toBe("view-differs");
      expect(viewFindings[0]?.detail).toContain("differs from its sources");
      expect(findings.filter((f) => f.check === "seal")).toEqual([]);
    }

    const storePath = storeSelectionIn(stateHome).path;
    chmodSync(storePath, 0o444);
    try {
      const readOnlyRun = await cli.inProcess([
        "family",
        "check",
        "--wiki",
        wiki,
      ]);
      expect(readOnlyRun.kind).toBe("envelope");
      if (readOnlyRun.kind === "envelope") {
        const findings = readFamilyCheckFindings(
          readOnlyRun.envelope.result.data,
        );
        const viewFindings = findings.filter((f) => f.check === "view");
        expect(viewFindings).toHaveLength(1);
        expect(viewFindings[0]?.kind).toBe("view-differs");
        expect(viewFindings[0]?.detail).toContain("differs from its sources");
      }
    } finally {
      chmodSync(storePath, 0o644);
    }
  });

  test("obsidian surface formats offset rebuiltAt in declared Australia/Melbourne timeZone with zero presentation findings", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      relationship: testRelationshipSettings("Australia/Melbourne"),
      commandOwnedSections: ["Relationship"],
      calendar: {
        timeZone: "Australia/Melbourne",
        clock: () => new Date("2026-12-01T00:15:00Z"),
      },
    });
    const access = cli.sectionAccessFor(wiki);
    const base = await readSection(
      access,
      "person_ada_example",
      "Relationship",
    );
    if (base.kind !== "read") throw new Error("read failed");
    const published = publishSection(access, {
      commandIdentity: "fixture-wiki.brief.refresh",
      base: base.section,
      privacy: "normal",
      edit: [
        {
          kind: "put",
          block: {
            key: "The story so far",
            plain: "### The story so far\n- **Next:** Nothing booked yet",
            appearance: {
              kind: "generated",
              rebuiltAt: "2026-12-01T00:15:00Z",
            },
          },
        },
      ],
      fields: {
        "The story so far": "claim evidence none; read log none, store 0",
      },
      headerFields: [],
    });
    if (published.kind !== "ready") throw new Error("publish failed");
    const committed = await published.publication.commit({
      writtenAt: "2026-12-01T00:15:00.000Z",
      operationId: "op-melbourne-tz",
    });
    expect(committed.kind).toBe("written");
    const noteText = readFileSync(
      join(wiki, "wiki/people/ada-example.md"),
      "utf8",
    );
    expect(noteText).toContain(
      "> [!info] The story so far · rebuilt nightly, last 1 Dec 11:15 am",
    );
    const checkRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(checkRun.kind).toBe("envelope");
    if (checkRun.kind === "envelope") {
      const findings = readFamilyCheckFindings(checkRun.envelope.result.data);
      expect(findings.filter((f) => f.kind === "presentation")).toEqual([]);
    }
  });

  test("invalid archetypes.json skips view comparison on high notes instead of falling back to normal", async () => {
    const stateHome = newStateHome();
    const highNote = personNote("person_ada_example", "Ada Example").replace(
      'record_id: "person_ada_example"\n',
      'record_id: "person_ada_example"\narchetypes:\n  - trusted\n',
    );
    const wiki = ingestionWiki({
      notes: { "wiki/people/ada-example.md": highNote },
    });
    withArchetypesField(wiki);
    const archetypesPath = join(wiki, "archetypes.json");
    writeFileSync(
      archetypesPath,
      JSON.stringify({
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
      }),
    );
    const rows = writeWeeklyLog(wiki, [
      makeLogLine({
        id: "L1",
        date: "2026-11-10",
        kind: "commitment",
        what: "Private medical follow-up",
        event: "2026-12-12",
        level: "high",
      }),
    ]);
    await seedGeneratedBlocksOnDisk({
      wiki,
      stateHome,
      timeZone: "UTC",
      writtenAt: new Date("2026-12-01T00:15:00Z"),
      rows,
      storeArrival: 0,
      noteLevel: "high",
    });
    writeFileSync(archetypesPath, "{ invalid json");
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      relationship: {
        ...testRelationshipSettings("UTC"),
        highestLevel: "high",
      },
      commandOwnedSections: ["Relationship"],
      calendar: {
        timeZone: "UTC",
        clock: () => new Date("2026-12-05T00:00:00Z"),
      },
    });
    const checkRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(checkRun.kind).toBe("envelope");
    if (checkRun.kind === "envelope") {
      const findings = readFamilyCheckFindings(checkRun.envelope.result.data);
      expect(findings.filter((f) => f.check === "view")).toEqual([]);
      expect(findings.some((f) => f.check === "archetype")).toBe(true);
    }
  });

  test("invalid writtenAt on a generated block entry emits view-differs without crashing and still checks a second record", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({
      notes: {
        "wiki/people/ada-example.md": personNote(
          "person_ada_example",
          "Ada Example",
        ),
        "wiki/people/ben-example.md": personNote(
          "person_ben_example",
          "Ben Example",
        ),
      },
    });
    const rows = writeWeeklyLog(wiki, [
      makeLogLine({
        id: "L1",
        date: "2026-11-10",
        record: "person_ada_example",
        kind: "commitment",
        what: "Send the book link",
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
      recordId: "person_ada_example",
    });
    await seedGeneratedBlocksOnDisk({
      wiki,
      stateHome,
      timeZone: "UTC",
      writtenAt: new Date("2026-12-01T00:15:00Z"),
      rows: [],
      storeArrival: 0,
      recordId: "person_ben_example",
    });

    const database = new Database(storeSelectionIn(stateHome).path);
    try {
      database
        .query(
          "UPDATE block_entries SET written_at = 'not-a-date' WHERE record_id = 'person_ada_example' AND block_key = 'The story so far'",
        )
        .run();
    } finally {
      database.close();
    }

    const benPath = join(wiki, "wiki/people/ben-example.md");
    const benText = readFileSync(benPath, "utf8");
    const editedBen = benText.replace(
      "Nothing booked yet",
      "Nothing booked yet!",
    );
    expect(editedBen).not.toBe(benText);
    writeFileSync(benPath, editedBen);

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
    const checkRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(checkRun.kind).toBe("envelope");
    if (checkRun.kind === "envelope") {
      expect(checkRun.exitCode, checkRun.envelope.message).toBe(0);
      const findings = readFamilyCheckFindings(checkRun.envelope.result.data);
      const adaView = findings.filter(
        (f) => f.check === "view" && f.path === "wiki/people/ada-example.md",
      );
      expect(adaView).toHaveLength(1);
      expect(adaView[0]?.kind).toBe("view-differs");
      expect(
        (adaView[0]?.detail.split("\n")[0] ?? "").length,
      ).toBeLessThanOrEqual(120);
      expect(adaView[0]?.detail).toContain(
        "brief refresh --wiki <root> --record person_ada_example --rescue",
      );
      expect(
        findings.filter(
          (f) => f.check === "seal" && f.path === "wiki/people/ada-example.md",
        ),
      ).toEqual([]);

      const benView = findings.filter(
        (f) => f.check === "view" && f.path === "wiki/people/ben-example.md",
      );
      expect(benView).toHaveLength(1);
      expect(benView[0]?.kind).toBe("view-differs");
      expect(benView[0]?.detail).toContain(
        "brief refresh --wiki <root> --record person_ben_example --rescue",
      );
    }
  });
});
