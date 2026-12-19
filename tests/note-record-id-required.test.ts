import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseNoteEditChanges, planNoteEdit } from "agent-wiki-core/notes";
import { parseFrontmatterBlock } from "./support/family-render-fixtures.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import { parseJson, readRecord, readString } from "./support/json.ts";
import { createNoteCli, noteCreateArgs } from "./support/note-create.ts";
import { writeEditFile } from "./support/note-edit-cli.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";
import { spawnCoreCliJson } from "./support/wiki.ts";

type FixtureFamily = "area" | "project" | "person" | "research";
type CreationCase = readonly [FixtureFamily, string, string, string | null];

function areaAndProjectTable(areaAndProjectRequired: boolean) {
  const flag = areaAndProjectRequired ? { recordIdRequired: true } : {};
  const field = (value: string) => [
    { name: "status", value, valueType: "text", required: true },
  ];
  const headings = [
    { name: "Overview", optional: false },
    { name: "Notes", optional: true },
  ];
  return {
    baseTag: "example-wiki",
    discoveryTags: ["operations", "research"],
    tagLimit: 4,
    summaryRequired: true,
    summaryMaxLength: 200,
    createdRequired: true,
    noteNames: "title",
    uniqueNoteNames: true,
    unfiledFolder: "wiki/inbox/",
    familyFreeFolders: ["wiki/free/"],
    families: [
      {
        family: "area",
        folder: "wiki/areas/",
        ...flag,
        familyFields: field("active"),
        headings,
      },
      {
        family: "project",
        folder: "wiki/projects/",
        ...flag,
        familyFields: field("seed"),
        headings,
      },
      {
        family: "person",
        folder: "wiki/people/",
        familyFields: field("active"),
        headings: [{ name: "Overview", optional: false }],
      },
      {
        family: "research",
        folder: "wiki/research/",
        familyFields: field("active"),
        headings: [{ name: "Overview", optional: false }],
      },
    ],
  };
}

function filedNote(input: {
  readonly family: FixtureFamily;
  readonly title: string;
  readonly recordId?: string;
  readonly omitStatus?: boolean;
  readonly omitCreated?: boolean;
}): string {
  const statusValue = input.family === "project" ? "seed" : "active";
  return [
    "---",
    `family: ${input.family}`,
    `title: ${JSON.stringify(input.title)}`,
    `summary: ${JSON.stringify(`${input.title} summary.`)}`,
    ...(input.omitCreated === true ? [] : ['created: "2026-10-01"']),
    "tags: [example-wiki]",
    ...(input.recordId === undefined ? [] : [`record_id: ${input.recordId}`]),
    ...(input.omitStatus === true ? [] : [`status: ${statusValue}`]),
    "---",
    "",
    "## Overview",
    "",
    `- Tracks ${input.title}.`,
    "",
  ].join("\n");
}

function backfilledFixtureNotes(): Readonly<Record<string, string>> {
  return {
    "wiki/areas/example.md": filedNote({
      family: "area",
      title: "Example",
      recordId: "area_example",
    }),
    "wiki/projects/harbor.md": filedNote({
      family: "project",
      title: "Harbor",
      recordId: "project_harbor",
    }),
    "wiki/people/ada-example.md": filedNote({
      family: "person",
      title: "Ada Example",
    }),
    "wiki/research/field-notes.md": filedNote({
      family: "research",
      title: "Field Notes",
    }),
  };
}

function editPlanArgs(wiki: string, note: string, editFile: string) {
  return [
    "note",
    "edit",
    "plan",
    "--wiki",
    wiki,
    "--note",
    note,
    "--edit-file",
    editFile,
  ];
}

function readEnvelopeFromStdout(stdout: string): {
  readonly message: string;
  readonly causeCode: string;
  readonly data: unknown;
} {
  const envelope = readRecord(parseJson(stdout, "cli envelope"), "envelope");
  const result = readRecord(envelope["result"], "envelope.result");
  return {
    message: readString(envelope["message"], "envelope.message"),
    causeCode: readString(result["causeCode"], "envelope.result.causeCode"),
    data: result["data"],
  };
}

function recordIdFindingsOf(
  findings: ReturnType<typeof readFamilyCheckFindings>,
) {
  return findings.filter((item) => item.detail.includes("record_id"));
}

