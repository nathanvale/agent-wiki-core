import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  chapterApplyPersonNote,
  runChapterApplyInProcess,
  setupCleanFirstChapterWiki,
} from "./support/chapter-apply.ts";
import { readObject } from "./support/json.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

type HandKeptLegacyCase = {
  readonly heading: string;
  readonly legacyLines: readonly string[];
  readonly generatedHeadingsWritten: readonly string[];
  readonly markedStoryCopies: number;
  readonly markedComingUpCopies: number;
};

const handKeptLegacyCases: readonly HandKeptLegacyCase[] = [
  {
    heading: "The story so far",
    legacyLines: [
      "### The story so far",
      "",
      "- **Next:** Owner kept this legacy brief line by hand.",
    ],
    generatedHeadingsWritten: ["Coming up"],
    markedStoryCopies: 0,
    markedComingUpCopies: 1,
  },
  {
    heading: "Coming up",
    legacyLines: [
      "### Coming up",
      "",
      "| Date | What |",
      "| --- | --- |",
      "| 2026-06-02 | Owner kept this legacy plan by hand |",
    ],
    generatedHeadingsWritten: [],
    markedStoryCopies: 0,
    markedComingUpCopies: 0,
  },
];

function occurrencesOf(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

async function applyData(
  fixture: Awaited<ReturnType<typeof setupCleanFirstChapterWiki>>,
) {
  const outcome = await runChapterApplyInProcess(
    fixture.cli,
    fixture.wiki,
    fixture.draftPath,
  );
  expect(outcome.exitCode, outcome.envelope.message).toBe(0);
  return readObject(outcome.envelope.result.data, "applyData", (r) => r);
}

describe("Spec U ticket 2: chapter apply keeps an unmarked generated heading as hand-kept", () => {
  for (const legacy of handKeptLegacyCases) {
    test(
      `an unmarked legacy ${legacy.heading} gets no second marked copy, family check stays clean and a second apply replies unchanged`,
      async () => {
        const legacyText = legacy.legacyLines.join("\n");
        const fixture = await setupCleanFirstChapterWiki({
          includeStandingFacts: true,
          noteText: chapterApplyPersonNote({
            chapterCloses: "2026-05-01",
            relationship: legacyText,
          }),
        });

        const first = await applyData(fixture);
        expect(first["status"]).toBe("written");
        expect(first["headingsWritten"]).toEqual([
          ...legacy.generatedHeadingsWritten,
          "Standing facts",
          `${fixture.stems.chapterKey} ${fixture.stems.chapterKey === "2025-11" ? "November" : "April"} · Seedlings planted`,
        ]);
        expect(first["findings"]).toBeUndefined();

        const noteAfterFirst = readFileSync(fixture.notePath, "utf8");
        expect(occurrencesOf(noteAfterFirst, legacyText)).toBe(1);
        expect(
          occurrencesOf(
            noteAfterFirst,
            "<!-- BEGIN:agent-wiki-core-block The story so far -->",
          ),
        ).toBe(legacy.markedStoryCopies);
        expect(
          occurrencesOf(
            noteAfterFirst,
            "<!-- BEGIN:agent-wiki-core-block Coming up -->",
          ),
        ).toBe(legacy.markedComingUpCopies);

        const familyCheck = await fixture.cli.inProcess([
          "family",
          "check",
          "--wiki",
          fixture.wiki,
        ]);
        if (familyCheck.kind !== "envelope") {
          throw new Error("Expected family check to reply with an envelope.");
        }
        expect(
          readFamilyCheckFindings(familyCheck.envelope.result.data),
        ).toEqual([]);

        expect(await applyData(fixture)).toEqual({
          status: "unchanged",
          record: "person_ada",
          headingsWritten: [],
          chapterKey: null,
          location: "wiki/people/ada-mercer.md",
        });
        expect(readFileSync(fixture.notePath, "utf8")).toBe(noteAfterFirst);
      },
      testTimeoutForCommands(6),
    );
  }
});
