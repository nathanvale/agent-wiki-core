import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  parseJsonRecord,
  readObject,
  readString,
  readStringArray,
} from "./support/json.ts";
import { writeRecordedBlocks } from "./support/relationship-recorded.ts";
import {
  root,
  spawnCliJson,
  spawnCliPlain,
  testTimeoutForCommands,
} from "./support/wiki.ts";

const consumerCliPath = join(root, "tests/fixtures/consumer-cli.ts");
const fixedClock = "2026-05-15T12:00:00Z";
const cliTimeout = testTimeoutForCommands(8);

function planEnv(
  stateHome: string,
  chapterLength: "monthly" | "quarterly" = "quarterly",
): Readonly<Record<string, string>> {
  return {
    XDG_STATE_HOME: stateHome,
    FIXTURE_WIKI_INGESTION: "on",
    FIXTURE_WIKI_RELATIONSHIP: "on",
    FIXTURE_WIKI_CLOCK: fixedClock,
    FIXTURE_WIKI_CHAPTER_LENGTH: chapterLength,
  };
}

function tableJson(): string {
  return JSON.stringify({
    formatVersion: 1,
    archetypes: {
      neighbour: {
        version: 1,
        about: "A neighbour on the street.",
        privacyLevel: "normal",
        chapterLength: "quarterly",
        sections: [],
        kinds: [],
        questions: ["Did anything change on the street?"],
      },
      "care-layer": {
        version: 2,
        about: "Care coordination layer.",
        privacyLevel: "high",
        chapterLength: "quarterly",
        sections: [],
        kinds: [],
        questions: ["What support is needed next?"],
      },
    },
    relationshipDefaults: {
      friend: ["neighbour"],
    },
  });
}

function patchAdaHeader(wiki: string, headerLines: string): void {
  const notePath = join(wiki, "wiki/people/ada-mercer.md");
  const original = readFileSync(notePath, "utf8");
  writeFileSync(
    notePath,
    original.replace(
      'record_id: "person_ada"\n',
      `record_id: "person_ada"\n${headerLines}`,
    ),
    "utf8",
  );
}

function runChapterPlanJsonAndPlain(
  wiki: string,
  stateHome: string,
  chapterLength: "monthly" | "quarterly" = "quarterly",
) {
  const args = [
    "chapter",
    "plan",
    "--wiki",
    wiki,
    "--record",
    "person_ada",
  ] as const;
  const env = planEnv(stateHome, chapterLength);
  const jsonRun = spawnCliJson(consumerCliPath, args, {
    timeoutMilliseconds: cliTimeout,
    extraEnv: env,
  });
  const plainRun = spawnCliPlain(consumerCliPath, args, {
    timeoutMilliseconds: cliTimeout,
    extraEnv: env,
  });
  const envelope = parseJsonRecord(jsonRun.stdout, "chapter plan envelope");
  const result = readObject(envelope["result"], "envelope.result", (f) => f);
  const data = readObject(result["data"], "result.data", (f) => f);
  return {
    jsonExitCode: jsonRun.exitCode,
    plainExitCode: plainRun.exitCode,
    plainLines: plainRun.stdout.trimEnd().split("\n"),
    plainStderr: plainRun.stderr,
    archetypes: readStringArray(data["archetypes"], "data.archetypes"),
    archetypesFrom: readString(data["archetypesFrom"], "data.archetypesFrom"),
    chapterLength: readString(data["chapterLength"], "data.chapterLength"),
    noteLevel:
      data["noteLevel"] === undefined
        ? undefined
        : readString(data["noteLevel"], "data.noteLevel"),
  };
}

