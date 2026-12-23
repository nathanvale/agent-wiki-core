import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureWiki } from "../fixtures/consumer.ts";
import { familyWikiFixture } from "./family-wiki.ts";
import { runFixtureCliProcess } from "./fixture-process.ts";
import { newStateHome } from "./ingestion-wiki.ts";
import { readRecord, readString } from "./json.ts";
import { readUnfinishedCases } from "./note-create.ts";
import { testFolder } from "./test-folder.ts";

const noteEditCliTable = {
  baseTag: "example-wiki",
  discoveryTags: ["operations", "people"],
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
      family: "project",
      folder: "wiki/projects/",
      familyFields: [
        { name: "status", value: "seed", valueType: "text", required: true },
        {
          name: "updated",
          value: '"2026-10-01"',
          valueType: "date",
          required: false,
          writer: "owner",
        },
        {
          name: "serves",
          valueType: "text",
          required: false,
          writer: "owner",
        },
        { name: "area", required: false, writer: "owner" },
        { name: "active_project_limit", required: false, writer: "owner" },
      ],
      headings: [
        { name: "Overview", optional: false },
        { name: "Links", optional: true },
        { name: "Notes", optional: true },
      ],
    },
    {
      family: "person",
      folder: "wiki/people/",
      recordIdRequired: true,
      familyFields: [
        { name: "status", value: "active", valueType: "text", required: true },
        {
          name: "updated",
          value: '"2026-10-01"',
          valueType: "date",
          required: false,
          writer: "owner",
        },
        {
          name: "serves",
          valueType: "text",
          required: false,
          writer: "owner",
        },
      ],
      headings: [
        { name: "Relationship", optional: true },
        { name: "My notes", optional: true },
      ],
    },
  ],
};

export const projectSeedNote = [
  "---",
  "family: project",
  'title: "Garden Shed"',
  'summary: "Build a cedar garden shed."',
  'created: "2026-10-01"',
  "tags: [example-wiki]",
  "status: seed",
  'updated: "2026-10-01"',
  "---",
  "",
  "## Overview",
  "",
  "- Frame the cedar roof.",
  "- Old line to replace.",
  "- Old line to remove.",
  "",
  "## Notes",
  "",
  "- Untouched PRIVATE_CANARY_BODY_ALPHA note.",
  "",
].join("\n");

export const personSeedNote = [
  "---",
  "family: person",
  'summary: "Ada coordinates the tool shed."',
  'created: "2026-10-01"',
  "tags: [example-wiki]",
  "record_id: person_ada_mercer",
  "status: active",
  'updated: "2026-10-01"',
  "---",
  "",
  "## Relationship",
  "",
  "## My notes",
  "",
  "- Met at the shed workshop.",
  "- Untouched PRIVATE_CANARY_PERSON_BETA note.",
  "",
].join("\n");

export function sha256HexOf(content: string | Uint8Array): string {
  const bytes =
    typeof content === "string" ? new TextEncoder().encode(content) : content;
  return createHash("sha256").update(bytes).digest("hex");
}

export function writeEditFile(
  content: string | Record<string, unknown>,
  options?: { readonly bom?: boolean; readonly fileName?: string },
): string {
  const folder = testFolder("note-edit-file-");
  const filePath = join(folder, options?.fileName ?? "edit.json");
  const text =
    typeof content === "string"
      ? content
      : `${JSON.stringify(content, null, 2)}\n`;
  const payload = options?.bom === true ? `\uFEFF${text}` : text;
  writeFileSync(filePath, payload, "utf8");
  return filePath;
}

export function makeNoteEditWiki(
  extraNotes: Readonly<Record<string, string>> = {},
): string {
  return familyWikiFixture({
    table: noteEditCliTable,
    notes: {
      "wiki/projects/garden-shed.md": projectSeedNote,
      "wiki/people/ada-mercer.md": personSeedNote,
      ...extraNotes,
    },
  });
}

export const defaultNoteEditClockIso = "2026-12-14T12:00:00.000Z";