async function runFamilyCheckInProcess(
  cli: ReturnType<typeof createNoteCli>,
  wiki: string,
) {
  const check = await cli.inProcess(["family", "check", "--wiki", wiki]);
  expect(check.kind).toBe("envelope");
  if (check.kind !== "envelope") {
    throw new Error("Expected envelope from family check.");
  }
  return {
    exitCode: check.exitCode,
    message: check.envelope.message,
    findings: readFamilyCheckFindings(check.envelope.result.data),
  };
}

async function verifyCreations(
  cli: ReturnType<typeof createNoteCli>,
  wikiOn: string,
  wikiOff: string,
  cases: readonly CreationCase[],
): Promise<void> {
  for (const [family, title, expectedPath, expectedRecordId] of cases) {
    const createdOn = await cli.inProcess(
      noteCreateArgs(wikiOn, family, title),
    );
    const createdOff = await cli.inProcess(
      noteCreateArgs(wikiOff, family, title),
    );
    expect(createdOn.kind).toBe("envelope");
    expect(createdOff.kind).toBe("envelope");
    if (createdOn.kind !== "envelope" || createdOff.kind !== "envelope") return;
    expect(createdOn.exitCode, createdOn.envelope.message).toBe(0);
    expect(createdOff.exitCode, createdOff.envelope.message).toBe(0);

    const diskTextOn = readFileSync(join(wikiOn, expectedPath), "utf8");
    const headerOn = parseFrontmatterBlock(diskTextOn);
    if (expectedRecordId !== null) {
      expect(diskTextOn).toContain(`record_id: ${expectedRecordId}`);
      expect(headerOn["record_id"]).toBe(expectedRecordId);
    } else {
      expect(diskTextOn).not.toContain("record_id:");
      expect(headerOn["record_id"]).toBeUndefined();
    }
    expect(readFileSync(join(wikiOff, expectedPath), "utf8")).not.toContain(
      "record_id:",
    );
  }
}

