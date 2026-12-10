import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { RelationshipSettings } from "agent-wiki-core/commands";
import { parseLocalDay } from "../../src/shared/local-day/rules.ts";
import { parseJson, readObject, readString } from "../support/json.ts";

function readWordList(path: string): readonly string[] {
  const parsed = parseJson(readFileSync(path, "utf8"), path);
  if (!Array.isArray(parsed)) {
    throw new Error(`Expected JSON array in ${path}.`);
  }
  return parsed.map((entry, index) =>
    readString(entry, `${path}[${String(index)}]`),
  );
}

export function clockFromEnv(variableName: string): (() => Date) | undefined {
  const rawClock = process.env[variableName];
  return rawClock !== undefined && rawClock !== ""
    ? () => new Date(rawClock)
    : undefined;
}

function briefHeadingsFromEnv(): Readonly<Record<string, string>> | undefined {
  const raw = process.env["FIXTURE_WIKI_BRIEF_HEADINGS"];
  if (raw === undefined || raw === "") return undefined;
  const parsed = parseJson(raw, "FIXTURE_WIKI_BRIEF_HEADINGS");
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("Expected JSON object in FIXTURE_WIKI_BRIEF_HEADINGS.");
  }
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(parsed)) {
    result[key] = readString(value, `FIXTURE_WIKI_BRIEF_HEADINGS.${key}`);
  }
  return result;
}

export function fixtureBirthdaysReader(
  raw: string | undefined,
): RelationshipSettings["birthdays"] {
  if (raw === undefined || raw === "") return undefined;
  const reader = readObject(
    parseJson(raw, "FIXTURE_WIKI_BIRTHDAYS"),
    "FIXTURE_WIKI_BIRTHDAYS",
    (fields) => fields,
  );
  const thrown = reader["throws"];
  if (typeof thrown === "string") {
    return () => {
      throw new Error(thrown);
    };
  }
  const rows = reader["rows"];
  if (!Array.isArray(rows)) {
    throw new Error(
      'Expected "throws" text or a "rows" array in FIXTURE_WIKI_BIRTHDAYS.',
    );
  }
  const answer = rows.map((row: unknown, index) => {
    const path = `FIXTURE_WIKI_BIRTHDAYS.rows[${String(index)}]`;
    const fields = readObject(row, path, (record) => record);
    return {
      date: readString(fields["date"], `${path}.date`),
      contactSource: readString(
        fields["contactSource"],
        `${path}.contactSource`,
      ),
    };
  });
  const failsFor = readFailingRecords(reader["failsFor"]);
  return (recordId, from, to) =>
    failsFor.includes(recordId)
      ? Promise.reject(new Error(`The contacts reader failed for ${recordId}.`))
      : Promise.resolve(
          answer.filter(
            (row) =>
              parseLocalDay(row.date) === null ||
              (row.date >= from && row.date <= to),
          ),
        );
}

function readFailingRecords(value: unknown): readonly string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    throw new Error(
      'Expected "failsFor" to be an array of record IDs in FIXTURE_WIKI_BIRTHDAYS. Repair: set FIXTURE_WIKI_BIRTHDAYS.failsFor to an array of record ID strings.',
    );
  }
  return value.map((entry: unknown, index) =>
    readString(entry, `FIXTURE_WIKI_BIRTHDAYS.failsFor[${String(index)}]`),
  );
}

export function fixtureRelationshipSettings(): RelationshipSettings {
  const repoRoot = resolve(import.meta.dirname, "../..");
  const rawLength = process.env["FIXTURE_WIKI_CHAPTER_LENGTH"];
  const chapterLength =
    rawLength === "monthly" || rawLength === "quarterly"
      ? rawLength
      : undefined;
  const clock = clockFromEnv("FIXTURE_WIKI_CLOCK");
  const rawZone = process.env["FIXTURE_WIKI_TIME_ZONE"];
  const timeZone =
    rawZone !== undefined && rawZone !== "" ? rawZone : "Europe/Lisbon";
  const briefHeadings = briefHeadingsFromEnv();
  const birthdays = fixtureBirthdaysReader(
    process.env["FIXTURE_WIKI_BIRTHDAYS"],
  );
  return {
    sectionHeading: "Relationship",
    labelWords: readWordList(
      resolve(repoRoot, "examples/relationship/label-words.json"),
    ),
    toneWords: readWordList(
      resolve(repoRoot, "examples/relationship/tone-words.json"),
    ),
    writtenSources: ["chat", "mail"],
    emptyHeadings: ["Current relationship context"],
    ...(briefHeadings === undefined ? {} : { briefHeadings }),
    timeZone,
    reflectionSource: "reflection",
    reflectionKind: "own-words",
    ...(chapterLength === undefined ? {} : { chapterLength }),
    ...(clock === undefined ? {} : { clock }),
    ...(birthdays === undefined ? {} : { birthdays }),
  };
}
