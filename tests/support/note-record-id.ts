import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureWiki } from "../fixtures/consumer.ts";
import { familyWikiFixture } from "./family-wiki.ts";
import { newStateHome } from "./ingestion-wiki.ts";
import { readRecord, readString } from "./json.ts";
import type { NoteSurfaceFactory } from "../../src/note-surface/rules.ts";
import type { WikiWriteSeam } from "../../src/shared/wiki-write.ts";

export const recordIdTestTable = {
  baseTag: "example-wiki",
  discoveryTags: ["operations"],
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
      familyFields: [
        { name: "status", value: "active", valueType: "text", required: true },
      ],
      headings: [
        { name: "Overview", optional: false },
        { name: "Notes", optional: true },
      ],
    },
    {
      family: "project",
      folder: "wiki/projects/",
      familyFields: [
        { name: "status", value: "seed", valueType: "text", required: true },
      ],
      headings: [
        { name: "Overview", optional: false },
        { name: "Notes", optional: true },
      ],
    },
  ],
};

export const exampleAreaNote = [
  "---",
  "family: area",
  'title: "Example"',
  'summary: "Example area record."',
  'created: "2026-10-01"',
  "tags: [example-wiki]",
  "status: active",
  "---",
  "",
  "## Overview",
  "",
  "- Tracks example operations.",
  "",
].join("\n");

export const exampleAreaNoteWithRecordId = [
  "---",
  "family: area",
  'title: "Example"',
  'summary: "Example area record."',
  'created: "2026-10-01"',
  "tags: [example-wiki]",
  "record_id: area_example",
  "status: active",
  "---",
  "",
  "## Overview",
  "",
  "- Tracks example operations.",
  "",
].join("\n");

export function sha256Of(content: string | Uint8Array): string {
  const bytes =
    typeof content === "string" ? new TextEncoder().encode(content) : content;
  return createHash("sha256").update(bytes).digest("hex");
}

export function makeRecordIdWiki(
  notes: Readonly<Record<string, string>> = {
    "wiki/areas/example.md": exampleAreaNote,
  },
): string {
  return familyWikiFixture({
    table: recordIdTestTable,
    notes,
  });
}

export function makeRecordIdCli(input?: {
  readonly stateHome?: string;
  readonly fileSeam?: WikiWriteSeam;
  readonly noteSurface?: NoteSurfaceFactory;
  readonly extraEnv?: Readonly<Record<string, string | undefined>>;
}) {
  const stateHome = input?.stateHome ?? newStateHome();
  const env: Readonly<Record<string, string | undefined>> = {
    ...process.env,
    XDG_STATE_HOME: stateHome,
    ...input?.extraEnv,
  };
  return fixtureWiki({
    environment: env,
    stateOnly: true,
    ...(input?.fileSeam === undefined
      ? {}
      : { noteEditFileSeam: input.fileSeam }),
    ...(input?.noteSurface === undefined
      ? {}
      : { noteSurface: input.noteSurface }),
  });
}

export function readPlanFingerprint(data: unknown): string {
  const record = readRecord(data, "record-id plan data");
  return readString(record["planFingerprint"], "planFingerprint");
}

export function readSinglePlanEntry(data: unknown): {
  readonly planFingerprint: string;
  readonly note: string;
  readonly family: string;
  readonly recordId: string;
  readonly baseFingerprint: string;
  readonly afterFingerprint: string;
} {
  const record = readRecord(data, "record-id plan data");
  const planFingerprint = readString(
    record["planFingerprint"],
    "planFingerprint",
  );
  const entries = record["entries"];
  if (!Array.isArray(entries) || entries.length !== 1) {
    throw new Error(`Expected one planned entry, got ${JSON.stringify(data)}`);
  }
  const entry = readRecord(entries[0], "entries[0]");
  return {
    planFingerprint,
    note: readString(entry["note"], "entries[0].note"),
    family: readString(entry["family"], "entries[0].family"),
    recordId: readString(entry["recordId"], "entries[0].recordId"),
    baseFingerprint: readString(
      entry["baseFingerprint"],
      "entries[0].baseFingerprint",
    ),
    afterFingerprint: readString(
      entry["afterFingerprint"],
      "entries[0].afterFingerprint",
    ),
  };
}

export function readDataStatus(data: unknown): string {
  return readString(readRecord(data, "result.data")["status"], "status");
}

export function noteWith(input: {
  readonly family: "area" | "project";
  readonly title: string;
  readonly recordId?: string;
  readonly extraBody?: string;
}): string {
  return [
    "---",
    `family: ${input.family}`,
    `title: ${JSON.stringify(input.title)}`,
    `summary: ${JSON.stringify(`${input.title} summary.`)}`,
    'created: "2026-10-01"',
    "tags: [example-wiki]",
    ...(input.recordId === undefined ? [] : [`record_id: ${input.recordId}`]),
    `status: ${input.family === "area" ? "active" : "seed"}`,
    "---",
    "",
    "## Overview",
    "",
    `- Tracks ${input.title}.`,
    ...(input.extraBody === undefined ? [] : ["", input.extraBody]),
    "",
  ].join("\n");
}

export function readPlanEntries(data: unknown): {
  readonly planFingerprint: string;
  readonly entries: readonly {
    readonly note: string;
    readonly family: string;
    readonly recordId: string;
    readonly baseFingerprint: string;
    readonly afterFingerprint: string;
  }[];
} {
  const record = readRecord(data, "record-id plan data");
  const planFingerprint = readString(
    record["planFingerprint"],
    "planFingerprint",
  );
  const rawEntries = record["entries"];
  if (!Array.isArray(rawEntries)) {
    throw new Error(`Expected entries array, got ${JSON.stringify(data)}`);
  }
  const entries = rawEntries.map((item, index) => {
    const entry = readRecord(item, `entries[${String(index)}]`);
    return {
      note: readString(entry["note"], `entries[${String(index)}].note`),
      family: readString(entry["family"], `entries[${String(index)}].family`),
      recordId: readString(
        entry["recordId"],
        `entries[${String(index)}].recordId`,
      ),
      baseFingerprint: readString(
        entry["baseFingerprint"],
        `entries[${String(index)}].baseFingerprint`,
      ),
      afterFingerprint: readString(
        entry["afterFingerprint"],
        `entries[${String(index)}].afterFingerprint`,
      ),
    };
  });
  return { planFingerprint, entries };
}

export function snapshotMarkdownFiles(
  dir: string,
  prefix = "",
): Readonly<Record<string, string>> {
  const files: Record<string, string> = {};
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      for (const [nestedKey, nestedContent] of Object.entries(
        snapshotMarkdownFiles(full, rel),
      )) {
        files[nestedKey] = nestedContent;
      }
    } else if (entry.name.endsWith(".md")) {
      files[rel] = readFileSync(full, "utf8");
    }
  }
  return files;
}

export async function readUnfinishedOperationIds(
  cli: ReturnType<typeof makeRecordIdCli>,
): Promise<readonly string[]> {
  const report = await cli.inProcess(["state", "report"]);
  if (report.kind !== "envelope" || report.exitCode !== 0) {
    throw new Error("Expected successful state report envelope.");
  }
  const data = readRecord(report.envelope.result.data, "state report data");
  const unfinished = data["unfinished"];
  if (!Array.isArray(unfinished)) {
    throw new Error(`Expected unfinished array, got ${JSON.stringify(data)}`);
  }
  return unfinished.map((item, index) =>
    readString(
      readRecord(item, `unfinished[${String(index)}]`)["operationId"],
      `unfinished[${String(index)}].operationId`,
    ),
  );
}