describe("AC-15: area and project require record_id on fixture wiki", () => {
  test("note create writes derived record_id for area and project only, and family check adds no new finding compared to flag off", async () => {
    const wikiOn = familyWikiFixture({
      table: areaAndProjectTable(true),
      notes: backfilledFixtureNotes(),
    });
    const wikiOff = familyWikiFixture({
      table: areaAndProjectTable(false),
      notes: backfilledFixtureNotes(),
    });
    const cli = createNoteCli();

    const beforeOn = await runFamilyCheckInProcess(cli, wikiOn);
    const beforeOff = await runFamilyCheckInProcess(cli, wikiOff);
    expect(beforeOn.exitCode, beforeOn.message).toBe(0);
    expect(recordIdFindingsOf(beforeOn.findings)).toEqual([]);
    expect(beforeOn.findings).toEqual(beforeOff.findings);

    await verifyCreations(cli, wikiOn, wikiOff, [
      ["area", "Cedar Ridge", "wiki/areas/cedar-ridge.md", "area_cedar_ridge"],
      [
        "project",
        "Garden Shed",
        "wiki/projects/garden-shed.md",
        "project_garden_shed",
      ],
      ["person", "Nora Example", "wiki/people/nora-example.md", null],
      ["research", "Soil Study", "wiki/research/soil-study.md", null],
    ]);

    const afterOn = await runFamilyCheckInProcess(cli, wikiOn);
    const afterOff = await runFamilyCheckInProcess(cli, wikiOff);
    expect(recordIdFindingsOf(afterOn.findings)).toEqual([]);
    expect(afterOn.findings).toEqual(afterOff.findings);
  });

  test("negative control: flipping recordIdRequired before backfill gives one record_id finding per area and project note lacking one", async () => {
    const wiki = familyWikiFixture({
      table: areaAndProjectTable(true),
      notes: {
        "wiki/areas/example.md": filedNote({
          family: "area",
          title: "Example",
        }),
        "wiki/areas/north-ridge.md": filedNote({
          family: "area",
          title: "North Ridge",
        }),
        "wiki/projects/harbor.md": filedNote({
          family: "project",
          title: "Harbor",
        }),
        "wiki/people/ada-example.md": filedNote({
          family: "person",
          title: "Ada Example",
        }),
        "wiki/research/field-notes.md": filedNote({
          family: "research",
          title: "Field Notes",
        }),
      },
    });
    const cli = createNoteCli();

    const check = await runFamilyCheckInProcess(cli, wiki);
    const recordIdFindings = recordIdFindingsOf(check.findings);
    expect(
      recordIdFindings.map((item) => ({ path: item.path, kind: item.kind })),
    ).toEqual([
      { path: "wiki/areas/example.md", kind: "header-field-invalid" },
      { path: "wiki/areas/north-ridge.md", kind: "header-field-invalid" },
      { path: "wiki/projects/harbor.md", kind: "header-field-invalid" },
    ]);
    for (const item of recordIdFindings) {
      expect(item.detail).toContain("record_id");
      expect(item.detail).toContain("required");
    }
  });

  test("class test: generated titles across flagged and unflagged families write record_id iff required and add no new findings", async () => {
    const wikiOn = familyWikiFixture({ table: areaAndProjectTable(true) });
    const wikiOff = familyWikiFixture({ table: areaAndProjectTable(false) });
    const cli = createNoteCli();

    await verifyCreations(cli, wikiOn, wikiOff, [
      ["area", "Alpha Desk", "wiki/areas/alpha-desk.md", "area_alpha_desk"],
      [
        "area",
        "North-South 2026",
        "wiki/areas/north-south-2026.md",
        "area_north_south_2026",
      ],
      [
        "project",
        "Bridge Repair",
        "wiki/projects/bridge-repair.md",
        "project_bridge_repair",
      ],
      [
        "project",
        "Roof & Gutter Plan",
        "wiki/projects/roof-gutter-plan.md",
        "project_roof_gutter_plan",
      ],
      ["person", "Sam Example", "wiki/people/sam-example.md", null],
      ["research", "Timber Decay", "wiki/research/timber-decay.md", null],
    ]);

    const checkOn = await runFamilyCheckInProcess(cli, wikiOn);
    const checkOff = await runFamilyCheckInProcess(cli, wikiOff);
    expect(recordIdFindingsOf(checkOn.findings)).toEqual([]);
    expect(checkOn.findings).toEqual(checkOff.findings);
  });
});

