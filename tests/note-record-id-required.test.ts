import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  localDayOf,
  parseNoteEditChanges,
  planNoteEdit,
} from "agent-wiki-core/notes";
import { parseFrontmatterBlock } from "./support/family-render-fixtures.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import { readRecord, readString } from "./support/json.ts";
import {
  createNoteCli,
  noteCreateArgs,
  readProcessEnvelope,
} from "./support/note-create.ts";
import { writeEditFile } from "./support/note-edit-cli.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";
import { spawnCoreCliJson } from "./support/wiki.ts";

type FixtureFamily = "area" | "project" | "person" | "research";

type CreationExpectation = {
  readonly family: FixtureFamily;
  readonly title: string;
  readonly expectedPath: string;
  readonly expectedRecordId: string | null;
};

const familyFolders: Readonly<Record<FixtureFamily, string>> = {
  area: "wiki/areas",
  project: "wiki/projects",
  person: "wiki/people",
  research: "wiki/research",
};

function areaAndProjectTable(areaAndProjectRequired: boolean) {
  const makeFamily = (
    family: FixtureFamily,
    statusValue: string,
    includeNotes: boolean,
  ) => ({
    family,
    folder: `${familyFolders[family]}/`,
    ...(areaAndProjectRequired && (family === "area" || family === "project")
      ? { recordIdRequired: true }
      : {}),
    familyFields: [
      { name: "status", value: statusValue, valueType: "text", required: true },
    ],
    headings: includeNotes
      ? [
          { name: "Overview", optional: false },
          { name: "Notes", optional: true },
        ]
      : [{ name: "Overview", optional: false }],
  });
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
      makeFamily("area", "active", true),
      makeFamily("project", "seed", true),
      makeFamily("person", "active", false),
      makeFamily("research", "active", false),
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

function expectedMissingRecordIdMessage(notePath: string): string {
  return `Header field "record_id" breaks rule required: resulting header is missing required key "record_id". Repair: run note record-id plan --wiki <root> --note ${notePath} and pass its planFingerprint to note record-id apply --wiki <root> --note ${notePath} --plan-fingerprint <sha256>, then run the command again.`;
}

function recordIdFindingsOf(
  findings: ReturnType<typeof readFamilyCheckFindings>,
) {
  return findings.filter((item) => item.detail.includes("record_id"));
}

function generateClassExpectations(): readonly CreationExpectation[] {
  const families: readonly FixtureFamily[] = [
    "area",
    "project",
    "person",
    "research",
  ];
  const firstWords = ["Alpha", "Cedar", "Bridge", "Harbor"] as const;
  const secondWords = ["Desk", "Ridge", "Plan", "2026"] as const;
  const joiners = [" ", "-", " & ", ": "] as const;
  return Array.from({ length: 12 }, (_, index) => {
    const family = families[index % families.length] ?? "area";
    const first = firstWords[index % firstWords.length] ?? "Alpha";
    const second = secondWords[(index + 1) % secondWords.length] ?? "Desk";
    const suffix = String(index + 1);
    const title = `${first}${joiners[index % joiners.length] ?? " "}${second} ${suffix}`;
    const slug = `${first.toLowerCase()}-${second.toLowerCase()}-${suffix}`;
    return {
      family,
      title,
      expectedPath: `${familyFolders[family]}/${slug}.md`,
      expectedRecordId:
        family === "area" || family === "project"
          ? `${family}_${first.toLowerCase()}_${second.toLowerCase()}_${suffix}`
          : null,
    };
  });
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
  cases: readonly CreationExpectation[],
): Promise<void> {
  for (const item of cases) {
    const createdOn = await cli.inProcess(
      noteCreateArgs(wikiOn, item.family, item.title),
    );
    const createdOff = await cli.inProcess(
      noteCreateArgs(wikiOff, item.family, item.title),
    );
    expect(createdOn.kind).toBe("envelope");
    expect(createdOff.kind).toBe("envelope");
    if (createdOn.kind !== "envelope" || createdOff.kind !== "envelope") return;
    expect(createdOn.exitCode, createdOn.envelope.message).toBe(0);
    expect(createdOff.exitCode, createdOff.envelope.message).toBe(0);

    const diskTextOn = readFileSync(join(wikiOn, item.expectedPath), "utf8");
    const headerOn = parseFrontmatterBlock(diskTextOn);
    if (item.expectedRecordId !== null) {
      expect(diskTextOn).toContain(`record_id: ${item.expectedRecordId}`);
      expect(headerOn["record_id"]).toBe(item.expectedRecordId);
    } else {
      expect(diskTextOn).not.toContain("record_id:");
      expect(headerOn["record_id"]).toBeUndefined();
    }
    expect(
      readFileSync(join(wikiOff, item.expectedPath), "utf8"),
    ).not.toContain("record_id:");
  }
}

describe("area and project require record_id on fixture wiki", () => {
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
      {
        family: "area",
        title: "Cedar Ridge",
        expectedPath: "wiki/areas/cedar-ridge.md",
        expectedRecordId: "area_cedar_ridge",
      },
      {
        family: "project",
        title: "Garden Shed",
        expectedPath: "wiki/projects/garden-shed.md",
        expectedRecordId: "project_garden_shed",
      },
      {
        family: "person",
        title: "Nora Example",
        expectedPath: "wiki/people/nora-example.md",
        expectedRecordId: null,
      },
      {
        family: "research",
        title: "Soil Study",
        expectedPath: "wiki/research/soil-study.md",
        expectedRecordId: null,
      },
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

  test("generated title class across flagged and unflagged families writes record_id iff required and adds no new findings", async () => {
    const wikiOn = familyWikiFixture({ table: areaAndProjectTable(true) });
    const wikiOff = familyWikiFixture({ table: areaAndProjectTable(false) });
    const cli = createNoteCli();

    await verifyCreations(cli, wikiOn, wikiOff, generateClassExpectations());

    const checkOn = await runFamilyCheckInProcess(cli, wikiOn);
    const checkOff = await runFamilyCheckInProcess(cli, wikiOff);
    expect(recordIdFindingsOf(checkOn.findings)).toEqual([]);
    expect(checkOn.findings).toEqual(checkOff.findings);
  });
});

describe("note edit plan on backfilled vs un-backfilled area note after flip", () => {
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
    expect(missingIdRefused.envelope.message).toBe(
      expectedMissingRecordIdMessage("wiki/areas/missing-id.md"),
    );
  });

  test("only record_id required refusal names note record-id plan; other required fields keep their existing repair", () => {
    const familyTableText = JSON.stringify(areaAndProjectTable(true));
    const parsed = parseNoteEditChanges({
      headerWrites: [{ name: "summary", value: "Updated area summary." }],
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const fixedDay = localDayOf("2026-12-14T12:00:00.000Z", "UTC");
    const planSummaryEdit = (noteText: string) =>
      planNoteEdit({
        notePath: "wiki/areas/example.md",
        noteBytes: new TextEncoder().encode(noteText),
        familyTableText,
        commandOwnedSections: [],
        changes: parsed.changes,
        day: fixedDay,
      });

    const missingRecordId = planSummaryEdit(
      filedNote({ family: "area", title: "Example" }),
    );
    expect(missingRecordId.kind).toBe("refused");
    if (missingRecordId.kind !== "refused") return;
    expect(missingRecordId.reason).toBe("header-contract-refused");
    expect(missingRecordId.message).toBe(
      expectedMissingRecordIdMessage("wiki/areas/example.md"),
    );

    const otherMissingCases = [
      { field: "status", omit: { omitStatus: true } },
      { field: "created", omit: { omitCreated: true } },
    ] as const;
    for (const item of otherMissingCases) {
      const outcome = planSummaryEdit(
        filedNote({
          family: "area",
          title: "Example",
          recordId: "area_example",
          ...item.omit,
        }),
      );
      expect(outcome.kind).toBe("refused");
      if (outcome.kind !== "refused") continue;
      expect(outcome.reason).toBe("header-contract-refused");
      expect(outcome.message).toBe(
        `Header field "${item.field}" breaks rule required: resulting header is missing required key "${item.field}". Repair: adjust the header field value to match family-table.json and run the command again.`,
      );
    }
  });
});

describe("real-process CLI proof for recordIdRequired on area and project", () => {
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
    const checkEnvelope = readProcessEnvelope(check.stdout);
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
    const refusedEnvelope = readProcessEnvelope(refusedPlan.stdout);
    expect(refusedEnvelope.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(refusedEnvelope.message).toBe(
      expectedMissingRecordIdMessage("wiki/areas/unbackfilled.md"),
    );
  });
});
