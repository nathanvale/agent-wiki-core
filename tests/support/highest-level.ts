import { expect } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { PrivacyLevel } from "../../src/note-surface/rules.ts";
import { weeklyLogHeader } from "../../src/relationship/weekly-log/rules.ts";
import { chapterFields, writeRecordedBlocks } from "./relationship-recorded.ts";
import { cleanDraftRow } from "./weekly-log-apply.ts";

export const fixedClock = "2026-05-15T12:00:00Z";
const reflectionSentinel = "SENTINEL_REFLECTION_SECRET_991";
const claimSentinel = "SENTINEL_CLAIM_SECRET_992";
const logRowSentinel = "SENTINEL_LOGROW_SECRET_993";

function archetypeEntry(about: string, privacyLevel: PrivacyLevel) {
  return {
    version: 1,
    about,
    privacyLevel,
    sections: [],
    kinds: [],
    questions: [],
  };
}

function archetypeTableWithLevels(): string {
  return JSON.stringify({
    formatVersion: 1,
    archetypes: {
      "normal-layer": archetypeEntry("Normal layer.", "normal"),
      "high-layer": archetypeEntry("High layer.", "high"),
      "strictest-layer": archetypeEntry(
        "Strictest layer kept in locked storage.",
        "strictest",
      ),
    },
  });
}

export function writeArchetypeTable(wiki: string): void {
  writeFileSync(
    join(wiki, "archetypes.json"),
    archetypeTableWithLevels(),
    "utf8",
  );
}

export function addArchetypeToAda(wiki: string, name: string): void {
  const notePath = join(wiki, "wiki/people/ada-mercer.md");
  const noteText = readFileSync(notePath, "utf8");
  writeFileSync(
    notePath,
    noteText.replace(
      'record_id: "person_ada"\n',
      `record_id: "person_ada"\narchetypes:\n  - ${name}\n`,
    ),
    "utf8",
  );
}

export function writeLogRow(
  wiki: string,
  level: PrivacyLevel,
  what: string,
): void {
  const dir = join(wiki, "weekly-log");
  mkdirSync(dir, { recursive: true });
  const row = cleanDraftRow({ level, what });
  writeFileSync(join(dir, "2026.tsv"), `${weeklyLogHeader}\n${row}\n`, "utf8");
}

export function assertNoSentinels(text: string): void {
  expect(text).not.toContain(reflectionSentinel);
  expect(text).not.toContain(claimSentinel);
  expect(text).not.toContain(logRowSentinel);
}

export async function seedStrictestRecordWithSentinels(): Promise<{
  readonly wiki: string;
  readonly stateHome: string;
  readonly batchPath: string;
}> {
  const { wiki, stateHome } = await writeRecordedBlocks([
    {
      key: "2026-03 March",
      appearance: "approved",
      plain: [
        "### 2026-03 March · Seedlings",
        "",
        "1 Mar to 31 Mar 2026 · 1 text · no gaps · approved by Ada",
        "",
        `- Observed: ${claimSentinel}`,
      ].join("\n"),
      fields: chapterFields({
        window: "2026-03-01..2026-03-31",
        counted: "1 text",
        claimEvidence: "1: chat:1",
        approved: "2026-04-01 by Ada",
      }),
    },
  ]);
  writeArchetypeTable(wiki);
  addArchetypeToAda(wiki, "strictest-layer");
  writeLogRow(wiki, "strictest", logRowSentinel);
  const batchPath = join(wiki, "reflection-batch.json");
  writeFileSync(
    batchPath,
    JSON.stringify({
      version: 1,
      source: "reflection",
      window: {
        from: "2026-04-01T00:00:00Z",
        through: "2026-05-01T00:00:00Z",
      },
      records: ["person_ada"],
      items: [
        {
          id: "ref-sentinel-1",
          kind: "own-words",
          record: "person_ada",
          locator: "reflection:sentinel-1",
          occurred: "2026-04-10T10:00:00Z",
          text: reflectionSentinel,
        },
      ],
    }),
    "utf8",
  );
  return { wiki, stateHome, batchPath };
}
