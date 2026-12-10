import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import {
  buildDraftWithFrontMatter,
  chapterApplyPersonNote,
  createChapterApplyCli,
  deleteMarkedBlock,
  overwriteNoteFile,
  runChapterApplyInProcess,
  setupCleanFirstChapterWiki,
  standingFactsWithExtraRow,
} from "./support/chapter-apply.ts";
import { buildChapterBlock, writeDraftFile } from "./support/draft-audit.ts";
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

const keptComingUpText = [
  "### Coming up",
  "",
  "| Date | What |",
  "| --- | --- |",
  "| 2026-06-02 | Owner kept this plan by hand |",
].join("\n");

function keepComingUpUnmarked(noteText: string): string {
  const begin = "<!-- BEGIN:agent-wiki-core-block Coming up -->";
  const end = "<!-- END:agent-wiki-core-block Coming up -->";
  const start = noteText.indexOf(begin);
  const stop = noteText.indexOf(end);
  if (start < 0 || stop < start) {
    throw new Error("Expected the marked Coming up block in the note.");
  }
  return (
    noteText.slice(0, start) +
    keptComingUpText +
    noteText.slice(stop + end.length)
  );
}

async function deletedBriefBeforeKeptComingUp() {
  const fixture = await setupCleanFirstChapterWiki({
    includeStandingFacts: true,
  });
  expect((await applyData(fixture))["status"]).toBe("written");
  const appliedText = readFileSync(fixture.notePath, "utf8");
  expect(appliedText).toContain(
    "<!-- BEGIN:agent-wiki-core-block The story so far -->",
  );
  overwriteNoteFile(
    fixture.notePath,
    keepComingUpUnmarked(deleteMarkedBlock(appliedText, "The story so far")),
  );
  const updatedDraftPath = writeDraftFile(
    buildDraftWithFrontMatter(fixture.draftSummary, [
      standingFactsWithExtraRow(
        "| Bench | South gate wooden bench | 2026-04-12 | 2026-04-12 |",
      ),
      buildChapterBlock({
        heading: `${fixture.stems.chapterKey} ${fixture.stems.chapterKey === "2025-11" ? "November" : "April"} · Seedlings planted`,
        summaryLine: `${fixture.stems.summaryStem} · approved by Ada`,
        claims: ["- Observed: We traded tomato seedlings on Saturday morning."],
        provenanceLine: `${fixture.stems.provenanceStem}; claim evidence 1: chat:1; approved ${fixture.closingDay} by Ada`,
      }),
    ]),
  );
  return { ...fixture, updatedDraftPath };
}

describe("Spec U ticket 2: chapter apply over a deleted brief and an unmarked Coming up", () => {
  test(
    "a write and its retry both confirm when the stored brief entry is still in force",
    async () => {
      const fixture = await deletedBriefBeforeKeptComingUp();

      const written = await runChapterApplyInProcess(
        fixture.cli,
        fixture.wiki,
        fixture.updatedDraftPath,
      );
      expect(
        `${written.envelope.result.causeCode}: ${written.envelope.message}`,
      ).toStartWith("SUCCESS_COMPLETED");
      const writtenText = readFileSync(fixture.notePath, "utf8");
      expect(writtenText).toContain("| Bench | South gate wooden bench |");
      expect(writtenText).not.toContain("The story so far");
      expect(occurrencesOf(writtenText, keptComingUpText)).toBe(1);
      expect(writtenText).not.toContain(
        "<!-- BEGIN:agent-wiki-core-block Coming up -->",
      );

      const retried = await runChapterApplyInProcess(
        fixture.cli,
        fixture.wiki,
        fixture.updatedDraftPath,
      );
      expect(
        `${retried.envelope.result.causeCode}: ${retried.envelope.message}`,
      ).toStartWith("SUCCESS_COMPLETED");
      expect(readFileSync(fixture.notePath, "utf8")).toBe(writtenText);
    },
    testTimeoutForCommands(4),
  );

  test(
    "an unrelated block missing at read-back still leaves the write unconfirmed",
    async () => {
      const fixture = await deletedBriefBeforeKeptComingUp();
      const droppingCli = createChapterApplyCli({
        stateHome: fixture.stateHome,
        noteSurface: (mount) => {
          const real = obsidianNoteSurface(mount);
          return {
            ...real,
            publish: async (prepared, run) => {
              const outcome = await real.publish(prepared, run);
              overwriteNoteFile(
                fixture.notePath,
                deleteMarkedBlock(
                  readFileSync(fixture.notePath, "utf8"),
                  "Standing facts",
                ),
              );
              return outcome;
            },
          };
        },
      });

      const dropped = await runChapterApplyInProcess(
        droppingCli,
        fixture.wiki,
        fixture.updatedDraftPath,
      );
      expect(dropped.envelope.result.causeCode).toBe(
        "DOMAIN_WIKI_WRITE_UNCONFIRMED",
      );
    },
    testTimeoutForCommands(3),
  );
});