describe("spec L2 ticket 1: chapter plan archetypes, archetypesFrom, and chapter_length via real CLI", () => {
  test(
    "explicit archetypes header emits archetypesFrom note and overrides relationship_types in JSON and plain output",
    async () => {
      const seeded = await writeRecordedBlocks([]);
      writeFileSync(join(seeded.wiki, "archetypes.json"), tableJson(), "utf8");
      patchAdaHeader(
        seeded.wiki,
        "archetypes:\n  - care-layer\nrelationship_types:\n  - friend\n",
      );

      const observed = runChapterPlanJsonAndPlain(
        seeded.wiki,
        seeded.stateHome,
      );
      expect(observed.jsonExitCode).toBe(0);
      expect(observed.plainExitCode).toBe(0);
      expect(observed.plainStderr).toBe("");
      expect(observed.archetypes).toEqual(["care-layer"]);
      expect(observed.archetypesFrom).toBe("note");
      expect(observed.noteLevel).toBe("high");
      expect(observed.plainLines).toContain("Archetypes: care-layer");
      expect(observed.plainLines).toContain("Archetypes from: note");
    },
    cliTimeout,
  );

  test(
    "omitted archetypes falls back to relationship_types and emits archetypesFrom relationship_types in JSON and plain output",
    async () => {
      const seeded = await writeRecordedBlocks([]);
      writeFileSync(join(seeded.wiki, "archetypes.json"), tableJson(), "utf8");
      patchAdaHeader(seeded.wiki, "relationship_types:\n  - friend\n");

      const observed = runChapterPlanJsonAndPlain(
        seeded.wiki,
        seeded.stateHome,
      );
      expect(observed.jsonExitCode).toBe(0);
      expect(observed.plainExitCode).toBe(0);
      expect(observed.plainStderr).toBe("");
      expect(observed.archetypes).toEqual(["neighbour"]);
      expect(observed.archetypesFrom).toBe("relationship_types");
      expect(observed.noteLevel).toBe("normal");
      expect(observed.plainLines).toContain("Archetypes: neighbour");
      expect(observed.plainLines).toContain(
        "Archetypes from: relationship_types",
      );
    },
    cliTimeout,
  );

  test(
    "absent or unmapped relationship_types emits archetypes [] and archetypesFrom none in JSON and plain output",
    async () => {
      const absentCase = await writeRecordedBlocks([]);
      writeFileSync(
        join(absentCase.wiki, "archetypes.json"),
        tableJson(),
        "utf8",
      );
      const absent = runChapterPlanJsonAndPlain(
        absentCase.wiki,
        absentCase.stateHome,
      );
      expect(absent.jsonExitCode).toBe(0);
      expect(absent.plainExitCode).toBe(0);
      expect(absent.archetypes).toEqual([]);
      expect(absent.archetypesFrom).toBe("none");
      expect(absent.plainLines).toContain("Archetypes: none");
      expect(absent.plainLines).toContain("Archetypes from: none");

      const unmappedCase = await writeRecordedBlocks([]);
      writeFileSync(
        join(unmappedCase.wiki, "archetypes.json"),
        tableJson(),
        "utf8",
      );
      patchAdaHeader(
        unmappedCase.wiki,
        "relationship_types:\n  - acquaintance\n",
      );
      const unmapped = runChapterPlanJsonAndPlain(
        unmappedCase.wiki,
        unmappedCase.stateHome,
      );
      expect(unmapped.jsonExitCode).toBe(0);
      expect(unmapped.plainExitCode).toBe(0);
      expect(unmapped.archetypes).toEqual([]);
      expect(unmapped.archetypesFrom).toBe("none");
      expect(unmapped.plainLines).toContain("Archetypes: none");
      expect(unmapped.plainLines).toContain("Archetypes from: none");
    },
    cliTimeout,
  );

  test(
    "note chapter_length overrides quarterly archetype and wiki default when declared on the family",
    async () => {
      const seeded = await writeRecordedBlocks([]);
      writeFileSync(join(seeded.wiki, "archetypes.json"), tableJson(), "utf8");
      patchAdaHeader(
        seeded.wiki,
        "archetypes:\n  - neighbour\nchapter_length: monthly\n",
      );
      const overridden = runChapterPlanJsonAndPlain(
        seeded.wiki,
        seeded.stateHome,
        "quarterly",
      );
      expect(overridden.jsonExitCode).toBe(0);
      expect(overridden.plainExitCode).toBe(0);
      expect(overridden.chapterLength).toBe("monthly");
      expect(
        overridden.plainLines.find((line) => line.startsWith("Window:")),
      ).toContain(", monthly]");

      const control = await writeRecordedBlocks([]);
      writeFileSync(join(control.wiki, "archetypes.json"), tableJson(), "utf8");
      patchAdaHeader(control.wiki, "archetypes:\n  - neighbour\n");
      const quarterly = runChapterPlanJsonAndPlain(
        control.wiki,
        control.stateHome,
        "quarterly",
      );
      expect(quarterly.jsonExitCode).toBe(0);
      expect(quarterly.plainExitCode).toBe(0);
      expect(quarterly.chapterLength).toBe("quarterly");
      expect(
        quarterly.plainLines.find((line) => line.startsWith("Window:")),
      ).toContain(", quarterly]");
    },
    cliTimeout,
  );
});
