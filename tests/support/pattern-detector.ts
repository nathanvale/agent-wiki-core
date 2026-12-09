import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { weeklyLogHeader } from "../../src/relationship/weekly-log/rules.ts";
import {
  isoWeekOfLocalDay,
  parseLocalDay,
} from "../../src/shared/local-day/rules.ts";
import { fixtureWiki } from "../fixtures/consumer.ts";
import { pushBatchInProcess } from "./chapter-plan.ts";
import { parseJson, readObject } from "./json.ts";
import { defaultCombinedRelationshipSettings } from "./relationship.ts";

const adaNoteRelPath = "wiki/people/ada-mercer.md";

export function makePatternLogLine(input: {
  readonly id: string;
  readonly date: string;
  readonly record?: string;
  readonly kind: string;
  readonly what: string;
  readonly evidence?: string;
  readonly refs?: string;
  readonly archetype?: string;
  readonly level?: string;
}): string {
  const day = parseLocalDay(input.date);
  if (day === null) throw new Error(`Invalid local day: ${input.date}`);
  const week = isoWeekOfLocalDay(day).week;
  return [
    input.id,
    input.date,
    week,
    input.record ?? "person_ada",
    input.kind,
    input.what,
    "-",
    input.evidence ?? "chat:msg-1",
    input.refs ?? "-",
    input.archetype ?? "-",
    input.level ?? "normal",
    "-",
  ].join("\t");
}

export function writePatternWeeklyLog(
  wiki: string,
  year: string,
  lines: readonly string[],
): void {
  const dir = join(wiki, "weekly-log");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, `${year}.tsv`),
    `${[weeklyLogHeader, ...lines].join("\n")}\n`,
    "utf8",
  );
}

export function collectFilesRecursively(dir: string): readonly string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) results.push(...collectFilesRecursively(full));
    else if (entry.isFile()) results.push(full);
  }
  return results;
}

export function patternPlanCliEnv(input: {
  readonly stateHome: string;
  readonly clock: string;
  readonly chapterLength: "monthly" | "quarterly";
  readonly timeZone?: string;
}): Readonly<Record<string, string>> {
  return {
    XDG_STATE_HOME: input.stateHome,
    FIXTURE_WIKI_INGESTION: "on",
    FIXTURE_WIKI_RELATIONSHIP: "on",
    FIXTURE_WIKI_CLOCK: input.clock,
    FIXTURE_WIKI_CHAPTER_LENGTH: input.chapterLength,
    ...(input.timeZone === undefined
      ? {}
      : { FIXTURE_WIKI_TIME_ZONE: input.timeZone }),
  };
}

export function patternPlanCli(input: {
  readonly stateHome: string;
  readonly clock: string;
  readonly chapterLength: "monthly" | "quarterly";
  readonly timeZone?: string;
}) {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: input.stateHome },
    ingestion: true,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      ...(input.timeZone === undefined ? {} : { timeZone: input.timeZone }),
      chapterLength: input.chapterLength,
      clock: () => new Date(input.clock),
    },
  });
}

export function readPlanDataFromCliJson(
  stdout: string,
): Readonly<Record<string, unknown>> {
  const parsed = parseJson(stdout, "chapter plan --json");
  return readObject(parsed, "envelope", (envelope) =>
    readObject(envelope["result"], "envelope.result", (result) =>
      readObject(result["data"], "envelope.result.data", (data) => data),
    ),
  );
}

export function writePatternArchetypeTable(wiki: string): void {
  const table = {
    formatVersion: 1,
    lensWording: "Read through <BOOK> by <AUTHOR>.",
    relationshipDefaults: {},
    archetypes: {
      mentor: {
        version: 1,
        about: "Mentorship relationship.",
        privacyLevel: "normal",
        chapterLength: "monthly",
        sections: [],
        cues: [],
        kinds: [
          { name: "check-in", means: "A scheduled mentorship check-in." },
        ],
        questions: [],
        prompts: [],
        lens: { book: "Fictional Mentoring", author: "A. Fictional" },
        fields: [],
      },
      confidant: {
        version: 1,
        about: "High-privacy confidant relationship.",
        privacyLevel: "high",
        chapterLength: "monthly",
        sections: [],
        cues: [],
        kinds: [],
        questions: [],
        prompts: [],
        lens: { book: "Fictional Trust", author: "B. Fictional" },
        fields: [],
      },
    },
  };
  writeFileSync(
    join(wiki, "archetypes.json"),
    `${JSON.stringify(table, null, 2)}\n`,
    "utf8",
  );
}

