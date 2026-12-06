import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureWiki } from "../fixtures/consumer.ts";
import { collectFilesRecursively } from "./files.ts";
import { newStateHome } from "./ingestion-wiki.ts";
import { fixedTestDay, readFamilyCheckFindings } from "./seal-check.ts";

const fixedCreateClock = (): Date => new Date(`${fixedTestDay}T12:00:00Z`);

export const createWikiTable = {
  baseTag: "example-wiki",
  discoveryTags: ["operations", "people"],
  tagLimit: 2,
  summaryRequired: true,
  summaryMaxLength: 200,
  createdRequired: true,
  noteNames: "title",
  uniqueNoteNames: true,
  families: [
    {
      family: "project",
      folder: "wiki/projects/",
      familyFields: [
        { name: "status", value: "seed" },
        { name: "updated", value: '"{{date}}"' },
      ],
      headings: [
        { name: "Purpose", hint: "Why this project matters.", optional: true },
        { name: "Notes", optional: true },
      ],
    },
    {
      family: "person",
      folder: "wiki/people/",
      recordIdRequired: true,
      familyFields: [
        { name: "status", value: "active", valueType: "text", required: true },
        { name: "updated", value: '"{{date}}"', valueType: "date" },
      ],
      headings: [
        { name: "Relationship", optional: true },
        { name: "My notes", optional: true },
      ],
    },
    {
      family: "study",
      folder: "wiki/studies/",
      noteNames: "dated-title",
      familyFields: [{ name: "status", value: "seed" }],
      headings: [
        { name: "Summary", hint: "Short overview.", optional: true },
        { name: "Notes", optional: true, afterVariants: true },
      ],
      variants: [
        {
          name: "field",
          headings: [{ name: "Site", hint: "Where observations happened." }],
        },
        {
          name: "desk",
          headings: [{ name: "References", hint: "Primary sources read." }],
        },
      ],
    },
  ],
};

export function snapshotWikiFiles(
  wikiRoot: string,
): Readonly<Record<string, string>> {
  const entries = collectFilesRecursively(wikiRoot).toSorted();
  const snapshot: Record<string, string> = {};
  for (const relativePath of entries) {
    snapshot[relativePath] = readFileSync(join(wikiRoot, relativePath), "utf8");
  }
  return snapshot;
}

export function createNoteCli(stateHome = newStateHome()) {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    familyClock: fixedCreateClock,
  });
}

export async function expectCleanWikiChecks(
  cli: ReturnType<typeof createNoteCli>,
  wikiRoot: string,
) {
  const familyRun = await cli.inProcess([
    "family",
    "check",
    "--wiki",
    wikiRoot,
  ]);
  expect(familyRun.kind).toBe("envelope");
  if (familyRun.kind !== "envelope") return;
  expect(familyRun.exitCode, familyRun.envelope.message).toBe(0);
  expect(readFamilyCheckFindings(familyRun.envelope.result.data)).toEqual([]);

  const noteRun = await cli.inProcess(["note", "check", "--wiki", wikiRoot]);
  expect(noteRun.kind).toBe("envelope");
  if (noteRun.kind !== "envelope") return;
  expect(noteRun.exitCode, noteRun.envelope.message).toBe(0);
  expect(noteRun.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
}
