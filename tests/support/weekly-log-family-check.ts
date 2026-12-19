import { expect } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureWiki } from "../fixtures/consumer.ts";
import { makeRow as makeCaptureRow } from "./capture-log-kinds.ts";
import { familyWikiFixture } from "./family-wiki.ts";
import {
  defaultRelationshipSettings,
  relationshipPersonNote,
  relationshipPersonTable,
} from "./relationship.ts";
import { readFamilyCheckFindings } from "./seal-check.ts";

export const validHeader =
  "id\tdate\tweek\trecord\tkind\twhat\tevent\tevidence\trefs\tarchetype\tlevel\tseal";

export function weeklyLogRow(
  overrides: Readonly<Record<string, string>> = {},
): string {
  return makeCaptureRow({
    record: "person_ada_mercer",
    what: "Met at the community garden gate.",
    evidence: "chat:msg-1",
    ...overrides,
  });
}

export function twoPersonWiki(): string {
  return familyWikiFixture({
    table: relationshipPersonTable,
    notes: {
      "wiki/people/ada-mercer.md": relationshipPersonNote({
        recordId: "person_ada_mercer",
      }),
      "wiki/people/ben-okafor.md": relationshipPersonNote({
        recordId: "person_ben_okafor",
      })
        .replaceAll("Ada Mercer", "Ben Okafor")
        .replace('summary: "Ada ', 'summary: "Ben '),
    },
  });
}

export function writeLogFile(
  wiki: string,
  name: string,
  content: string,
): void {
  const folder = join(wiki, "weekly-log");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, name), content);
}

export async function runRelationshipFamilyCheck(wiki: string) {
  const cli = fixtureWiki({
    environment: {},
    ingestion: false,
    relationship: defaultRelationshipSettings,
  });
  const outcome = await cli.inProcess(["family", "check", "--wiki", wiki]);
  expect(outcome.kind).toBe("envelope");
  if (outcome.kind !== "envelope") {
    throw new Error("Expected envelope from family check.");
  }
  expect(outcome.exitCode, outcome.envelope.message).toBe(0);
  return readFamilyCheckFindings(outcome.envelope.result.data);
}