export function updateAdaArchetypes(
  wiki: string,
  archetypes: readonly string[],
): void {
  const notePath = join(wiki, adaNoteRelPath);
  const current = readFileSync(notePath, "utf8");
  const list = `[${archetypes.join(", ")}]`;
  const updated = current.includes("archetypes:")
    ? current.replace(/^archetypes:.*$/m, `archetypes: ${list}`)
    : current.replace(
        /^record_id:.*$/m,
        (line) => `${line}\narchetypes: ${list}`,
      );
  writeFileSync(notePath, updated, "utf8");
}

export function writeHandKeptChaptersToAda(wiki: string): void {
  const notePath = join(wiki, adaNoteRelPath);
  const current = readFileSync(notePath, "utf8");
  const handKept = [
    "## Relationship",
    "",
    "### 2025-01 Q1 Jan to Mar · Winter check-ins",
    "",
    "1 Jan to 31 Mar 2025 · 2 texts · no gaps · approved by Owner",
    "",
    "- Observed: Walked by the river.",
    "",
    "### 2025-07 Q3 Jul to Sep · Summer talks",
    "",
    "1 Jul to 30 Sep 2025 · 2 texts · no gaps · approved by Owner",
    "",
    "- Observed: Met for coffee.",
    "",
    "### 2026-01 Q1 Jan to Mar · Spring walks",
    "",
    "1 Jan to 31 Mar 2026 · 2 texts · no gaps · approved by Owner",
    "",
    "- Observed: Planned next quarter.",
  ].join("\n");
  const updated = current.replace("## Relationship", handKept);
  writeFileSync(notePath, updated, "utf8");
}

export async function seedMinimalStore(
  wiki: string,
  stateHome: string,
): Promise<void> {
  const cli = patternPlanCli({
    stateHome,
    clock: "2026-04-15T12:00:00Z",
    chapterLength: "quarterly",
    timeZone: "Australia/Sydney",
  });
  await pushBatchInProcess(cli, wiki, {
    version: 1,
    source: "chat",
    window: {
      from: "2025-01-01T00:00:00Z",
      through: "2025-01-02T00:00:00Z",
    },
    records: ["person_ada"],
    items: [],
  });
}

export const threeSourceLog2025 = [
  makePatternLogLine({
    id: "L1",
    date: "2025-01-15",
    kind: "conflict",
    what: "Late arrival caused tension.",
    evidence: "chat:c1",
  }),
  makePatternLogLine({
    id: "L2",
    date: "2025-07-15",
    kind: "conflict",
    what: "Missed call reopened tension.",
    evidence: "chat:c2",
  }),
  makePatternLogLine({
    id: "L3",
    date: "2025-02-10",
    kind: "repair",
    what: "Talked through expectations calmly.",
    evidence: "chat:r1",
  }),
  makePatternLogLine({
    id: "L4",
    date: "2025-08-12",
    kind: "repair",
    what: "Checked in early before the trip.",
    evidence: "chat:r2",
  }),
] as const;

export const threeSourceLog2026 = [
  makePatternLogLine({
    id: "L5",
    date: "2026-04-05",
    kind: "pattern-confirmed",
    what: "Confirmed recurring repair after tension.",
    evidence: "chat:r1, chat:r2",
    refs: "L3, L4",
  }),
] as const;

export const threeSourceExpectedCandidates = [
  {
    kind: "conflict",
    spanCount: 2,
    sightings: [
      {
        id: "L1",
        date: "2025-01-15",
        week: "2025-W03",
        spanId: "chapter:2025-01:2025-01-01..2025-03-31",
        what: "Late arrival caused tension.",
        evidence: ["chat:c1"],
      },
      {
        id: "L2",
        date: "2025-07-15",
        week: "2025-W29",
        spanId: "chapter:2025-07:2025-07-01..2025-09-30",
        what: "Missed call reopened tension.",
        evidence: ["chat:c2"],
      },
    ],
  },
] as const;

export const threeSourceExpectedConfirmed = [
  {
    id: "L5",
    date: "2026-04-05",
    kind: "repair",
    what: "Confirmed recurring repair after tension.",
    evidence: ["chat:r1", "chat:r2"],
    refs: ["L3", "L4"],
  },
] as const;
