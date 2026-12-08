import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { RelationshipSettings } from "agent-wiki-core/commands";
import { parseJson, readString } from "../support/json.ts";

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
    timeZone,
    reflectionSource: "reflection",
    ...(chapterLength === undefined ? {} : { chapterLength }),
    ...(clock === undefined ? {} : { clock }),
  };
}