export function makeNoteEditCli(input?: {
  readonly stateHome?: string;
  readonly stateOnly?: boolean;
  readonly calendar?: Parameters<typeof fixtureWiki>[0]["calendar"];
  readonly extraEnv?: Readonly<Record<string, string | undefined>>;
  readonly commandOwnedSections?: readonly string[];
  readonly noteEditFileSeam?: Parameters<
    typeof fixtureWiki
  >[0]["noteEditFileSeam"];
  readonly noteSurface?: Parameters<typeof fixtureWiki>[0]["noteSurface"];
}) {
  const stateHome = input?.stateHome ?? newStateHome();
  const environment = {
    XDG_STATE_HOME: stateHome,
    ...(input?.extraEnv ?? {}),
  };
  const calendar = input?.calendar ?? {
    timeZone: "UTC",
    clock: () => new Date(defaultNoteEditClockIso),
  };
  return fixtureWiki({
    environment,
    calendar,
    ...(input?.stateOnly === true ? { stateOnly: true } : { ingestion: true }),
    ...(input?.commandOwnedSections === undefined
      ? {}
      : { commandOwnedSections: input.commandOwnedSections }),
    ...(input?.noteEditFileSeam === undefined
      ? {}
      : { noteEditFileSeam: input.noteEditFileSeam }),
    ...(input?.noteSurface === undefined
      ? {}
      : { noteSurface: input.noteSurface }),
  });
}

const sha256HexPattern = /^[0-9a-f]{64}$/;

function readFingerprint(value: unknown, label: string): string {
  const raw = readString(value, label);
  if (!sha256HexPattern.test(raw)) {
    throw new Error(
      `Expected 64-character lowercase hex SHA-256 fingerprint for ${label}, got ${JSON.stringify(raw)}. Repair: check the note edit output schema and rerun the test.`,
    );
  }
  return raw;
}

export function readPlanFingerprints(data: unknown): {
  readonly notePath: string;
  readonly status: string;
  readonly baseFingerprint: string;
  readonly afterFingerprint: string;
} {
  const record = readRecord(data, "note edit plan data");
  return {
    notePath: readString(record["notePath"], "note edit plan data.notePath"),
    status: readString(record["status"], "note edit plan data.status"),
    baseFingerprint: readFingerprint(
      record["baseFingerprint"],
      "note edit plan data.baseFingerprint",
    ),
    afterFingerprint: readFingerprint(
      record["afterFingerprint"],
      "note edit plan data.afterFingerprint",
    ),
  };
}

export async function runAfterRenameCrashAndRecordRetry(input: {
  readonly editBody: Record<string, unknown>;
  readonly expectedAfterContains: string;
}) {
  const wiki = makeNoteEditWiki({
    "wiki/people/ada-mercer.md": [
      "---",
      "family: person",
      'summary: "Ada coordinates the tool shed."',
      'created: "2026-10-01"',
      "tags: [example-wiki]",
      "record_id: person_ada_mercer",
      "status: active",
      'updated: "2026-10-01"',
      "---",
      "",
      "## Relationship",
      "",
      "## My notes",
      "",
      "- Keep this line.",
      "- Replaceable line.",
      "- Removable line.",
      "",
    ].join("\n"),
  });
  const stateHome = newStateHome();
  const cli = makeNoteEditCli({ stateHome });
  const editFile = writeEditFile(input.editBody);
  const planRun = await cli.inProcess([
    "note",
    "edit",
    "plan",
    "--wiki",
    wiki,
    "--note",
    "wiki/people/ada-mercer.md",
    "--edit-file",
    editFile,
  ]);
  if (planRun.kind !== "envelope") {
    throw new Error(`Expected envelope, got ${planRun.kind}`);
  }
  const planFields = readPlanFingerprints(planRun.envelope.result.data);

  const crashed = await runFixtureCliProcess({
    script: "crash-consumer-cli.ts",
    argv: [
      "note",
      "edit",
      "apply",
      "--wiki",
      wiki,
      "--note",
      "wiki/people/ada-mercer.md",
      "--edit-file",
      editFile,
      "--base-fingerprint",
      planFields.baseFingerprint,
      "--after-fingerprint",
      planFields.afterFingerprint,
    ],
    env: {
      XDG_STATE_HOME: stateHome,
      FIXTURE_CRASH_AT: "after-rename",
      FIXTURE_WIKI_FAMILY_CLOCK: defaultNoteEditClockIso,
    },
  });
  const unfinishedAfterCrash = await readUnfinishedCases(cli);
  const retry = await cli.inProcess([
    "note",
    "edit",
    "apply",
    "--wiki",
    wiki,
    "--record",
    "person_ada_mercer",
    "--edit-file",
    editFile,
    "--base-fingerprint",
    planFields.baseFingerprint,
    "--after-fingerprint",
    planFields.afterFingerprint,
  ]);
  const unfinishedAfterRetry = await readUnfinishedCases(cli);
  const onDisk = readFileSync(join(wiki, "wiki/people/ada-mercer.md"), "utf8");
  return {
    crashed,
    unfinishedAfterCrash,
    retry,
    unfinishedAfterRetry,
    onDisk,
    expectedAfterContains: input.expectedAfterContains,
  };
}
