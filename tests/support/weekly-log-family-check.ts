import { expect } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureWiki } from "../fixtures/consumer.ts";
import { familyWikiFixture } from "./family-wiki.ts";
import {
  defaultRelationshipSettings,
  relationshipPersonNote,
  relationshipPersonTable,
} from "./relationship.ts";
import { readFamilyCheckFindings } from "./seal-check.ts";

export const validHeader =
  "id\tdate\tweek\trecord\tkind\twhat\tevent\tevidence\trefs\tarchetype\tlevel\tseal";

const defaultRow: Readonly<Record<string, string>> = {
  id: "L1",
  date: "2026-05-04",
  week: "2026-W19",
  record: "person_ada_mercer",
  kind: "interaction",
  what: "Met at the community garden gate.",
  event: "-",
  evidence: "chat:msg-1",
  refs: "-",
  archetype: "-",
  level: "normal",
  seal: "-",
};

export function makeRow(
  overrides: Readonly<Record<string, string>> = {},
): string {
  const fields: Readonly<Record<string, string>> = {
    ...defaultRow,
    ...overrides,
  };
  return Object.keys(defaultRow)
    .map((key) => fields[key])
    .join("\t");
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