describe("C21: note edit plan on backfilled vs un-backfilled area note after flip", () => {
  test("backfilled area note plans ready for summary write and section append; un-backfilled refuses required naming note record-id plan", async () => {
    const wiki = familyWikiFixture({
      table: areaAndProjectTable(true),
      notes: {
        "wiki/areas/example.md": filedNote({
          family: "area",
          title: "Example",
          recordId: "area_example",
        }),
        "wiki/areas/missing-id.md": filedNote({
          family: "area",
          title: "Missing Id",
        }),
      },
    });
    const cli = createNoteCli();
    const summaryEditFile = writeEditFile({
      headerWrites: [{ name: "summary", value: "Updated area summary." }],
    });
    const appendEditFile = writeEditFile({
      sectionLineEdits: [
        {
          kind: "append",
          section: "Overview",
          line: "- Added after backfill.",
          createIfMissing: false,
        },
      ],
    });

    for (const editFile of [summaryEditFile, appendEditFile]) {
      const ready = await cli.inProcess(
        editPlanArgs(wiki, "wiki/areas/example.md", editFile),
      );
      expect(ready.kind).toBe("envelope");
      if (ready.kind !== "envelope") return;
      expect(ready.exitCode, ready.envelope.message).toBe(0);
      expect(
        readString(
          readRecord(ready.envelope.result.data, "ready plan")["status"],
          "status",
        ),
      ).toBe("ready");
    }

    const missingIdRefused = await cli.inProcess(
      editPlanArgs(wiki, "wiki/areas/missing-id.md", summaryEditFile),
    );
    expect(missingIdRefused.kind).toBe("envelope");
    if (missingIdRefused.kind !== "envelope") return;
    expect(missingIdRefused.exitCode, missingIdRefused.envelope.message).toBe(
      3,
    );
    expect(missingIdRefused.envelope.result.causeCode).toBe(
      "DOMAIN_PRECONDITION_UNMET",
    );
    expect(missingIdRefused.envelope.message).toContain("record_id");
    expect(missingIdRefused.envelope.message).toContain("required");
    expect(missingIdRefused.envelope.message).toContain("note record-id plan");
  });

  test("only record_id required refusal names note record-id plan; other required fields keep their existing repair", () => {
    const familyTableText = JSON.stringify(areaAndProjectTable(true));
    const parsed = parseNoteEditChanges({
      headerWrites: [{ name: "summary", value: "Updated area summary." }],
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const missingRecordId = planNoteEdit({
      notePath: "wiki/areas/example.md",
      noteBytes: new TextEncoder().encode(
        filedNote({ family: "area", title: "Example" }),
      ),
      familyTableText,
      commandOwnedSections: [],
      changes: parsed.changes,
    });
    expect(missingRecordId.kind).toBe("refused");
    if (missingRecordId.kind !== "refused") return;
    expect(missingRecordId.reason).toBe("header-contract-refused");
    expect(missingRecordId.message).toContain("record_id");
    expect(missingRecordId.message).toContain("required");
    expect(missingRecordId.message).toContain("Repair:");
    expect(missingRecordId.message).toContain("note record-id plan");

    const otherMissingCases = [
      {
        field: "status",
        noteText: filedNote({
          family: "area",
          title: "Example",
          recordId: "area_example",
          omitStatus: true,
        }),
      },
      {
        field: "created",
        noteText: filedNote({
          family: "area",
          title: "Example",
          recordId: "area_example",
          omitCreated: true,
        }),
      },
    ];
    for (const item of otherMissingCases) {
      const outcome = planNoteEdit({
        notePath: "wiki/areas/example.md",
        noteBytes: new TextEncoder().encode(item.noteText),
        familyTableText,
        commandOwnedSections: [],
        changes: parsed.changes,
      });
      expect(outcome.kind).toBe("refused");
      if (outcome.kind !== "refused") continue;
      expect(outcome.reason).toBe("header-contract-refused");
      expect(outcome.message).toContain(item.field);
      expect(outcome.message).toContain("required");
      expect(outcome.message).toContain("family-table.json");
      expect(outcome.message).not.toContain("note record-id plan");
    }
  });
});

describe("real-process CLI proof for AC-15 and C21", () => {
  test("note create, family check, and note edit plan work through src/cli.ts as a real process", () => {
    const wiki = familyWikiFixture({
      table: areaAndProjectTable(true),
      notes: {
        "wiki/areas/example.md": filedNote({
          family: "area",
          title: "Example",
          recordId: "area_example",
        }),
        "wiki/areas/unbackfilled.md": filedNote({
          family: "area",
          title: "Unbackfilled",
        }),
      },
    });
    const created = spawnCoreCliJson(
      noteCreateArgs(wiki, "project", "Garden Shed"),
    );
    expect(created.exitCode, created.stdout).toBe(0);
    expect(
      readFileSync(join(wiki, "wiki/projects/garden-shed.md"), "utf8"),
    ).toContain("record_id: project_garden_shed");

    const check = spawnCoreCliJson(["family", "check", "--wiki", wiki]);
    const checkEnvelope = readEnvelopeFromStdout(check.stdout);
    expect(
      recordIdFindingsOf(readFamilyCheckFindings(checkEnvelope.data)).map(
        (item) => item.path,
      ),
    ).toEqual(["wiki/areas/unbackfilled.md"]);

    const editFile = writeEditFile({
      headerWrites: [{ name: "summary", value: "Updated area summary." }],
    });
    const readyPlan = spawnCoreCliJson(
      editPlanArgs(wiki, "wiki/areas/example.md", editFile),
    );
    expect(readyPlan.exitCode, readyPlan.stdout).toBe(0);

    const refusedPlan = spawnCoreCliJson(
      editPlanArgs(wiki, "wiki/areas/unbackfilled.md", editFile),
    );
    expect(refusedPlan.exitCode, refusedPlan.stdout).toBe(3);
    const refusedEnvelope = readEnvelopeFromStdout(refusedPlan.stdout);
    expect(refusedEnvelope.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(refusedEnvelope.message).toContain("record_id");
    expect(refusedEnvelope.message).toContain("required");
    expect(refusedEnvelope.message).toContain("note record-id plan");
  });
});
