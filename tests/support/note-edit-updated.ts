import { familyWikiFixture } from "./family-wiki.ts";
import { newStateHome } from "./ingestion-wiki.ts";
import { readRecord } from "./json.ts";
import { makeNoteEditCli } from "./note-edit-cli.ts";

export const updatedTestTable = {
  baseTag: "example-wiki",
  discoveryTags: ["tools", "pets"],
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
      family: "shed",
      folder: "wiki/sheds/",
      recordIdRequired: true,
      familyFields: [
        { name: "status", value: "active", valueType: "text", required: true },
        {
          name: "updated",
          value: '"{{date}}"',
          valueType: "date",
        },
      ],
      headings: [
        { name: "Overview", optional: false },
        { name: "Notes", optional: true },
      ],
    },
    {
      family: "kettle",
      folder: "wiki/kettles/",
      familyFields: [
        { name: "status", value: "active", valueType: "text", required: true },
      ],
      headings: [
        { name: "Overview", optional: false },
        { name: "Notes", optional: true },
      ],
    },
  ],
};

export const shedNotePath = "wiki/sheds/garden-shed.md";
export const kettleNotePath = "wiki/kettles/copper-kettle.md";
export const shedRecordIdNotePath = "wiki/sheds/rex-kennel.md";

export const shedSeedNote = [
  "---",
  "family: shed",
  'title: "Garden Shed"',
  'summary: "Cedar shed beside the apple tree."',
  'created: "2026-06-03"',
  "tags: [example-wiki]",
  "record_id: shed_garden_shed",
  "status: active",
  'updated: "2026-06-03"',
  "---",
  "",
  "## Overview",
  "",
  "- Check the latch before rain.",
  "",
].join("\n");

const kettleSeedNote = [
  "---",
  "family: kettle",
  'title: "Copper Kettle"',
  'summary: "Stovetop kettle for morning tea."',
  'created: "2026-06-03"',
  "tags: [example-wiki]",
  "status: active",
  "---",
  "",
  "## Overview",
  "",
  "- Rinse after boiling.",
  "",
].join("\n");

export const shedWithoutRecordIdNote = [
  "---",
  "family: shed",
  'title: "Rex Kennel"',
  'summary: "Dry timber kennel for a dog named Rex."',
  'created: "2026-06-03"',
  "tags: [example-wiki]",
  "status: active",
  'updated: "2026-06-03"',
  "---",
  "",
  "## Overview",
  "",
  "- Cedar roof over straw bedding.",
  "",
].join("\n");

export function makeUpdatedWiki(
  extraNotes: Readonly<Record<string, string>> = {},
) {
  return familyWikiFixture({
    table: updatedTestTable,
    notes: {
      [shedNotePath]: shedSeedNote,
      [kettleNotePath]: kettleSeedNote,
      ...extraNotes,
    },
  });
}

export function readHeaderChanges(data: unknown): readonly unknown[] {
  const raw = readRecord(data, "note edit plan data")["headerChanges"];
  if (!Array.isArray(raw)) {
    throw new Error("Expected headerChanges array in note edit plan data.");
  }
  return raw;
}

export function makeFixedClockCli(isoInstant: string) {
  return makeNoteEditCli({
    stateHome: newStateHome(),
    calendar: { timeZone: "UTC", clock: () => new Date(isoInstant) },
  });
}

type TestCli = ReturnType<typeof makeNoteEditCli>;

export function runNoteEditPlan(
  cli: TestCli,
  wiki: string,
  notePath: string,
  editFile: string,
) {
  return cli.inProcess([
    "note",
    "edit",
    "plan",
    "--wiki",
    wiki,
    "--note",
    notePath,
    "--edit-file",
    editFile,
  ]);
}

export const updatedClassCases: readonly {
  readonly notePath: string;
  readonly noteText: string;
  readonly declaresUpdated: boolean;
  readonly rawEdit: Record<string, unknown>;
}[] = [
  {
    notePath: shedNotePath,
    noteText: shedSeedNote,
    declaresUpdated: true,
    rawEdit: { headerWrites: [{ name: "status", value: "archived" }] },
  },
  {
    notePath: shedNotePath,
    noteText: shedSeedNote,
    declaresUpdated: true,
    rawEdit: {
      sectionLineEdits: [
        {
          kind: "append",
          section: "Overview",
          line: "- Tightened bolts.",
        },
      ],
    },
  },
  {
    notePath: shedNotePath,
    noteText: shedSeedNote,
    declaresUpdated: true,
    rawEdit: {
      headerWrites: [{ name: "status", value: "archived" }],
      sectionLineEdits: [
        {
          kind: "append",
          section: "Overview",
          line: "- Closed for winter.",
        },
      ],
    },
  },
  {
    notePath: kettleNotePath,
    noteText: kettleSeedNote,
    declaresUpdated: false,
    rawEdit: { headerWrites: [{ name: "status", value: "archived" }] },
  },
  {
    notePath: kettleNotePath,
    noteText: kettleSeedNote,
    declaresUpdated: false,
    rawEdit: {
      sectionLineEdits: [
        {
          kind: "append",
          section: "Overview",
          line: "- Polished handle.",
        },
      ],
    },
  },
  {
    notePath: "wiki/free/shed-checklist.md",
    noteText: [
      "---",
      'title: "Shed Checklist"',
      'summary: "Seasonal jobs for the shed."',
      'created: "2026-06-03"',
      "tags: [example-wiki]",
      "---",
      "",
      "## Overview",
      "",
      "- Sweep floor.",
      "",
    ].join("\n"),
    declaresUpdated: false,
    rawEdit: {
      headerWrites: [
        { name: "summary", value: "Updated seasonal jobs for the shed." },
      ],
    },
  },
];

export function runNoteEditApply(
  cli: TestCli,
  wiki: string,
  notePath: string,
  editFile: string,
  baseFingerprint: string,
  afterFingerprint: string,
) {
  return cli.inProcess([
    "note",
    "edit",
    "apply",
    "--wiki",
    wiki,
    "--note",
    notePath,
    "--edit-file",
    editFile,
    "--base-fingerprint",
    baseFingerprint,
    "--after-fingerprint",
    afterFingerprint,
  ]);
}
