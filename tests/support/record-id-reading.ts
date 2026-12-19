import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { familyWikiFixture } from "./family-wiki.ts";
import { firstStoreId } from "./ingestion-wiki.ts";

const areaTable = {
  baseTag: "example-wiki",
  discoveryTags: ["general"],
  tagLimit: 2,
  summaryMaxLength: 200,
  unfiledFolder: "wiki/inbox/",
  familyFreeFolders: ["wiki/notes/"],
  families: [
    {
      family: "area",
      folder: "wiki/areas/",
      familyFields: [],
      headings: [{ name: "Overview", optional: false }],
    },
    {
      family: "person",
      folder: "wiki/people/",
      familyFields: [],
      headings: [{ name: "Overview", optional: false }],
    },
  ],
};

export function createFolderTracker(): {
  readonly track: (folder: string) => string;
  readonly cleanAll: () => void;
} {
  const folders: string[] = [];
  return {
    track(folder: string): string {
      folders.push(folder);
      return folder;
    },
    cleanAll(): void {
      while (folders.length > 0) {
        const folder = folders.pop();
        if (folder !== undefined) {
          rmSync(folder, { recursive: true, force: true });
        }
      }
    },
  };
}

export function areaWiki(
  notes: Readonly<Record<string, string>>,
  track: (folder: string) => string,
): string {
  const wiki = track(
    familyWikiFixture({
      table: areaTable,
      templates: {},
      notes,
    }),
  );
  writeFileSync(
    join(wiki, "item-store-id.json"),
    JSON.stringify({ version: 1, storeId: firstStoreId }),
  );
  return wiki;
}

export function noteWithHeader(
  headerBody: string,
  title = "Example Area",
): string {
  return [
    "---",
    headerBody,
    "---",
    "",
    `# ${title}`,
    "",
    "## Overview",
    "",
    "Fictional overview.",
    "",
  ].join("\n");
}

export function areaNoteWithRecordIdLines(
  recordIdLines: string,
  title = "Example Area",
): string {
  return noteWithHeader(
    [
      "family: area",
      `title: "${title}"`,
      'summary: "Fictional area record."',
      'created: "2026-11-01"',
      "tags: [example-wiki]",
      recordIdLines,
    ].join("\n"),
    title,
  );
}

export function personNoteWithRecordIdLines(
  recordIdLines: string,
  title = "Ada Example",
): string {
  return noteWithHeader(
    [
      "family: person",
      `title: "${title}"`,
      'summary: "Fictional person record."',
      'created: "2026-11-01"',
      "tags: [example-wiki]",
      recordIdLines,
    ].join("\n"),
    title,
  );
}

export const canonicalPeerNote = personNoteWithRecordIdLines(
  "record_id: person_peer_example",
  "Peer Example",
);
